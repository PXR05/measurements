package realtime

import (
	"bufio"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestHubStreamsEvents(t *testing.T) {
	hub := NewHub()
	srv := httptest.NewServer(http.HandlerFunc(hub.ServeHTTP))
	defer srv.Close()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL, nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/event-stream") {
		t.Fatalf("content type: %q", ct)
	}
	reader := bufio.NewReader(resp.Body)
	readFrame := func() string {
		t.Helper()
		done := make(chan string, 1)
		go func() {
			var b strings.Builder
			for {
				line, err := reader.ReadString('\n')
				if err != nil {
					done <- b.String()
					return
				}
				b.WriteString(line)
				if line == "\n" {
					done <- b.String()
					return
				}
			}
		}()
		select {
		case frame := <-done:
			return frame
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for event frame")
			return ""
		}
	}

	if frame := readFrame(); !strings.Contains(frame, "event: hello") {
		t.Fatalf("expected hello frame, got %q", frame)
	}
	time.Sleep(50 * time.Millisecond)
	hub.Publish("snapshot", map[string]any{"version": 2})
	frame := readFrame()
	if !strings.Contains(frame, "event: snapshot") || !strings.Contains(frame, `"version":2`) {
		t.Fatalf("unexpected snapshot frame: %q", frame)
	}
	cancel()
}

func TestHubDropsForSlowSubscriber(t *testing.T) {
	hub := NewHub()
	events, cancel := hub.Subscribe()
	defer cancel()
	done := make(chan struct{})
	go func() {
		for i := 0; i < 500; i++ {
			hub.Publish("job", map[string]any{"i": i})
		}
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("Publish blocked on a slow subscriber")
	}
	select {
	case <-events:
	case <-time.After(2 * time.Second):
		t.Fatal("expected at least one buffered event")
	}
}
