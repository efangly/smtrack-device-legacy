// Package services holds the business rules.
package services

import (
	"context"
	"time"

	"golang.org/x/sync/errgroup"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
)

// Cache key prefixes. They match the NestJS service so its operational notes
// stay true, but the values differ: clear them when switching either way.
const (
	deviceKeys  = "device_legacy*"
	templogKeys = "templog*"
)

func cached[T any](ctx context.Context, cache ports.Cache, key string, ttl time.Duration, load func() (T, error)) (T, error) {
	var value T
	if cache.Get(ctx, key, &value) {
		return value, nil
	}
	value, err := load()
	if err == nil {
		cache.Set(ctx, key, value, ttl)
	}
	return value, err
}

// assertVisible answers "not found" for a device outside the actor's scope.
func assertVisible(ctx context.Context, devices ports.DeviceRepository, sn string, actor domain.Actor) error {
	scope := actor.Scope()
	if scope.Kind == domain.ScopeAll {
		return nil
	}
	visible, err := devices.Visible(ctx, sn, scope)
	if err != nil {
		return err
	}
	if !visible {
		return domain.ErrDeviceNotFound
	}
	return nil
}

func ptr[T any](v T) *T { return &v }

// perDevice runs one query per device, several at a time: one after another,
// the round trips to the database add up over a page. The limit leaves part of
// the pool to other requests.
func perDevice(ctx context.Context, n int, do func(context.Context, int) error) error {
	g, ctx := errgroup.WithContext(ctx)
	g.SetLimit(8)
	for i := range n {
		g.Go(func() error { return do(ctx, i) })
	}
	return g.Wait()
}
