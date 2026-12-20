-- name: RecordingPageByID :one
WITH page AS (
    SELECT id FROM recording_catalog ORDER BY id LIMIT @page_size OFFSET @page_offset
)
SELECT (SELECT count(*) FROM recording_catalog) AS total, CAST(json_group_array(id) AS TEXT) AS ids
FROM page;

-- name: RecordingPage :one
WITH matches AS (
    SELECT m.id AS id, CAST(@descending AS INTEGER) AS backwards,
        CASE CAST(@sort_key AS TEXT)
            WHEN 'brand' THEN p.brand_key
            WHEN 'name' THEN p.iem_key
            WHEN 'source' THEN p.source
            WHEN 'points' THEN m.point_count
            WHEN 'fetched_at' THEN m.fetched_at
            ELSE m.id
        END AS sort_value
    FROM phone_catalog p
    CROSS JOIN recording_catalog m ON m.record_id = p.record_id
    WHERE ((p.brand_key = @iem_brand AND p.iem_key = @iem) OR @iem = '')
      AND (@brands = '[]' OR p.brand_key IN (SELECT value FROM json_each(@brands)))
      AND (@source_ids = '[]' OR p.source_id IN (SELECT value FROM json_each(@source_ids)))
      AND (@sources = '[]' OR lower(p.source) IN (SELECT value FROM json_each(@sources)))
      AND (@channels = '[]' OR m.channel IN (SELECT value FROM json_each(@channels)))
      AND (@samples = '[]' OR m.sample IN (SELECT value FROM json_each(@samples)))
      AND (@rig = '' OR (trim(p.type) = '5128') = (@rig = '5128'))
      AND m.point_count >= @min_points
      AND (@normalized = -1 OR m.normalized = @normalized)
      AND (@search = '' OR instr(m.search_text, lower(@search)) > 0)
    LIMIT -1
), page AS (
    SELECT x.id FROM matches x
    ORDER BY CASE WHEN x.backwards THEN x.sort_value END DESC, x.sort_value, x.id
    LIMIT @page_size OFFSET @page_offset
)
SELECT count(*) AS total, CAST((SELECT json_group_array(id) FROM page) AS TEXT) AS ids
FROM matches;

-- name: GetRecordings :many
SELECT m.id, v.suffix, v.file_stem, m.channel, m.sample, m.point_count, mc.norm_offset_db,
       m.url, m.fetched_at, p.brand_key, p.iem_key, p.brand, p.name, p.source_id, p.source, p.type
FROM json_each(@ids) AS page
CROSS JOIN current_measurements m ON m.id = page.value
JOIN variants v ON v.id = m.variant_id
JOIN phone_catalog p ON p.record_id = v.phone_id
LEFT JOIN measurement_curves mc ON mc.measurement_id = m.id AND length(mc.curve) > 0
ORDER BY page.key;
