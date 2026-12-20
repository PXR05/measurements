package ingest

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"strings"
	"time"

	"measurements/internal/ingest/squiglink"
	"measurements/internal/storage"
	"measurements/internal/storage/dbgen"
)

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

func (s *seeder) publish(ctx context.Context, base string) error {
	q := dbgen.New(s.db)
	dirty, err := q.HasChanges(ctx)
	if err != nil {
		return err
	}
	if _, err := os.Stat(base + ".current"); dirty || os.IsNotExist(err) {
		if err = storage.RefreshCatalog(ctx, s.db); err != nil {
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
