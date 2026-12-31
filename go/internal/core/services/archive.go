package services

import (
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"log/slog"
	"slices"
	"time"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
)

type ArchiveService struct {
	Archive ports.ArchiveRepository
	Store   ports.ObjectStore
	Now     func() time.Time
}

// Export writes a month to object storage. Running it again is safe: it
// replaces the object and checks it again.
func (s *ArchiveService) Export(ctx context.Context, value string) (domain.ArchiveMeta, error) {
	var none domain.ArchiveMeta
	month, err := domain.ParseMonth(value)
	if err != nil {
		return none, err
	}
	from, to := month.Range()

	// A month that retention has partly dropped would overwrite the full file
	// with a short one that still passes the row count check.
	existing, err := s.Archive.ExportRecord(ctx, from)
	if err != nil {
		return none, err
	}
	if existing != nil {
		current, err := s.Archive.CountLogs(ctx, from, to)
		if err != nil {
			return none, err
		}
		if current < existing.RowCount {
			return none, domain.Fail(domain.Conflict, fmt.Sprintf(
				"เดือน %s เหลือในตาราง %d rows น้อยกว่าที่เคย export ไว้ (%d rows) — ไม่เขียนทับ",
				month, current, existing.RowCount))
		}
	}

	key := month.ObjectKey()
	rows, sum, err := s.upload(ctx, key, from, to)
	if err != nil {
		return none, fmt.Errorf("export %s: %w", month, err)
	}
	inTable, err := s.Archive.CountLogs(ctx, from, to)
	if err != nil {
		return none, err
	}
	if inTable != rows {
		// An incomplete file must not be left looking like a backup.
		if err := s.Store.Delete(ctx, key); err != nil {
			slog.Error("delete incomplete archive", "key", key, "error", err)
		}
		return none, fmt.Errorf("row count mismatch for %s: db=%d, file=%d", month, inTable, rows)
	}

	meta := domain.ArchiveMeta{
		Month: month, RowCount: rows, SHA256: sum, ExportedAt: s.Now().UTC(), Columns: domain.LogColumns,
	}
	if err := s.Store.WriteMeta(ctx, month.MetaKey(), meta); err != nil {
		return none, err
	}
	record := domain.ArchiveRecord{Month: from, RowCount: rows, ObjectKey: key, SHA256: sum}
	if err := s.Archive.SaveExport(ctx, record); err != nil {
		return none, err
	}
	slog.Info("exported", "month", month, "rows", rows)
	return meta, nil
}

// upload streams the month through row counting, hashing and compression into
// storage without holding the file in memory.
func (s *ArchiveService) upload(ctx context.Context, key string, from, to time.Time) (rows int, sum string, err error) {
	reader, writer := io.Pipe()
	uploaded := make(chan error, 1)
	go func() {
		err := s.Store.Upload(ctx, key, "application/gzip", reader)
		// Unblock the writer when the upload gives up early.
		reader.CloseWithError(err)
		uploaded <- err
	}()

	compress := gzip.NewWriter(writer)
	counter, hash := &CSVRowCounter{}, sha256.New()
	err = s.Archive.CopyOut(ctx, io.MultiWriter(counter, hash, compress), from, to)
	if err == nil {
		err = compress.Close()
	}
	writer.CloseWithError(err)
	if uploadErr := <-uploaded; err == nil {
		err = uploadErr
	}
	return counter.Rows(), hex.EncodeToString(hash.Sum(nil)), err
}

// Verify reads a stored file back and compares it with what was recorded.
func (s *ArchiveService) Verify(ctx context.Context, key string, rows int, sum string) (bool, error) {
	object, err := s.Store.Open(ctx, key)
	if err != nil {
		return false, err
	}
	defer object.Close()
	plain, err := gzip.NewReader(object)
	if err != nil {
		return false, err
	}
	counter, hash := &CSVRowCounter{}, sha256.New()
	if _, err := io.Copy(io.MultiWriter(counter, hash), plain); err != nil {
		return false, err
	}
	return hex.EncodeToString(hash.Sum(nil)) == sum && counter.Rows() == rows, nil
}

func (s *ArchiveService) Months(ctx context.Context) ([]domain.ArchivedMonth, error) {
	objects, err := s.Store.List(ctx, domain.ArchivePrefix)
	if err != nil {
		return nil, err
	}
	restored, err := s.Archive.RestoredMonths(ctx)
	if err != nil {
		return nil, err
	}
	done := map[domain.Month]bool{}
	for _, month := range restored {
		done[domain.MonthOf(month)] = true
	}
	out := []domain.ArchivedMonth{}
	for _, o := range objects {
		if month, ok := domain.MonthOfKey(o.Key); ok {
			out = append(out, domain.ArchivedMonth{Month: month, Size: o.Size, Restored: done[month]})
		}
	}
	slices.SortFunc(out, func(a, b domain.ArchivedMonth) int {
		if a.Month < b.Month {
			return -1
		}
		if a.Month > b.Month {
			return 1
		}
		return 0
	})
	return out, nil
}

