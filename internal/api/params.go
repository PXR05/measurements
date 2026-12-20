package api

import (
	"database/sql"
	"fmt"
	"math"
	"net/url"
	"slices"
	"strconv"
	"strings"
)

type listOptions struct {
	limit, offset int
	sort, order   string
}

type params struct {
	url.Values
	err error
}

func (p *params) invalid(format string, args ...any) {
	if p.err == nil {
		p.err = invalid(format, args...)
	}
}

func (p *params) options(sorts map[string]string, defaultSort string, limit, maxLimit int) listOptions {
	o := listOptions{limit: p.integer("limit", limit), offset: p.integer("offset", 0), order: "ASC", sort: sorts[defaultSort]}
	if o.limit < 1 || o.limit > maxLimit {
		p.invalid("limit must be between 1 and %d", maxLimit)
	}
	if o.offset > 10_000_000 {
		p.invalid("offset must not exceed 10000000")
	}
	if p.Has("sort") {
		o.sort = sorts[p.Get("sort")]
		if o.sort == "" {
			p.invalid("unsupported sort %q", p.Get("sort"))
		}
	}
	if p.Has("order") {
		o.order = strings.ToUpper(p.Get("order"))
		if o.order != "ASC" && o.order != "DESC" {
			p.invalid("order must be asc or desc")
		}
	}
	return o
}

func (p *params) integer(key string, fallback int) int {
	if !p.Has(key) {
		return fallback
	}
	n, err := strconv.Atoi(p.Get(key))
	if err != nil || n < 0 {
		p.invalid("%s must be a nonnegative integer", key)
	}
	return n
}

func (p *params) boolean(key string) bool {
	value := p.Get(key)
	if p.Has(key) && value != "true" && value != "false" {
		p.invalid("%s must be true or false", key)
	}
	return value == "true"
}

func positiveID(value, name string) (int64, error) {
	id, err := strconv.ParseInt(value, 10, 64)
	if err != nil || id < 1 {
		return 0, invalid("%s must be a positive integer", name)
	}

	return id, nil
}

func validateKeys(values url.Values, allowed ...string) error {
	return validateOnlyKeys(values, append([]string{"limit", "offset", "sort", "order"}, allowed...)...)
}

func validateOnlyKeys(values url.Values, allowed ...string) error {
	for key, inputs := range values {
		if !slices.Contains(allowed, key) {
			return invalid("unknown query parameter %q", key)
		}
		switch key {
		case "source", "source_id", "brand", "sample", "channel":
			if len(inputs) > 50 {
				return invalid("too many values for %s", key)
			}
		default:
			if len(inputs) != 1 {
				return invalid("%s must be provided once", key)
			}
		}
	}
	return nil
}

func (p *params) searchText() string {
	text := p.Get("q")
	if len(text) > 500 {
		p.invalid("q must not exceed 500 bytes")
	}
	return strings.TrimSpace(text)
}

func (p *params) number(key string) sql.NullFloat64 {
	if !p.Has(key) {
		return sql.NullFloat64{}
	}
	n, err := strconv.ParseFloat(p.Get(key), 64)
	if err != nil || math.IsInf(n, 0) || math.IsNaN(n) || n < 0 {
		p.invalid("%s must be a finite nonnegative number", key)
	}
	return sql.NullFloat64{Float64: n, Valid: true}
}

type requestError struct {
	Status  int
	Message string
}

func (e *requestError) Error() string { return e.Message }
func invalid(format string, args ...any) error {
	return &requestError{Status: 400, Message: fmt.Sprintf(format, args...)}
}

func normalizeName(name string) string {
	return strings.Map(func(r rune) rune {
		if r >= 'A' && r <= 'Z' {
			return r + ('a' - 'A')
		}
		return r
	}, strings.Trim(name, " \t\r\n"))
}

func (p *params) rig() string {
	rig := strings.TrimSpace(p.Get("rig"))
	if p.Has("rig") && rig != "711" && rig != "5128" {
		p.invalid("rig must be 711 or 5128")
	}
	return rig
}

func (p *params) bounds(key string) (sql.NullFloat64, sql.NullFloat64) {
	lo, hi := p.number("min_"+key), p.number("max_"+key)
	if lo.Valid && hi.Valid && lo.Float64 > hi.Float64 {
		p.invalid("min_%s must not exceed max_%s", key, key)
	}
	return lo, hi
}

func inRange(value *float64, lo, hi sql.NullFloat64) bool {
	if value == nil {
		return !lo.Valid && !hi.Valid
	}
	return (!lo.Valid || *value >= lo.Float64) && (!hi.Valid || *value <= hi.Float64)
}

type Page[T any] struct {
	Data       []T        `json:"data"`
	Pagination Pagination `json:"pagination"`
}

type Pagination struct {
	Limit   int   `json:"limit"`
	Offset  int   `json:"offset"`
	Total   int64 `json:"total"`
	HasMore bool  `json:"has_more"`
}

func newPagination(limit, offset int, total int64) Pagination {
	return Pagination{Limit: limit, Offset: offset, Total: total, HasMore: int64(offset+limit) < total}
}

func paginate[T any](items []T, o listOptions) Page[T] {
	start := min(o.offset, len(items))
	end := min(start+o.limit, len(items))
	return Page[T]{Data: items[start:end], Pagination: newPagination(o.limit, o.offset, int64(len(items)))}
}
