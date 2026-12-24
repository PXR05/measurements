package ingest

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"measurements/internal/ingest/squiglink"
	"measurements/internal/storage"
	"measurements/internal/storage/curves"
	"measurements/internal/storage/dbgen"
)

var errNoNumericPoints = errors.New("no numeric measurement points")

func openStore(path string) (*sql.DB, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		return nil, err
	}
	db, err := storage.Open(path, false)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err = storage.InitSchema(context.Background(), db); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

func jsonText(value any) string {
	data, _ := json.Marshal(value)
	return string(data)
}

func saveResource(ctx context.Context, db *sql.DB, r resource) (int64, error) {
	q := dbgen.New(db)
	id, err := q.FindResource(ctx, r.URL, r.SHA256, int64(r.Status))
	if err != sql.ErrNoRows {
		return id, err
	}
	return q.InsertResource(ctx, r.URL, r.SHA256, int64(r.Status), r.FinalURL,
		r.FetchedAt.Format(time.RFC3339Nano), jsonText(r.Headers), r.BodyPath, r.Body)
}

func (s *seeder) phoneBook(ctx context.Context, source, rid int64, config sql.NullInt64, body []byte) (int64, error) {
	id, err := dbgen.New(s.db).FindBook(ctx, source, rid, config)
	if !errors.Is(err, sql.ErrNoRows) {
		return id, err
	}
	var brands []json.RawMessage
	if err = json.Unmarshal(body, &brands); err != nil {
		return 0, err
	}
	if len(brands) == 0 {
		return 0, errors.New("empty phone book")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	q := dbgen.New(tx)
	book, err := q.InsertBook(ctx, source, rid, config)
	if err != nil {
		return 0, err
	}
	for bi, raw := range brands {
		var brand struct {
			Name   string            `json:"name"`
			Phones []json.RawMessage `json:"phones"`
		}
		if err = json.Unmarshal(raw, &brand); err != nil {
			return 0, err
		}

		bid, err := q.InsertBrand(ctx, book, int64(bi), brand.Name, string(raw))
		if err != nil {
			return 0, err
		}

		for pi, phoneRaw := range brand.Phones {
			var phone struct {
				Name, ReviewScore, ReviewLink, Price, ShopLink squiglink.Scalar
				File, Suffix                                   squiglink.StringSlice
			}
			if err = json.Unmarshal(phoneRaw, &phone); err != nil {
				return 0, err
			}
			pid, err := q.InsertPhone(ctx, bid, int64(pi), string(phone.Name), string(phone.ReviewScore),
				string(phone.ReviewLink), string(phone.Price), string(phone.ShopLink), string(phoneRaw))
			if err != nil {
				return 0, err
			}

			for fi, stem := range phone.File {
				suffix := ""
				if fi < len(phone.Suffix) {
					suffix = phone.Suffix[fi]
				}

				err := q.InsertVariant(ctx, pid, int64(fi), stem, suffix)
				if err != nil {
					return 0, err
				}
			}
		}
	}
	return book, tx.Commit()
}

func saveMeasurement(ctx context.Context, db *sql.DB, job measurementJob, r resource, resourceID int64) (bool, error) {
	exists, err := dbgen.New(db).HasMeasurement(ctx, job.variant, job.channel, job.sample, resourceID)
	if err != nil || exists {
		return false, err
	}

	points, issues := curves.Parse(r.Body)
	if len(points) == 0 {
		return false, fmt.Errorf("%s: %w", r.URL, errNoNumericPoints)
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}

	defer tx.Rollback()
	q := dbgen.New(tx)
	id, err := q.InsertMeasurement(ctx, job.variant, job.channel, job.sample, resourceID, jsonText(issues), int64(len(points)))
	if err != nil {
		return false, err
	}
	insert, err := tx.PrepareContext(ctx, dbgen.InsertPoint)
	if err != nil {
		return false, err
	}
	defer insert.Close()
	for i, p := range points {
		if _, err = insert.ExecContext(ctx, id, i, p.Line, p.Frequency, p.SPL, p.Phase, jsonText(p.Values)); err != nil {
			return false, err
		}
	}
	values, offset, _ := curves.Resample(points)
	if err = q.InsertCurve(ctx, id, offset, curves.EncodeCurve(values)); err != nil {
		return false, err
	}
	return true, tx.Commit()
}
