package api

import (
	"cmp"
	"database/sql"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"unicode"
)

type listFilter struct {
	listOptions
	text, rig           string
	brands, sources     map[string]bool
	sourceIDs           map[int64]bool
	minPrice, maxPrice  sql.NullFloat64
	minSources, matches int
	measured            *bool
}

func nameSet(v url.Values, key string) (map[string]bool, error) {
	result := map[string]bool{}
	for _, s := range v[key] {
		s = normalizeName(s)
		if s == "" {
			return nil, invalid("%s must not be empty", key)
		}
		result[s] = true
	}
	return result, nil
}

func parseList(v url.Values, kind string) (f listFilter, err error) {
	keys := []string{"q", "rig", "source", "source_id", "measured"}
	sorts := map[string]string{"name": "name", "measurements": "measurements"}
	if kind != "sources" {
		keys = append(keys, "matches", "min_sources")
		sorts["sources"] = "sources"
	}
	if kind == "iems" {
		keys = append(keys, "brand", "min_price", "max_price")
		sorts["price"] = "price"
		sorts["brand"] = "brand"
	} else {
		sorts["iems"] = "iems"
	}
	if err = validateKeys(v, keys...); err != nil {
		return
	}
	p := params{Values: v}
	f.listOptions = p.options(sorts, "name", 50, 200)
	f.text = strings.ToLower(p.searchText())
	f.rig = p.rig()
	f.minPrice, f.maxPrice = p.bounds("price")
	f.minSources = p.integer("min_sources", 0)
	f.matches = p.integer("matches", 5)
	if f.matches > 20 {
		p.invalid("matches must not exceed 20")
	}
	if v.Has("measured") {
		f.measured = new(p.boolean("measured"))
	}
	if p.err != nil {
		return f, p.err
	}
	if f.brands, err = nameSet(v, "brand"); err != nil {
		return
	}
	if f.sources, err = nameSet(v, "source"); err != nil {
		return
	}
	for _, value := range v["source_id"] {
		id, e := positiveID(value, "source_id")
		if e != nil {
			return f, e
		}
		if f.sourceIDs == nil {
			f.sourceIDs = map[int64]bool{}
		}
		f.sourceIDs[id] = true
	}

	return
}

func (f listFilter) accepts(e *entry) bool {
	if len(f.brands) > 0 && !f.brands[e.brand] || len(e.sources) < f.minSources {
		return false
	}
	if !inRange(e.price, f.minPrice, f.maxPrice) {
		return false
	}
	if len(f.sources) == 0 && len(f.sourceIDs) == 0 && f.rig == "" {
		return f.measured == nil || *f.measured == (e.measurements > 0)
	}
	found, measured := false, false
	for id, s := range e.sources {
		if len(f.sourceIDs) > 0 && !f.sourceIDs[id] {
			continue
		}
		if f.rig != "" && f.rig != s.Rig {
			continue
		}
		if len(f.sources) > 0 && !f.sources[normalizeName(s.Username)] {
			continue
		}
		found = true
		measured = measured || e.measuredBy[id]
	}
	return found && (f.measured == nil || *f.measured == measured)
}

func (f listFilter) compare(a, b *entry) int {
	var n int
	switch f.sort {
	case "brand":
		n = cmp.Compare(a.brand, b.brand)
	case "sources":
		n = cmp.Compare(len(a.sources), len(b.sources))
	case "measurements":
		n = cmp.Compare(a.measurements, b.measurements)
	case "iems":
		n = cmp.Compare(a.modelCount, b.modelCount)
	case "price":
		if a.price == nil && b.price != nil {
			return 1
		}
		if b.price == nil && a.price != nil {
			return -1
		}
		if a.price != nil {
			n = cmp.Compare(*a.price, *b.price)
		}
	default:
		n = cmp.Compare(a.name, b.name)
	}
	if f.order == "DESC" {
		n = -n
	}
	return cmp.Or(n, cmp.Compare(a.brand, b.brand), cmp.Compare(a.name, b.name))
}

func (a *API) Brands(r *http.Request) (any, error)  { return a.list(r, "brands") }
func (a *API) Sources(r *http.Request) (any, error) { return a.list(r, "sources") }
func (a *API) List(r *http.Request) (any, error)    { return a.list(r, "iems") }

