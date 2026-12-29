# Measurements

A Go API and web UI for exploring, comparing, and analyzing in-ear monitor (IEM) measurements from [Squiglink](https://squig.link/).

[API guide](docs/api.md) · [OpenAPI](internal/api/openapi.yaml) · [Operations](docs/operations.md)

## Quick start

```sh
npm ci --prefix internal/ui && npm run build --prefix internal/ui
go run ./cmd/seed -data-dir ./data
ADMIN_PASSWORD=password go run ./cmd/server -db ./data/measurements.sqlite
```

Leave `ADMIN_PASSWORD` unset to disable `/manage`. Override the default `admin` user with `ADMIN_USER`.

To run the static snapshot with no database:

```sh
go run ./cmd/export-snapshot -db ./data/measurements.sqlite -out ./snapshot
go run ./cmd/server -snapshot -snapshot-dir ./snapshot
```

## UI

Run `npm ci --prefix internal/ui` once.

```sh
npm run dev --prefix internal/ui              # Vite dev server
npm run dev:snapshot --prefix internal/ui     # Vite dev server with static snapshot
npm run build --prefix internal/ui            # Embedded UI → internal/ui/assets/
npm run build:snapshot --prefix internal/ui   # Static build → internal/ui/dist/
npm run preview:snapshot --prefix internal/ui # Preview static build
```

## Tests

```sh
npm run test:unit --prefix internal/ui
npm run test:e2e --prefix internal/ui
go test ./...
```

After editing `internal/storage/schema.sql` or `internal/storage/queries/`, run `sqlc generate` (sqlc 1.31.1).
