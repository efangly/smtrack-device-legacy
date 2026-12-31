package domain

import (
	"strconv"
	"strings"
)

const (
	// LogRowLimit caps the log rows of one response: a device can have hundreds
	// of thousands.
	LogRowLimit = 1000
	MaxPerPage  = 100
)

type Page struct{ Number, Size int }

func (p Page) Offset() int { return (p.Number - 1) * p.Size }

// ParsePage reads page and perpage the way parseInt does; anything that is not
// a positive number takes the default.
func ParsePage(page, perPage string, defaultSize int) Page {
	return Page{
		Number: positive(page, 1),
		Size:   min(positive(perPage, defaultSize), MaxPerPage),
	}
}

func positive(value string, fallback int) int {
	s := strings.TrimSpace(value)
	s = strings.TrimPrefix(s, "+")
	end := 0
	for end < len(s) && s[end] >= '0' && s[end] <= '9' {
		end++
	}
	n, err := strconv.Atoi(s[:end])
	// An absurdly large page would overflow the offset.
	if err != nil || n <= 0 {
		return fallback
	}
	return min(n, 1_000_000_000)
}
