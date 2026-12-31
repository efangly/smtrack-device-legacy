// Package database keeps the tables. Column names appear only here.
package database

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
)

type DB struct {
	gorm *gorm.DB
	sql  *sql.DB
}

// Open connects and fails when the database cannot be reached: a service that
// starts without one looks healthy and breaks on every request.
func Open(ctx context.Context, url string) (*DB, error) {
	g, err := gorm.Open(postgres.Open(url), &gorm.Config{
		Logger: logger.NewSlogLogger(slog.Default(), logger.Config{
			SlowThreshold:             time.Second,
			LogLevel:                  logger.Warn,
			IgnoreRecordNotFoundError: true,
			ParameterizedQueries:      true,
		}),
		SkipDefaultTransaction: true,
		DisableAutomaticPing:   true,
	})
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}
	s, err := g.DB()
	if err != nil {
		return nil, err
	}
	s.SetMaxOpenConns(10)
	s.SetMaxIdleConns(5)
	s.SetConnMaxIdleTime(5 * time.Minute)
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if err := s.PingContext(ctx); err != nil {
		s.Close()
		return nil, fmt.Errorf("connect database: %w", err)
	}
	return &DB{gorm: g, sql: s}, nil
}

func (d *DB) Close() error { return d.sql.Close() }

func (d *DB) Ping(ctx context.Context) error {
	_, err := d.sql.ExecContext(ctx, "SELECT 1")
	return err
}

// translate turns driver errors into the ones clients know.
func translate(err error) error {
	if err == nil {
		return nil
	}
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		switch pg.Code {
		case "23505":
			return domain.ErrDuplicate
		case "23503":
			return domain.ErrForeignKey
		}
	}
	return fmt.Errorf("database: %w", err)
}
