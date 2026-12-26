package ingest

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/md5"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
)

func encryptHangoutForTest(t *testing.T, text, key string) []byte {
	t.Helper()

	salt := []byte{1, 2, 3, 4, 5, 6, 7, 8}
	iv := []byte{0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15}

	var material, prev []byte
	for len(material) < 48 {
		h := md5.New()
		h.Write(prev)
		h.Write([]byte(key))
		h.Write(salt)
		prev = h.Sum(nil)
		material = append(material, prev...)
	}

	block, err := aes.NewCipher(material[:32])
	if err != nil {
		t.Fatal(err)
	}
	plain, err := json.Marshal(text)
	if err != nil {
		t.Fatal(err)
	}
	pad := aes.BlockSize - len(plain)%aes.BlockSize
	plain = append(plain, bytes.Repeat([]byte{byte(pad)}, pad)...)
	ct := make([]byte, len(plain))
	cipher.NewCBCEncrypter(block, iv).CryptBlocks(ct, plain)

	body, err := json.Marshal(hangoutEncrypted{
		CT:   base64.StdEncoding.EncodeToString(ct),
		IV:   hex.EncodeToString(iv),
		Salt: hex.EncodeToString(salt),
	})
	if err != nil {
		t.Fatal(err)
	}
	return body
}

func TestDecryptHangout(t *testing.T) {
	const key = "62929ebb-4db7-40a6-acf4-ffd78fef3607"
	const text = "10.000000, 98.923\r\n10.150000, 99.002\r\n"

	body := encryptHangoutForTest(t, text, key)
	got, err := decryptHangout(body, key)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != text {
		t.Fatalf("got %q, want %q", got, text)
	}

	if _, err := decryptHangout(body, "11111111-2222-4333-8444-555555555555"); err == nil {
		t.Fatal("decrypt accepted the wrong key")
	}
	for _, invalid := range []string{`not json`, `{}`, `{"ct":"eA==","iv":"00","s":"01"}`} {
		if _, err := decryptHangout([]byte(invalid), key); err == nil {
			t.Fatalf("decrypt accepted invalid envelope %s", invalid)
		}
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestSeedHangoutSource(t *testing.T) {
	const book = `[{"name":"Brand","phones":[{"name":"Phone","file":["Test IEM"]}]}]`
	curve := func(ch string) string {
		var b strings.Builder
		offset := 0
		if ch == "R" {
			offset = 1
		}
		for i := range 24 {
			fmt.Fprintf(&b, "%d, %d\r\n", 20+400*i, 80+offset+i%5)
		}
		return b.String()
	}

	var encrypted atomic.Int64
	registry := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `[{"username":"crinacle","name":"Hangout.Audio","urlType":"altDomain","altDomain":"https://graph.hangout.audio","dbs":[{"type":"5128","folder":"/iem/5128/"}]}]`)
	}))
	defer registry.Close()

	client := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "graph.hangout.audio" {
			return http.DefaultTransport.RoundTrip(r)
		}

		rec := httptest.NewRecorder()
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/iem/5128/data/phone_book.json":
			rec.Header().Set("Content-Type", "application/json")
			io.WriteString(rec, book)
		case r.Method == http.MethodPost && r.URL.Path == "/d-c.php":
			if err := r.ParseForm(); err != nil {
				t.Errorf("parse form: %v", err)
				rec.WriteHeader(http.StatusBadRequest)
				break
			}
			key := r.PostForm.Get("k")
			if len(key) != 36 {
				t.Errorf("unexpected k %q", key)
				rec.WriteHeader(http.StatusBadRequest)
				break
			}
			
			path, err := url.PathUnescape(r.PostForm.Get("f_p"))
			if err != nil {
				t.Errorf("unescape f_p: %v", err)
				rec.WriteHeader(http.StatusBadRequest)
				break
			}
			const prefix = "iem/5128/data/Test IEM "
			if !strings.HasPrefix(path, prefix) || !strings.HasSuffix(path, ".txt") {
				t.Errorf("unexpected f_p %q", path)
				rec.WriteHeader(http.StatusNotFound)
				break
			}
			ch := strings.TrimSuffix(strings.TrimPrefix(path, prefix), ".txt")
			encrypted.Add(1)
			rec.Header().Set("Content-Type", "text/html; charset=UTF-8")
			rec.Write(encryptHangoutForTest(t, curve(ch), key))
		default:
			rec.WriteHeader(http.StatusNotFound)
		}
		resp := rec.Result()
		resp.Request = r
		return resp, nil
	})}

	o := Options{
		DataDir:     t.TempDir(),
		RegistryURL: registry.URL,
		Workers:     2,
		Logger:      slog.New(slog.NewTextHandler(io.Discard, nil)),
		Client:      client,
	}

	stats, err := Seed(t.Context(), o)
	if err != nil {
		t.Fatal(err)
	}
	if stats.Sources != 1 || stats.Measurements != 2 || encrypted.Load() != 2 {
		t.Fatalf("first seed: stats=%+v encrypted=%d", stats, encrypted.Load())
	}

	o.Offline = true
	stats, err = Seed(t.Context(), o)
	if err != nil {
		t.Fatal(err)
	}
	if stats.Measurements != 0 || stats.Reused != 2 || encrypted.Load() != 2 {
		t.Fatalf("offline seed: stats=%+v encrypted=%d", stats, encrypted.Load())
	}
}

