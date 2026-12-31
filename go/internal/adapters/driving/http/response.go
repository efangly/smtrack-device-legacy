// Package http is the only place that knows about Fiber.
package http

import (
	"errors"
	"log/slog"

	"github.com/gofiber/fiber/v3"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
)

type envelope struct {
	Message string `json:"message"`
	Success bool   `json:"success"`
	Data    any    `json:"data"`
}

type failure struct {
	Message any  `json:"message,omitempty"`
	Success bool `json:"success"`
	Data    any  `json:"data"`
}

func ok(c fiber.Ctx, data any) error { return reply(c, fiber.StatusOK, data) }

func created(c fiber.Ctx, data any) error { return reply(c, fiber.StatusCreated, data) }

func reply(c fiber.Ctx, status int, data any) error {
	return c.Status(status).JSON(envelope{Message: "Request Successfully", Success: true, Data: data})
}

var statuses = map[domain.Kind]int{
	domain.Invalid:      fiber.StatusBadRequest,
	domain.Unauthorized: fiber.StatusUnauthorized,
	domain.Forbidden:    fiber.StatusForbidden,
	domain.NotFound:     fiber.StatusNotFound,
	domain.Conflict:     fiber.StatusConflict,
	domain.TooMany:      fiber.StatusTooManyRequests,
}

// errorHandler answers every failure. Only domain errors reach the client in
// their own words; anything else may carry internal detail.
func errorHandler(c fiber.Ctx, err error) error {
	status, message := fiber.StatusInternalServerError, any("Internal server error")
	var known *domain.Error
	var fiberErr *fiber.Error
	switch {
	case errors.As(err, &known):
		status, message = statuses[known.Kind], known.Message
		if len(known.Details) > 0 {
			message = known.Details
		}
	case errors.As(err, &fiberErr) && fiberErr.Code < 500:
		status, message = fiberErr.Code, fiberErr.Message
		if status == fiber.StatusRequestEntityTooLarge {
			message = "request entity too large"
		}
	}
	switch {
	case status >= 500:
		slog.Error("request failed", "status", status, "method", c.Method(), "url", c.OriginalURL(), "error", err)
	case status != fiber.StatusUnauthorized:
		slog.Warn("request refused", "status", status, "method", c.Method(), "url", c.OriginalURL(), "error", err)
	}
	return c.Status(status).JSON(failure{Message: message})
}
