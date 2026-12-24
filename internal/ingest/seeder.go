package ingest

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"measurements/internal/ingest/squiglink"
	"measurements/internal/storage"
	"measurements/internal/storage/dbgen"
)

const RegistryURL = "https://squig.link/squigsites.json"

type Options struct {
	RegistryURL, DataDir string
	Site, Phone          string
	Workers              int
	Timeout              time.Duration
	Offline, Refresh     bool
	Client               *http.Client
	Logger               *slog.Logger
	Progress             func(Progress)
}
type Stats struct{ Sources, Phones, Measurements, Reused, Failures int }

type Progress struct {
	Phase   string `json:"phase"`
	Message string `json:"message,omitempty"`
	Stats   Stats  `json:"stats"`
	Done    int    `json:"done"`
	Total   int    `json:"total"`
}

type seeder struct {
	db     *sql.DB
	cache  cache
	opts   Options
	run    int64
	stats  Stats
	denied bool
	done   int
	total  int
}

func (s *seeder) report(phase, message string) {
	if s.opts.Progress != nil {
		s.opts.Progress(Progress{Phase: phase, Message: message, Stats: s.stats, Done: s.done, Total: s.total})
	}
}

type measurementJob struct {
	variant              int64
	url, channel, sample string
}
type measurementResult struct {
	job      measurementJob
	resource resource
	err      error
}

func Seed(ctx context.Context, o Options) (Stats, error) {
	var stats Stats
	if o.RegistryURL == "" {
		o.RegistryURL = RegistryURL
	}
	if o.DataDir == "" {
		o.DataDir = filepath.Join("internal", "data")
	}
	if o.Workers <= 0 {
		o.Workers = 4
	}
	if o.Timeout <= 0 {
		o.Timeout = 30 * time.Second
	}
	if o.Offline && o.Refresh {
		return stats, errors.New("offline and refresh cannot be combined")
	}
	if o.Client == nil {
		o.Client = &http.Client{Timeout: o.Timeout}
	}
	if o.Logger == nil {
		o.Logger = slog.Default()
	}

	unlock, err := storage.Lock(o.DataDir)
	if err != nil {
		return stats, err
	}
	defer unlock()

	base := filepath.Join(o.DataDir, "measurements.sqlite")
	db, err := openStore(base)
	if err != nil {
		return stats, err
	}
	defer db.Close()

	s := seeder{
		db:   db,
		opts: o,
		cache: cache{
			root:    filepath.Join(o.DataDir, "raw_cache"),
			client:  o.Client,
			offline: o.Offline,
		},
	}

	s.report("resuming", "checking previous import state")
	if err = s.resume(ctx); err != nil {
		return stats, err
	}
	q := dbgen.New(db)
	s.run, err = q.StartRun(ctx, time.Now().UTC().Format(time.RFC3339))
	if err != nil {
		return stats, err
	}

	s.report("importing", "loading registry and sources")
	err = s.importSources(ctx)
	if err == nil && s.stats.Sources == 0 && !s.denied {
		err = errors.New("no usable sources")
	}
	status := "complete"
	if err != nil {
		status = "failed"
	} else if s.stats.Failures > 0 {
		status = "complete_with_issues"
	}
	finishErr := q.FinishRun(context.Background(), sql.NullString{String: time.Now().UTC().Format(time.RFC3339), Valid: true}, status, s.run)
	if err != nil || finishErr != nil {
		return s.stats, errors.Join(err, finishErr)
	}
	if s.stats.Sources == 0 {
		s.report("complete", "access denied; no catalog changes published")
		return s.stats, nil
	}
	s.report("publishing", "rebuilding catalog and similarity index")
	curation, curationErr := storage.LoadCuration(o.DataDir)
	if curationErr != nil {
		return s.stats, curationErr
	}
	if err := s.publish(ctx, base, curation); err != nil {
		return s.stats, err
	}
	s.report("complete", "import finished")
	return s.stats, nil
}

func (s *seeder) importSources(ctx context.Context) error {
	o, db := s.opts, s.db
	r, err := s.cache.fetch(ctx, o.RegistryURL)
	if err != nil {
		return err
	}

	rid, err := saveResource(ctx, db, r)
	if err != nil {
		return err
	}

	if r.Status == http.StatusForbidden {
		return s.forbidden(ctx, r.URL)
	}
	if r.Status != http.StatusOK {
		return s.cache.reject(r.URL, fmt.Errorf("registry: HTTP %d", r.Status))
	}

	var sites []json.RawMessage
	if err = json.Unmarshal(r.Body, &sites); err != nil {
		return s.cache.reject(r.URL, fmt.Errorf("registry: %w", err))
	}

	matched := false
	for i, raw := range sites {
		if err = ctx.Err(); err != nil {
			return err
		}

		var site squiglink.Site
		if err = json.Unmarshal(raw, &site); err != nil {
			if err = s.issue(ctx, r.URL, fmt.Errorf("site %d: %w", i, err)); err != nil {
				return err
			}
			continue
		}

		if o.Site != "" && !strings.EqualFold(site.Username, o.Site) {
			continue
		}
		matched = true
		s.report("sources", fmt.Sprintf("site %s", site.Username))

		q := dbgen.New(db)
		sid, err := q.UpsertSite(ctx, rid, int64(i), site.Username, site.Name, site.URLType, site.AltDomain, string(raw))
		if err != nil {
			return err
		}

		var siteRaw struct {
			DBs []json.RawMessage `json:"dbs"`
		}
		if err = json.Unmarshal(raw, &siteRaw); err != nil {
			return err
		}

		for j, d := range site.DBs {
			address, err := squiglink.DataURL(site, d)
			if err != nil {
				if err = s.issue(ctx, r.URL, err); err != nil {
					return err
				}
				continue
			}

			var ready int64
			if d.DeltaReady {
				ready = 1
			}
			source, err := q.UpsertSource(ctx, sid, int64(j), d.Type, d.Folder, ready, address, string(siteRaw.DBs[j]))
			if err != nil {
				return err
			}

			o.Logger.Info("seeding", "site", site.Username, "type", d.Type)
			if err = s.source(ctx, source, address); err != nil {
				return err
			}
		}
	}

	if !matched && o.Site != "" {
		return fmt.Errorf("site %q not found", o.Site)
	}

	return nil
}

