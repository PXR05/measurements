package admin

import (
	"context"
	"database/sql"
	"measurements/internal/storage"
	"net/http"
	"sort"
	"strings"
	"unicode"
)

type candidate struct {
	BrandKey string `json:"brand_key"`
	ModelKey string `json:"iem_key"`
	Name     string `json:"name"`
}

func canonical(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsNumber(r) || r == '+' {
			return unicode.ToLower(r)
		}
		return -1
	}, s)
}
func (s *Server) review(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	db, err := storage.Open(s.currentPath(), true)
	if err != nil {
		writeErr(w, 500, "review", err.Error())
		return
	}
	defer db.Close()
	groups := map[string][]candidate{}
	err = storage.Each(ctx, db, `SELECT brand_key,iem_key,min(brand||' '||name) FROM phone_catalog GROUP BY brand_key,iem_key ORDER BY count(*) DESC,brand_key,iem_key`, func(row *sql.Rows) error {
		var c candidate
		if err := row.Scan(&c.BrandKey, &c.ModelKey, &c.Name); err != nil {
			return err
		}
		key := canonical(c.BrandKey) + "/" + canonical(c.ModelKey)
		groups[key] = append(groups[key], c)
		return nil
	})
	if err != nil {
		writeErr(w, 500, "review", err.Error())
		return
	}
	suggestions := [][2]candidate{}
	for _, group := range groups {
		for _, duplicate := range group[1:] {
			suggestions = append(suggestions, [2]candidate{duplicate, group[0]})
		}
	}
	sort.Slice(suggestions, func(i, j int) bool { return suggestions[i][0].Name < suggestions[j][0].Name })
	diagnostics := []map[string]any{}
	err = storage.Each(ctx, db, `SELECT rc.id,p.source,v.file_stem,rc.channel,m.parse_issues_json,rc.normalized FROM recording_catalog rc JOIN phone_catalog p ON p.record_id=rc.record_id JOIN measurements m ON m.id=rc.id JOIN variants v ON v.id=m.variant_id WHERE rc.normalized=0 OR json_array_length(m.parse_issues_json)>0 ORDER BY rc.normalized,rc.id DESC LIMIT 250`, func(row *sql.Rows) error {
		var id int64
		var src, label, channel, issues string
		var normalized bool
		if err := row.Scan(&id, &src, &label, &channel, &issues, &normalized); err != nil {
			return err
		}
		if !normalized {
			issues = "Could not normalize. " + issues
		}
		diagnostics = append(diagnostics, map[string]any{"id": id, "source": src, "file": label + " " + channel, "issues": issues})
		return nil
	})
	if err != nil {
		writeErr(w, 500, "review", err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"suggestions": suggestions, "diagnostics": diagnostics})
}

type snapshotModel struct {
	Name       string
	Recordings int
	signature  string
}

func catalogState(ctx context.Context, path string) (map[[2]string]*snapshotModel, error) {
	db, err := storage.Open(path, true)
	if err != nil {
		return nil, err
	}
	defer db.Close()
	models := map[[2]string]*snapshotModel{}
	err = storage.Each(ctx, db, `SELECT p.brand_key,p.iem_key,p.brand||' '||p.name,p.source_id,coalesce(p.price_usd,-1),coalesce(rc.id,0) FROM phone_catalog p LEFT JOIN recording_catalog rc ON rc.record_id=p.record_id ORDER BY p.record_id,rc.id`, func(row *sql.Rows) error {
		var k [2]string
		var name, price, source, id string
		if err := row.Scan(&k[0], &k[1], &name, &source, &price, &id); err != nil {
			return err
		}
		if models[k] == nil {
			models[k] = &snapshotModel{Name: name}
		}
		m := models[k]
		if id != "0" {
			m.Recordings++
		}
		m.signature += source + ":" + price + ":" + id + ";"
		return nil
	})
	return models, err
}
func (s *Server) diff(w http.ResponseWriter, r *http.Request) {
	v, ok := parseVersion(r.URL.Query().Get("from"))
	if !ok {
		writeErr(w, 400, "invalid_request", "Select a snapshot")
		return
	}
	before, err := catalogState(r.Context(), storage.SnapshotPath(s.cfg.DBPath, v))
	if err != nil {
		writeErr(w, 404, "snapshot_unavailable", err.Error())
		return
	}
	active, err := storage.Current(s.cfg.DBPath)
	if err != nil {
		writeErr(w, 409, "snapshot_unavailable", err.Error())
		return
	}
	after, err := catalogState(r.Context(), active)
	if err != nil {
		writeErr(w, 409, "snapshot_unavailable", err.Error())
		return
	}
	type change struct {
		Kind  string `json:"kind"`
		Model string `json:"model"`
		Old   int    `json:"before"`
		New   int    `json:"after"`
	}
	changes := []change{}
	for k, m := range before {
		if n := after[k]; n == nil {
			changes = append(changes, change{"Removed", m.Name, m.Recordings, 0})
		} else if *m != *n {
			label := n.Name
			if m.Name != n.Name {
				label = m.Name + " → " + n.Name
			}
			changes = append(changes, change{"Changed", label, m.Recordings, n.Recordings})
		}
	}
	for k, n := range after {
		if before[k] == nil {
			changes = append(changes, change{"Added", n.Name, 0, n.Recordings})
		}
	}
	sort.Slice(changes, func(i, j int) bool { return changes[i].Model < changes[j].Model })
	writeJSON(w, 200, map[string]any{"changes": changes})
}
