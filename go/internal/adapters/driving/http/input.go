package http

import (
	"encoding/json"
	"errors"
	"mime"
	"net/url"
	"strings"
	"unicode/utf8"

	"github.com/gofiber/fiber/v3"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
)

// Request checking reproduces the class-validator rules and messages of the
// NestJS DTOs, which clients and firmware already see.

// body reads JSON or a urlencoded form; any other content type is an empty body.
func body(c fiber.Ctx) (map[string]any, error) {
	raw := c.Body()
	kind, _, _ := mime.ParseMediaType(c.Get(fiber.HeaderContentType))
	out := map[string]any{}
	switch {
	case len(raw) == 0:
	case kind == fiber.MIMEApplicationJSON:
		var value any
		if err := json.Unmarshal(raw, &value); err != nil {
			return nil, domain.Fail(domain.Invalid, "Invalid JSON body")
		}
		switch v := value.(type) {
		case map[string]any:
			return v, nil
		case []any:
		default:
			return nil, domain.Fail(domain.Invalid, "Invalid JSON body")
		}
	case kind == fiber.MIMEApplicationForm:
		for name, v := range form(string(raw)) {
			if len(v) == 1 {
				out[name] = v[0]
				continue
			}
			list := make([]any, len(v))
			for i := range v {
				list[i] = v[i]
			}
			out[name] = list
		}
	}
	return out, nil
}

// form reads a urlencoded body as leniently as Express did: url.ParseQuery
// refuses a bare "%" or a ";", and firmware sends free text in messages.
func form(raw string) map[string][]string {
	out := map[string][]string{}
	for pair := range strings.SplitSeq(raw, "&") {
		if pair == "" {
			continue
		}
		name, value, _ := strings.Cut(pair, "=")
		name = unescape(name)
		out[name] = append(out[name], unescape(value))
	}
	return out
}

// unescape leaves a part with a broken escape undecoded.
func unescape(s string) string {
	decoded, err := url.QueryUnescape(s)
	if err != nil || !utf8.ValidString(decoded) {
		return strings.ReplaceAll(s, "+", " ")
	}
	return decoded
}

// queryValues returns every value of a query parameter.
func queryValues(c fiber.Ctx, name string) []string {
	var out []string
	for _, v := range c.RequestCtx().QueryArgs().PeekMulti(name) {
		out = append(out, string(v))
	}
	return out
}

// query joins repeated parameters as JavaScript's String(array) does.
func query(c fiber.Ctx, name string) string { return strings.Join(queryValues(c, name), ",") }

func param(c fiber.Ctx, name string) string {
	raw := c.Params(name)
	if decoded, err := url.PathUnescape(raw); err == nil {
		return decoded
	}
	return raw
}

type rule struct {
	message string
	ok      func(any) bool
}

func maxLength(field string, max int) rule {
	return rule{
		field + " must be shorter than or equal to " + itoa(max) + " characters",
		func(v any) bool { s, is := v.(string); return is && utf8.RuneCountInString(s) <= max },
	}
}

func isString(field string) rule {
	return rule{field + " must be a string", func(v any) bool { _, is := v.(string); return is }}
}

func notEmpty(field string) rule {
	return rule{field + " should not be empty", func(v any) bool { return v != nil && v != "" }}
}

func isNumber(field string) rule {
	return rule{
		field + " must be a number conforming to the specified constraints",
		func(v any) bool { _, is := v.(float64); return is },
	}
}

func isBool(field string) rule {
	return rule{field + " must be a boolean value", func(v any) bool { _, is := v.(bool); return is }}
}

// isDate can never pass: a request body cannot hold a Date.
func isDate(field string) rule {
	return rule{field + " must be a Date instance", func(any) bool { return false }}
}

// checker collects the messages of one body, field by field.
type checker struct {
	values map[string]any
	errors []string
}

// optional runs the rules only for a value that is present and not null.
func (c *checker) optional(name string, rules ...rule) {
	if c.values[name] != nil {
		c.required(name, rules...)
	}
}

// required lists rules in the order class-validator reported them.
func (c *checker) required(name string, rules ...rule) {
	for _, r := range rules {
		if !r.ok(c.values[name]) {
			c.errors = append(c.errors, r.message)
		}
	}
}

func (c *checker) err() error {
	if len(c.errors) == 0 {
		return nil
	}
	return &domain.Error{Kind: domain.Invalid, Details: c.errors}
}

func field[T any](values map[string]any, name string) domain.Field[T] {
	v, set := values[name]
	f := domain.Field[T]{Set: set}
	if t, is := v.(T); is {
		f.Value = &t
	}
	return f
}

func intField(values map[string]any, name string) domain.Field[int] {
	n := field[float64](values, name)
	f := domain.Field[int]{Set: n.Set}
	if n.Value != nil {
		v := int(max(min(*n.Value, 2147483647), -2147483648))
		f.Value = &v
	}
	return f
}

func text(values map[string]any, name string) *string { return field[string](values, name).Value }

