package services

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
)

// A device sending more than rateLimit requests in one window is refused, so a
// broken firmware cannot flood the database. TMS devices are exempt.
const (
	rateLimit  = 50
	rateWindow = 5 * time.Minute
)

type TempLogService struct {
	Devices ports.DeviceRepository
	Logs    ports.TempLogRepository
	Cache   ports.Cache
	// Alerts is nil when push is switched off.
	Alerts   ports.AlertPublisher
	Notifier ports.Notifier
	Now      func() time.Time
	NewID    func() string

	background sync.WaitGroup
}

// Wait blocks until the pushes and notices started by requests have finished.
func (s *TempLogService) Wait() { s.background.Wait() }

func (s *TempLogService) async(run func(context.Context)) {
	s.background.Add(1)
	go func() {
		defer s.background.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		run(ctx)
	}()
}

// DecodeStatus reads the last three characters of a device status:
// internet ('1' is online), door ('0' is open) and plug ('0' is plugged in).
func DecodeStatus(status string) (internet, door, plugin, ok bool) {
	if len(status) < 3 {
		return false, false, false, false
	}
	bits := status[len(status)-3:]
	if strings.Trim(bits, "01") != "" {
		return false, false, false, false
	}
	return bits[0] == '1', bits[1] == '0', bits[2] == '0', true
}

func (s *TempLogService) Create(ctx context.Context, report domain.LogReport, device domain.DeviceIdentity, alert bool) (domain.TempLog, error) {
	if device.SN == "" {
		return domain.TempLog{}, fmt.Errorf("device token has no sn")
	}
	if err := s.limit(ctx, device); err != nil {
		return domain.TempLog{}, err
	}
	// A broken status is refused: reading it as "all normal" would hide faults.
	internet, door, plugin, ok := DecodeStatus(report.Status)
	if !ok {
		return domain.TempLog{}, domain.Fail(domain.Invalid, device.SN+" Invalid status format")
	}
	if report.TempValue.Null() || report.RealValue.Null() {
		return domain.TempLog{}, domain.ErrNullColumn
	}
	now := domain.Stored(s.Now())
	log := domain.TempLog{
		ID:        s.NewID(),
		McuID:     strings.TrimSpace(device.SN),
		Internet:  internet,
		Door:      door,
		Plugin:    plugin,
		TempValue: report.TempValue.Or(0),
		RealValue: report.RealValue.Or(0),
		Date:      report.Date,
		Time:      report.Time,
		IsAlert:   alert,
		Message:   report.Message,
		Probe:     ptr(report.McuID),
		CreatedAt: now,
		UpdatedAt: now,
	}
	if err := s.Logs.Create(ctx, log); err != nil {
		return domain.TempLog{}, err
	}
	// The device does not wait for the broker.
	if alert && s.Alerts != nil {
		s.async(func(ctx context.Context) { s.push(ctx, log) })
	}
	s.Cache.DeletePattern(ctx, templogKeys)
	return log, nil
}

// push is best effort: the log is stored, so the device must get success.
func (s *TempLogService) push(ctx context.Context, log domain.TempLog) {
	// Where the device is installed comes from the database: its token does not
	// change when it is moved.
	device, err := s.Devices.FindBySN(ctx, log.McuID)
	if err != nil || device == nil {
		if err != nil {
			slog.Error("alert push failed", "sn", log.McuID, "error", err)
		}
		return
	}
	alert := domain.Alert{
		ID: log.ID, SN: log.McuID, Name: device.Name, Hospital: device.Hospital, Ward: device.Ward,
	}
	if log.Message != nil {
		alert.Message = *log.Message
	}
	if log.Probe != nil {
		alert.Probe = *log.Probe
	}
	if err := s.Alerts.Publish(ctx, alert); err != nil {
		slog.Error("alert push failed", "sn", log.McuID, "error", err)
	}
}

