-- name: ClearCatalog :exec
DELETE FROM phone_catalog;

-- name: PopulateRecordings :exec
INSERT INTO recording_catalog (id, record_id, channel, sample, point_count, fetched_at, normalized, search_text)
SELECT m.id, p.record_id, lower(m.channel), m.sample, m.point_count, m.fetched_at,
       coalesce(length(mc.curve) > 0, 0),
       lower(p.brand || ' ' || p.name || ' ' || v.file_stem || ' ' || v.suffix)
FROM phone_catalog p
JOIN variants v ON v.phone_id = p.record_id
JOIN current_measurements m ON m.variant_id = v.id
LEFT JOIN measurement_curves mc ON mc.measurement_id = m.id;

-- name: AdvanceCatalog :exec
UPDATE catalog_state SET revision = revision + 1 WHERE id = 1;

-- name: ListCatalog :many
SELECT p.brand_key, p.iem_key, p.brand, p.name, p.price_usd,
       p.source_id, p.source, p.source_name, p.type, p.folder, p.data_url,
       (SELECT count(*) FROM recording_catalog m WHERE m.record_id = p.record_id) AS measurement_count
FROM phone_catalog p
ORDER BY p.brand_key, p.iem_key, p.source_id, p.record_id;

-- name: ListConsensus :many
SELECT rig_type, source_count, measurement_count, spread_db,
 median_curve, min_curve, max_curve, p25_curve, p75_curve
FROM iem_consensus
WHERE brand_key = ? AND iem_key = ?
ORDER BY rig_type;

-- name: ListSimilar :many
SELECT rig_type, similar_brand_key, similar_iem_key, similar_brand, similar_name,
 similar_source_count, similar_price_usd, distance_db
FROM iem_similarities
WHERE brand_key = ? AND iem_key = ?
ORDER BY distance_db, rank, rig_type;

-- name: ListSources :many
SELECT p.record_id, p.source_id, p.source, p.source_name, p.type, p.folder, p.data_url,
 p.raw_brand, p.raw_name, p.price, p.review_score, p.review_link, p.shop_link, r.body
FROM phone_catalog p
LEFT JOIN resources r ON r.id = p.config_resource_id AND r.status = 200
WHERE p.brand_key = ? AND p.iem_key = ?
ORDER BY p.source COLLATE NOCASE, p.type COLLATE NOCASE, p.source_id, p.record_id;

-- name: ListMeasurements :many
SELECT p.record_id, m.id, v.suffix, v.file_stem, m.channel, m.sample,
       m.point_count, mc.norm_offset_db, m.url, m.fetched_at
FROM phone_catalog p
JOIN variants v ON v.phone_id = p.record_id
JOIN current_measurements m ON m.variant_id = v.id
LEFT JOIN measurement_curves mc ON mc.measurement_id = m.id AND length(mc.curve) > 0
WHERE p.brand_key = ? AND p.iem_key = ?
ORDER BY v.id, m.channel COLLATE NOCASE, m.sample COLLATE NOCASE, m.id;
