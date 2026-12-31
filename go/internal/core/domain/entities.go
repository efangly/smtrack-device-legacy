// Package domain holds the business types. No struct tags: table shape lives in
// the database adapter and JSON shape in the HTTP adapter.
package domain

import "time"

type Device struct {
	ID           string
	Ward         string
	WardName     *string
	Hospital     string
	HospitalName *string
	SN           string
	Seq          int
	Name         string
	MaxTemp      float64
	MinTemp      float64
	AdjTemp      float64
	Record       int
	Token        string
	Serial       *string
	Online       *bool
	CreatedAt    time.Time
	UpdatedAt    time.Time
}

type TempLog struct {
	ID        string
	McuID     string
	Internet  bool
	Door      bool
	Plugin    bool
	TempValue float64
	RealValue float64
	Date      *string
	Time      *string
	IsAlert   bool
	Message   *string
	Probe     *string
	CreatedAt time.Time
	UpdatedAt time.Time
}

// Notification is an alert log with the few device fields lists show.
type Notification struct {
	McuID        string
	Message      *string
	Probe        *string
	CreatedAt    time.Time
	DeviceName   string
	Serial       *string
	WardName     *string
	HospitalName *string
}

type DeviceWithLog struct {
	Device Device
	Log    []TempLog
}

type WardDevice struct {
	Device            Device
	NotificationCount int
	Log               []TempLog
}

type GraphPoint struct {
	Time  time.Time
	Temp  *float64
	Probe *string
}

type DailyResult struct {
	SN           string
	Freq         *int64
	Notification *int64
}

type DashboardCount struct {
	Temp, Door, Plug int64
}

// Alert is what the push service needs to tell a tenant about an alert log.
type Alert struct {
	ID       string
	SN       string
	Message  string
	Probe    string
	Name     string
	Hospital string
	Ward     string
}
