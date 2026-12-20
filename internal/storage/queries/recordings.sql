-- name: GetRaw :one
SELECT r.body, r.sha256, r.fetched_at
FROM measurements m
JOIN resources r ON r.id = m.resource_id
WHERE m.id = ? AND m.point_count > 0 AND r.status BETWEEN 200 AND 299;

-- name: GetCurve :one
SELECT mc.curve
FROM measurements m
JOIN resources r ON r.id = m.resource_id
JOIN measurement_curves mc ON mc.measurement_id = m.id
WHERE m.id = ? AND m.point_count > 0 AND r.status BETWEEN 200 AND 299 AND length(mc.curve) > 0;
