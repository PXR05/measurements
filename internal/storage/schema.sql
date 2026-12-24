PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS runs (
 id INTEGER PRIMARY KEY,
 started_at TEXT NOT NULL,
 finished_at TEXT,
 status TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS resources (
 id INTEGER PRIMARY KEY,
 url TEXT NOT NULL,
 sha256 TEXT NOT NULL,
 status INTEGER NOT NULL,
 final_url TEXT NOT NULL,
 fetched_at TEXT NOT NULL,
 headers_json TEXT NOT NULL,
 cache_path TEXT NOT NULL,
 body BLOB NOT NULL,
 UNIQUE(url, sha256, status)
);
CREATE TABLE IF NOT EXISTS issues (
 id INTEGER PRIMARY KEY,
 run_id INTEGER NOT NULL REFERENCES runs(id),
 url TEXT NOT NULL,
 message TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sites (
 id INTEGER PRIMARY KEY,
 registry_resource_id INTEGER NOT NULL REFERENCES resources(id),
 ordinal INTEGER NOT NULL,
 username TEXT NOT NULL,
 name TEXT NOT NULL,
 url_type TEXT NOT NULL,
 alt_domain TEXT NOT NULL,
 raw_json TEXT NOT NULL,
 UNIQUE(registry_resource_id, ordinal)
);
CREATE TABLE IF NOT EXISTS sources (
 id INTEGER PRIMARY KEY,
 site_id INTEGER NOT NULL REFERENCES sites(id),
 ordinal INTEGER NOT NULL,
 type TEXT NOT NULL,
 folder TEXT NOT NULL,
 delta_ready INTEGER NOT NULL,
 data_url TEXT NOT NULL,
 raw_json TEXT NOT NULL,
 UNIQUE(site_id, ordinal)
);
CREATE TABLE IF NOT EXISTS phone_books (
 id INTEGER PRIMARY KEY,
 source_id INTEGER NOT NULL REFERENCES sources(id),
 resource_id INTEGER NOT NULL REFERENCES resources(id),
 config_resource_id INTEGER REFERENCES resources(id),
 UNIQUE(source_id, resource_id, config_resource_id)
);
CREATE TABLE IF NOT EXISTS brands (
 id INTEGER PRIMARY KEY,
 phone_book_id INTEGER NOT NULL REFERENCES phone_books(id),
 ordinal INTEGER NOT NULL,
 name TEXT NOT NULL,
 raw_json TEXT NOT NULL,
 UNIQUE(phone_book_id, ordinal)
);
CREATE UNIQUE INDEX IF NOT EXISTS phone_book_snapshot ON phone_books(source_id,resource_id,COALESCE(config_resource_id,0));
CREATE TABLE IF NOT EXISTS phones (
 id INTEGER PRIMARY KEY,
 brand_id INTEGER NOT NULL REFERENCES brands(id),
 ordinal INTEGER NOT NULL,
 name TEXT NOT NULL,
 review_score TEXT NOT NULL,
 review_link TEXT NOT NULL,
 price TEXT NOT NULL,
 shop_link TEXT NOT NULL,
 raw_json TEXT NOT NULL,
 UNIQUE(brand_id, ordinal)
);
CREATE TABLE IF NOT EXISTS variants (
 id INTEGER PRIMARY KEY,
 phone_id INTEGER NOT NULL REFERENCES phones(id),
 ordinal INTEGER NOT NULL,
 file_stem TEXT NOT NULL,
 suffix TEXT NOT NULL,
 UNIQUE(phone_id, ordinal)
);
CREATE TABLE IF NOT EXISTS measurements (
 id INTEGER PRIMARY KEY,
 variant_id INTEGER NOT NULL REFERENCES variants(id),
 channel TEXT NOT NULL,
 sample TEXT NOT NULL,
 resource_id INTEGER NOT NULL REFERENCES resources(id),
 parse_issues_json TEXT NOT NULL,
 point_count INTEGER NOT NULL,
 UNIQUE(variant_id, channel, sample, resource_id)
);
CREATE TABLE IF NOT EXISTS measurement_points (
 measurement_id INTEGER NOT NULL REFERENCES measurements(id),
 ordinal INTEGER NOT NULL,
 line_number INTEGER NOT NULL,
 frequency_hz REAL NOT NULL,
 spl_db REAL NOT NULL,
 phase_degrees REAL,
 values_json TEXT NOT NULL,
 PRIMARY KEY(measurement_id, ordinal)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS phone_catalog (
 record_id INTEGER PRIMARY KEY REFERENCES phones(id),
 source_id INTEGER NOT NULL REFERENCES sources(id),
 source TEXT NOT NULL,
 source_name TEXT NOT NULL,
 type TEXT NOT NULL,
 folder TEXT NOT NULL,
 data_url TEXT NOT NULL,
 config_resource_id INTEGER REFERENCES resources(id),
 brand_key TEXT NOT NULL,
 iem_key TEXT NOT NULL,
 brand TEXT NOT NULL,
 name TEXT NOT NULL,
 raw_brand TEXT NOT NULL,
 raw_name TEXT NOT NULL,
 price TEXT NOT NULL,
 price_usd REAL,
 review_score TEXT NOT NULL,
 review_link TEXT NOT NULL,
 shop_link TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS recording_catalog (
 id INTEGER PRIMARY KEY REFERENCES measurements(id),
 record_id INTEGER NOT NULL REFERENCES phone_catalog(record_id) ON DELETE CASCADE,
 channel TEXT NOT NULL,
 sample TEXT NOT NULL,
 point_count INTEGER NOT NULL,
 fetched_at TEXT NOT NULL,
 normalized INTEGER NOT NULL,
 search_text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS recording_phone ON recording_catalog(record_id);
CREATE TABLE IF NOT EXISTS measurement_curves (
 measurement_id INTEGER PRIMARY KEY REFERENCES measurements(id),
 norm_offset_db REAL NOT NULL,
 curve BLOB NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS iem_consensus (
 brand_key TEXT NOT NULL,
 iem_key TEXT NOT NULL,
 rig_type TEXT NOT NULL,
 source_count INTEGER NOT NULL,
 measurement_count INTEGER NOT NULL,
 spread_db REAL NOT NULL,
 median_curve BLOB NOT NULL,
 min_curve BLOB NOT NULL,
 max_curve BLOB NOT NULL,
 p25_curve BLOB NOT NULL,
 p75_curve BLOB NOT NULL,
 PRIMARY KEY (brand_key, iem_key, rig_type)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS iem_similarities (
 brand_key TEXT NOT NULL,
 iem_key TEXT NOT NULL,
 rig_type TEXT NOT NULL,
 rank INTEGER NOT NULL,
 similar_brand_key TEXT NOT NULL,
 similar_iem_key TEXT NOT NULL,
 similar_brand TEXT NOT NULL,
 similar_name TEXT NOT NULL,
 similar_source_count INTEGER NOT NULL,
 similar_price_usd REAL,
 distance_db REAL NOT NULL,
 PRIMARY KEY (brand_key, iem_key, rig_type, rank)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS measurement_frequency ON measurement_points(measurement_id,frequency_hz);
CREATE INDEX IF NOT EXISTS phone_catalog_brand_iem ON phone_catalog(brand_key, iem_key, source_id);
CREATE INDEX IF NOT EXISTS phone_catalog_source ON phone_catalog(source_id);
CREATE TABLE IF NOT EXISTS catalog_state (
 id INTEGER PRIMARY KEY CHECK(id = 1),
 revision INTEGER NOT NULL
);
INSERT OR IGNORE INTO catalog_state VALUES (1, 0);

CREATE TABLE IF NOT EXISTS hidden_measurements (
  id INTEGER PRIMARY KEY
);

DROP VIEW IF EXISTS current_measurements;
CREATE VIEW current_measurements AS
SELECT m.*, r.url, r.fetched_at FROM measurements m
JOIN resources r ON r.id = m.resource_id
WHERE m.point_count > 0 AND r.status BETWEEN 200 AND 299
  AND m.id NOT IN (SELECT id FROM hidden_measurements)
  AND m.id = (
    SELECT max(newer.id) FROM measurements newer
    WHERE newer.variant_id = m.variant_id AND newer.channel = m.channel AND newer.sample = m.sample
  );

CREATE TABLE IF NOT EXISTS import_state (
 id INTEGER PRIMARY KEY,
 book_id INTEGER NOT NULL,
 measurement_id INTEGER NOT NULL,
 scope TEXT NOT NULL,
 started INTEGER NOT NULL
);
INSERT OR IGNORE INTO import_state VALUES (1, 0, 0, '', 0);

UPDATE import_state SET measurement_id = -1
WHERE id = 1 AND (SELECT user_version FROM pragma_user_version) = 2;
PRAGMA user_version = 3;