func TestHangoutConfigURL(t *testing.T) {
	for _, tc := range []struct {
		page, body, want string
		ok               bool
	}{
		{"https://graph.hangout.audio/headphones/", `<script src="config_hp_premium.js"></script>`, "https://graph.hangout.audio/headphones/config_hp_premium.js", true},
		{"https://graph.hangout.audio/iem/5128/", `<script src="../config_4620_premium.js?v=2"></script>`, "https://graph.hangout.audio/iem/config_4620_premium.js", true},
		{"https://graph.hangout.audio/iem/711/", `<script src="other.js"></script>`, "", false},
	} {
		got, ok := hangoutConfigURL(tc.page, []byte(tc.body))
		if ok != tc.ok || got != tc.want {
			t.Errorf("hangoutConfigURL(%q, %q) = %q, %v; want %q, %v", tc.page, tc.body, got, ok, tc.want, tc.ok)
		}
	}
}

func TestSeedHangoutHeadphones(t *testing.T) {
	const book = `[{"name":"Brand","phones":[{"name":"Phone","file":"Test HP"}]}]`
	curve := func(ch string, sample int) string {
		var b strings.Builder
		offset := 0
		if ch == "R" {
			offset = 1
		}
		for i := range 24 {
			fmt.Fprintf(&b, "%d, %d\r\n", 20+400*i, 80+offset+sample+i%5)
		}
		return b.String()
	}

	var encrypted atomic.Int64
	registry := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `[{"username":"crinacle","name":"Hangout.Audio","urlType":"altDomain","altDomain":"https://graph.hangout.audio","dbs":[{"type":"IEMs","folder":"/headphones/"}]}]`)
	}))
	defer registry.Close()

	client := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "graph.hangout.audio" {
			return http.DefaultTransport.RoundTrip(r)
		}

		rec := httptest.NewRecorder()
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/headphones/":
			io.WriteString(rec, `<html><script src="../equalizer.js"></script><script src="config_hp_premium.js"></script></html>`)
		case r.Method == http.MethodGet && r.URL.Path == "/headphones/config_hp_premium.js":
			io.WriteString(rec, `const DIR = "data/"; default_channels = ["L", "R"]; num_samples = 3;`)
		case r.Method == http.MethodGet && r.URL.Path == "/headphones/data/phone_book.json":
			rec.Header().Set("Content-Type", "application/json")
			io.WriteString(rec, book)
		case r.Method == http.MethodPost && r.URL.Path == "/d-c.php":
			if err := r.ParseForm(); err != nil {
				t.Errorf("parse form: %v", err)
				rec.WriteHeader(http.StatusBadRequest)
				break
			}
			key := r.PostForm.Get("k")
			path, err := url.PathUnescape(r.PostForm.Get("f_p"))
			if err != nil {
				t.Errorf("unescape f_p: %v", err)
				rec.WriteHeader(http.StatusBadRequest)
				break
			}
			const prefix = "headphones/data/Test HP "
			rest := strings.TrimSuffix(strings.TrimPrefix(path, prefix), ".txt")
			if !strings.HasPrefix(path, prefix) || len(rest) != 2 {
				t.Errorf("unexpected f_p %q", path)
				rec.WriteHeader(http.StatusNotFound)
				break
			}
			ch := rest[:1]
			sample := int(rest[1] - '0')
			if ch == "R" && sample == 2 {
				http.Error(rec, "Access denied", http.StatusForbidden)
				break
			}
			encrypted.Add(1)
			rec.Header().Set("Content-Type", "text/html; charset=UTF-8")
			rec.Write(encryptHangoutForTest(t, curve(ch, sample), key))
		default:
			rec.WriteHeader(http.StatusNotFound)
		}
		resp := rec.Result()
		resp.Request = r
		return resp, nil
	})}

	o := Options{
		DataDir:     t.TempDir(),
		RegistryURL: registry.URL,
		Workers:     3,
		Logger:      slog.New(slog.NewTextHandler(io.Discard, nil)),
		Client:      client,
	}

	stats, err := Seed(t.Context(), o)
	if err != nil {
		t.Fatal(err)
	}
	if stats.Sources != 1 || stats.Measurements != 5 || encrypted.Load() != 5 || stats.Failures != 0 {
		t.Fatalf("first seed: stats=%+v encrypted=%d", stats, encrypted.Load())
	}

	o.Offline = true
	stats, err = Seed(t.Context(), o)
	if err != nil {
		t.Fatal(err)
	}
	if stats.Measurements != 0 || stats.Reused != 5 || encrypted.Load() != 5 || stats.Failures != 0 {
		t.Fatalf("offline seed: stats=%+v encrypted=%d", stats, encrypted.Load())
	}
}
