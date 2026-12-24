package main

import (
	"context"
	"flag"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"measurements/internal/ingest"
	"measurements/internal/storage"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stderr, nil)))
	var o ingest.Options
	flag.StringVar(
		&o.DataDir, "data-dir", "internal/data", "directory for raw_cache and measurements.sqlite")
	flag.StringVar(&o.RegistryURL, "registry", ingest.RegistryURL, "registry URL")
	flag.StringVar(&o.Site, "site", "", "only this registry username (all databases)")
	flag.StringVar(&o.Phone, "phone", "", "only fetch measurements for matching brand/phone names")
	flag.IntVar(&o.Workers, "workers", 4, "parallel measurement downloads")
	flag.DurationVar(&o.Timeout, "timeout", 30*time.Second, "HTTP request timeout")
	flag.BoolVar(&o.Refresh, "refresh", false, "fetch fresh responses; retain previous cache objects and DB snapshots")
	flag.BoolVar(&o.Offline, "offline", false, "normalize using only the local raw cache")
	rollback := flag.Int64("rollback", 0, "activate an existing snapshot version without importing")
	republish := flag.Bool("republish", false, "reapply curation rules and publish a new snapshot without downloading")
	partial := flag.Bool("publish-partial", false, "publish saved measurements from an unfinished first import without downloading")
	flag.Parse()

	if o.Workers < 1 || o.Workers > 64 {
		slog.Error("workers must be between 1 and 64")
		os.Exit(1)
	}
	if o.Timeout <= 0 {
		slog.Error("timeout must be positive")
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if *partial {
		flag.Visit(func(f *flag.Flag) {
			if f.Name != "publish-partial" && f.Name != "data-dir" {
				slog.Error("-publish-partial only accepts -data-dir", "conflict", f.Name)
				os.Exit(1)
			}
		})
		version, err := ingest.PublishPartial(ctx, o.DataDir)
		if err != nil {
			slog.Error("partial publication failed", "error", err)
			os.Exit(1)
		}
		slog.Info("partial snapshot published; resume the original seed to finish", "version", version)
		return
	}
	if *republish {
		unlock, err := storage.Lock(o.DataDir)
		if err != nil {
			slog.Error("seed failed", "error", err)
			os.Exit(1)
		}
		defer unlock()
		cur, err := storage.LoadCuration(o.DataDir)
		if err != nil {
			slog.Error("seed failed", "error", err)
			os.Exit(1)
		}
		version, err := storage.RepublishCuration(ctx, filepath.Join(o.DataDir, "measurements.sqlite"), cur)
		if err != nil {
			slog.Error("seed failed", "error", err)
			os.Exit(1)
		}
		slog.Info("snapshot republished", "version", version)
		return
	}
	if *rollback != 0 {
		if err := storage.Activate(ctx, filepath.Join(o.DataDir, "measurements.sqlite"), *rollback); err != nil {
			slog.Error("seed failed", "error", err)
			os.Exit(1)
		}
		slog.Info("snapshot activated", "version", *rollback)
		return
	}
	stats, err := ingest.Seed(ctx, o)
	if err != nil {
		slog.Error("seed failed", "error", err)
		os.Exit(1)
	}

	slog.Info("seed complete", "sources", stats.Sources, "phones", stats.Phones, "measurements", stats.Measurements, "reused", stats.Reused, "issues", stats.Failures)
}
