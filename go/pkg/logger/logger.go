// Package logger sets up JSON logging to stdout for the log collector.
package logger

import (
	"log/slog"
	"os"
	"strings"
)

// Init takes the LOG_LEVEL values the NestJS service accepted.
func Init(level string) {
	var l slog.Level
	switch strings.ToLower(level) {
	case "trace", "debug":
		l = slog.LevelDebug
	case "warn":
		l = slog.LevelWarn
	case "error", "fatal":
		l = slog.LevelError
	case "silent":
		l = slog.Level(100)
	default:
		l = slog.LevelInfo
	}
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: l})))
}
