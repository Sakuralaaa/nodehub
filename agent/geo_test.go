package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestProbeGoogleYouTubeGL(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(200)
		_, _ = w.Write([]byte(`<html><script>ytcfg.set({"INNERTUBE_CONTEXT_GL":"CN"});</script></html>`))
	}))
	defer srv.Close()

	got := probeGoogle(srv.Client(), srv.Client(), srv.URL, "")
	if got != "CN" {
		t.Fatalf("expected CN, got %q", got)
	}
}

func TestProbeGoogleFallbackRedirect(t *testing.T) {
	yt := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(500)
	}))
	defer yt.Close()
	gg := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "https://www.google.cn/", http.StatusFound)
	}))
	defer gg.Close()

	noRedir := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	got := probeGoogle(yt.Client(), noRedir, yt.URL, gg.URL)
	if got != "CN" {
		t.Fatalf("expected CN from redirect fallback, got %q", got)
	}
}

func TestProbeMetaRedirectAndBody(t *testing.T) {
	cases := []struct {
		name     string
		location string
		body     string
		want     string
	}{
		{"cn_redirect", "https://www.meta.com/cn/legal/", "", "CN"},
		{"jp_redirect", "https://www.meta.com/jp/legal/", "", "JP"},
		{"en_gb_redirect", "https://www.meta.com/en-gb/legal/", "", "GB"},
		{"body_country", "", `{"country":"es"}`, "ES"},
		{"us_default", "", `<html>meta legal</html>`, "US"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if tc.location != "" {
					w.Header().Set("Location", tc.location)
					w.WriteHeader(http.StatusFound)
					return
				}
				w.WriteHeader(http.StatusOK)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer srv.Close()
			noRedir := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
			got := probeMeta(noRedir, srv.URL)
			if got != tc.want {
				t.Fatalf("expected %q, got %q", tc.want, got)
			}
		})
	}
}
