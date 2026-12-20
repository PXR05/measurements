-- name: StartRun :one
INSERT INTO runs (started_at, status) VALUES (?, 'running') RETURNING id;

-- name: FinishRun :exec
UPDATE runs SET finished_at = ?, status = ? WHERE id = ?;

-- name: UpsertSite :one
INSERT INTO sites (registry_resource_id, ordinal, username, name, url_type, alt_domain, raw_json)
VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (registry_resource_id, ordinal) DO UPDATE SET username = excluded.username RETURNING id;

-- name: UpsertSource :one
INSERT INTO sources (site_id, ordinal, type, folder, delta_ready, data_url, raw_json)
VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (site_id, ordinal) DO UPDATE SET data_url = excluded.data_url RETURNING id;

-- name: RecordIssue :exec
INSERT INTO issues (run_id, url, message) VALUES (?, ?, ?);

-- name: FindResource :one
SELECT id FROM resources WHERE url = ? AND sha256 = ? AND status = ?;

-- name: InsertResource :one
INSERT INTO resources (url, sha256, status, final_url, fetched_at, headers_json, cache_path, body)
VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id;

-- name: FindBook :one
SELECT id FROM phone_books
WHERE source_id = ? AND resource_id = ? AND config_resource_id IS ?;

-- name: InsertBook :one
INSERT INTO phone_books (source_id, resource_id, config_resource_id)
VALUES (?, ?, ?) RETURNING id;

-- name: InsertBrand :one
INSERT INTO brands (phone_book_id, ordinal, name, raw_json)
VALUES (?, ?, ?, ?) RETURNING id;

-- name: InsertPhone :one
INSERT INTO phones (brand_id, ordinal, name, review_score, review_link, price, shop_link, raw_json)
VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id;

-- name: InsertVariant :exec
INSERT INTO variants (phone_id, ordinal, file_stem, suffix)
VALUES (?, ?, ?, ?);

-- name: HasMeasurement :one
SELECT EXISTS(SELECT 1 FROM measurements WHERE variant_id = ?
    AND channel = ? AND sample = ? AND resource_id = ?);

-- name: InsertMeasurement :one
INSERT INTO measurements (variant_id, channel, sample, resource_id, parse_issues_json, point_count)
VALUES (?, ?, ?, ?, ?, ?) RETURNING id;

-- name: InsertPoint :exec
INSERT INTO measurement_points (measurement_id, ordinal, line_number, frequency_hz, spl_db, phase_degrees, values_json)
VALUES (?, ?, ?, ?, ?, ?, ?);
