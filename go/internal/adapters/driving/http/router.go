package http

import (
	"context"
	_ "embed"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/gofiber/fiber/v3/middleware/recover"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/services"
)

type Options struct {
	Devices *services.DeviceService
	Logs    *services.TempLogService
	Graph   *services.GraphService
	Mobile  *services.MobileService
	Archive *services.ArchiveService
	Tokens  Verifier
	// Database decides health; Redis is reported only.
	Database    func(context.Context) error
	Redis       func(context.Context) error
	CORSOrigins []string
	// Docs serves the API description; off in production.
	Docs bool
}

//go:embed openapi.json
var openapi []byte

const docsPage = `<!doctype html><meta charset="utf-8"><title>SMtrack legacy API</title>
<link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css">
<div id="ui"></div><script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
<script>SwaggerUIBundle({url:'/docs-json',dom_id:'#ui'})</script>`

func New(o Options) *fiber.App {
	app := fiber.New(fiber.Config{
		ErrorHandler: errorHandler,
		// The limit of the Express body parser it replaces.
		BodyLimit: 100 * 1024,
		// Node's header limit. A token lists the user's departments and can
		// pass Fiber's 4 KB default.
		ReadBufferSize: 16 * 1024,
		// Parameters outlive the request in goroutines and caches.
		Immutable:   true,
		ReadTimeout: 30 * time.Second,
		IdleTimeout: 75 * time.Second,
	})
	app.Use(requestLog, recover.New(), cors(o.CORSOrigins))

	if o.Docs {
		app.Get("/docs", func(c fiber.Ctx) error { return c.Type("html").SendString(docsPage) })
		app.Get("/docs-json", func(c fiber.Ctx) error { return c.Type("json").Send(openapi) })
	}

	h := handlers{devices: o.Devices, logs: o.Logs, graph: o.Graph, mobile: o.Mobile, archive: o.Archive}
	user, box := userAuth(o.Tokens), deviceAuth(o.Tokens)
	api := app.Group("/legacy")

	api.Get("/health", health(o.Database, o.Redis))

	api.Post("/device", user, managers, h.createDevice)
	api.Get("/device", user, h.listDevices)
	api.Get("/device/devices/list", user, h.deviceNames)
	api.Get("/device/:id", user, h.getDevice)
	api.Get("/device/:id/token", user, managers, h.deviceToken)
	api.Put("/device/:id", user, managers, h.updateDevice)
	api.Delete("/device/:id", user, managers, h.deleteDevice)

	api.Post("/templog", box, h.createLog(false))
	api.Post("/templog/alert/notification", box, h.createLog(true))
	api.Get("/templog/alert/notification", user, h.alerts)
	api.Get("/templog/dashboard/count", user, h.dashboard)
	api.Get("/templog/history/notification", user, h.history)
	api.Get("/templog/:id", user, h.deviceLogs)
	api.Put("/templog/:id", user, managers, h.updateLog)
	api.Delete("/templog/:id", user, managers, h.deleteLog)

	api.Get("/graph", user, h.points)
	api.Get("/graph/:date", user, h.dailyReport)

	api.Get("/mobile", user, h.latest)
	// Before :ward, or "notifications" would be read as a ward id.
	api.Get("/mobile/notifications", user, h.allNotifications)
	api.Get("/mobile/:ward", user, h.ward)

	api.Get("/backup/months", user, managers, h.months)
	api.Post("/backup/exports/:month", user, managers, h.exportMonth)
	api.Post("/backup/restores/:month", user, managers, h.restoreMonth)
	api.Delete("/backup/restores/:month", user, managers, h.removeMonth)

	app.Use(func(c fiber.Ctx) error {
		return domain.Fail(domain.NotFound, "Cannot "+c.Method()+" "+c.OriginalURL())
	})
	return app
}

// health keeps the shape of @nestjs/terminus. A dead Redis does not fail it: the
// service still works, and Kubernetes must not restart it.
func health(database, redis func(context.Context) error) fiber.Handler {
	return func(c fiber.Ctx) error {
		ctx, cancel := context.WithTimeout(c.Context(), 3*time.Second)
		defer cancel()
		if err := database(ctx); err != nil {
			return c.Status(fiber.StatusServiceUnavailable).JSON(failure{})
		}
		cache := fiber.Map{"status": "up", "available": true}
		if err := redis(ctx); err != nil {
			cache = fiber.Map{"status": "up", "available": false, "message": err.Error()}
		}
		details := fiber.Map{"database": fiber.Map{"status": "up"}, "redis": cache}
		return c.JSON(fiber.Map{"status": "ok", "info": details, "error": fiber.Map{}, "details": details})
	}
}
