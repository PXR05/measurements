package ingest

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"measurements/internal/ingest/squiglink"
	"measurements/internal/storage"
	"measurements/internal/storage/dbgen"
)

func PublishPartial(ctx context.Context, dir string) (int64, error) {
	base := filepath.Join(dir, "measurements.sqlite")
	unlock, err := storage.Lock(dir)
	if err != nil {
		return 0, err
	}
	defer unlock()
	current, err := storage.Current(base)
	if err != nil {
		return 0, err
	}
	if current != base {
		return 0, fmt.Errorf("snapshot already published; resume the import instead")
	}
	db, err := storage.Open(base, true)
	if err != nil {
		return 0, err
	}
	var ready bool
	err = db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM import_state WHERE id = 1 AND scope <> '')
		AND EXISTS(SELECT 1 FROM current_measurements)`).Scan(&ready)
	db.Close()
	if err != nil {
		return 0, err
	}
	if !ready {
		return 0, fmt.Errorf("no unfinished import with saved measurements")
	}
	c, err := storage.LoadCuration(dir)
	if err != nil {
		return 0, err
	}
	return storage.RepublishCuration(ctx, base, c)
}

func (s *seeder) resume(ctx context.Context) error {
	q := dbgen.New(s.db)
	err := q.InterruptRuns(ctx)
	if err != nil {
		return err
	}
	key := jsonText([]string{s.opts.RegistryURL, s.opts.Site, s.opts.Phone})
	var since int64
	if s.opts.Refresh {
		since = time.Now().UnixNano()
	}
	start, err := q.ResumeImport(ctx, key, since)
	if err == sql.ErrNoRows {
		return fmt.Errorf("unfinished import: resume with the same registry, site and phone filter or use a different data directory")
	}
	if s.opts.Refresh {
		s.cache.refreshSince = time.Unix(0, start)
	}
	return err
}

func (s *seeder) publish(ctx context.Context, base string, curation storage.Curation) error {
	q := dbgen.New(s.db)
	dirty, err := q.HasChanges(ctx)
	if err != nil {
		return err
	}
	if _, err := os.Stat(base + ".current"); dirty || os.IsNotExist(err) {
		if err = storage.RefreshCatalogWithCuration(ctx, s.db, curation); err != nil {
			return err
		}
		version, err := q.CatalogVersion(ctx)
		if err != nil {
			return err
		}
		if err = storage.Publish(ctx, s.db, base, version); err != nil {
			return err
		}
		s.opts.Logger.Info("snapshot published", "version", version)
	} else if err != nil {
		return err
	}
	return q.CompleteImport(ctx)
}

func (s *seeder) pending(ctx context.Context, book int64, dataURL string, l squiglink.Layout) ([]measurementJob, error) {
	q := dbgen.New(s.db)
	variants, err := q.ListVariants(ctx, book)
	if err != nil {
		return nil, err
	}

	var jobs []measurementJob
	var previous int64
	filter := strings.ToLower(s.opts.Phone)
	for _, v := range variants {
		if filter != "" && !strings.Contains(strings.ToLower(v.Brand+" "+v.Name), filter) {
			continue
		}
		if v.PhoneID != previous {
			s.stats.Phones++
			previous = v.PhoneID
		}
		for _, ch := range l.Channels {
			for n := 1; n <= max(1, l.Samples); n++ {
				sample := ""
				if l.Samples > 0 {
					sample = fmt.Sprint(n)
				}
				jobs = append(jobs, measurementJob{v.VariantID, squiglink.FileURL(dataURL, v.FileStem+" "+ch+sample+".txt"), ch, sample})
			}
		}
	}
	if s.opts.Refresh || len(jobs) == 0 {
		return jobs, nil
	}
	completed, err := q.ListCompleted(ctx, book)
	if err != nil {
		return nil, err
	}
	done := make(map[measurementJob]bool, len(completed))
	for _, m := range completed {
		done[measurementJob{m.ID, m.URL, m.Channel, m.Sample}] = true
	}
	todo := jobs[:0]
	for _, j := range jobs {
		if done[j] {
			s.stats.Reused++
		} else {
			todo = append(todo, j)
		}
	}
	return todo, nil
}
