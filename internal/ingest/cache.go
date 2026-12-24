package ingest

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"measurements/internal/storage"
)

type resource struct {
	URL       string      `json:"url"`
	FinalURL  string      `json:"final_url"`
	Status    int         `json:"status"`
	Headers   http.Header `json:"headers"`
	FetchedAt time.Time   `json:"fetched_at"`
	SHA256    string      `json:"sha256"`
	BodyPath  string      `json:"body_path"`
	Body      []byte      `json:"-"`
}

type cache struct {
	root         string
	client       *http.Client
	offline      bool
	refreshSince time.Time
	writeMu      sync.Mutex
}

type cacheError struct{ error }

func (c *cache) persist(r resource, index string) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()

	object := filepath.Join(c.root, r.BodyPath)
	old, err := os.ReadFile(object)
	if os.IsNotExist(err) {
		err = storage.AtomicWrite(object, r.Body)
	} else if err == nil && digest(old) != r.SHA256 {
		err = fmt.Errorf("cache checksum mismatch: %s", object)
	}
	if err != nil {
		return cacheError{err}
	}

	meta, _ := json.MarshalIndent(r, "", "  ")
	archive := filepath.Join(
		c.root,
		"responses",
		digest([]byte(r.URL)),
		r.FetchedAt.Format("20060102T150405.000000000")+".json",
	)
	if err = storage.AtomicWrite(archive, meta); err != nil {
		return cacheError{err}
	}
	if err = storage.AtomicWrite(index, meta); err != nil {
		return cacheError{err}
	}

	return nil
}

func digest(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }

func (c *cache) reject(address string, err error) error {
	if !c.offline {
		path := filepath.Join(c.root, "urls", digest([]byte(address))+".json")
		if removeErr := os.Remove(path); removeErr != nil && !os.IsNotExist(removeErr) {
			return fmt.Errorf("%w (cache reset: %v)", err, removeErr)
		}
	}
	return err
}

func (c *cache) read(r resource) (resource, error) {
	body, err := os.ReadFile(filepath.Join(c.root, r.BodyPath))
	if err != nil {
		return r, cacheError{err}
	}
	if digest(body) != r.SHA256 {
		return r, cacheError{fmt.Errorf("cache checksum mismatch: %s", r.URL)}
	}
	r.Body = body
	return r, nil
}

func (c *cache) fetch(ctx context.Context, address string) (resource, error) {
	index := filepath.Join(c.root, "urls", digest([]byte(address))+".json")
	var cached resource
	data, err := os.ReadFile(index)
	if err == nil {
		if err = json.Unmarshal(data, &cached); err != nil {
			return cached, cacheError{err}
		}
		if c.offline {
			return c.read(cached)
		}
		if _, err = os.Stat(filepath.Join(c.root, cached.BodyPath)); os.IsNotExist(err) {
			cached = resource{}
		} else if !cached.FetchedAt.Before(c.refreshSince) && (cached.Status == 200 || cached.Status == 404) {
			return c.read(cached)
		}
	} else if !os.IsNotExist(err) {
		return cached, cacheError{err}
	}

	if c.offline {
		return resource{}, fmt.Errorf("not cached: %s", address)
	}

	hangout := isHangoutData(address)
	var r resource
	for attempt := 0; attempt < 3; attempt++ {
		resp, key, err := c.attempt(ctx, address, hangout, cached)
		if err == nil {
			body, readErr := io.ReadAll(resp.Body)
			resp.Body.Close()
			if readErr != nil {
				return r, readErr
			}

			if hangout && resp.StatusCode == http.StatusOK {
				body, err = decryptHangout(body, key)
				if err != nil {
					err = fmt.Errorf("%s: decrypt: %w", address, err)
				}
			}
			if err == nil {
				if resp.StatusCode == http.StatusNotModified && cached.Status == 200 {
					cached.FetchedAt = time.Now().UTC()
					data, _ := json.Marshal(cached)
					if err = storage.AtomicWrite(index, data); err != nil {
						return cached, cacheError{err}
					}
					return c.read(cached)
				}
				r = resource{
					URL:       address,
					FinalURL:  resp.Request.URL.String(),
					Status:    resp.StatusCode,
					Headers:   resp.Header.Clone(),
					FetchedAt: time.Now().UTC(),
					SHA256:    digest(body),
					Body:      body,
				}
				r.BodyPath = filepath.Join("objects", r.SHA256+".body")

				if r.Status == 200 || r.Status == 404 || hangout && r.Status == http.StatusForbidden {
					if err = c.persist(r, index); err != nil {
						return r, err
					}
				}
				if resp.StatusCode != 429 && resp.StatusCode < 500 || attempt == 2 {
					return r, nil
				}
			}
		}

		if err != nil {
			if ctx.Err() != nil {
				return r, ctx.Err()
			}
			if attempt == 2 {
				return r, err
			}
		}

		timer := time.NewTimer(time.Duration(attempt+1) * time.Second)

		select {
		case <-ctx.Done():
			timer.Stop()
			return r, ctx.Err()
		case <-timer.C:
		}
	}
	return r, nil
}

func (c *cache) attempt(ctx context.Context, address string, hangout bool, cached resource) (*http.Response, string, error) {
	if hangout {
		return hangoutRequest(ctx, c.client, address)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("User-Agent", "measurements-seeder/1.0")
	if cached.Status == 200 {
		if tag := cached.Headers.Get("ETag"); tag != "" {
			req.Header.Set("If-None-Match", tag)
		}
		if date := cached.Headers.Get("Last-Modified"); date != "" {
			req.Header.Set("If-Modified-Since", date)
		}
	}
	resp, err := c.client.Do(req)
	if err != nil {
		return nil, "", err
	}
	return resp, "", nil
}
