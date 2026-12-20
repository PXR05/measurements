package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"measurements/internal/api"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stderr, nil)))
	if err := run(); err != nil {
		slog.Error("server failed", "error", err)
		os.Exit(1)
	}
}

func run() error {
	address := flag.String("addr", "127.0.0.1:8080", "HTTP listen address")

	path := flag.String("db", "internal/data/measurements.sqlite", "existing seed database")
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	live, err := api.OpenLive(ctx, *path)
	if err != nil {
		return err
	}
	defer live.Close()

	server := &http.Server{
		Addr:              *address,
		Handler:           api.WithMetrics(live, slog.Default()),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	shutdownDone := make(chan struct{})
	go func() {
		defer close(shutdownDone)
		live.Watch(ctx)
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdownCtx); err != nil {
			slog.Error("shutdown", "error", err)
			_ = server.Close()
		}
	}()

	slog.Info("serving", "database", *path, "address", *address)

	err = server.ListenAndServe()
	stop()
	<-shutdownDone

	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}

	return err
}
