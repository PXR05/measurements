# Measurements

A Go API for exploring in-ear monitor (IEM) measurements from [Squiglink](https://squig.link/). Search across sources, compare frequency responses and download the original recordings.

[API guide](docs/api.md) · [OpenAPI](internal/api/openapi.yaml) · [Running the service](docs/operations.md)

## How it works

```text
Squiglink ──► Importer ──► Working SQLite database
                                  │
                           build and validate
                                  │
                                  ▼
HTTP clients ◄── Go API ◄── Published snapshot
```

The importer saves the original files, parses the measurements and computes similar models for each measurement rig. The API keeps serving the previous snapshot until the new one passes validation. This lets imports run without interrupting reads.

Catalog search uses an in-memory index. SQLite serves recordings and precomputed comparisons. Fuzzy matches help find spelling variants while keeping each source's data intact.

## Quick start

With Go 1.27, import one site's catalog and fetch recordings for names containing `aria`.

```sh
go run ./cmd/seed -site audioamigo -phone aria -data-dir internal/data/demo
go run ./cmd/server -db internal/data/demo/measurements.sqlite
```

Open [the catalog](http://127.0.0.1:8080/api/v1/iems?measured=true) or try [a misspelled brand](http://127.0.0.1:8080/api/v1/brands?q=moondorp).

## Development

Edit the [schema](internal/storage/schema.sql) or [queries](internal/storage/queries) and run `sqlc generate` with sqlc 1.31.1.

```sh
go test ./...
```
