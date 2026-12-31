package database

import (
	"context"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
)

type Devices struct{ db *DB }

func NewDevices(db *DB) *Devices { return &Devices{db} }

var _ ports.DeviceRepository = (*Devices)(nil)

// scoped narrows a query on "Devices". An empty ward list matches nothing: it
// must never turn into no filter.
func scoped(q *gorm.DB, scope domain.Scope) *gorm.DB {
	switch scope.Kind {
	case domain.ScopeAll:
		return q
	case domain.ScopeAllButDevelopment:
		return q.Where(`"hospital" <> ?`, scope.ExcludedHospital())
	case domain.ScopeHospital:
		return q.Where(`"hospital" = ?`, scope.Hospital)
	default:
		if len(scope.Wards) == 0 {
			return q.Where("FALSE")
		}
		return q.Where(`"ward" IN ?`, scope.Wards)
	}
}

func (r *Devices) table(ctx context.Context) *gorm.DB {
	return r.db.gorm.WithContext(ctx).Model(&deviceRow{})
}

func (r *Devices) filtered(ctx context.Context, f ports.DeviceFilter) *gorm.DB {
	q := scoped(r.table(ctx), f.Scope)
	if f.AssignedOnly && f.Scope.Kind == domain.ScopeAll {
		q = q.Where(`"hospital" <> ?`, "0")
	}
	if f.Ward != "" {
		q = q.Where(`("ward" = ? OR "hospital" = ?)`, f.Ward, f.Ward)
	}
	if f.Search != "" {
		// Not escaped: % and _ act as wildcards, as they did with Prisma.
		like := "%" + f.Search + "%"
		q = q.Where(`("name" LIKE ? OR "sn" LIKE ? OR "wardName" LIKE ? OR "hospitalName" LIKE ?)`, like, like, like, like)
	}
	return q
}

func (r *Devices) find(q *gorm.DB) ([]domain.Device, error) {
	var rows []deviceRow
	if err := q.Find(&rows).Error; err != nil {
		return nil, translate(err)
	}
	return devices(rows), nil
}

func (r *Devices) FindBySN(ctx context.Context, sn string) (*domain.Device, error) {
	found, err := r.find(r.table(ctx).Where(`"sn" = ?`, sn).Limit(1))
	if err != nil || len(found) == 0 {
		return nil, err
	}
	return &found[0], nil
}

func (r *Devices) Visible(ctx context.Context, sn string, scope domain.Scope) (bool, error) {
	var count int64
	err := scoped(r.table(ctx), scope).Where(`"sn" = ?`, sn).Count(&count).Error
	return count > 0, translate(err)
}

func (r *Devices) MaxSeq(ctx context.Context) (int, error) {
	var seq int
	err := r.table(ctx).Select(`COALESCE(MAX("seq"), 0)`).Scan(&seq).Error
	return seq, translate(err)
}

func (r *Devices) Create(ctx context.Context, device domain.Device) error {
	row := deviceRow(device)
	return translate(r.db.gorm.WithContext(ctx).Create(&row).Error)
}

func (r *Devices) Update(ctx context.Context, sn string, p domain.DeviceInput) (domain.Device, error) {
	set := map[string]any{}
	column(set, "ward", p.Ward)
	column(set, "wardName", p.WardName)
	column(set, "hospital", p.Hospital)
	column(set, "hospitalName", p.HospitalName)
	column(set, "name", p.Name)
	column(set, "maxTemp", p.MaxTemp)
	column(set, "minTemp", p.MinTemp)
	column(set, "adjTemp", p.AdjTemp)
	column(set, "record", p.Record)
	column(set, "serial", p.Serial)
	column(set, "online", p.Online)
	column(set, "updatedAt", p.UpdatedAt)

	var rows []deviceRow
	res := r.db.gorm.WithContext(ctx).Model(&rows).Clauses(clause.Returning{}).Where(`"sn" = ?`, sn).Updates(set)
	if res.Error != nil {
		return domain.Device{}, translate(res.Error)
	}
	if len(rows) == 0 {
		return domain.Device{}, domain.ErrNoRecord
	}
	return domain.Device(rows[0]), nil
}

func (r *Devices) Delete(ctx context.Context, sn string) error {
	res := r.db.gorm.WithContext(ctx).Where(`"sn" = ?`, sn).Delete(&deviceRow{})
	if res.Error != nil {
		return translate(res.Error)
	}
	if res.RowsAffected == 0 {
		return domain.ErrNoRecord
	}
	return nil
}

func (r *Devices) List(ctx context.Context, f ports.DeviceFilter, page domain.Page) ([]domain.Device, int64, error) {
	var total int64
	if err := r.filtered(ctx, f).Count(&total).Error; err != nil {
		return nil, 0, translate(err)
	}
	list, err := r.find(r.filtered(ctx, f).Order(`"seq"`).Offset(page.Offset()).Limit(page.Size))
	return list, total, err
}

func (r *Devices) All(ctx context.Context, f ports.DeviceFilter) ([]domain.Device, error) {
	return r.find(r.filtered(ctx, f).Order(`"seq"`))
}

func (r *Devices) InWard(ctx context.Context, ward string, scope domain.Scope) ([]domain.Device, error) {
	return r.find(scoped(r.table(ctx), scope).Where(`"ward" = ?`, ward).Order(`"seq"`))
}

func (r *Devices) SerialNumbers(ctx context.Context, scope domain.Scope) ([]string, error) {
	sns := []string{}
	err := scoped(r.table(ctx), scope).Pluck("sn", &sns).Error
	return sns, translate(err)
}
