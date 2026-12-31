package domain

import "time"

// Field is one value of a request body: Set says the caller sent it, a nil
// Value means they sent null.
type Field[T any] struct {
	Set   bool
	Value *T
}

func Of[T any](v T) Field[T] { return Field[T]{Set: true, Value: &v} }

// Null reports an explicit null, which a non-nullable column cannot store.
func (f Field[T]) Null() bool { return f.Set && f.Value == nil }

// Or returns the value, or fallback when there is none.
func (f Field[T]) Or(fallback T) T {
	if f.Value != nil {
		return *f.Value
	}
	return fallback
}

// DeviceInput is what a caller may send to create or change a device.
type DeviceInput struct {
	ID           Field[string]
	Ward         Field[string]
	WardName     Field[string]
	Hospital     Field[string]
	HospitalName Field[string]
	SN           Field[string]
	Name         Field[string]
	MaxTemp      Field[float64]
	MinTemp      Field[float64]
	AdjTemp      Field[float64]
	Record       Field[int]
	Serial       Field[string]
	Online       Field[bool]
	UpdatedAt    Field[time.Time]
}

// LogReport is one reading sent by a device. McuID is the probe number: the
// device itself is identified by its token.
type LogReport struct {
	McuID     string
	Status    string
	TempValue Field[float64]
	RealValue Field[float64]
	Date      *string
	Time      *string
	Message   *string
}

// LogEdit is an operator's correction of a stored log.
type LogEdit struct {
	ID        Field[string]
	McuID     Field[string]
	TempValue Field[float64]
	RealValue Field[float64]
	Date      Field[string]
	Time      Field[string]
	IsAlert   Field[bool]
	Message   Field[string]
	Probe     Field[string]
	UpdatedAt Field[time.Time]
}
