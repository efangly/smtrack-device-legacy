package database

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
)

type Archive struct{ db *DB }

func NewArchive(db *DB) *Archive { return &Archive{db} }

var _ ports.ArchiveRepository = (*Archive)(nil)

// raw lends one pgx connection, for COPY.
func (r *Archive) raw(ctx context.Context, work func(*pgx.Conn) error) error {
	conn, err := r.db.sql.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	return conn.Raw(func(driver any) error {
		c, ok := driver.(*stdlib.Conn)
		if !ok {
			return errors.New("database driver is not pgx")
		}
		return work(c.Conn())
	})
}

func quoted(columns []string) string { return `"` + strings.Join(columns, `", "`) + `"` }

func (r *Archive) one(ctx context.Context, query string, month time.Time) (*domain.ArchiveRecord, error) {
	var rows []struct {
		Month     time.Time `gorm:"column:month"`
		RowCount  int       `gorm:"column:rowCount"`
		ObjectKey string    `gorm:"column:objectKey"`
		SHA256    string    `gorm:"column:sha256"`
	}
	if err := r.db.gorm.WithContext(ctx).Raw(query, month.Format(time.DateOnly)).Scan(&rows).Error; err != nil {
		return nil, translate(err)
	}
	if len(rows) == 0 {
		return nil, nil
	}
	record := domain.ArchiveRecord(rows[0])
	return &record, nil
}

func (r *Archive) ExportRecord(ctx context.Context, month time.Time) (*domain.ArchiveRecord, error) {
	return r.one(ctx, `SELECT month, "rowCount", "objectKey", sha256 FROM archive_export WHERE month = CAST(? AS text)::date`, month)
}

func (r *Archive) RestoreRecord(ctx context.Context, month time.Time) (*domain.ArchiveRecord, error) {
	return r.one(ctx, `SELECT month, "rowCount", "objectKey" FROM archive_restore WHERE month = CAST(? AS text)::date`, month)
}

func (r *Archive) SaveExport(ctx context.Context, rec domain.ArchiveRecord) error {
	return translate(r.db.gorm.WithContext(ctx).Exec(`
		INSERT INTO archive_export (month, "rowCount", "objectKey", sha256, "createdAt")
		VALUES (CAST(? AS text)::date, ?, ?, ?, ?)
		ON CONFLICT (month) DO UPDATE SET "rowCount" = excluded."rowCount",
			"objectKey" = excluded."objectKey", sha256 = excluded.sha256, "createdAt" = excluded."createdAt"`,
		rec.Month.Format(time.DateOnly), rec.RowCount, rec.ObjectKey, rec.SHA256, time.Now().UTC()).Error)
}

func (r *Archive) CountLogs(ctx context.Context, from, to time.Time) (int, error) {
	var count int
	err := r.db.gorm.WithContext(ctx).
		Raw(`SELECT COUNT(*) FROM "TempLogs" WHERE "createdAt" >= ? AND "createdAt" < ?`, from, to).
		Scan(&count).Error
	return count, translate(err)
}

func (r *Archive) MonthsInTable(ctx context.Context) ([]ports.MonthCount, error) {
	var out []ports.MonthCount
	err := r.db.gorm.WithContext(ctx).
		Raw(`SELECT to_char("createdAt", 'YYYY-MM') AS month, COUNT(*) AS count FROM "TempLogs" GROUP BY 1 ORDER BY 1`).
		Scan(&out).Error
	return out, translate(err)
}

func (r *Archive) CopyOut(ctx context.Context, w io.Writer, from, to time.Time) error {
	// COPY takes no parameters; both bounds are formatted from parsed times.
	const layout = "2006-01-02 15:04:05"
	query := fmt.Sprintf(`COPY (
		SELECT %s FROM "TempLogs"
		WHERE "createdAt" >= '%s' AND "createdAt" < '%s'
		ORDER BY "mcuId", "createdAt"
	) TO STDOUT WITH (FORMAT csv, HEADER)`, quoted(domain.LogColumns), from.Format(layout), to.Format(layout))
	return r.raw(ctx, func(c *pgx.Conn) error {
		_, err := c.PgConn().CopyTo(ctx, w, query)
		return err
	})
}

func (r *Archive) RestoredMonths(ctx context.Context) ([]time.Time, error) {
	var out []time.Time
	err := r.db.gorm.WithContext(ctx).Raw(`SELECT month FROM archive_restore`).Scan(&out).Error
	return out, translate(err)
}

func (r *Archive) Restore(ctx context.Context, month time.Time, key string, columns []string, csv io.Reader, expect *int) (int, error) {
	rows := 0
	err := r.raw(ctx, func(c *pgx.Conn) error {
		tx, err := c.Begin(ctx)
		if err != nil {
			return err
		}
		defer func() { _ = tx.Rollback(ctx) }()

		tag, err := tx.Conn().PgConn().CopyFrom(ctx, csv,
			fmt.Sprintf(`COPY "TempLogArchive" (%s) FROM STDIN WITH (FORMAT csv, HEADER)`, quoted(columns)))
		if err != nil {
			return err
		}
		rows = int(tag.RowsAffected())
		// A file cut short must not be accepted.
		if expect != nil && *expect != rows {
			return fmt.Errorf("meta=%d, inserted=%d", *expect, rows)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO archive_restore (month, "rowCount", "objectKey") VALUES ($1::text::date, $2, $3)`,
			month.Format(time.DateOnly), rows, key); err != nil {
			return err
		}
		return tx.Commit(ctx)
	})
	return rows, err
}

func (r *Archive) RemoveRestore(ctx context.Context, month, from, to time.Time) (int64, error) {
	res := r.db.gorm.WithContext(ctx).
		Exec(`DELETE FROM "TempLogArchive" WHERE "createdAt" >= ? AND "createdAt" < ?`, from, to)
	if res.Error != nil {
		return 0, translate(res.Error)
	}
	err := r.db.gorm.WithContext(ctx).
		Exec(`DELETE FROM archive_restore WHERE month = CAST(? AS text)::date`, month.Format(time.DateOnly)).Error
	return res.RowsAffected, translate(err)
}
