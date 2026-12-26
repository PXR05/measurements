# Operations

For local Go setup, see [README](../README.md#quick-start). With Docker Compose:

```sh
docker compose build api
docker compose run --rm seed -site audioamigo -phone aria
ADMIN_PASSWORD=change-me docker compose up -d --wait api
```

Key routes: `/` (dashboard), `/analysis`, `/eq`, `/help`, `/manage/jobs` (legacy hash URLs redirect).
Set `ADMIN_USER` (default `admin`) and `ADMIN_PASSWORD` in the environment or `.env`. Leave `ADMIN_PASSWORD` empty to disable the admin console.

## Updating data

- **Resume / refresh**: rerun the `seed` command to resume; add `-refresh` to check upstream changes. The API picks up new snapshots automatically.
- **Partial first seed**: if an initial seed stops early, run `go run ./cmd/seed -publish-partial` (same `-data-dir` if customized) to serve saved data without overwriting an active snapshot. Rerun the original seed command to finish.
- **Rollback**: `docker compose run --rm seed -rollback 1` reactivates a retained snapshot without losing import progress. Each snapshot is a full database copy; `docker compose down -v` deletes the volume.
- **HTTP 403 upstream**: denied resources are recorded as issues and skipped. If no source succeeds, the previous snapshot stays active. Rerun `seed` to retry.
- **Schedules**: configure under **Manage → Schedule** (defaults to off, stored in `schedule.json`, runs only while the server is online). An unfinished import blocks scheduled runs; resume via **Manage → Jobs → Resume import**.

## Management console

The console at `/manage/*` wraps CLI operations with live SSE progress (polling fallback while reconnecting):

- **Jobs** – start/cancel imports (one at a time, last 100 in memory).
- **Snapshots** – inspect, activate (rollback), or delete archived snapshots (active snapshot cannot be deleted).
- **Curation** – rename, merge, or exclude models; exclude sources; hide measurements; reset rules. Changes republish a snapshot immediately.
- **Sources, Cache, Runs & issues, Settings, Audit** – manage source exclusions, refresh/purge raw cache asynchronously, review run issues, edit defaults, and inspect the audit trail.

### Data directory

Mount the `data` volume read-write when using the management console. Back up `measurements.sqlite*` and `curation.json` before upgrades.

| File | Purpose |
| --- | --- |
| `measurements.sqlite` | Working database and import progress |
| `measurements.sqlite.vN` | Immutable published snapshots |
| `measurements.sqlite.current` | Active snapshot version pointer |
| `curation.json` | Overrides (`excluded_*`, `hidden_measurements`, `merges`, `renames`) and ingestion `settings` |
| `schedule.json` | Recurring import schedule |
| `audit.jsonl` | Append-only admin audit log |
| `raw_cache/` | Cached upstream pages and curves for offline/refresh runs |
| `.seed.lock` | Advisory lock across CLI and admin (stale locks auto-reclaimed) |

## Upgrades & monitoring

- **Schema 3** adds a recording index. Finish any in-progress import, rerun `seed`, then start the updated API. Rollback requires matching schema versions.
- **Upgrading from schema 1**: stop the server and back up first; manual aliases are removed and merged IDs may change.
- **Health**: [`/health`](http://127.0.0.1:8080/health) checks DB access.
- **Metrics**: [`/metrics`](http://127.0.0.1:8080/metrics) exposes request counts, latency, and active requests (keep internal).
- **Releases**: Bump [VERSION](../VERSION) on `main` to automatically tag `v<version>`, build and push the GHCR image (plus `:latest` for stable versions without a `-` prerelease suffix), and create a GitHub Release with generated notes. Manual `v*` tag pushes also trigger [release.yml](../.github/workflows/release.yml). Deployment requires a configured runner and `DEPLOY_ENABLED=true`.
