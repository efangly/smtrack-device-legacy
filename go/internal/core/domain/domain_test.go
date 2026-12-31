package domain

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestScope(t *testing.T) {
	for name, c := range map[string]struct {
		actor Actor
		key   string
	}{
		"super":                {Actor{Role: "SUPER"}, "all"},
		"service":              {Actor{Role: "SERVICE"}, "service"},
		"tenant admin":         {Actor{Role: "ADMIN", TenantID: "H1"}, "hospital:H1"},
		"legacy admin":         {Actor{Role: "LEGACY_ADMIN", TenantID: "H2"}, "hospital:H2"},
		"admin without tenant": {Actor{Role: "ADMIN", DepartmentIDs: []string{"W1"}}, "wards:"},
		"user":                 {Actor{Role: "LEGACY_USER", TenantID: "H1", DepartmentIDs: []string{"W3", "W1"}}, "wards:W1,W3"},
		"unknown role":         {Actor{Role: "X", TenantID: "H1"}, "wards:"},
		"no role":              {Actor{}, "wards:"},
	} {
		assert.Equal(t, c.key, c.actor.Scope().Key(), name)
	}
	// An empty scope must see nothing, not everything.
	assert.Equal(t, ScopeWards, Scope{}.Kind)
}

func TestStored(t *testing.T) {
	at := time.Date(2026, 3, 31, 20, 30, 45, 999, time.UTC)
	assert.Equal(t, time.Date(2026, 4, 1, 3, 30, 45, 0, time.UTC), Stored(at))
}

func TestMonth(t *testing.T) {
	for _, bad := range []string{"", "2026-13", "2026-00", "2026-1", "x2026-01"} {
		_, err := ParseMonth(bad)
		assert.Error(t, err, bad)
	}
	month, err := ParseMonth("2026-12")
	require.NoError(t, err)
	from, to := month.Range()
	assert.Equal(t, time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC), from)
	assert.Equal(t, time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC), to)
	assert.Equal(t, "temp-logs/2026/12/temp-logs-2026-12.csv.gz", month.ObjectKey())
	assert.Equal(t, "temp-logs/2026/12/temp-logs-2026-12.meta.json", month.MetaKey())
	found, ok := MonthOfKey(month.ObjectKey())
	assert.True(t, ok)
	assert.Equal(t, month, found)
}

func TestMonthsFollowThaiTime(t *testing.T) {
	// 00:30 on 1 January in Thailand is still December in UTC.
	now := time.Date(2026, 12, 31, 17, 30, 0, 0, time.UTC)
	assert.Equal(t, Month("2027-01"), CurrentMonth(now))
	assert.Equal(t, Month("2026-12"), PreviousMonth(now))
}

func TestParsePage(t *testing.T) {
	for in, want := range map[[2]string]Page{
		{"", ""}:       {1, 10},
		{"3", "20"}:    {3, 20},
		{"abc", "-1"}:  {1, 10},
		{"0", "0"}:     {1, 10},
		{"2x", "5.9"}:  {2, 5},
		{"1,2", "999"}: {1, MaxPerPage},
	} {
		assert.Equal(t, want, ParsePage(in[0], in[1], 10), in)
	}
}

func TestParseDate(t *testing.T) {
	_, ok := ParseDate("2026-02-28")
	assert.True(t, ok)
	for _, bad := range []string{"2026-02-30", "2026-2-1", "today", ""} {
		_, ok := ParseDate(bad)
		assert.False(t, ok, bad)
	}
}
