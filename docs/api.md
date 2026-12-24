# API Reference

Base URL: [`/api/v1/`](http://127.0.0.1:8080/api/v1/) (GET/HEAD only, read-only). Web app: [`/`](http://127.0.0.1:8080/).
Full public catalog contract: [OpenAPI](../internal/api/openapi.yaml).

## Catalog

| Endpoint | Description |
| --- | --- |
| `iems?q=aria&measured=true` | Search models with recordings (`data` + `possible_matches`) |
| `iems/{id}` | Source names, measurements, and consensus curves |
| `iems/{id}/similar` | Models with similar frequency responses |
| `iems/{id}/traces` | Individual recording curves (source, rig, sample, channel) |
| `measurements/{id}/points` | Frequency and SPL samples |
| `measurements/{id}/raw` | Original measurement file |

## Dashboard & Analytics

| Endpoint | Description |
| --- | --- |
| `library?rig=711` | All models and the rig's reference curve (`rig=711\|5128` required) |
| `quality?rig=5128` | Paired L/R channel differences and source offsets (`rig=711\|5128` required) |
| `dashboard` | Snapshot metadata, headline metrics, per-rig curves, histograms, top brands/sources, recent runs, quality counts |
| `analytics` | Filtered curves, six-band profiles, price tiers, lower-priced matches, spread rankings, histograms, scatter sample |
| `analytics/brands` | Brand stats with mean band offsets |
| `analytics/sources` | Source stats |
| `analytics/alternatives` | Lower-priced alternatives (≥25% cheaper) with savings and distance |
| `analytics/spread` | Repeatedly measured models ranked by recording spread |
| `analytics/outliers` | Models ranked by six-band RMS distance from rig catalog median |
| `events` | SSE stream (`hello` on connect, `snapshot` on publish/activate); web app falls back to polling `dashboard` |

- **Analytics filters**: `rig=711|5128`, repeated `brand=<brand_key>`, `min_price`, `max_price`, `min_sources`. Invalid values or `min_price > max_price` return `400`.
- **Detail endpoints** (`analytics/*`): also accept `q`, `sort`, `order`, `limit`, `offset`, `all=1`, `format=json|csv`.
- **Definitions**:
  - **Band profiles**: mean dB per band (boundaries: 20, 60, 250, 500, 2000, 4000, 8000 Hz) relative to 500–1000 Hz mean.
  - **Price tiers**: mean catalog price; cutoffs at $50, $150, $500, $1,000 (inclusive of higher tier). Unpriced omitted.
  - **Spread**: mean `(max − min)` across recordings through 8 kHz (requires ≥2 recordings on that rig; scatter samples up to 600 priced models).
  - **Similarity**: 15 nearest neighbors per model/rig (full weight ≤6 kHz, reduced ≤10 kHz). `price_matches` returns up to 10 matches ≥25% cheaper.

See `/help/methodology` in the web app for formulas and limitations.

## Management (`/admin/api/*`)

Admin console: [`/manage/jobs`](http://127.0.0.1:8080/manage/jobs) (legacy `/admin` and `/#/manage` redirect). Requires `ADMIN_PASSWORD` (optional `ADMIN_USER`, default `admin`); otherwise `/admin/api/me` returns `enabled: false` and other admin routes return `503 admin_disabled`.

- **Auth**: `POST /admin/api/session` (`{"username","password"}`) sets an in-memory HttpOnly, SameSite=Strict cookie (5 failures/5 min per IP → `429 rate_limited`). `DELETE /admin/api/session` signs out. `GET /admin/api/me` always works.
- **CSRF**: authenticated non-GET/HEAD requests must include `X-Admin-Request: 1` (else `403 csrf_failed`).
- **Responses**: `{"data": ...}` (or job object); errors use `{"error":{"code","message"}}`.

| Method & path | Purpose |
| --- | --- |
| `GET /admin/api/status` | Active snapshot version, data dir, running job summary |
| `GET /admin/api/events` | Admin SSE (`hello`, `job`, `curation`, `snapshot`, `snapshot_activate`, `snapshots`, `cache`, `settings`) |
| `GET /admin/api/jobs` | Job history (newest first, last 100 in memory) |
| `POST /admin/api/jobs` | Start import (`site`, `phone`, `refresh`, `offline`, `workers`, `timeout_seconds`, or `{"resume":true}`). Returns `202` (`409 job_running` if busy). |
| `GET /admin/api/jobs/{id}`, `DELETE /admin/api/jobs/{id}` | Inspect or cancel a job |
| `GET\|PUT /admin/api/import-plan` | Read or update recurring import (`hours: 0` disables) |
| `GET /admin/api/snapshots` | List retained snapshots |
| `POST /admin/api/snapshots/{version}/activate` | Switch active snapshot |
| `DELETE /admin/api/snapshots/{version}` | Delete archived snapshot (`409 snapshot_active` for active) |
| `GET /admin/api/diff?from=1` | Diff snapshot vs. active snapshot |
| `GET /admin/api/runs`, `GET /admin/api/runs/{id}/issues` | Import run history and per-run issues |
| `GET /admin/api/review` | Duplicate and measurement issue queue |
| `GET /admin/api/cache`, `POST /admin/api/cache/refresh`, `DELETE /admin/api/cache` | Raw cache summary, async refresh, and purge (blocked during import) |
| `GET /admin/api/items?q=&limit=&offset=` | Catalog models with curation keys and counts |
| `GET /admin/api/sources` | Sources and exclusion state |
| `GET\|PUT /admin/api/curation` | Read or replace all curation rules |
| `POST /admin/api/curation/{merge\|rename\|exclude\|source\|measurement\|reset}` | Edit merges (`from_*`/`to_*`), display overrides, exclusions, hidden measurements, or reset rules (settings kept) |
| `GET\|PUT /admin/api/settings` | Defaults in `curation.json`: `registry_url`, `workers`, `timeout_seconds` |
| `GET /admin/api/audit` | Recent admin audit log entries |

Curation changes write to `curation.json` and immediately publish a new snapshot (refused while an import runs or if the catalog would be empty).
