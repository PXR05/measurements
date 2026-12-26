package squiglink

import (
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

type Site struct {
	Name      string     `json:"name"`
	Username  string     `json:"username"`
	URLType   string     `json:"urlType"`
	AltDomain string     `json:"altDomain,omitempty"`
	DBs       []Database `json:"dbs"`
}

type Database struct {
	Type       string       `json:"type"`
	Folder     string       `json:"folder"`
	DeltaReady FlexibleBool `json:"deltaReady,omitempty"`
}

type FlexibleBool bool

func (b *FlexibleBool) UnmarshalJSON(data []byte) error {
	if string(data) == "null" {
		return nil
	}
	var s string
	if err := json.Unmarshal(data, &s); err == nil {
		v, err := strconv.ParseBool(s)
		*b = FlexibleBool(v)
		return err
	}
	var v bool
	if err := json.Unmarshal(data, &v); err != nil {
		return err
	}
	*b = FlexibleBool(v)
	return nil
}

type Scalar string

func (s *Scalar) UnmarshalJSON(data []byte) error {
	var value string
	if err := json.Unmarshal(data, &value); err == nil {
		*s = Scalar(value)
		return nil
	}
	var list []string
	if err := json.Unmarshal(data, &list); err == nil && len(list) > 0 {
		*s = Scalar(list[0])
		return nil
	}
	*s = Scalar(string(data))
	return nil
}

type StringSlice []string

func (s *StringSlice) UnmarshalJSON(b []byte) error {
	var single string
	if err := json.Unmarshal(b, &single); err == nil {
		*s = []string{single}
		return nil
	}
	var multi []string
	if err := json.Unmarshal(b, &multi); err != nil {
		return err
	}
	*s = multi
	return nil
}

func DataURL(site Site, db Database) (string, error) {
	base := "https://squig.link"

	switch site.URLType {
	case "root":
	case "subdomain":
		if !regexp.MustCompile(`^[a-zA-Z0-9-]+$`).MatchString(site.Username) {
			return "", fmt.Errorf("invalid subdomain %q", site.Username)
		}
		base = "https://" + site.Username + ".squig.link"
	case "altDomain":
		base = site.AltDomain
	case "labFolder":
		base += "/lab/" + url.PathEscape(site.Username)
	default:
		return "", fmt.Errorf("unknown urlType %q", site.URLType)
	}

	url, err := url.Parse(base)
	if err != nil || url.Host == "" || (url.Scheme != "https" && url.Scheme != "http") {
		return "", fmt.Errorf("invalid site URL %q", base)
	}

	url.Path = strings.TrimRight(url.Path, "/") + "/" + strings.Trim(db.Folder, "/")
	url.Path = strings.TrimRight(url.Path, "/") + "/data/"
	url.RawPath = ""
	url.RawQuery = ""
	url.Fragment = ""
	return url.String(), nil
}

func FileURL(base, filename string) string {
	u, _ := url.Parse(base)
	u.Path += filename
	u.RawPath = ""
	return u.String()
}

type Layout struct {
	Directory string
	Channels  []string
	Samples   int
}

var configSetting = regexp.MustCompile(`(?m)\b(DIR|default_channels|num_samples)\s*=\s*("[^"\r\n]*"|'[^'\r\n]*'|\[[^\]\r\n]*\]|[0-9]+)`)
var jsComment = regexp.MustCompile(`(?m)/\*[\s\S]*?\*/|(^|\s)//[^\r\n]*`)

func ParseLayout(data []byte) (Layout, error) {
	l := Layout{Directory: "data/", Channels: []string{"L", "R"}}
	clean := jsComment.ReplaceAllString(string(data), "$1")

	for _, m := range configSetting.FindAllStringSubmatch(clean, -1) {
		switch m[1] {
		case "DIR":
			l.Directory = m[2][1 : len(m[2])-1]
		case "default_channels":
			if err := json.Unmarshal([]byte(strings.ReplaceAll(m[2], "'", `"`)), &l.Channels); err != nil {
				return l, err
			}
		case "num_samples":
			l.Samples, _ = strconv.Atoi(m[2])
			if l.Samples < 1 || l.Samples > 1000 {
				return l, fmt.Errorf("unsupported num_samples %d", l.Samples)
			}
		}
	}

	if len(l.Channels) == 0 {
		return l, fmt.Errorf("empty default_channels")
	}

	return l, nil
}

var sourceSetting = regexp.MustCompile(`\b(rig_description|measurement_calibration_file)\s*=\s*("(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)*')`)
var jsEscapes = strings.NewReplacer(`\'`, `'`, `\/`, `/`, `\"`, `\"`, `"`, `\"`)

func SourceDetails(config []byte) (rig, calibration *string) {
	for _, m := range sourceSetting.FindAllStringSubmatch(jsComment.ReplaceAllString(string(config), "$1"), -1) {
		inner := m[2][1 : len(m[2])-1]
		value, err := strconv.Unquote(`"` + jsEscapes.Replace(inner) + `"`)
		if err != nil {
			value = inner
		}
		var p *string
		if value != "" {
			p = &value
		}
		if m[1] == "rig_description" {
			rig = p
		} else {
			calibration = p
		}
	}
	return
}
