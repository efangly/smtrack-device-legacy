package http

import (
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/gofiber/fiber/v3"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
)

// Verifier checks bearer tokens.
type Verifier interface {
	User(token string) (domain.Actor, error)
	Device(token string) (domain.DeviceIdentity, error)
}

type ctxKey int

const (
	actorKey ctxKey = iota
	deviceKey
)

func bearer(c fiber.Ctx) string {
	parts := strings.Fields(c.Get(fiber.HeaderAuthorization))
	if len(parts) < 2 || !strings.EqualFold(parts[0], "bearer") {
		return ""
	}
	return parts[1]
}

func userAuth(v Verifier) fiber.Handler {
	return func(c fiber.Ctx) error {
		who, err := v.User(bearer(c))
		if err != nil {
			return err
		}
		c.Locals(actorKey, who)
		return c.Next()
	}
}

func deviceAuth(v Verifier) fiber.Handler {
	return func(c fiber.Ctx) error {
		who, err := v.Device(bearer(c))
		if err != nil {
			return err
		}
		c.Locals(deviceKey, who)
		return c.Next()
	}
}

func actor(c fiber.Ctx) domain.Actor {
	a, _ := c.Locals(actorKey).(domain.Actor)
	return a
}

func deviceIdentity(c fiber.Ctx) domain.DeviceIdentity {
	d, _ := c.Locals(deviceKey).(domain.DeviceIdentity)
	return d
}

// managers lets only SUPER and SERVICE through; it follows userAuth.
func managers(c fiber.Ctx) error {
	if !actor(c).MayManage() {
		return domain.Fail(domain.Forbidden, "You do not have the required role")
	}
	return c.Next()
}

// cors reflects any origin when none are configured.
func cors(origins []string) fiber.Handler {
	return func(c fiber.Ctx) error {
		origin := c.Get(fiber.HeaderOrigin)
		c.Vary(fiber.HeaderOrigin)
		if origin != "" && (len(origins) == 0 || slices.Contains(origins, origin)) {
			c.Set(fiber.HeaderAccessControlAllowOrigin, origin)
		}
		if c.Method() != fiber.MethodOptions {
			return c.Next()
		}
		c.Set(fiber.HeaderAccessControlAllowMethods, "GET,HEAD,PUT,PATCH,POST,DELETE")
		if headers := c.Get(fiber.HeaderAccessControlRequestHeaders); headers != "" {
			c.Vary(fiber.HeaderAccessControlRequestHeaders)
			c.Set(fiber.HeaderAccessControlAllowHeaders, headers)
		}
		return c.SendStatus(fiber.StatusNoContent)
	}
}

// requestLog records each request without headers, so no token is written.
// Health checks arrive every few seconds and are left out.
func requestLog(c fiber.Ctx) error {
	start := time.Now()
	if err := c.Next(); err != nil {
		if handled := c.App().ErrorHandler(c, err); handled != nil {
			return handled
		}
	}
	if !strings.Contains(c.Path(), "/health") {
		slog.Info("request", "method", c.Method(), "url", c.OriginalURL(),
			"status", c.Response().StatusCode(), "ms", time.Since(start).Milliseconds())
	}
	return nil
}
