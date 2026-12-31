package services

import (
	"context"
	"strings"
	"time"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
)

const graphTTL = 30 * time.Minute

type GraphService struct {
	Devices ports.DeviceRepository
	Graph   ports.GraphRepository
	Cache   ports.Cache
}

// bucket is how coarse the points of a preset are. TMS devices send more often,
// so theirs are one step coarser.
func bucket(sn, filter string) string {
	tms := strings.HasPrefix(sn, "TMS")
	switch {
	case filter == "week" && tms:
		return "30 minutes"
	case filter == "week":
		return "15 minutes"
	case tms:
		return "1 hour"
	default:
		return "30 minutes"
	}
}

// Points takes a filter already validated: day, week, month or "from,to".
func (s *GraphService) Points(ctx context.Context, actor domain.Actor, sn, filter string) ([]domain.GraphPoint, error) {
	if err := assertVisible(ctx, s.Devices, sn, actor); err != nil {
		return nil, err
	}
	key := "device_legacy_graph:" + sn + ":" + filter
	return cached(ctx, s.Cache, key, graphTTL, func() ([]domain.GraphPoint, error) {
		switch filter {
		case "day":
			return s.Graph.Recent(ctx, sn)
		case "week":
			return s.Graph.Since(ctx, sn, bucket(sn, filter), "7 days")
		case "month":
			return s.Graph.Since(ctx, sn, bucket(sn, filter), "1 month")
		}
		from, to, _ := strings.Cut(filter, ",")
		first, ok1 := domain.ParseDate(from)
		last, ok2 := domain.ParseDate(to)
		if !ok1 || !ok2 {
			return nil, domain.Fail(domain.Invalid, "Invalid filter")
		}
		return s.Graph.Between(ctx, sn, bucket(sn, "range"), first, last)
	})
}

// Daily reports, per visible device, how often it flooded and how many alerts
// it raised on a day.
func (s *GraphService) Daily(ctx context.Context, actor domain.Actor, date string) ([]domain.DailyResult, error) {
	day, ok := domain.ParseDate(date)
	if !ok {
		return nil, domain.Fail(domain.Invalid, "date must be YYYY-MM-DD")
	}
	all, err := cached(ctx, s.Cache, "device_legacy_daily:"+date, graphTTL, func() ([]domain.DailyResult, error) {
		return s.daily(ctx, day)
	})
	if err != nil {
		return nil, err
	}
	scope := actor.Scope()
	if scope.Kind == domain.ScopeAll {
		return all, nil
	}
	sns, err := s.Devices.SerialNumbers(ctx, scope)
	if err != nil {
		return nil, err
	}
	visible := make(map[string]bool, len(sns))
	for _, sn := range sns {
		visible[sn] = true
	}
	out := []domain.DailyResult{}
	for _, row := range all {
		if visible[row.SN] {
			out = append(out, row)
		}
	}
	return out, nil
}

func (s *GraphService) daily(ctx context.Context, day time.Time) ([]domain.DailyResult, error) {
	busy, err := s.Graph.BusyWindows(ctx, day)
	if err != nil {
		return nil, err
	}
	alerts, err := s.Graph.Alerts(ctx, day)
	if err != nil {
		return nil, err
	}
	out := []domain.DailyResult{}
	index := map[string]int{}
	for _, b := range busy {
		index[b.SN] = len(out)
		out = append(out, domain.DailyResult{SN: b.SN, Freq: ptr(b.Count)})
	}
	for _, a := range alerts {
		if i, ok := index[a.SN]; ok {
			out[i].Notification = ptr(a.Count)
		} else {
			out = append(out, domain.DailyResult{SN: a.SN, Notification: ptr(a.Count)})
		}
	}
	return out, nil
}
