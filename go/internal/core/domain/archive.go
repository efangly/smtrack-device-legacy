package domain

import (
	"fmt"
	"regexp"
	"time"
)

// Month is a calendar month as "YYYY-MM".
type Month string

var monthPattern = regexp.MustCompile(`^\d{4}-(0[1-9]|1[0-2])$`)

func ParseMonth(value string) (Month, error) {
	if !monthPattern.MatchString(value) {
		return "", Fail(Invalid, fmt.Sprintf(`รูปแบบเดือนไม่ถูกต้อง: "%s" (ต้องเป็น YYYY-MM)`, value))
	}
	return Month(value), nil
}

// Range is [from, to) in the form the time columns hold.
func (m Month) Range() (from, to time.Time) {
	from, _ = time.Parse("2006-01", string(m))
	return from, from.AddDate(0, 1, 0)
}

func MonthOf(t time.Time) Month { return Month(t.Format("2006-01")) }

// CurrentMonth is the month it is in Thailand.
func CurrentMonth(now time.Time) Month { return MonthOf(Stored(now)) }

func PreviousMonth(now time.Time) Month {
	from, _ := CurrentMonth(now).Range()
	return MonthOf(from.AddDate(0, -1, 0))
}

const ArchivePrefix = "temp-logs/"

var archiveKeyPattern = regexp.MustCompile(`temp-logs-(\d{4}-\d{2})\.csv\.gz$`)

// ObjectKey is where the month's rows are stored.
func (m Month) ObjectKey() string {
	s := string(m)
	return fmt.Sprintf("temp-logs/%s/%s/temp-logs-%s.csv.gz", s[:4], s[5:], s)
}

func (m Month) MetaKey() string {
	key := m.ObjectKey()
	return key[:len(key)-len(".csv.gz")] + ".meta.json"
}

func MonthOfKey(key string) (Month, bool) {
	found := archiveKeyPattern.FindStringSubmatch(key)
	if found == nil {
		return "", false
	}
	return Month(found[1]), true
}

// LogColumns is the column order of an archive file. Only ever append: a file
// without a column list in its meta is restored in this order.
var LogColumns = []string{
	"id", "mcuId", "internet", "door", "plugin", "tempValue", "realValue",
	"date", "time", "isAlert", "message", "probe", "createdAt", "updatedAt",
}

type ArchiveMeta struct {
	Month    Month
	RowCount int
	// SHA256 is of the CSV before compression.
	SHA256     string
	ExportedAt time.Time
	Columns    []string
}

type ArchiveRecord struct {
	Month     time.Time
	RowCount  int
	ObjectKey string
	SHA256    string
}

type StoredObject struct {
	Key  string
	Size int64
}

type ArchivedMonth struct {
	Month    Month
	Size     int64
	Restored bool
}

type RestoreResult struct {
	Month     Month
	RowCount  int
	ObjectKey string
}
