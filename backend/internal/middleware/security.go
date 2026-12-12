package middleware

import (
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

// MaxBodySizeMiddleware limits the maximum request body size to prevent memory exhaustion attacks
func MaxBodySizeMiddleware(maxBytes int64) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Body != nil {
				r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
			}
			next.ServeHTTP(w, r)
		})
	}
}

// RateLimiter manages in-memory IP rate limiting
type RateLimiter struct {
	mu       sync.Mutex
	visitors map[string][]time.Time
	limit    int
	window   time.Duration
}

// NewRateLimiter creates a new thread-safe rate limiter with automatic cleanup
func NewRateLimiter(limit int, window time.Duration) *RateLimiter {
	rl := &RateLimiter{
		visitors: make(map[string][]time.Time),
		limit:    limit,
		window:   window,
	}

	// Periodic cleanup of stale visitor history every 2 minutes
	go func() {
		ticker := time.NewTicker(2 * time.Minute)
		for range ticker.C {
			rl.mu.Lock()
			cutoff := time.Now().Add(-rl.window)
			for ip, times := range rl.visitors {
				var valid []time.Time
				for _, t := range times {
					if t.After(cutoff) {
						valid = append(valid, t)
					}
				}
				if len(valid) == 0 {
					delete(rl.visitors, ip)
				} else {
					rl.visitors[ip] = valid
				}
			}
			rl.mu.Unlock()
		}
	}()

	return rl
}

// GetClientIP extracts the real IP address from request headers or remote address
func GetClientIP(r *http.Request) string {
	// If behind a trusted reverse proxy like Nginx
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		parts := strings.Split(xff, ",")
		return strings.TrimSpace(parts[0])
	}
	if xrip := r.Header.Get("X-Real-IP"); xrip != "" {
		return strings.TrimSpace(xrip)
	}

	ip, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return ip
}

// Limit wraps a HandlerFunc with rate limiting
func (rl *RateLimiter) Limit(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ip := GetClientIP(r)

		rl.mu.Lock()
		now := time.Now()
		cutoff := now.Add(-rl.window)

		// Filter out timestamps outside window
		var valid []time.Time
		for _, t := range rl.visitors[ip] {
			if t.After(cutoff) {
				valid = append(valid, t)
			}
		}

		if len(valid) >= rl.limit {
			rl.mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Retry-After", "60")
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":"too many requests, please slow down"}`))
			return
		}

		// Record current request
		rl.visitors[ip] = append(valid, now)
		rl.mu.Unlock()

		next.ServeHTTP(w, r)
	}
}
