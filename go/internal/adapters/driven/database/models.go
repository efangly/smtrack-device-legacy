package database

import (
	"time"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
)

// The rows mirror the domain types field for field, so they convert directly.
// No "default" tags: GORM would then skip false and 0. No automatic timestamps:
// the services stamp Thai time themselves.

type deviceRow struct {
	ID           string    `gorm:"column:id;primaryKey"`
	Ward         string    `gorm:"column:ward"`
	WardName     *string   `gorm:"column:wardName"`
	Hospital     string    `gorm:"column:hospital"`
	HospitalName *string   `gorm:"column:hospitalName"`
	SN           string    `gorm:"column:sn"`
	Seq          int       `gorm:"column:seq"`
	Name         string    `gorm:"column:name"`
	MaxTemp      float64   `gorm:"column:maxTemp"`
	MinTemp      float64   `gorm:"column:minTemp"`
	AdjTemp      float64   `gorm:"column:adjTemp"`
	Record       int       `gorm:"column:record"`
	Token        string    `gorm:"column:token"`
	Serial       *string   `gorm:"column:serial"`
	Online       *bool     `gorm:"column:online"`
	CreatedAt    time.Time `gorm:"column:createdAt;autoCreateTime:false"`
	UpdatedAt    time.Time `gorm:"column:updatedAt;autoUpdateTime:false"`
}

func (deviceRow) TableName() string { return "Devices" }

type tempLogRow struct {
	ID        string    `gorm:"column:id;primaryKey"`
	McuID     string    `gorm:"column:mcuId"`
	Internet  bool      `gorm:"column:internet"`
	Door      bool      `gorm:"column:door"`
	Plugin    bool      `gorm:"column:plugin"`
	TempValue float64   `gorm:"column:tempValue"`
	RealValue float64   `gorm:"column:realValue"`
	Date      *string   `gorm:"column:date"`
	Time      *string   `gorm:"column:time"`
	IsAlert   bool      `gorm:"column:isAlert"`
	Message   *string   `gorm:"column:message"`
	Probe     *string   `gorm:"column:probe"`
	CreatedAt time.Time `gorm:"column:createdAt;autoCreateTime:false"`
	UpdatedAt time.Time `gorm:"column:updatedAt;autoUpdateTime:false"`
}

func (tempLogRow) TableName() string { return "TempLogs" }

func devices(rows []deviceRow) []domain.Device {
	out := make([]domain.Device, len(rows))
	for i, r := range rows {
		out[i] = domain.Device(r)
	}
	return out
}

func tempLogs(rows []tempLogRow) []domain.TempLog {
	out := make([]domain.TempLog, len(rows))
	for i, r := range rows {
		out[i] = domain.TempLog(r)
	}
	return out
}

// column adds a patched field to an update; nil stores NULL.
func column[T any](set map[string]any, name string, field domain.Field[T]) {
	if !field.Set {
		return
	}
	if field.Value == nil {
		set[name] = nil
		return
	}
	set[name] = *field.Value
}