func (a *API) list(r *http.Request, kind string) (any, error) {
	v := r.URL.Query()
	f, err := parseList(v, kind)
	if err != nil {
		return nil, err
	}
	var brand string
	if id := r.PathValue("id"); id != "" {
		if v.Has("brand") {
			return nil, invalid("brand already specified in path")
		}
		brand, err = parseBrandID(id)
		if err != nil {
			return nil, err
		}
		f.brands[brand] = true
	}
	c, err := a.snapshot(r.Context())
	if err != nil {
		return nil, err
	}
	if brand != "" && !c.knownBrands[brand] {
		return nil, sql.ErrNoRows
	}
	entries := c.models
	switch kind {
	case "brands":
		entries = c.brands
	case "sources":
		entries = c.sources
		f.matches = 0
	}
	hits, suggestions := entries, []match{}
	if len(v) > 0 || brand != "" {
		hits, suggestions = f.searchEntries(entries)
	}
	page := paginate(hits, f.listOptions)
	data := make([]any, len(page.Data))
	for i, e := range page.Data {
		data[i] = e.data
	}
	result := map[string]any{"data": data, "pagination": page.Pagination}
	if kind != "sources" {
		result["possible_matches"] = suggestions
	}
	return result, nil
}

type match struct {
	Item  any `json:"item"`
	Score int `json:"score"`
}

func (f listFilter) searchEntries(entries []*entry) ([]*entry, []match) {
	hits := make([]*entry, 0, len(entries))
	suggestions := []match{}
	compact := searchTerm(f.text)
	letters := []rune(compact.text)
	for _, e := range entries {
		if !f.accepts(e) {
			continue
		}
		if f.text == "" || slices.ContainsFunc(e.search, func(s string) bool { return strings.Contains(s, f.text) }) {
			hits = append(hits, e)
		} else if f.matches > 0 {
			score := e.score(compact, letters)
			if score == 0 {
				continue
			}
			pos := 0
			for pos < len(suggestions) && suggestions[pos].Score >= score {
				pos++
			}
			if pos < f.matches {
				suggestions = slices.Insert(suggestions, pos, match{e.data, score})
				suggestions = suggestions[:min(f.matches, len(suggestions))]
			}
		}
	}
	if f.sort != "name" || f.order != "ASC" {
		slices.SortStableFunc(hits, f.compare)
	}
	return hits, suggestions
}

var collaboration = regexp.MustCompile(`(?i)\bx\s+\pL{3,}\s+`)

type term struct{ text, short, digits string }

func searchTerm(s string) term {
	text := compactName(s)
	short := text
	if collaboration.MatchString(s) {
		short = compactName(collaboration.ReplaceAllString(s, ""))
	}
	digits := strings.Map(func(r rune) rune {
		if unicode.IsDigit(r) {
			return r
		}
		return -1
	}, text)
	return term{text, short, digits}
}

func compactName(s string) string {
	s = strings.ReplaceAll(s, "+", "plus")
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsNumber(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, s)
}

func editDistance(a, b []rune, k int) int {
	if len(a) > len(b)+k || len(b) > len(a)+k {
		return k + 1
	}
	var rows [3][69]int
	for j := 0; j <= len(b); j++ {
		rows[0][j] = j
	}
	for i := 1; i <= len(a); i++ {
		cur, prev, old := &rows[i%3], &rows[(i+2)%3], &rows[(i+1)%3]
		lo, hi := max(1, i-k), min(len(b), i+k)
		cur[0] = i
		if lo > 1 {
			cur[lo-1] = k + 1
		}
		if hi < len(b) {
			cur[hi+1] = k + 1
		}
		best := k + 1
		for j := lo; j <= hi; j++ {
			cost := 0
			if a[i-1] != b[j-1] {
				cost = 1
			}
			cur[j] = min(prev[j]+1, cur[j-1]+1, prev[j-1]+cost)
			if i > 1 && j > 1 && a[i-1] == b[j-2] && a[i-2] == b[j-1] {
				cur[j] = min(cur[j], old[j-2]+1)
			}
			best = min(best, cur[j])
		}
		if best > k {
			return k + 1
		}
	}
	return rows[len(a)%3][len(b)]
}

func (e *entry) score(q term, letters []rune) int {
	if len(letters) == 0 {
		return 0
	}
	best := 0
	for _, candidate := range e.compact {
		s := candidate.text
		if s == q.text {
			return 100
		}
		if candidate.short == q.short {
			best = max(best, 95)
			continue
		}
		if len(letters) < 3 || q.digits != candidate.digits {
			continue
		}
		if strings.Contains(s, q.text) {
			best = max(best, 85)
		}
		if len(letters) > 64 || len(s) > 4*(len(letters)+4) {
			continue
		}
		b := []rune(s)
		length := len(letters)
		if e.brand != "" && strings.HasPrefix(q.text, e.prefix) && strings.HasPrefix(s, e.prefix) {
			length -= len([]rune(e.prefix))
			if length < 3 {
				continue
			}
		}
		k := min(4, max(1, length/4))
		if d := editDistance(letters, b, k); d <= k {
			best = max(best, 100-100*d/max(len(b), len(letters)))
		}
	}
	return best
}
