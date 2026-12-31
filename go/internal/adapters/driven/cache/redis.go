// Package cache is the Redis adapter. Redis is only a cache: every failure is
// logged and reads as a miss, so an outage never fails a request.
package cache

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
)

type Redis struct{ client *redis.Client }

var _ ports.Cache = (*Redis)(nil)

func New(url string) (*Redis, error) {
	opts, err := redis.ParseURL(url)
	if err != nil {
		return nil, fmt.Errorf("REDIS_URL: %w", err)
	}
	// Commands must fail fast so a dead Redis does not slow requests.
	opts.DialTimeout = time.Second
	opts.ReadTimeout = time.Second
	opts.WriteTimeout = time.Second
	opts.MaxRetries = 1
	return &Redis{redis.NewClient(opts)}, nil
}

func (r *Redis) Close() error { return r.client.Close() }

func (r *Redis) Ping(ctx context.Context) error { return r.client.Ping(ctx).Err() }

func (r *Redis) Get(ctx context.Context, key string, dest any) bool {
	raw, err := r.client.Get(ctx, key).Bytes()
	if err == redis.Nil {
		return false
	}
	if err == nil {
		err = json.Unmarshal(raw, dest)
	}
	if err != nil {
		slog.Warn("redis get failed", "key", key, "error", err)
		return false
	}
	return true
}

func (r *Redis) Set(ctx context.Context, key string, value any, ttl time.Duration) {
	raw, err := json.Marshal(value)
	if err == nil {
		err = r.client.Set(ctx, key, raw, ttl).Err()
	}
	if err != nil {
		slog.Warn("redis set failed", "key", key, "error", err)
	}
}

// DeletePattern walks with SCAN: KEYS would block a Redis other services share.
func (r *Redis) DeletePattern(ctx context.Context, pattern string) {
	var cursor uint64
	for {
		keys, next, err := r.client.Scan(ctx, cursor, pattern, 100).Result()
		if err == nil && len(keys) > 0 {
			err = r.client.Del(ctx, keys...).Err()
		}
		if err != nil {
			slog.Warn("redis delete failed", "pattern", pattern, "error", err)
			return
		}
		if cursor = next; cursor == 0 {
			return
		}
	}
}

func (r *Redis) Count(ctx context.Context, key string, ttl time.Duration) int64 {
	count, err := r.client.Incr(ctx, key).Result()
	if err == nil && count == 1 {
		err = r.client.Expire(ctx, key, ttl).Err()
	}
	if err != nil {
		slog.Warn("redis count failed", "key", key, "error", err)
		return 0
	}
	return count
}
