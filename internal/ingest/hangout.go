package ingest

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/md5"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

const hangoutHost = "graph.hangout.audio"




var hangoutConfigScript = regexp.MustCompile(`(?i)<script[^>]+src=["']([^"']*config[^"']*\.js)(?:[?#][^"']*)?["']`)

func hangoutConfigURL(pageURL string, body []byte) (string, bool) {
	base, err := url.Parse(pageURL)
	if err != nil {
		return "", false
	}
	m := hangoutConfigScript.FindSubmatch(body)
	if m == nil {
		return "", false
	}
	ref, err := url.Parse(string(m[1]))
	if err != nil {
		return "", false
	}
	return base.ResolveReference(ref).String(), true
}




func (s *seeder) hangoutConfig(ctx context.Context, pageURL, fallback string) string {
	page, err := s.cache.fetch(ctx, pageURL)
	if err == nil && page.Status == http.StatusOK {
		if u, ok := hangoutConfigURL(pageURL, page.Body); ok {
			return u
		}
	}
	return fallback
}




func isHangoutData(address string) bool {
	u, err := url.Parse(address)
	return err == nil &&
		strings.EqualFold(u.Hostname(), hangoutHost) &&
		strings.HasSuffix(strings.ToLower(u.Path), ".txt")
}

type hangoutEncrypted struct {
	CT   string `json:"ct"`
	IV   string `json:"iv"`
	Salt string `json:"s"`
}

func newHangoutKey() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	b[6] = (b[6] & 0x0f) | 0x40 
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16]), nil
}



func hangoutRequest(ctx context.Context, client *http.Client, address string) (*http.Response, string, error) {
	u, err := url.Parse(address)
	if err != nil {
		return nil, "", err
	}
	key, err := newHangoutKey()
	if err != nil {
		return nil, "", err
	}

	form := url.Values{
		"f_p": {url.PathEscape(strings.TrimPrefix(u.Path, "/"))},
		"k":   {key},
	}
	origin := u.Scheme + "://" + u.Host
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, origin+"/d-c.php", strings.NewReader(form.Encode()))
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
	req.Header.Set("Accept", "*/*")
	req.Header.Set("Origin", origin)
	req.Header.Set("Referer", origin+"/")
	req.Header.Set("X-Requested-With", "XMLHttpRequest")
	req.Header.Set("User-Agent", "measurements-seeder/1.0")

	resp, err := client.Do(req)
	if err != nil {
		return nil, "", err
	}
	return resp, key, nil
}






func decryptHangout(body []byte, key string) ([]byte, error) {
	var enc hangoutEncrypted
	if err := json.Unmarshal(body, &enc); err != nil {
		return nil, fmt.Errorf("decode encrypted envelope: %w", err)
	}
	if enc.CT == "" || enc.IV == "" || enc.Salt == "" {
		return nil, errors.New("encrypted envelope missing ct, iv or s")
	}

	salt, err := hex.DecodeString(enc.Salt)
	if err != nil {
		return nil, fmt.Errorf("decode salt: %w", err)
	}
	iv, err := hex.DecodeString(enc.IV)
	if err != nil {
		return nil, fmt.Errorf("decode iv: %w", err)
	}
	if len(iv) != aes.BlockSize {
		return nil, fmt.Errorf("invalid iv length %d", len(iv))
	}
	ct, err := base64.StdEncoding.DecodeString(enc.CT)
	if err != nil {
		return nil, fmt.Errorf("decode ciphertext: %w", err)
	}
	if len(ct) == 0 || len(ct)%aes.BlockSize != 0 {
		return nil, errors.New("invalid ciphertext length")
	}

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
		return nil, err
	}
	plain := make([]byte, len(ct))
	cipher.NewCBCDecrypter(block, iv).CryptBlocks(plain, ct)

	pad := int(plain[len(plain)-1])
	if pad < 1 || pad > aes.BlockSize || pad > len(plain) {
		return nil, errors.New("invalid padding")
	}
	for _, b := range plain[len(plain)-pad:] {
		if int(b) != pad {
			return nil, errors.New("invalid padding")
		}
	}
	plain = plain[:len(plain)-pad]

	var text string
	if err := json.Unmarshal(plain, &text); err != nil {
		return nil, fmt.Errorf("decode decrypted payload: %w", err)
	}
	return bytes.TrimPrefix([]byte(text), []byte{0xef, 0xbb, 0xbf}), nil
}
