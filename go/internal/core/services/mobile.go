package services

import (
	"context"
	"fmt"
	"time"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
)

const (
	// MobileAlertLimit is the size of the "latest" page; older alerts are paged.
	MobileAlertLimit = 20
	// WardAlertLimit is how many alerts a device carries on the ward page; the
	// real total is its notification count.
	WardAlertLimit = 5
)

type MobileService struct {
	Devices ports.DeviceRepository
	Logs    ports.TempLogRepository
	Cache   ports.Cache
	Now     func() time.Time
}

type NotificationPage struct {
	Total         int64
	Notifications []domain.Notification
}

func (s *MobileService) since() *time.Time {
	from := domain.Stored(s.Now().Add(-24 * time.Hour))
	return &from
}

func (s *MobileService) target(ctx context.Context, actor domain.Actor, sn string) (ports.LogFilter, string, error) {
	scope := actor.Scope()
	filter := ports.LogFilter{Scope: scope, Alert: ptr(true)}
	if sn == "" {
		return filter, scope.Key(), nil
	}
	if err := assertVisible(ctx, s.Devices, sn, actor); err != nil {
		return filter, "", err
	}
	filter.SN = sn
	return filter, "sn:" + sn, nil
}

// Latest returns the alerts of the last 24 hours, of one device or of all visible ones.
func (s *MobileService) Latest(ctx context.Context, actor domain.Actor, sn string) ([]domain.Notification, error) {
	filter, target, err := s.target(ctx, actor, sn)
	if err != nil {
		return nil, err
	}
	filter.From = s.since()
	return cached(ctx, s.Cache, "mobile-templog:"+target, 30*time.Second, func() ([]domain.Notification, error) {
		return s.Logs.Notifications(ctx, filter, MobileAlertLimit, 0)
	})
}

func (s *MobileService) All(ctx context.Context, actor domain.Actor, sn string, page domain.Page) (NotificationPage, error) {
	filter, target, err := s.target(ctx, actor, sn)
	if err != nil {
		return NotificationPage{}, err
	}
	key := fmt.Sprintf("mobile-templog:all:%s:%d:%d", target, page.Number, page.Size)
	return cached(ctx, s.Cache, key, 30*time.Second, func() (NotificationPage, error) {
		list, err := s.Logs.Notifications(ctx, filter, page.Size, page.Offset())
		if err != nil {
			return NotificationPage{}, err
		}
		total, err := s.Logs.Count(ctx, filter)
		return NotificationPage{Total: total, Notifications: list}, err
	})
}

func (s *MobileService) Ward(ctx context.Context, actor domain.Actor, ward string) ([]domain.WardDevice, error) {
	scope := actor.Scope()
	key := "legacy-ward:" + scope.Key() + ":" + ward
	return cached(ctx, s.Cache, key, 10*time.Second, func() ([]domain.WardDevice, error) {
		devices, err := s.Devices.InWard(ctx, ward, scope)
		if err != nil {
			return nil, err
		}
		sns := make([]string, len(devices))
		for i, d := range devices {
			sns[i] = d.SN
		}
		recent := ports.LogFilter{Alert: ptr(true), From: s.since()}
		counts, err := s.Logs.CountByDevice(ctx, sns, recent)
		if err != nil {
			return nil, err
		}
		out := make([]domain.WardDevice, len(devices))
		err = perDevice(ctx, len(devices), func(ctx context.Context, i int) error {
			device, one := devices[i], recent
			one.SN = device.SN
			log, err := s.Logs.Find(ctx, one, WardAlertLimit, 0)
			out[i] = domain.WardDevice{Device: device, NotificationCount: counts[device.SN], Log: log}
			return err
		})
		return out, err
	})
}
