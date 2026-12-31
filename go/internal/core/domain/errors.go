package domain

import "errors"

type Kind int

const (
	Invalid Kind = iota + 1
	Unauthorized
	Forbidden
	NotFound
	Conflict
	TooMany
)

// Error is a failure the client is told about. Anything else is internal and
// reaches the client only as "Internal server error".
type Error struct {
	Kind    Kind
	Message string
	// Details replaces Message with a list, as validation failures do.
	Details []string
}

func (e *Error) Error() string {
	if len(e.Details) > 0 {
		return e.Details[0]
	}
	return e.Message
}

func Fail(kind Kind, message string) error { return &Error{Kind: kind, Message: message} }

// The messages the NestJS service built from Prisma errors; clients may match on them.
var (
	ErrDuplicate  = &Error{Kind: Conflict, Message: "P2002: The value for field 'undefined' already exists"}
	ErrForeignKey = &Error{Kind: Invalid, Message: "P2003: Foreign key constraint failed"}
	ErrNoRecord   = &Error{Kind: NotFound, Message: "P2025: The requested resource was not found"}
)

// ErrNullColumn is a null or missing value for a column that requires one.
var ErrNullColumn = errors.New("a required column has no value")

var ErrDeviceNotFound = &Error{Kind: NotFound, Message: "Device not found"}
