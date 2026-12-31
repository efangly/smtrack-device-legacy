package domain

import (
	"regexp"
	"time"
)

// Zone is the zone the stored times are written in. It is part of the data
// contract, not configuration: "createdAt" is a timestamp without time zone
// holding Thai wall-clock time, labelled as UTC everywhere in this service.
var Zone = time.FixedZone("Asia/Bangkok", 7*60*60)

// Stored converts an instant to the form the time columns hold: Thai wall clock
// labelled UTC, without fractions of a second.
func Stored(t time.Time) time.Time {
	w := t.In(Zone)
	return time.Date(w.Year(), w.Month(), w.Day(), w.Hour(), w.Minute(), w.Second(), 0, time.UTC)
}

var datePattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// ParseDate reads a YYYY-MM-DD that exists in the calendar.
func ParseDate(value string) (time.Time, bool) {
	if !datePattern.MatchString(value) {
		return time.Time{}, false
	}
	t, err := time.Parse(time.DateOnly, value)
	return t, err == nil
}
