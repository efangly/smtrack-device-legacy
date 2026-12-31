package services

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
)

type DeviceService struct {
	Devices ports.DeviceRepository
	Logs    ports.TempLogRepository
	Cache   ports.Cache
	Signer  ports.DeviceTokenSigner
	Now     func() time.Time
	NewID   func() string
}

type DevicePage struct {
	Total   int64
	Devices []domain.DeviceWithLog
}

func (s *DeviceService) Create(ctx context.Context, in domain.DeviceInput) (domain.Device, error) {
	sn := in.SN.Or("")
	existing, err := s.Devices.FindBySN(ctx, sn)
	if err != nil {
		return domain.Device{}, err
	}
	if existing != nil {
		return domain.Device{}, domain.Fail(domain.Invalid, "Device already exists")
	}
	last, err := s.Devices.MaxSeq(ctx)
	if err != nil {
		return domain.Device{}, err
	}
	token, err := s.Signer.SignDevice(domain.DeviceIdentity{SN: sn, Ward: in.Ward.Or(""), Hospital: in.Hospital.Or("")})
	if err != nil {
		return domain.Device{}, fmt.Errorf("sign device token: %w", err)
	}
	if in.Name.Value == nil || in.ID.Null() || in.MaxTemp.Null() || in.MinTemp.Null() || in.AdjTemp.Null() || in.Record.Null() {
		return domain.Device{}, domain.ErrNullColumn
	}
	now := domain.Stored(s.Now())
	device := domain.Device{
		ID:           in.ID.Or(s.NewID()),
		Ward:         in.Ward.Or(""),
		WardName:     in.WardName.Value,
		Hospital:     in.Hospital.Or(""),
		HospitalName: in.HospitalName.Value,
		SN:           sn,
		Seq:          last + 1,
		Name:         *in.Name.Value,
		MaxTemp:      in.MaxTemp.Or(0),
		MinTemp:      in.MinTemp.Or(0),
		AdjTemp:      in.AdjTemp.Or(0),
		Record:       in.Record.Or(0),
		Token:        token,
		Serial:       ptr(sn),
		Online:       in.Online.Value,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	if err := s.Devices.Create(ctx, device); err != nil {
		return domain.Device{}, err
	}
	s.Cache.DeletePattern(ctx, deviceKeys)
	return device, nil
}

// Token is the only way to read the secret a device sends logs with.
func (s *DeviceService) Token(ctx context.Context, sn string, actor domain.Actor) (domain.Device, error) {
	if err := assertVisible(ctx, s.Devices, sn, actor); err != nil {
		return domain.Device{}, err
	}
	device, err := s.Devices.FindBySN(ctx, sn)
	if err != nil {
		return domain.Device{}, err
	}
	if device == nil {
		return domain.Device{}, domain.ErrDeviceNotFound
	}
	return *device, nil
}

func (s *DeviceService) List(ctx context.Context, actor domain.Actor, search, ward string, page domain.Page) (DevicePage, error) {
	scope := actor.Scope()
	key := fmt.Sprintf("device_legacy:list:%s:%s:%d:%d", scope.Key(), ward, page.Number, page.Size)
	var result DevicePage
	if search == "" && s.Cache.Get(ctx, key, &result) {
		return result, nil
	}
	filter := ports.DeviceFilter{Scope: scope, AssignedOnly: true, Ward: ward, Search: search}
	devices, total, err := s.Devices.List(ctx, filter, page)
	if err != nil {
		return DevicePage{}, err
	}
	result = DevicePage{Total: total, Devices: make([]domain.DeviceWithLog, len(devices))}
	err = perDevice(ctx, len(devices), func(ctx context.Context, i int) error {
		device := devices[i]
		log, err := s.Logs.Find(ctx, ports.LogFilter{SN: device.SN, Alert: ptr(false)}, 1, 0)
		device.Token = ""
		result.Devices[i] = domain.DeviceWithLog{Device: device, Log: log}
		return err
	})
	if err != nil {
		return DevicePage{}, err
	}
	if len(devices) > 0 && search == "" {
		s.Cache.Set(ctx, key, result, 10*time.Second)
	}
	return result, nil
}

func (s *DeviceService) Get(ctx context.Context, sn string, actor domain.Actor) (domain.DeviceWithLog, error) {
	if err := assertVisible(ctx, s.Devices, sn, actor); err != nil {
		return domain.DeviceWithLog{}, err
	}
	return cached(ctx, s.Cache, "device_legacy:one:"+sn, 15*time.Second, func() (domain.DeviceWithLog, error) {
		device, err := s.Devices.FindBySN(ctx, sn)
		if err != nil {
			return domain.DeviceWithLog{}, err
		}
		if device == nil {
			return domain.DeviceWithLog{}, domain.ErrDeviceNotFound
		}
		device.Token = ""
		log, err := s.Logs.Find(ctx, ports.LogFilter{SN: sn, Alert: ptr(false)}, domain.LogRowLimit, 0)
		return domain.DeviceWithLog{Device: *device, Log: log}, err
	})
}

func (s *DeviceService) Names(ctx context.Context, actor domain.Actor) ([]domain.Device, error) {
	scope := actor.Scope()
	key := "device_legacy:names:" + scope.Key()
	var result []domain.Device
	if s.Cache.Get(ctx, key, &result) {
		return result, nil
	}
	result, err := s.Devices.All(ctx, ports.DeviceFilter{Scope: scope, AssignedOnly: true})
	if err != nil {
		return nil, err
	}
	for i := range result {
		result[i].Token = ""
	}
	if len(result) > 0 {
		s.Cache.Set(ctx, key, result, 10*time.Second)
	}
	return result, nil
}

func (s *DeviceService) Update(ctx context.Context, sn string, patch domain.DeviceInput) (domain.Device, error) {
	if patch.Ward.Null() || patch.Hospital.Null() || patch.Name.Null() || patch.MaxTemp.Null() ||
		patch.MinTemp.Null() || patch.AdjTemp.Null() || patch.Record.Null() {
		return domain.Device{}, domain.ErrNullColumn
	}
	patch.UpdatedAt = domain.Of(domain.Stored(s.Now()))
	device, err := s.Devices.Update(ctx, sn, patch)
	if err != nil {
		return domain.Device{}, err
	}
	s.Cache.DeletePattern(ctx, deviceKeys)
	return device, nil
}

// SetOnline records a connect or disconnect reported by the broker.
func (s *DeviceService) SetOnline(ctx context.Context, sn, status string) error {
	if sn == "" {
		return domain.ErrNoRecord
	}
	slog.Info("device status", "sn", sn, "status", status)
	_, err := s.Update(ctx, sn, domain.DeviceInput{Online: domain.Of(status == "client.connected")})
	return err
}

func (s *DeviceService) Delete(ctx context.Context, sn string) error {
	if err := s.Devices.Delete(ctx, sn); err != nil {
		return err
	}
	s.Cache.DeletePattern(ctx, deviceKeys)
	return nil
}
