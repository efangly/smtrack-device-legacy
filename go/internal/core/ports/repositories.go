// Package ports declares what the services need from the outside world.
package ports

import (
	"context"
	"io"
	"time"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
)

type DeviceFilter struct {
	Scope domain.Scope
	// AssignedOnly hides devices that belong to no hospital ("0") when the
	// scope does not already narrow the list.
	AssignedOnly bool
	// Ward matches either the ward or the hospital.
	Ward   string
	Search string
}

type DeviceRepository interface {
	// FindBySN returns nil when there is no such device.
	FindBySN(ctx context.Context, sn string) (*domain.Device, error)
	Visible(ctx context.Context, sn string, scope domain.Scope) (bool, error)
	MaxSeq(ctx context.Context) (int, error)
	Create(ctx context.Context, device domain.Device) error
	Update(ctx context.Context, sn string, patch domain.DeviceInput) (domain.Device, error)
	Delete(ctx context.Context, sn string) error
	List(ctx context.Context, filter DeviceFilter, page domain.Page) ([]domain.Device, int64, error)
	All(ctx context.Context, filter DeviceFilter) ([]domain.Device, error)
	InWard(ctx context.Context, ward string, scope domain.Scope) ([]domain.Device, error)
	SerialNumbers(ctx context.Context, scope domain.Scope) ([]string, error)
}

// LogFilter narrows logs. SN, when set, names one device and Scope is ignored:
// the caller has already checked that the device is visible.
type LogFilter struct {
	Scope  domain.Scope
	SN     string
	Ward   string
	Alert  *bool
	Door   *bool
	Plugin *bool
	From   *time.Time
	// Before is exclusive.
	Before *time.Time
}

type TempLogRepository interface {
	Create(ctx context.Context, log domain.TempLog) error
	Update(ctx context.Context, id string, edit domain.LogEdit) (domain.TempLog, error)
	Delete(ctx context.Context, id string) (domain.TempLog, error)
	// Find returns the newest first.
	Find(ctx context.Context, filter LogFilter, limit, offset int) ([]domain.TempLog, error)
	Notifications(ctx context.Context, filter LogFilter, limit, offset int) ([]domain.Notification, error)
	Count(ctx context.Context, filter LogFilter) (int64, error)
	CountByDevice(ctx context.Context, sns []string, filter LogFilter) (map[string]int, error)
}

type GraphRepository interface {
	// Recent returns the raw points of the last day.
	Recent(ctx context.Context, sn string) ([]domain.GraphPoint, error)
	// Since buckets the points newer than span (a Postgres interval).
	Since(ctx context.Context, sn, bucket, span string) ([]domain.GraphPoint, error)
	// Between buckets the points from the first day through the last.
	Between(ctx context.Context, sn, bucket string, first, last time.Time) ([]domain.GraphPoint, error)
	// BusyWindows counts, per device, the 5-minute windows of the day with more
	// than 5 logs. TMS devices are left out: they always send that often.
	BusyWindows(ctx context.Context, day time.Time) ([]DeviceCount, error)
	Alerts(ctx context.Context, day time.Time) ([]DeviceCount, error)
}

type DeviceCount struct {
	SN    string
	Count int64
}

type ArchiveRepository interface {
	ExportRecord(ctx context.Context, month time.Time) (*domain.ArchiveRecord, error)
	SaveExport(ctx context.Context, record domain.ArchiveRecord) error
	CountLogs(ctx context.Context, from, to time.Time) (int, error)
	// MonthsInTable counts the rows of the log table per month.
	MonthsInTable(ctx context.Context) ([]MonthCount, error)
	// CopyOut writes the rows of [from, to) as CSV with a header.
	CopyOut(ctx context.Context, w io.Writer, from, to time.Time) error
	RestoreRecord(ctx context.Context, month time.Time) (*domain.ArchiveRecord, error)
	RestoredMonths(ctx context.Context) ([]time.Time, error)
	// Restore loads a CSV into the archive table and records the month, all or
	// nothing. When expect is set the row count must match it.
	Restore(ctx context.Context, month time.Time, key string, columns []string, csv io.Reader, expect *int) (int, error)
	RemoveRestore(ctx context.Context, month, from, to time.Time) (int64, error)
}

type MonthCount struct {
	Month domain.Month
	Count int
}
