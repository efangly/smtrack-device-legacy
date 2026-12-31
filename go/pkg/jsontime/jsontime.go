// Package jsontime writes times the way JavaScript's toISOString does.
package jsontime

import "time"

const layout = "2006-01-02T15:04:05.000Z"

type Time struct{ time.Time }

func (t Time) MarshalJSON() ([]byte, error) {
	return []byte(`"` + t.UTC().Format(layout) + `"`), nil
}

func (t *Time) UnmarshalJSON(raw []byte) error { return t.Time.UnmarshalJSON(raw) }
