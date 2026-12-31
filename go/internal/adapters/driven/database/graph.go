package database

import (
	"context"
	"time"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
)

// "createdAt" already holds Thai wall clock: never shift it by 7 hours, and
// compare "now" as NOW() AT TIME ZONE the data zone.
//
// GROUP BY 1, 3 is by position on purpose: the table has a text column named
// "time" that Postgres would pick over the output alias.

type Graph struct{ db *DB }

func NewGraph(db *DB) *Graph { return &Graph{db} }

var _ ports.GraphRepository = (*Graph)(nil)

func (r *Graph) points(ctx context.Context, query string, args ...any) ([]domain.GraphPoint, error) {
	out := []domain.GraphPoint{}
	err := r.db.gorm.WithContext(ctx).Raw(query, args...).Scan(&out).Error
	return out, translate(err)
}

func (r *Graph) Recent(ctx context.Context, sn string) ([]domain.GraphPoint, error) {
	return r.points(ctx, `
		SELECT "createdAt" AS time, "tempValue" AS temp, "probe"
		FROM "TempLogs"
		WHERE "mcuId" = ?
		  AND "createdAt" >= (NOW() AT TIME ZONE ?) - INTERVAL '1 day'
		ORDER BY "createdAt" ASC`, sn, domain.Zone.String())
}

func (r *Graph) Since(ctx context.Context, sn, bucket, span string) ([]domain.GraphPoint, error) {
	return r.points(ctx, `
		SELECT time_bucket(CAST(? AS text)::interval, "createdAt") AS time,
		       first("tempValue", "createdAt") AS temp, "probe"
		FROM "TempLogs"
		WHERE "mcuId" = ?
		  AND "createdAt" >= (NOW() AT TIME ZONE ?) - CAST(? AS text)::interval
		GROUP BY 1, 3
		ORDER BY 1 ASC, 3`, bucket, sn, domain.Zone.String(), span)
}

func (r *Graph) Between(ctx context.Context, sn, bucket string, first, last time.Time) ([]domain.GraphPoint, error) {
	return r.points(ctx, `
		SELECT time_bucket(CAST(? AS text)::interval, "createdAt") AS time,
		       first("tempValue", "createdAt") AS temp, "probe"
		FROM "TempLogs"
		WHERE "mcuId" = ? AND "createdAt" >= ? AND "createdAt" < ?
		GROUP BY 1, 3
		ORDER BY 1 ASC, 3`, bucket, sn, first, last.AddDate(0, 0, 1))
}

func (r *Graph) counts(ctx context.Context, query string, day time.Time) ([]ports.DeviceCount, error) {
	var out []ports.DeviceCount
	err := r.db.gorm.WithContext(ctx).Raw(query, day, day.AddDate(0, 0, 1)).Scan(&out).Error
	return out, translate(err)
}

func (r *Graph) BusyWindows(ctx context.Context, day time.Time) ([]ports.DeviceCount, error) {
	return r.counts(ctx, `
		SELECT "mcuId" AS sn, COUNT(*) AS count
		FROM (
			SELECT "mcuId" FROM "TempLogs"
			WHERE "createdAt" >= ? AND "createdAt" < ? AND "mcuId" NOT LIKE 'TMS%'
			GROUP BY "mcuId", time_bucket(INTERVAL '5 minutes', "createdAt")
			HAVING COUNT(*) > 5
		) buckets
		GROUP BY "mcuId"`, day)
}

func (r *Graph) Alerts(ctx context.Context, day time.Time) ([]ports.DeviceCount, error) {
	return r.counts(ctx, `
		SELECT "mcuId" AS sn, COUNT(*) AS count
		FROM "TempLogs"
		WHERE "isAlert" = true AND "createdAt" >= ? AND "createdAt" < ?
		GROUP BY "mcuId"`, day)
}
