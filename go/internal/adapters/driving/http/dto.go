package http

import (
	"time"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/services"
	"github.com/efangly/smtrack-legacy-backend/pkg/jsontime"
)

// The JSON shape of the API. The token appears only in deviceTokenDTO.

type deviceDTO struct {
	ID           string  `json:"id"`
	SN           string  `json:"sn"`
	Name         string  `json:"name"`
	Ward         string  `json:"ward"`
	WardName     *string `json:"wardName"`
	Hospital     string  `json:"hospital"`
	HospitalName *string `json:"hospitalName"`
	MaxTemp      float64 `json:"maxTemp"`
	MinTemp      float64 `json:"minTemp"`
	AdjTemp      float64 `json:"adjTemp"`
	Record       int     `json:"record"`
	Serial       *string `json:"serial"`
	Online       *bool   `json:"online"`
}

type savedDeviceDTO struct {
	deviceDTO
	Seq       int           `json:"seq"`
	CreatedAt jsontime.Time `json:"createdAt"`
	UpdatedAt jsontime.Time `json:"updatedAt"`
}

type deviceWithLogDTO struct {
	deviceDTO
	Log []logDTO `json:"log"`
}

type deviceTokenDTO struct {
	SN    string `json:"sn"`
	Token string `json:"token"`
}

type deviceNameDTO struct {
	ID           string  `json:"id"`
	SN           string  `json:"sn"`
	Seq          int     `json:"seq"`
	Name         string  `json:"name"`
	Ward         string  `json:"ward"`
	WardName     *string `json:"wardName"`
	Hospital     string  `json:"hospital"`
	HospitalName *string `json:"hospitalName"`
}

type devicePageDTO struct {
	Total   int64              `json:"total"`
	Devices []deviceWithLogDTO `json:"devices"`
}

type logDTO struct {
	ID        string        `json:"id"`
	McuID     string        `json:"mcuId"`
	Internet  bool          `json:"internet"`
	Door      bool          `json:"door"`
	Plugin    bool          `json:"plugin"`
	TempValue float64       `json:"tempValue"`
	RealValue float64       `json:"realValue"`
	Date      *string       `json:"date"`
	Time      *string       `json:"time"`
	IsAlert   bool          `json:"isAlert"`
	Message   *string       `json:"message"`
	Probe     *string       `json:"probe"`
	CreatedAt jsontime.Time `json:"createdAt"`
	UpdatedAt jsontime.Time `json:"updatedAt"`
}

func at(t domain.TempLog) logDTO {
	return logDTO{
		ID: t.ID, McuID: t.McuID, Internet: t.Internet, Door: t.Door, Plugin: t.Plugin,
		TempValue: t.TempValue, RealValue: t.RealValue, Date: t.Date, Time: t.Time, IsAlert: t.IsAlert,
		Message: t.Message, Probe: t.Probe,
		CreatedAt: jsontime.Time{Time: t.CreatedAt}, UpdatedAt: jsontime.Time{Time: t.UpdatedAt},
	}
}

// each maps a list and never yields null.
func each[A, B any](in []A, convert func(A) B) []B {
	out := make([]B, len(in))
	for i, v := range in {
		out[i] = convert(v)
	}
	return out
}

func device(d domain.Device) deviceDTO {
	return deviceDTO{
		ID: d.ID, SN: d.SN, Name: d.Name, Ward: d.Ward, WardName: d.WardName, Hospital: d.Hospital,
		HospitalName: d.HospitalName, MaxTemp: d.MaxTemp, MinTemp: d.MinTemp, AdjTemp: d.AdjTemp,
		Record: d.Record, Serial: d.Serial, Online: d.Online,
	}
}

func savedDevice(d domain.Device) savedDeviceDTO {
	return savedDeviceDTO{
		deviceDTO: device(d), Seq: d.Seq,
		CreatedAt: jsontime.Time{Time: d.CreatedAt}, UpdatedAt: jsontime.Time{Time: d.UpdatedAt},
	}
}

