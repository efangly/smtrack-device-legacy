// Command archive-job is the monthly archive task for a CronJob.
//
//	archive-job --previous-month   export last month, then read the file back
//	archive-job --check            every finished month with rows needs an archive
//
// It exits 1 on failure so the CronJob fails, and never deletes rows: that is
// the retention policy's job. It does not read .env, so it cannot hit a real
// database by accident.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"time"

	"github.com/efangly/smtrack-legacy-backend/config"
	"github.com/efangly/smtrack-legacy-backend/internal/adapters/driven/database"
	"github.com/efangly/smtrack-legacy-backend/internal/adapters/driven/storage"
	"github.com/efangly/smtrack-legacy-backend/internal/core/domain"
	"github.com/efangly/smtrack-legacy-backend/internal/core/services"
)

func report(message string, data map[string]any) {
	data["msg"], data["time"] = message, time.Now().UTC()
	_ = json.NewEncoder(os.Stdout).Encode(data)
}

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stderr, nil)))
	code, err := run()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		code = 1
	}
	os.Exit(code)
}

func run() (int, error) {
	mode := ""
	if len(os.Args) > 1 {
		mode = os.Args[1]
	}
	if mode != "--previous-month" && mode != "--check" {
		return 1, errors.New("use --previous-month or --check")
	}
	cfg, err := config.Load()
	if err != nil {
		return 1, err
	}
	if cfg.DatabaseURL == "" || cfg.S3.AccessKey == "" {
		return 1, errors.New("DATABASE_URL and ARCHIVE_S3_ACCESS_KEY are required")
	}
	ctx := context.Background()
	db, err := database.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return 1, err
	}
	defer db.Close()
	store, err := storage.New(cfg.S3)
	if err != nil {
		return 1, err
	}
	archive := &services.ArchiveService{Archive: database.NewArchive(db), Store: store, Now: time.Now}

	if mode == "--check" {
		months, problems, err := archive.Check(ctx)
		if err != nil {
			return 1, err
		}
		if len(problems) > 0 {
			report("check failed", map[string]any{"months": months, "problems": problems})
			return 1, nil
		}
		report("check ok", map[string]any{"months": months, "problems": problems})
		return 0, nil
	}

	month := domain.PreviousMonth(time.Now())
	meta, err := archive.Export(ctx, string(month))
	if err != nil {
		return 1, err
	}
	ok, err := archive.Verify(ctx, month.ObjectKey(), meta.RowCount, meta.SHA256)
	if err != nil {
		return 1, err
	}
	if !ok {
		return 1, fmt.Errorf("%s: stored file does not match (sha256 or row count)", month)
	}
	report("exported", map[string]any{"month": month, "rows": meta.RowCount, "sha256": meta.SHA256[:12]})
	return 0, nil
}
