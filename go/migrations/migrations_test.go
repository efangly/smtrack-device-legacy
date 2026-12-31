package migrations

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Until cutover Prisma still owns the schema (the sync runs against it), so the
// two sets of files must not drift.
func TestEveryPrismaMigrationHasAnIdenticalTwin(t *testing.T) {
	dirs, err := filepath.Glob("../../prisma/migrations/*/migration.sql")
	require.NoError(t, err)
	if len(dirs) == 0 {
		t.Skip("prisma has been removed")
	}
	for _, file := range dirs {
		name := filepath.Base(filepath.Dir(file))
		want, err := os.ReadFile(file)
		require.NoError(t, err)
		got, err := FS.ReadFile(name + ".sql")
		require.NoError(t, err, "no goose file for %s", name)
		body := strings.TrimPrefix(string(got), "-- +goose Up\n")
		assert.Equal(t, strings.TrimSpace(string(want)), strings.TrimSpace(body), name)
	}
}
