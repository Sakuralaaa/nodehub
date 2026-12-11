package main

import (
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
)

const (
	geoProbeUA       = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
	geoProbeInterval = 6 * time.Hour
)

var (
	ytGLRe          = regexp.MustCompile(`"INNERTUBE_CONTEXT_GL"\s*:\s*"([A-Za-z]{2})"`)
	metaLocRe       = regexp.MustCompile(`(?i)meta\.com/(?:[a-z]{2}-)?([a-z]{2})/legal(?:/|$|\?)`)
	metaCountryBody = regexp.MustCompile(`"country"\s*:\s*"([A-Za-z]{2})"`)
)

// GeoProbe holds the egress geo-location seen by Google and Meta from this VPS.
type GeoProbe struct {
	GoogleRegion string `json:"google_region,omitempty"`
	MetaRegion   string `json:"meta_region,omitempty"`
	CheckedAt    string `json:"checked_at,omitempty"`
}

func newGeoHTTPClient(followRedirect bool) *http.Client {
	c := &http.Client{Timeout: 12 * time.Second}
	if !followRedirect {
		c.CheckRedirect = func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		}
	}
	return c
}

func probeGeo() GeoProbe {
	g := probeGoogle(newGeoHTTPClient(true), newGeoHTTPClient(false), "https://www.youtube.com/red", "https://www.google.com/")
	m := probeMeta(newGeoHTTPClient(false), "https://www.meta.com/legal/")
	return GeoProbe{
		GoogleRegion: g,
		MetaRegion:   m,
		CheckedAt:    time.Now().UTC().Format(time.RFC3339),
	}
}

func probeGoogle(client, noRedirect *http.Client, ytURL, googleURL string) string {
	req, err := http.NewRequest("GET", ytURL, nil)
	if err == nil {
		req.Header.Set("User-Agent", geoProbeUA)
		req.Header.Set("Accept", "text/html,application/xhtml+xml")
		req.Header.Set("Accept-Language", "en-US,en;q=0.9")
		if resp, err := client.Do(req); err == nil {
			body, _ := io.ReadAll(io.LimitReader(resp.Body, 512<<10))
			resp.Body.Close()
			if m := ytGLRe.FindSubmatch(body); len(m) == 2 {
				return strings.ToUpper(string(m[1]))
			}
		}
	}
	// Fallback: check if google.com redirects to google.cn
	if googleURL != "" {
		req2, err := http.NewRequest("GET", googleURL, nil)
		if err == nil {
			req2.Header.Set("User-Agent", geoProbeUA)
			req2.Header.Set("Accept-Language", "en-US,en;q=0.9")
			if resp, err := noRedirect.Do(req2); err == nil {
				loc := strings.ToLower(resp.Header.Get("Location"))
				resp.Body.Close()
				if strings.Contains(loc, "google.cn") {
					return "CN"
				}
			}
		}
	}
	return ""
}

func probeMeta(noRedirect *http.Client, metaLegalURL string) string {
	req, err := http.NewRequest("GET", metaLegalURL, nil)
	if err != nil {
		return ""
	}
	req.Header.Set("User-Agent", geoProbeUA)
	req.Header.Set("Accept", "text/html,application/xhtml+xml")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")
	req.Header.Set("Sec-Fetch-Mode", "navigate")
	resp, err := noRedirect.Do(req)
	if err != nil {
		return ""
	}
	defer resp.Body.Close()
	if loc := resp.Header.Get("Location"); loc != "" {
		if m := metaLocRe.FindStringSubmatch(loc); len(m) == 2 {
			return strings.ToUpper(m[1])
		}
	}
	if resp.StatusCode == http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 256<<10))
		if m := metaCountryBody.FindSubmatch(body); len(m) == 2 {
			return strings.ToUpper(string(m[1]))
		}
		return "US"
	}
	return ""
}
