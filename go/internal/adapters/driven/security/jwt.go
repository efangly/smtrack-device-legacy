// Package security verifies and signs the two kinds of token.
package security

import (
	"errors"
	"slices"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/ports"
)

// product is this service's name in the "products" claim (auth ADR 0008).
const product = "legacy"

var methods = []string{"HS256", "HS384", "HS512"}

type Tokens struct {
	UserSecret   []byte
	DeviceSecret []byte
}

var _ ports.DeviceTokenSigner = Tokens{}

var errUnauthorized = &domain.Error{Kind: domain.Unauthorized, Message: "Unauthorized"}

func parse(token string, secret []byte) (jwt.MapClaims, error) {
	claims := jwt.MapClaims{}
	// Device tokens carry no expiry; one is checked only when present.
	_, err := jwt.ParseWithClaims(token, claims,
		func(*jwt.Token) (any, error) { return secret, nil },
		jwt.WithValidMethods(methods))
	if err != nil {
		return nil, errUnauthorized
	}
	return claims, nil
}

func text(claims jwt.MapClaims, name string) string {
	s, _ := claims[name].(string)
	return s
}

// User accepts only an auth v2 access token whose tenant has this product. A
// token without the claim is answered 401 so the client refreshes; a list
// without the product is 403, or the client would refresh in a loop.
func (t Tokens) User(token string) (domain.Actor, error) {
	claims, err := parse(token, t.UserSecret)
	if err != nil {
		return domain.Actor{}, err
	}
	if text(claims, "typ") != "access" {
		return domain.Actor{}, errUnauthorized
	}
	products, ok := claims["products"].([]any)
	if !ok {
		return domain.Actor{}, domain.Fail(domain.Unauthorized, "token has no products")
	}
	if !slices.Contains(products, any(product)) {
		return domain.Actor{}, domain.Fail(domain.Forbidden, "product is not enabled for this tenant")
	}
	actor := domain.Actor{
		ID:       text(claims, "id"),
		Name:     text(claims, "name"),
		Role:     text(claims, "role"),
		TenantID: text(claims, "tenantId"),
	}
	departments, _ := claims["departmentIds"].([]any)
	for _, d := range departments {
		if s, ok := d.(string); ok {
			actor.DepartmentIDs = append(actor.DepartmentIDs, s)
		}
	}
	return actor, nil
}

func (t Tokens) Device(token string) (domain.DeviceIdentity, error) {
	claims, err := parse(token, t.DeviceSecret)
	if err != nil {
		return domain.DeviceIdentity{}, err
	}
	return domain.DeviceIdentity{
		SN: text(claims, "sn"), Hospital: text(claims, "hospital"), Ward: text(claims, "ward"),
	}, nil
}

func (t Tokens) SignDevice(d domain.DeviceIdentity) (string, error) {
	if len(t.DeviceSecret) == 0 {
		return "", errors.New("no device secret")
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"sn": d.SN, "ward": d.Ward, "hospital": d.Hospital, "iat": time.Now().Unix(),
	}).SignedString(t.DeviceSecret)
}