func (s *TempLogService) limit(ctx context.Context, device domain.DeviceIdentity) error {
	now := s.Now().UTC()
	window := now.Truncate(rateWindow)
	key := fmt.Sprintf("ratelimit:%s:%d%d%d%d%d", device.SN,
		window.Year(), window.Month(), window.Day(), window.Hour(), window.Minute())
	count := s.Cache.Count(ctx, key, rateWindow)
	if count <= rateLimit || strings.HasPrefix(device.SN, "TMS") {
		return nil
	}
	// Tell Slack once, at the moment the line is crossed.
	if count == rateLimit+1 && s.Notifier != nil {
		text := fmt.Sprintf("%s: Too many requests\nHospitalID: %s", device.SN, device.Hospital)
		s.async(func(ctx context.Context) {
			if err := s.Notifier.Notify(ctx, text); err != nil {
				slog.Warn("slack notify failed", "error", err)
			}
		})
	}
	return domain.Fail(domain.TooMany, device.SN+": Too many requests")
}

func (s *TempLogService) Alerted(ctx context.Context, actor domain.Actor, page domain.Page) ([]domain.Notification, error) {
	scope := actor.Scope()
	key := fmt.Sprintf("templog:list:%s:%d:%d", scope.Key(), page.Number, page.Size)
	return cached(ctx, s.Cache, key, 30*time.Second, func() ([]domain.Notification, error) {
		return s.Logs.Notifications(ctx, ports.LogFilter{Scope: scope, Alert: ptr(true)}, page.Size, page.Offset())
	})
}

// History returns the alerts of one day, or of the last 24 hours when day is empty.
func (s *TempLogService) History(ctx context.Context, actor domain.Actor, day string) ([]domain.Notification, error) {
	scope := actor.Scope()
	filter := ports.LogFilter{Scope: scope, Alert: ptr(true)}
	label := day
	if day != "" {
		from, ok := domain.ParseDate(day)
		if !ok {
			return nil, domain.Fail(domain.Invalid, "filter must be YYYY-MM-DD")
		}
		to := from.AddDate(0, 0, 1)
		filter.From, filter.Before = &from, &to
	} else {
		from := domain.Stored(s.Now().Add(-24 * time.Hour))
		filter.From = &from
		label = "recent"
	}
	key := "templog-history:" + scope.Key() + ":" + label
	return cached(ctx, s.Cache, key, 30*time.Second, func() ([]domain.Notification, error) {
		return s.Logs.Notifications(ctx, filter, domain.LogRowLimit, 0)
	})
}

func (s *TempLogService) Dashboard(ctx context.Context, actor domain.Actor, ward string) (domain.DashboardCount, error) {
	base := ports.LogFilter{Scope: actor.Scope(), Ward: ward}
	temp, door, plug := base, base, base
	temp.Alert, door.Door, plug.Plugin = ptr(true), ptr(true), ptr(true)

	var out domain.DashboardCount
	var err error
	if out.Temp, err = s.Logs.Count(ctx, temp); err != nil {
		return out, err
	}
	if out.Door, err = s.Logs.Count(ctx, door); err != nil {
		return out, err
	}
	out.Plug, err = s.Logs.Count(ctx, plug)
	return out, err
}

func (s *TempLogService) OfDevice(ctx context.Context, sn string, actor domain.Actor) ([]domain.TempLog, error) {
	if err := assertVisible(ctx, s.Devices, sn, actor); err != nil {
		return nil, err
	}
	return cached(ctx, s.Cache, "templog:"+sn, 30*time.Second, func() ([]domain.TempLog, error) {
		return s.Logs.Find(ctx, ports.LogFilter{SN: sn}, domain.LogRowLimit, 0)
	})
}

func (s *TempLogService) Update(ctx context.Context, id string, edit domain.LogEdit) (domain.TempLog, error) {
	if edit.ID.Null() || edit.McuID.Null() || edit.TempValue.Null() || edit.RealValue.Null() || edit.IsAlert.Null() {
		return domain.TempLog{}, domain.ErrNullColumn
	}
	edit.UpdatedAt = domain.Of(domain.Stored(s.Now()))
	log, err := s.Logs.Update(ctx, id, edit)
	if err != nil {
		return domain.TempLog{}, err
	}
	s.Cache.DeletePattern(ctx, templogKeys)
	return log, nil
}

func (s *TempLogService) Delete(ctx context.Context, id string) (domain.TempLog, error) {
	log, err := s.Logs.Delete(ctx, id)
	if err != nil {
		return domain.TempLog{}, err
	}
	s.Cache.DeletePattern(ctx, templogKeys)
	return log, nil
}