// Restore loads a month back into the archive table, all or nothing.
func (s *ArchiveService) Restore(ctx context.Context, value string) (domain.RestoreResult, error) {
	var none domain.RestoreResult
	month, err := domain.ParseMonth(value)
	if err != nil {
		return none, err
	}
	from, to := month.Range()

	// The reporting view is a UNION ALL, so a month in both tables counts twice.
	// Judged by the rows present, not by age: chunks do not line up with months.
	present, err := s.Archive.CountLogs(ctx, from, to)
	if err != nil {
		return none, err
	}
	if present > 0 {
		return none, domain.Fail(domain.Invalid, fmt.Sprintf(
			"เดือน %s ยังมีข้อมูล %d แถวในตาราง TempLogs — query จากตารางได้โดยตรง", month, present))
	}
	already, err := s.Archive.RestoreRecord(ctx, from)
	if err != nil {
		return none, err
	}
	if already != nil {
		return none, domain.Fail(domain.Conflict, fmt.Sprintf("เดือน %s ถูก restore ไว้แล้ว (%d rows)", month, already.RowCount))
	}
	key := month.ObjectKey()
	if !s.Store.Exists(ctx, key) {
		return none, domain.Fail(domain.NotFound, fmt.Sprintf("ไม่พบ backup ของเดือน %s (%s)", month, key))
	}

	// The meta decides the column order of the file.
	columns := domain.LogColumns
	var expect *int
	if s.Store.Exists(ctx, month.MetaKey()) {
		meta, err := s.Store.ReadMeta(ctx, month.MetaKey())
		if err != nil {
			return none, err
		}
		if len(meta.Columns) > 0 {
			columns = meta.Columns
		}
		expect = &meta.RowCount
	}
	// The names go into a statement, so only known ones are accepted.
	for _, column := range columns {
		if !slices.Contains(domain.LogColumns, column) {
			return none, fmt.Errorf("restore %s: unknown column %q in meta", month, column)
		}
	}

	object, err := s.Store.Open(ctx, key)
	if err != nil {
		return none, err
	}
	defer object.Close()
	plain, err := gzip.NewReader(object)
	if err != nil {
		return none, fmt.Errorf("restore %s: %w", month, err)
	}
	rows, err := s.Archive.Restore(ctx, from, key, columns, plain, expect)
	if err != nil {
		return none, fmt.Errorf("restore %s: %w", month, err)
	}
	slog.Info("restored", "month", month, "rows", rows)
	return domain.RestoreResult{Month: month, RowCount: rows, ObjectKey: key}, nil
}

// Remove drops a restored month from the database; the file stays.
func (s *ArchiveService) Remove(ctx context.Context, value string) (domain.Month, int64, error) {
	month, err := domain.ParseMonth(value)
	if err != nil {
		return "", 0, err
	}
	from, to := month.Range()
	record, err := s.Archive.RestoreRecord(ctx, from)
	if err != nil {
		return "", 0, err
	}
	if record == nil {
		return "", 0, domain.Fail(domain.NotFound, fmt.Sprintf("เดือน %s ไม่ได้ถูก restore อยู่", month))
	}
	removed, err := s.Archive.RemoveRestore(ctx, from, from, to)
	return month, removed, err
}

// Check lists the finished months that still have rows but no complete archive.
func (s *ArchiveService) Check(ctx context.Context) (months int, problems []string, err error) {
	inTable, err := s.Archive.MonthsInTable(ctx)
	if err != nil {
		return 0, nil, err
	}
	current := domain.CurrentMonth(s.Now())
	problems = []string{}
	for _, m := range inTable {
		if m.Month >= current {
			continue
		}
		from, _ := m.Month.Range()
		done, err := s.Archive.ExportRecord(ctx, from)
		if err != nil {
			return 0, nil, err
		}
		switch {
		case done == nil:
			problems = append(problems, fmt.Sprintf("%s: %d rows in table, not archived", m.Month, m.Count))
		case m.Count > done.RowCount:
			problems = append(problems, fmt.Sprintf("%s: %d rows in table, archive has only %d", m.Month, m.Count, done.RowCount))
		case !s.Store.Exists(ctx, m.Month.ObjectKey()):
			problems = append(problems, fmt.Sprintf("%s: recorded in archive_export but the file is missing", m.Month))
		}
	}
	return len(inTable), problems, nil
}
