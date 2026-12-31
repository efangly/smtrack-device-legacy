package services

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
)

func TestDecodeStatus(t *testing.T) {
	internet, door, plugin, ok := DecodeStatus("AAAAA110")
	assert.True(t, ok)
	assert.Equal(t, []bool{true, false, true}, []bool{internet, door, plugin})
	for _, bad := range []string{"", "11", "AAAAAxyz", "1102"} {
		_, _, _, ok := DecodeStatus(bad)
		assert.False(t, ok, bad)
	}
}

func TestCSVRowCounterIgnoresNewlinesInQuotes(t *testing.T) {
	c := &CSVRowCounter{}
	// Split across writes, inside a quoted field.
	for _, part := range []string{"id,message\n1,\"a\nb ", "\"\"c\"\"\nd\"\n2,x\n"} {
		_, err := c.Write([]byte(part))
		require.NoError(t, err)
	}
	assert.Equal(t, 2, c.Rows())
}

// exported has a month recorded with 10 rows, of which the table now holds 9.
// Any other call panics, so the test fails if export goes further.
type exported struct{ ports.ArchiveRepository }

func (exported) ExportRecord(context.Context, time.Time) (*domain.ArchiveRecord, error) {
	return &domain.ArchiveRecord{RowCount: 10}, nil
}
func (exported) CountLogs(context.Context, time.Time, time.Time) (int, error) { return 9, nil }

func TestExportNeverOverwritesAFullerFile(t *testing.T) {
	_, err := (&ArchiveService{Archive: exported{}}).Export(context.Background(), "2026-01")
	var known *domain.Error
	require.ErrorAs(t, err, &known)
	assert.Equal(t, domain.Conflict, known.Kind)
}
