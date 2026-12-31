package main

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

func TestNextExport(t *testing.T) {
	for from, want := range map[string]string{
		"2026-12-31T23:00:00+07:00": "2027-01-01T03:00:00+07:00",
		"2027-01-01T02:59:59+07:00": "2027-01-01T03:00:00+07:00",
		"2027-01-01T03:00:00+07:00": "2027-02-01T03:00:00+07:00",
		// Still the old month in UTC, already the new one in Thailand.
		"2026-05-31T19:30:00Z": "2026-06-01T03:00:00+07:00",
	} {
		at, err := time.Parse(time.RFC3339, from)
		assert.NoError(t, err)
		assert.Equal(t, want, nextExport(at).Format(time.RFC3339), from)
	}
}