func deviceWithLog(d domain.DeviceWithLog) deviceWithLogDTO {
	return deviceWithLogDTO{deviceDTO: device(d.Device), Log: each(d.Log, at)}
}

func devicePage(p services.DevicePage) devicePageDTO {
	return devicePageDTO{Total: p.Total, Devices: each(p.Devices, deviceWithLog)}
}

func deviceName(d domain.Device) deviceNameDTO {
	return deviceNameDTO{
		ID: d.ID, SN: d.SN, Seq: d.Seq, Name: d.Name, Ward: d.Ward, WardName: d.WardName,
		Hospital: d.Hospital, HospitalName: d.HospitalName,
	}
}

// alertDTO is the web alert list.
type alertDTO struct {
	McuID     string        `json:"mcuId"`
	Message   *string       `json:"message"`
	CreatedAt jsontime.Time `json:"createdAt"`
	Device    struct {
		Serial *string `json:"serial"`
	} `json:"device"`
}

func alert(n domain.Notification) alertDTO {
	out := alertDTO{McuID: n.McuID, Message: n.Message, CreatedAt: jsontime.Time{Time: n.CreatedAt}}
	out.Device.Serial = n.Serial
	return out
}

type notificationDTO struct {
	McuID     string        `json:"mcuId"`
	Message   *string       `json:"message"`
	Probe     *string       `json:"probe"`
	CreatedAt jsontime.Time `json:"createdAt"`
	Device    struct {
		Name         string  `json:"name"`
		WardName     *string `json:"wardName"`
		HospitalName *string `json:"hospitalName"`
	} `json:"device"`
}

func notification(n domain.Notification) notificationDTO {
	out := notificationDTO{McuID: n.McuID, Message: n.Message, Probe: n.Probe, CreatedAt: jsontime.Time{Time: n.CreatedAt}}
	out.Device.Name, out.Device.WardName, out.Device.HospitalName = n.DeviceName, n.WardName, n.HospitalName
	return out
}

type wardDeviceDTO struct {
	ID                string   `json:"id"`
	SN                string   `json:"sn"`
	Name              string   `json:"name"`
	Ward              string   `json:"ward"`
	Hospital          string   `json:"hospital"`
	NotificationCount int      `json:"notificationCount"`
	Log               []logDTO `json:"log"`
}

func wardDevice(w domain.WardDevice) wardDeviceDTO {
	d := w.Device
	return wardDeviceDTO{
		ID: d.ID, SN: d.SN, Name: d.Name, Ward: d.Ward, Hospital: d.Hospital,
		NotificationCount: w.NotificationCount, Log: each(w.Log, at),
	}
}

type pointDTO struct {
	Time  jsontime.Time `json:"time"`
	Temp  *float64      `json:"temp"`
	Probe *string       `json:"probe"`
}

func point(p domain.GraphPoint) pointDTO {
	return pointDTO{Time: jsontime.Time{Time: p.Time}, Temp: p.Temp, Probe: p.Probe}
}

type dailyDTO struct {
	SN           string `json:"sn"`
	Freq         *int64 `json:"freq,omitempty"`
	Notification *int64 `json:"notification,omitempty"`
}

func daily(d domain.DailyResult) dailyDTO { return dailyDTO(d) }

type archiveMetaDTO struct {
	Month      domain.Month  `json:"month"`
	RowCount   int           `json:"rowCount"`
	SHA256     string        `json:"sha256"`
	ExportedAt jsontime.Time `json:"exportedAt"`
	Columns    []string      `json:"columns"`
}

type archivedMonthDTO struct {
	Month    domain.Month `json:"month"`
	Size     int64        `json:"sizeBytes"`
	Restored bool         `json:"restored"`
}

func archivedMonth(m domain.ArchivedMonth) archivedMonthDTO { return archivedMonthDTO(m) }

type restoreDTO struct {
	Month     domain.Month `json:"month"`
	RowCount  int          `json:"rowCount"`
	ObjectKey string       `json:"objectKey"`
}

func jsonAt(t time.Time) jsontime.Time { return jsontime.Time{Time: t} }
