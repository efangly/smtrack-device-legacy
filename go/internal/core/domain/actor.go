package domain

import (
	"slices"
	"strings"
)

const (
	RoleSuper       = "SUPER"
	RoleService     = "SERVICE"
	RoleAdmin       = "ADMIN"
	RoleLegacyAdmin = "LEGACY_ADMIN"

	developmentHospital = "HID-DEVELOPMENT"
)

// Actor is a signed-in user. Hospital and ward ids are the tenant and
// department ids of auth v2 (auth ADR 0003).
type Actor struct {
	ID            string
	Name          string
	Role          string
	TenantID      string
	DepartmentIDs []string
}

// MayManage reports whether the actor may change devices, logs and archives.
func (a Actor) MayManage() bool { return a.Role == RoleSuper || a.Role == RoleService }

type ScopeKind int

const (
	// ScopeWards is the zero value on purpose: an empty Scope sees nothing.
	ScopeWards ScopeKind = iota
	ScopeHospital
	ScopeAllButDevelopment
	ScopeAll
)

// Scope is the set of devices an actor may see.
type Scope struct {
	Kind     ScopeKind
	Hospital string
	Wards    []string
}

// Key separates cache entries of actors with different scopes.
func (s Scope) Key() string {
	switch s.Kind {
	case ScopeAll:
		return "all"
	case ScopeAllButDevelopment:
		return "service"
	case ScopeHospital:
		return "hospital:" + s.Hospital
	default:
		return "wards:" + strings.Join(s.Wards, ",")
	}
}

// ExcludedHospital is the hospital ScopeAllButDevelopment hides.
func (s Scope) ExcludedHospital() string { return developmentHospital }

// Scope denies by default: an unknown role is an ordinary user, and no tenant
// or department means no devices.
func (a Actor) Scope() Scope {
	tenantAdmin := a.Role == RoleAdmin || a.Role == RoleLegacyAdmin
	switch {
	case a.Role == RoleSuper:
		return Scope{Kind: ScopeAll}
	case a.Role == RoleService:
		return Scope{Kind: ScopeAllButDevelopment}
	case tenantAdmin && a.TenantID != "":
		return Scope{Kind: ScopeHospital, Hospital: a.TenantID}
	case tenantAdmin:
		return Scope{Kind: ScopeWards}
	default:
		wards := slices.Clone(a.DepartmentIDs)
		slices.Sort(wards)
		return Scope{Kind: ScopeWards, Wards: wards}
	}
}

// DeviceIdentity is what a device token carries.
type DeviceIdentity struct {
	SN       string
	Hospital string
	Ward     string
}
