package database

import (
	"context"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
)

type TempLogs struct{ db *DB }

func NewTempLogs(db *DB) *TempLogs { return &TempLogs{db} }

var _ ports.TempLogRepository = (*TempLogs)(nil)

// filtered qualifies every column with "TempLogs" so it survives a join.
func (r *TempLogs) filtered(ctx context.Context, f ports.LogFilter) *gorm.DB {
	db := r.db.gorm.WithContext(ctx)
	q := db.Model(&tempLogRow{})
	switch {
	case f.SN != "":
		q = q.Where(`"TempLogs"."mcuId" = ?`, f.SN)
	case f.Scope.Kind != domain.ScopeAll:
		q = q.Where(`"TempLogs"."mcuId" IN (?)`, scoped(db.Model(&deviceRow{}).Select("sn"), f.Scope))
	}
	if f.Ward != "" {
		q = q.Where(`"TempLogs"."mcuId" IN (?)`, db.Model(&deviceRow{}).Select("sn").Where(`"ward" = ?`, f.Ward))
	}
	if f.Alert != nil {
		q = q.Where(`"TempLogs"."isAlert" = ?`, *f.Alert)
	}
	if f.Door != nil {
		q = q.Where(`"TempLogs"."door" = ?`, *f.Door)
	}
	if f.Plugin != nil {
		q = q.Where(`"TempLogs"."plugin" = ?`, *f.Plugin)
	}
	if f.From != nil {
		q = q.Where(`"TempLogs"."createdAt" >= ?`, *f.From)
	}
	if f.Before != nil {
		q = q.Where(`"TempLogs"."createdAt" < ?`, *f.Before)
	}
	return q
}

func (r *TempLogs) Create(ctx context.Context, log domain.TempLog) error {
	row := tempLogRow(log)
	return translate(r.db.gorm.WithContext(ctx).Create(&row).Error)
}

func (r *TempLogs) Update(ctx context.Context, id string, e domain.LogEdit) (domain.TempLog, error) {
	set := map[string]any{}
	column(set, "id", e.ID)
	column(set, "mcuId", e.McuID)
	column(set, "tempValue", e.TempValue)
	column(set, "realValue", e.RealValue)
	column(set, "date", e.Date)
	column(set, "time", e.Time)
	column(set, "isAlert", e.IsAlert)
	column(set, "message", e.Message)
	column(set, "probe", e.Probe)
	column(set, "updatedAt", e.UpdatedAt)

	var rows []tempLogRow
	res := r.db.gorm.WithContext(ctx).Model(&rows).Clauses(clause.Returning{}).Where(`"id" = ?`, id).Updates(set)
	if res.Error != nil {
		return domain.TempLog{}, translate(res.Error)
	}
	if len(rows) == 0 {
		return domain.TempLog{}, domain.ErrNoRecord
	}
	return domain.TempLog(rows[0]), nil
}

func (r *TempLogs) Delete(ctx context.Context, id string) (domain.TempLog, error) {
	var rows []tempLogRow
	res := r.db.gorm.WithContext(ctx).Clauses(clause.Returning{}).Where(`"id" = ?`, id).Delete(&rows)
	if res.Error != nil {
		return domain.TempLog{}, translate(res.Error)
	}
	if len(rows) == 0 {
		return domain.TempLog{}, domain.ErrNoRecord
	}
	return domain.TempLog(rows[0]), nil
}

func (r *TempLogs) Find(ctx context.Context, f ports.LogFilter, limit, offset int) ([]domain.TempLog, error) {
	var rows []tempLogRow
	err := r.filtered(ctx, f).Order(`"TempLogs"."createdAt" DESC`).Limit(limit).Offset(offset).Find(&rows).Error
	if err != nil {
		return nil, translate(err)
	}
	return tempLogs(rows), nil
}

func (r *TempLogs) Notifications(ctx context.Context, f ports.LogFilter, limit, offset int) ([]domain.Notification, error) {
	out := []domain.Notification{}
	err := r.filtered(ctx, f).
		Select(`"TempLogs"."mcuId" AS mcu_id, "TempLogs"."message" AS message, "TempLogs"."probe" AS probe,
			"TempLogs"."createdAt" AS created_at, d."name" AS device_name, d."serial" AS serial,
			d."wardName" AS ward_name, d."hospitalName" AS hospital_name`).
		Joins(`JOIN "Devices" d ON d."sn" = "TempLogs"."mcuId"`).
		Order(`"TempLogs"."createdAt" DESC`).Limit(limit).Offset(offset).Scan(&out).Error
	return out, translate(err)
}

func (r *TempLogs) Count(ctx context.Context, f ports.LogFilter) (int64, error) {
	var count int64
	err := r.filtered(ctx, f).Count(&count).Error
	return count, translate(err)
}

func (r *TempLogs) CountByDevice(ctx context.Context, sns []string, f ports.LogFilter) (map[string]int, error) {
	out := map[string]int{}
	if len(sns) == 0 {
		return out, nil
	}
	f.Scope = domain.Scope{Kind: domain.ScopeAll}
	var rows []struct {
		SN    string `gorm:"column:sn"`
		Count int    `gorm:"column:count"`
	}
	err := r.filtered(ctx, f).Where(`"TempLogs"."mcuId" IN ?`, sns).
		Select(`"mcuId" AS sn, COUNT(*) AS count`).Group(`"mcuId"`).Scan(&rows).Error
	if err != nil {
		return nil, translate(err)
	}
	for _, row := range rows {
		out[row.SN] = row.Count
	}
	return out, nil
}
