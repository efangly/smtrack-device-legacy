package config

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestDatabaseURLDropsPrismaParameters(t *testing.T) {
	assert.Equal(t, "postgresql://u:p@h:5432/db?sslmode=disable",
		DatabaseURL("postgresql://u:p@h:5432/db?schema=public&sslmode=disable"))
	assert.Equal(t, "postgresql://u:p@h/db", DatabaseURL("postgresql://u:p@h/db"))
}

func TestPushNeedsItsBroker(t *testing.T) {
	t.Setenv("NOTIFICATION_PUSH_ENABLED", "true")
	t.Setenv("NOTIFICATION_RABBITMQ_URL", "")
	_, err := Load()
	assert.Error(t, err)
}
