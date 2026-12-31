package http

import (
	"regexp"
	"strconv"
	"strings"

	"github.com/gofiber/fiber/v3"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
)

var itoa = strconv.Itoa

var (
	graphFilter = regexp.MustCompile(`^(day|week|month|\d{4}-\d{2}-\d{2},\d{4}-\d{2}-\d{2})$`)
	dayPattern  = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
)

// realDates reports whether every part that looks like a date exists.
func realDates(value string) bool {
	for part := range strings.SplitSeq(value, ",") {
		if _, ok := domain.ParseDate(part); strings.Contains(part, "-") && !ok {
			return false
		}
	}
	return true
}

// graphQuery requires one value each of sn and filter.
func graphQuery(c fiber.Ctx) (sn, filter string, err error) {
	var messages []string
	sns, filters := queryValues(c, "sn"), queryValues(c, "filter")

	if len(sns) == 0 || (len(sns) == 1 && sns[0] == "") {
		messages = append(messages, "Invalid sn")
	}
	if len(sns) != 1 {
		messages = append(messages, "sn must be a string")
	} else {
		sn = sns[0]
	}

	single := len(filters) == 1
	if single {
		filter = filters[0]
	}
	if !single || !graphFilter.MatchString(filter) {
		messages = append(messages, `filter must be one of: day, week, month, or "YYYY-MM-DD,YYYY-MM-DD"`)
	}
	if !single || !realDates(filter) {
		messages = append(messages, "date does not exist")
	}
	if !single {
		messages = append(messages, "filter must be a string")
	}
	if messages != nil {
		return "", "", &domain.Error{Kind: domain.Invalid, Details: messages}
	}
	return sn, filter, nil
}

func dayParam(date string) error {
	var messages []string
	if !dayPattern.MatchString(date) {
		messages = append(messages, "date must be YYYY-MM-DD")
	}
	if !realDates(date) {
		messages = append(messages, "date does not exist")
	}
	if messages != nil {
		return &domain.Error{Kind: domain.Invalid, Details: messages}
	}
	return nil
}
