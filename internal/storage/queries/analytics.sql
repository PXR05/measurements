-- name: InsertCurve :exec
INSERT INTO measurement_curves
 (measurement_id, norm_offset_db, curve) VALUES (?, ?, ?);

-- name: ListSummaries :many
SELECT brand_key, iem_key, brand, name, count(DISTINCT source_id) AS source_count, avg(price_usd) AS price_usd
FROM phone_catalog GROUP BY brand_key, iem_key;

-- name: ListCurves :many
SELECT p.brand_key,
    p.iem_key,
    p.record_id,
    p.type,
    v.ordinal AS variant_ordinal,
    mc.curve
FROM phone_catalog p
JOIN variants v ON v.phone_id = p.record_id
JOIN current_measurements m ON m.variant_id = v.id
JOIN measurement_curves mc ON mc.measurement_id = m.id
WHERE length(mc.curve) > 0
ORDER BY p.brand_key, p.iem_key, p.record_id, v.ordinal, m.id;

-- name: ClearConsensus :exec
DELETE FROM iem_consensus;

-- name: ClearSimilarities :exec
DELETE FROM iem_similarities;

-- name: InsertConsensus :exec
INSERT INTO iem_consensus
 (brand_key, iem_key, rig_type, source_count, measurement_count, spread_db,
  median_curve, min_curve, max_curve, p25_curve, p75_curve)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: InsertSimilarity :exec
INSERT INTO iem_similarities
 (brand_key, iem_key, rig_type, rank, similar_brand_key, similar_iem_key,
  similar_brand, similar_name, similar_source_count, similar_price_usd, distance_db)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