// trim is the @Transform of the DTOs: null becomes absent, and a value that
// cannot be trimmed crashed the NestJS service.
func trim(values map[string]any, name string) error {
	v, set := values[name]
	if !set {
		return nil
	}
	switch s := v.(type) {
	case nil:
		delete(values, name)
	case string:
		values[name] = strings.TrimSpace(s)
	default:
		return errors.New(name + " cannot be trimmed")
	}
	return nil
}

// deviceInput checks a create body, or an update body when partial.
func deviceInput(values map[string]any, partial bool) (domain.DeviceInput, error) {
	check := &checker{values: values}
	identity := check.required
	if partial {
		identity = check.optional
	} else {
		check.optional("id", maxLength("id", 40), isString("id"))
	}
	str := func(run func(string, ...rule), name string, max int, more ...rule) {
		run(name, append([]rule{maxLength(name, max), isString(name)}, more...)...)
	}
	str(identity, "ward", 100, notEmpty("ward"))
	str(check.optional, "wardName", 150)
	str(identity, "hospital", 100, notEmpty("hospital"))
	str(check.optional, "hospitalName", 150)
	if !partial {
		str(check.required, "sn", 100, notEmpty("sn"))
		check.optional("seq", isNumber("seq"))
	}
	str(check.optional, "name", 100)
	for _, name := range []string{"maxTemp", "minTemp", "adjTemp", "record"} {
		check.optional(name, isNumber(name))
	}
	if !partial {
		str(check.optional, "token", 200)
	}
	str(check.optional, "serial", 200)
	check.optional("online", isBool("online"))
	if !partial {
		check.optional("createdAt", isDate("createdAt"))
	}
	check.optional("updatedAt", isDate("updatedAt"))
	if err := check.err(); err != nil {
		return domain.DeviceInput{}, err
	}

	in := domain.DeviceInput{
		Ward:         field[string](values, "ward"),
		WardName:     field[string](values, "wardName"),
		Hospital:     field[string](values, "hospital"),
		HospitalName: field[string](values, "hospitalName"),
		Name:         field[string](values, "name"),
		MaxTemp:      field[float64](values, "maxTemp"),
		MinTemp:      field[float64](values, "minTemp"),
		AdjTemp:      field[float64](values, "adjTemp"),
		Record:       intField(values, "record"),
		Serial:       field[string](values, "serial"),
		Online:       field[bool](values, "online"),
	}
	if !partial {
		in.ID = field[string](values, "id")
		in.SN = field[string](values, "sn")
	}
	return in, nil
}

// logBody checks the body of a new log, or of an edit when partial.
func logBody(values map[string]any, partial bool) error {
	for _, name := range []string{"mcuId", "probe"} {
		if err := trim(values, name); err != nil {
			return err
		}
	}
	check := &checker{values: values}
	str := func(run func(string, ...rule), name string, max int, more ...rule) {
		run(name, append([]rule{maxLength(name, max), isString(name)}, more...)...)
	}
	str(check.optional, "id", 40)
	mcu := check.required
	if partial {
		mcu = check.optional
	}
	str(mcu, "mcuId", 100, notEmpty("mcuId"))
	str(check.optional, "status", 10)
	check.optional("tempValue", isNumber("tempValue"))
	check.optional("realValue", isNumber("realValue"))
	str(check.optional, "date", 10)
	str(check.optional, "time", 20)
	check.optional("isAlert", isBool("isAlert"))
	str(check.optional, "message", 255)
	str(check.optional, "probe", 255)
	check.optional("createdAt", isDate("createdAt"))
	check.optional("updatedAt", isDate("updatedAt"))
	return check.err()
}

func logReport(values map[string]any) (domain.LogReport, error) {
	if err := logBody(values, false); err != nil {
		return domain.LogReport{}, err
	}
	report := domain.LogReport{
		TempValue: field[float64](values, "tempValue"),
		RealValue: field[float64](values, "realValue"),
		Date:      text(values, "date"),
		Time:      text(values, "time"),
		Message:   text(values, "message"),
	}
	report.McuID, _ = values["mcuId"].(string)
	report.Status, _ = values["status"].(string)
	return report, nil
}

func logEdit(values map[string]any) (domain.LogEdit, error) {
	if err := logBody(values, true); err != nil {
		return domain.LogEdit{}, err
	}
	// status is validated but is not a column, and createdAt can only be null.
	for _, name := range []string{"status", "createdAt"} {
		if _, set := values[name]; set {
			return domain.LogEdit{}, errors.New(name + " cannot be written")
		}
	}
	return domain.LogEdit{
		ID:        field[string](values, "id"),
		McuID:     field[string](values, "mcuId"),
		TempValue: field[float64](values, "tempValue"),
		RealValue: field[float64](values, "realValue"),
		Date:      field[string](values, "date"),
		Time:      field[string](values, "time"),
		IsAlert:   field[bool](values, "isAlert"),
		Message:   field[string](values, "message"),
		Probe:     field[string](values, "probe"),
	}, nil
}
