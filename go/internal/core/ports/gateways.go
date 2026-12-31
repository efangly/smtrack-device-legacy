package ports

import (
	"context"
	"io"
	"time"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
)

// Cache is optional for availability: a failure reads as a miss.
type Cache interface {
	Get(ctx context.Context, key string, dest any) bool
	Set(ctx context.Context, key string, value any, ttl time.Duration)
	// DeletePattern removes every key matching a glob.
	DeletePattern(ctx context.Context, pattern string)
	// Count increments a counter that expires after ttl and returns it, or 0
	// when the cache cannot be reached.
	Count(ctx context.Context, key string, ttl time.Duration) int64
	Ping(ctx context.Context) error
}

type AlertPublisher interface {
	Publish(ctx context.Context, alert domain.Alert) error
}

type Notifier interface {
	Notify(ctx context.Context, text string) error
}

type DeviceTokenSigner interface {
	SignDevice(identity domain.DeviceIdentity) (string, error)
}

type ObjectStore interface {
	Upload(ctx context.Context, key, contentType string, body io.Reader) error
	Open(ctx context.Context, key string) (io.ReadCloser, error)
	Exists(ctx context.Context, key string) bool
	List(ctx context.Context, prefix string) ([]domain.StoredObject, error)
	Delete(ctx context.Context, key string) error
	ReadMeta(ctx context.Context, key string) (domain.ArchiveMeta, error)
	WriteMeta(ctx context.Context, key string, meta domain.ArchiveMeta) error
}
