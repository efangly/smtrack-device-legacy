// Command server is the API, the onlinestatus consumer and the monthly export.
package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"
	"github.com/joho/godotenv"

	"github.com/efangly/smtrack-legacy-backend/config"
	"github.com/efangly/smtrack-legacy-backend/internal/adapters/driven/cache"
	"github.com/efangly/smtrack-legacy-backend/internal/adapters/driven/database"
	"github.com/efangly/smtrack-legacy-backend/internal/adapters/driven/messaging"
	"github.com/efangly/smtrack-legacy-backend/internal/adapters/driven/notify"
	"github.com/efangly/smtrack-legacy-backend/internal/adapters/driven/security"
	"github.com/efangly/smtrack-legacy-backend/internal/adapters/driven/storage"
	httpapi "github.com/efangly/smtrack-legacy-backend/internal/adapters/driving/http"
	"github.com/efangly/smtrack-legacy-backend/internal/adapters/driving/rabbitmq"
	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/services"
	"github.com/efangly/smtrack-legacy-backend/pkg/logger"
)

func main() {
	if err := run(); err != nil {
		slog.Error("server failed", "error", err)
		os.Exit(1)
	}
}

func run() error {
	// Variables already set win over the file.
	_ = godotenv.Load()
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	logger.Init(cfg.LogLevel)
	if err := cfg.Validate(); err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	db, err := database.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer db.Close()
	redis, err := cache.New(cfg.RedisURL)
	if err != nil {
		return err
	}
	defer redis.Close()
	store, err := storage.New(cfg.S3)
	if err != nil {
		return err
	}

	tokens := security.Tokens{UserSecret: []byte(cfg.JWTSecret), DeviceSecret: []byte(cfg.DeviceSecret)}
	devices, logs := database.NewDevices(db), database.NewTempLogs(db)

	logService := &services.TempLogService{
		Devices: devices, Logs: logs, Cache: redis, Now: time.Now, NewID: uuid.NewString,
	}
	if cfg.PushURL != "" {
		publisher := messaging.NewPublisher(cfg.PushURL, cfg.PushQueue)
		defer publisher.Close()
		logService.Alerts = publisher
	}
	if cfg.SlackWebhook != "" {
		logService.Notifier = notify.Slack{URL: cfg.SlackWebhook}
	}
	deviceService := &services.DeviceService{
		Devices: devices, Logs: logs, Cache: redis, Signer: tokens, Now: time.Now, NewID: uuid.NewString,
	}
	archive := &services.ArchiveService{Archive: database.NewArchive(db), Store: store, Now: time.Now}

	app := httpapi.New(httpapi.Options{
		Devices:     deviceService,
		Logs:        logService,
		Graph:       &services.GraphService{Devices: devices, Graph: database.NewGraph(db), Cache: redis},
		Mobile:      &services.MobileService{Devices: devices, Logs: logs, Cache: redis, Now: time.Now},
		Archive:     archive,
		Tokens:      tokens,
		Database:    db.Ping,
		Redis:       redis.Ping,
		CORSOrigins: cfg.CORSOrigins,
		Docs:        !cfg.Production(),
	})

	var workers sync.WaitGroup
	if cfg.RabbitURL != "" {
		workers.Go(func() { rabbitmq.Consume(ctx, cfg.RabbitURL, cfg.DeviceQueue, deviceService.SetOnline) })
	} else {
		slog.Warn("RABBITMQ_URL not set: onlinestatus consumer disabled")
	}
	workers.Go(func() { monthlyExport(ctx, archive) })

	failed := make(chan error, 1)
	go func() {
		slog.Info("listening", "port", cfg.Port)
		failed <- app.Listen(":"+cfg.Port, fiber.ListenConfig{DisableStartupMessage: true})
	}()

	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	err = app.ShutdownWithTimeout(20 * time.Second)
	workers.Wait()
	logService.Wait()
	return err
}

// nextExport is 03:00 Thai time on the next first of a month.
func nextExport(now time.Time) time.Time {
	local := now.In(domain.Zone)
	next := time.Date(local.Year(), local.Month(), 1, 3, 0, 0, 0, domain.Zone)
	if !next.After(now) {
		next = next.AddDate(0, 1, 0)
	}
	return next
}

// monthlyExport copies last month out well before retention can drop it.
func monthlyExport(ctx context.Context, archive *services.ArchiveService) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Until(nextExport(time.Now()))):
		}
		month := domain.PreviousMonth(time.Now())
		if _, err := archive.Export(ctx, string(month)); err != nil {
			slog.Error("monthly export failed", "month", month, "error", err)
		}
	}
}
