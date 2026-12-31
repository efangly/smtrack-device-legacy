// Package config reads the environment. Names are those of the NestJS service.
package config

import (
	"errors"
	"net/url"
	"os"
	"strconv"
	"strings"
)

type S3 struct {
	Endpoint       string
	AccessKey      string
	SecretKey      string
	Bucket         string
	ForcePathStyle bool
	Region         string
}

type Config struct {
	Port string
	// CORSOrigins is empty when every origin is allowed.
	CORSOrigins  []string
	DatabaseURL  string
	RedisURL     string
	RabbitURL    string
	DeviceQueue  string
	JWTSecret    string
	DeviceSecret string
	SlackWebhook string
	// PushURL is empty when alert push is switched off. It is separate from
	// RabbitURL on purpose: setting that one also consumes onlinestatus.
	PushURL     string
	PushQueue   string
	S3          S3
	Environment string
	LogLevel    string
}

func (c Config) Production() bool { return c.Environment == "production" }

func env(name, fallback string) string {
	if v, ok := os.LookupEnv(name); ok {
		return v
	}
	return fallback
}

func Load() (Config, error) {
	c := Config{
		Port:         env("PORT", "8080"),
		RedisURL:     env("REDIS_URL", "redis://localhost:6379"),
		RabbitURL:    env("RABBITMQ_URL", ""),
		DeviceQueue:  env("RABBITMQ_DEVICE_QUEUE", "tms_queue"),
		JWTSecret:    env("JWT_SECRET", ""),
		DeviceSecret: env("DEVICE_SECRET", ""),
		SlackWebhook: env("SLACK_WEBHOOK", ""),
		S3: S3{
			Endpoint:       env("ARCHIVE_S3_ENDPOINT", ""),
			AccessKey:      env("ARCHIVE_S3_ACCESS_KEY", ""),
			SecretKey:      env("ARCHIVE_S3_SECRET_KEY", ""),
			Bucket:         env("ARCHIVE_S3_BUCKET", "smtrack-legacy-archive"),
			ForcePathStyle: env("ARCHIVE_S3_FORCE_PATH_STYLE", "") == "true",
			Region:         env("ARCHIVE_S3_REGION", "us-east-1"),
		},
		Environment: env("NODE_ENV", "development"),
		LogLevel:    env("LOG_LEVEL", "info"),
		DatabaseURL: DatabaseURL(env("DATABASE_URL", "")),
	}
	if _, err := strconv.Atoi(c.Port); err != nil {
		return c, errors.New("PORT must be a number")
	}
	if origins := env("CORS_ORIGIN", ""); origins != "" {
		for o := range strings.SplitSeq(origins, ",") {
			c.CORSOrigins = append(c.CORSOrigins, strings.TrimSpace(o))
		}
	}
	if env("NOTIFICATION_PUSH_ENABLED", "") == "true" {
		c.PushURL = env("NOTIFICATION_RABBITMQ_URL", "")
		if c.PushURL == "" {
			return c, errors.New("NOTIFICATION_RABBITMQ_URL is required when NOTIFICATION_PUSH_ENABLED=true")
		}
		c.PushQueue = env("RABBITMQ_FCM_QUEUE", "")
		if c.PushQueue == "" {
			c.PushQueue = "fcm_notification_queue"
		}
	}
	return c, nil
}

// Validate is what the API needs to start; the CLIs need only the database.
func (c Config) Validate() error {
	switch {
	case c.DatabaseURL == "":
		return errors.New("DATABASE_URL is required")
	case c.JWTSecret == "":
		return errors.New("JWT_SECRET is required")
	case c.DeviceSecret == "":
		return errors.New("DEVICE_SECRET is required")
	}
	return nil
}

// DatabaseURL drops the parameters only Prisma understands; Postgres refuses a
// connection that names them.
func DatabaseURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.RawQuery == "" {
		return raw
	}
	q := u.Query()
	for _, name := range []string{"schema", "connection_limit", "pool_timeout", "pgbouncer", "socket_timeout"} {
		q.Del(name)
	}
	u.RawQuery = q.Encode()
	return u.String()
}
