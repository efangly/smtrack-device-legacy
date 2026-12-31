package cache

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Redis being down must read as a miss and let devices through.
func TestUnreachableRedisNeverFails(t *testing.T) {
	r, err := New("redis://127.0.0.1:1")
	require.NoError(t, err)
	defer r.Close()
	ctx, start := context.Background(), time.Now()

	var value string
	assert.False(t, r.Get(ctx, "k", &value))
	r.Set(ctx, "k", "v", time.Second)
	r.DeletePattern(ctx, "k*")
	assert.Zero(t, r.Count(ctx, "k", time.Second))
	assert.Error(t, r.Ping(ctx))
	assert.Less(t, time.Since(start), 5*time.Second)
}
