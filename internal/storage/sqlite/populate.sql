INSERT INTO phone_catalog (
    record_id, source_id, source, source_name, type, folder, data_url, config_resource_id,
    brand_key, iem_key, brand, name,
    raw_brand, raw_name,
    price, price_usd, review_score, review_link, shop_link
)
WITH latest_books AS (
    SELECT pb.id, pb.source_id, pb.config_resource_id,
        row_number() OVER (
            PARTITION BY s.data_url, s.type
            ORDER BY julianday(r.fetched_at) DESC, pb.id DESC
        ) AS position
    FROM phone_books pb
    JOIN sources s ON s.id = pb.source_id
    JOIN resources r ON r.id = pb.resource_id
), entries AS (
    SELECT p.id, s.id AS source_id, st.username, st.name AS source_name,
        s.type, s.folder, s.data_url, pb.config_resource_id,
        trim(
            CASE
                WHEN json_valid(trim(b.name)) AND json_type(trim(b.name)) = 'array' AND json_type(trim(b.name), '$[0]') = 'text'
                THEN json_extract(trim(b.name), '$[0]')
                ELSE b.name
            END,
            char(9)||char(10)||char(13)||' '
        ) AS brand,
        trim(
            CASE
                WHEN json_valid(trim(p.name)) AND json_type(trim(p.name)) = 'array' AND json_type(trim(p.name), '$[0]') = 'text'
                THEN json_extract(trim(p.name), '$[0]')
                ELSE p.name
            END,
            char(9)||char(10)||char(13)||' '
        ) AS model,
        p.price, replace(trim(p.price, '$ '), ',', '') AS amount,
        p.review_score, p.review_link, p.shop_link
    FROM latest_books pb
    JOIN sources s ON s.id = pb.source_id
    JOIN sites st ON st.id = s.site_id
    JOIN brands b ON b.phone_book_id = pb.id
    JOIN phones p ON p.brand_id = b.id
    WHERE pb.position = 1
      AND (lower(trim(s.type)) IN ('iem', 'iems') OR (
          trim(s.type) = '5128'
          AND lower(s.data_url) NOT LIKE '%/headphone%'
          AND lower(s.data_url) NOT LIKE '%/headset%'
          AND lower(s.data_url) NOT LIKE '%/earbud%'
      ))
)
SELECT id, source_id, username, source_name, type, folder, data_url, config_resource_id,
    lower(brand), lower(model),
    min(brand) OVER (PARTITION BY lower(brand)),
    min(model) OVER (PARTITION BY lower(brand), lower(model)),
    brand, model, price,
    CASE WHEN amount GLOB '[0-9]*' AND amount NOT GLOB '*[^0-9.]*'
         AND amount NOT LIKE '%.%.%' AND CAST(amount AS REAL) > 0 AND CAST(amount AS REAL) <= 20000
         THEN CAST(amount AS REAL) END,
    review_score, review_link, shop_link
FROM entries
WHERE brand <> '' AND model <> '';