func (s *seeder) forbidden(ctx context.Context, address string) error {
	s.denied = true
	return s.issue(ctx, address, fmt.Errorf("HTTP 403: access denied"))
}

func (s *seeder) issue(ctx context.Context, address string, err error) error {
	var local cacheError
	if errors.As(err, &local) {
		return fmt.Errorf("local cache failure: %w", err)
	}
	s.stats.Failures++
	s.opts.Logger.Warn("skipping resource", "url", address, "error", err)
	return dbgen.New(s.db).RecordIssue(ctx, s.run, address, err.Error())
}

func (s *seeder) source(ctx context.Context, source int64, address string) error {
	bookURL := squiglink.FileURL(address, "phone_book.json")

	r, err := s.cache.fetch(ctx, bookURL)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return s.issue(ctx, bookURL, err)
	}

	rid, err := saveResource(ctx, s.db, r)
	if err != nil {
		return err
	}
	if r.Status == http.StatusForbidden {
		return s.forbidden(ctx, bookURL)
	}
	if r.Status != 200 {
		return s.issue(ctx, bookURL, s.cache.reject(bookURL, fmt.Errorf("HTTP %d", r.Status)))
	}

	base, _ := url.Parse(address)
	base.Path = strings.TrimSuffix(base.Path, "data/")
	configURL := squiglink.FileURL(base.String(), "config.js")
	if strings.EqualFold(base.Hostname(), hangoutHost) {
		configURL = s.hangoutConfig(ctx, base.String(), configURL)
	}
	cfg, err := s.cache.fetch(ctx, configURL)
	l := squiglink.Layout{Directory: "data/", Channels: []string{"L", "R"}}
	var configID sql.NullInt64
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}

		if err = s.issue(ctx, configURL, err); err != nil {
			return err
		}
	} else {
		configID.Int64, err = saveResource(ctx, s.db, cfg)
		configID.Valid = true
		if err != nil {
			return err
		}

		if cfg.Status == 200 {
			l, err = squiglink.ParseLayout(cfg.Body)
			if err != nil {
				return s.issue(ctx, configURL, err)
			}
		} else {
			if err = s.issue(ctx, configURL, fmt.Errorf("HTTP %d; using default layout", cfg.Status)); err != nil {
				return err
			}
		}
	}

	directory, err := url.Parse(l.Directory)
	if err != nil {
		return s.issue(ctx, configURL, err)
	}

	dataURL := base.ResolveReference(directory).String()
	if !strings.HasSuffix(dataURL, "/") {
		dataURL += "/"
	}

	book, err := s.phoneBook(ctx, source, rid, configID, r.Body)
	if err != nil {
		return s.cache.reject(bookURL, fmt.Errorf("%s: %w", bookURL, err))
	}
	s.stats.Sources++
	jobs, err := s.pending(ctx, book, dataURL, l)
	if err != nil || len(jobs) == 0 {
		s.report("fetching", fmt.Sprintf("%d measurements reused", s.stats.Reused))
		return err
	}
	s.total += len(jobs)
	s.report("fetching", fmt.Sprintf("%d measurements queued", len(jobs)))
	return s.measurements(ctx, jobs)
}

func (s *seeder) measurements(ctx context.Context, jobs []measurementJob) error {
	ctx, cancel := context.WithCancel(ctx)

	work := make(chan measurementJob)
	results := make(chan measurementResult, s.opts.Workers)

	var wg sync.WaitGroup
	for range min(s.opts.Workers, len(jobs)) {
		wg.Go(func() {
			for j := range work {
				r, err := s.cache.fetch(ctx, j.url)
				select {
				case results <- measurementResult{j, r, err}:
				case <-ctx.Done():
					return
				}
			}
		})
	}

	go func() {
		defer close(work)
		for _, j := range jobs {
			select {
			case work <- j:
			case <-ctx.Done():
				return
			}
		}
	}()

	go func() { wg.Wait(); close(results) }()

	defer func() {
		cancel()
		for range results {
		}
	}()

	for result := range results {
		if ctx.Err() != nil {
			return ctx.Err()
		}

		if result.err != nil {
			return fmt.Errorf("%s: %w", result.job.url, result.err)
		}
		r := result.resource
		s.done++
		s.report("fetching", result.job.url)
		if r.Status == http.StatusForbidden {
			if isHangoutData(r.URL) {
				continue
			}
			if err := s.forbidden(ctx, r.URL); err != nil {
				return err
			}
			continue
		}
		if r.Status == http.StatusNotFound {
			continue
		}
		if r.Status < 200 || r.Status >= 300 {
			return fmt.Errorf("%s: HTTP %d", r.URL, r.Status)
		}
		rid, err := saveResource(ctx, s.db, r)
		if err != nil {
			return err
		}
		good, err := saveMeasurement(ctx, s.db, result.job, r, rid)
		if err != nil {
			rejected := s.cache.reject(r.URL, err)
			if !errors.Is(err, errNoNumericPoints) {
				return rejected
			}
			if issueErr := s.issue(ctx, r.URL, rejected); issueErr != nil {
				return issueErr
			}
			continue
		}
		if good {
			s.stats.Measurements++
		} else {
			s.stats.Reused++
		}
	}
	return ctx.Err()
}
