-- name: InterruptRuns :exec
UPDATE runs SET status = 'interrupted' WHERE status = 'running';

-- name: ResumeImport :one
UPDATE import_state
SET scope = sqlc.arg(scope),
    started = CASE
        WHEN scope = sqlc.arg(scope) AND started > 0 AND sqlc.arg(since) > 0 THEN started
        ELSE sqlc.arg(since)
    END
WHERE id = 1 AND (
    scope = '' OR scope = sqlc.arg(scope) OR (
        book_id = coalesce((SELECT max(id) FROM phone_books), 0)
        AND measurement_id = coalesce((SELECT max(id) FROM measurements), 0)
    )
)
RETURNING started;

-- name: HasChanges :one
SELECT EXISTS (
    SELECT 1 FROM import_state
    WHERE id = 1 AND (
        book_id != coalesce((SELECT max(id) FROM phone_books), 0)
        OR measurement_id != coalesce((SELECT max(id) FROM measurements), 0)
    )
);

-- name: CatalogVersion :one
SELECT revision FROM catalog_state WHERE id = 1;

-- name: CompleteImport :exec
UPDATE import_state
SET scope = '',
    book_id = coalesce((SELECT max(id) FROM phone_books), 0),
    measurement_id = coalesce((SELECT max(id) FROM measurements), 0)
WHERE id = 1;

-- name: ListVariants :many
SELECT p.id AS phone_id, b.name AS brand, p.name, v.id AS variant_id, v.file_stem
FROM brands b
JOIN phones p ON p.brand_id = b.id
JOIN variants v ON v.phone_id = p.id
WHERE b.phone_book_id = ?
ORDER BY b.ordinal, p.ordinal, v.ordinal;

-- name: ListCompleted :many
SELECT v.id, m.url, m.channel, m.sample
FROM brands b
JOIN phones p ON p.brand_id = b.id
JOIN variants v ON v.phone_id = p.id
JOIN current_measurements m ON m.variant_id = v.id
WHERE b.phone_book_id = ?;
