package middleware

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestMaxBodySizeMiddleware(t *testing.T) {
	// 100 bytes limit
	handler := MaxBodySizeMiddleware(100)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, err := io.ReadAll(r.Body)
		if err != nil {
			http.Error(w, "payload too large", http.StatusRequestEntityTooLarge)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))

	// Test smaller payload (allowed)
	reqSmall := httptest.NewRequest("POST", "/test", bytes.NewBuffer(make([]byte, 50)))
	rrSmall := httptest.NewRecorder()
	handler.ServeHTTP(rrSmall, reqSmall)
	if rrSmall.Code != http.StatusOK {
		t.Errorf("expected 200 OK for small payload, got %d", rrSmall.Code)
	}

	// Test oversized payload (rejected)
	reqBig := httptest.NewRequest("POST", "/test", bytes.NewBuffer(make([]byte, 200)))
	rrBig := httptest.NewRecorder()
	handler.ServeHTTP(rrBig, reqBig)
	if rrBig.Code != http.StatusRequestEntityTooLarge {
		t.Errorf("expected 413 Request Entity Too Large, got %d", rrBig.Code)
	}
}

func TestRateLimiter(t *testing.T) {
	// Limit: 3 requests per 10 seconds
	limiter := NewRateLimiter(3, 10*time.Second)

	handler := limiter.Limit(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	for i := 1; i <= 3; i++ {
		req := httptest.NewRequest("GET", "/test", nil)
		req.RemoteAddr = "192.168.1.100:1234"
		rr := httptest.NewRecorder()
		handler(rr, req)
		if rr.Code != http.StatusOK {
			t.Fatalf("request %d should have succeeded, got status %d", i, rr.Code)
		}
	}

	// 4th request must be rate limited (429)
	req4 := httptest.NewRequest("GET", "/test", nil)
	req4.RemoteAddr = "192.168.1.100:1234"
	rr4 := httptest.NewRecorder()
	handler(rr4, req4)
	if rr4.Code != http.StatusTooManyRequests {
		t.Errorf("expected 429 Too Many Requests, got %d", rr4.Code)
	}

	// Different IP should still succeed
	reqOtherIP := httptest.NewRequest("GET", "/test", nil)
	reqOtherIP.RemoteAddr = "192.168.1.200:1234"
	rrOther := httptest.NewRecorder()
	handler(rrOther, reqOtherIP)
	if rrOther.Code != http.StatusOK {
		t.Errorf("expected 200 OK for different IP, got %d", rrOther.Code)
	}
}
