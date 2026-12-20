-- name: CountPoints :one
SELECT (
    SELECT count(*) FROM measurement_points p
    WHERE p.measurement_id = m.id AND p.frequency_hz >= @minimum AND p.frequency_hz <= @maximum
) AS total
FROM measurements m
JOIN resources r ON r.id = m.resource_id
WHERE m.id = @id AND m.point_count > 0 AND r.status BETWEEN 200 AND 299;

-- name: PointsByIndex :many
SELECT ordinal, line_number, frequency_hz, spl_db, phase_degrees, values_json
FROM measurement_points
WHERE measurement_id = @id AND frequency_hz >= @minimum AND frequency_hz <= @maximum
ORDER BY ordinal
LIMIT @page_size OFFSET @page_offset;

-- name: PointsByIndexDesc :many
SELECT ordinal, line_number, frequency_hz, spl_db, phase_degrees, values_json
FROM measurement_points
WHERE measurement_id = @id AND frequency_hz >= @minimum AND frequency_hz <= @maximum
ORDER BY ordinal DESC
LIMIT @page_size OFFSET @page_offset;

-- name: PointsByFrequency :many
SELECT ordinal, line_number, frequency_hz, spl_db, phase_degrees, values_json
FROM measurement_points
WHERE measurement_id = @id AND frequency_hz >= @minimum AND frequency_hz <= @maximum
ORDER BY frequency_hz, ordinal
LIMIT @page_size OFFSET @page_offset;

-- name: PointsByFrequencyDesc :many
SELECT ordinal, line_number, frequency_hz, spl_db, phase_degrees, values_json
FROM measurement_points
WHERE measurement_id = @id AND frequency_hz >= @minimum AND frequency_hz <= @maximum
ORDER BY frequency_hz DESC, ordinal
LIMIT @page_size OFFSET @page_offset;
