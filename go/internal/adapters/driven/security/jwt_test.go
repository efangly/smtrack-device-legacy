package security

import (
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
)

var tokens = Tokens{UserSecret: []byte("user"), DeviceSecret: []byte("device")}

func sign(t *testing.T, method jwt.SigningMethod, key any, claims jwt.MapClaims) string {
	s, err := jwt.NewWithClaims(method, claims).SignedString(key)
	require.NoError(t, err)
	return s
}

func TestUserToken(t *testing.T) {
	good := jwt.MapClaims{"typ": "access", "role": "SUPER", "products": []any{"legacy"}}
	actor, err := tokens.User(sign(t, jwt.SigningMethodHS256, tokens.UserSecret, good))
	require.NoError(t, err)
	assert.Equal(t, "SUPER", actor.Role)

	for name, token := range map[string]string{
		"empty":        "",
		"unsigned":     sign(t, jwt.SigningMethodNone, jwt.UnsafeAllowNoneSignatureType, good),
		"other secret": sign(t, jwt.SigningMethodHS256, []byte("x"), good),
		"expired": sign(t, jwt.SigningMethodHS256, tokens.UserSecret, jwt.MapClaims{
			"typ": "access", "products": []any{"legacy"}, "exp": time.Now().Add(-time.Minute).Unix()}),
	} {
		_, err := tokens.User(token)
		assert.EqualError(t, err, "Unauthorized", name)
	}
}

func TestDeviceTokenHasNoExpiry(t *testing.T) {
	signed, err := tokens.SignDevice(domain.DeviceIdentity{SN: "S", Hospital: "H", Ward: "W"})
	require.NoError(t, err)
	identity, err := tokens.Device(signed)
	require.NoError(t, err)
	assert.Equal(t, domain.DeviceIdentity{SN: "S", Hospital: "H", Ward: "W"}, identity)
	_, err = tokens.User(signed)
	assert.Error(t, err)
}
