package service

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"sync"
	"time"
)

// PoWChallenge represents a cryptographic Proof-of-Work challenge sent to the client
type PoWChallenge struct {
	Salt       string `json:"salt"`
	Difficulty int    `json:"difficulty"` // Number of leading hex zeros required (e.g. 4 = "0000")
	ExpiresAt  int64  `json:"expires_at"` // Unix timestamp in seconds
	Signature  string `json:"signature"`  // HMAC signature binding challenge to IP and timestamp
}

// PoWSolution represents the client's computed answer to the challenge
type PoWSolution struct {
	Salt      string `json:"salt"`
	Nonce     string `json:"nonce"`
	ExpiresAt int64  `json:"expires_at"`
	Signature string `json:"signature"`
}

// PoWService manages rate of failures and Proof-of-Work challenge lifecycle
type PoWService interface {
	RecordFailure(ip string) int
	GetFailures(ip string) int
	ResetFailures(ip string)
	IsPoWRequired(ip string) bool
	GenerateChallenge(ip string) *PoWChallenge
	VerifySolution(ip string, sol *PoWSolution) (bool, string)
}

type failureRecord struct {
	count     int
	updatedAt time.Time
}

type powService struct {
	mu           sync.Mutex
	failures     map[string]*failureRecord
	usedSignatures map[string]time.Time
	secretKey    []byte
}

// NewPoWService creates a new PoWService
func NewPoWService() PoWService {
	// Generate random 32-byte secret for HMAC signing of challenges
	key := make([]byte, 32)
	_, _ = rand.Read(key)

	ps := &powService{
		failures:       make(map[string]*failureRecord),
		usedSignatures: make(map[string]time.Time),
		secretKey:      key,
	}

	// Background cleanup of expired failure records and used signatures every 2 minutes
	go func() {
		ticker := time.NewTicker(2 * time.Minute)
		for range ticker.C {
			ps.mu.Lock()
			now := time.Now()
			for ip, rec := range ps.failures {
				if now.Sub(rec.updatedAt) > 15*time.Minute {
					delete(ps.failures, ip)
				}
			}
			for sig, exp := range ps.usedSignatures {
				if now.After(exp) {
					delete(ps.usedSignatures, sig)
				}
			}
			ps.mu.Unlock()
		}
	}()

	return ps
}

func (s *powService) RecordFailure(ip string) int {
	s.mu.Lock()
	defer s.mu.Unlock()

	rec, exists := s.failures[ip]
	if !exists {
		rec = &failureRecord{count: 0}
		s.failures[ip] = rec
	}
	rec.count++
	rec.updatedAt = time.Now()
	return rec.count
}

func (s *powService) GetFailures(ip string) int {
	s.mu.Lock()
	defer s.mu.Unlock()

	if rec, exists := s.failures[ip]; exists {
		// Auto-reset if inactive for more than 15 minutes
		if time.Since(rec.updatedAt) > 15*time.Minute {
			delete(s.failures, ip)
			return 0
		}
		return rec.count
	}
	return 0
}

func (s *powService) ResetFailures(ip string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.failures, ip)
}

func (s *powService) IsPoWRequired(ip string) bool {
	return s.GetFailures(ip) >= 1
}

func (s *powService) getDifficulty(ip string) int {
	failures := s.GetFailures(ip)
	if failures >= 4 {
		return 5 // 5 leading zeros (~1M hashes, ~1-2s computation for heavy abusers)
	}
	return 4 // 4 leading zeros (~65k hashes, ~50-100ms computation for first-time failure)
}

func (s *powService) computeSignature(salt string, expiresAt int64, ip string, difficulty int) string {
	h := hmac.New(sha256.New, s.secretKey)
	payload := fmt.Sprintf("%s:%d:%s:%d", salt, expiresAt, ip, difficulty)
	h.Write([]byte(payload))
	return hex.EncodeToString(h.Sum(nil))
}

func (s *powService) GenerateChallenge(ip string) *PoWChallenge {
	// Generate 16 bytes of random salt
	saltBytes := make([]byte, 16)
	_, _ = rand.Read(saltBytes)
	salt := hex.EncodeToString(saltBytes)

	expiresAt := time.Now().Add(5 * time.Minute).Unix()
	difficulty := s.getDifficulty(ip)
	sig := s.computeSignature(salt, expiresAt, ip, difficulty)

	return &PoWChallenge{
		Salt:       salt,
		Difficulty: difficulty,
		ExpiresAt:  expiresAt,
		Signature:  sig,
	}
}

func (s *powService) VerifySolution(ip string, sol *PoWSolution) (bool, string) {
	if sol == nil || sol.Salt == "" || sol.Nonce == "" || sol.Signature == "" {
		return false, "missing proof-of-work solution"
	}

	now := time.Now().Unix()
	if now > sol.ExpiresAt {
		return false, "proof-of-work challenge has expired"
	}

	difficulty := s.getDifficulty(ip)

	// Verify HMAC signature
	expectedSig := s.computeSignature(sol.Salt, sol.ExpiresAt, ip, difficulty)
	if !hmac.Equal([]byte(expectedSig), []byte(sol.Signature)) {
		// Also try difficulty 4 if current is 5, in case the challenge was issued right before failure count incremented
		if difficulty == 5 {
			expectedSig4 := s.computeSignature(sol.Salt, sol.ExpiresAt, ip, 4)
			if hmac.Equal([]byte(expectedSig4), []byte(sol.Signature)) {
				difficulty = 4
			} else {
				return false, "invalid proof-of-work signature"
			}
		} else {
			return false, "invalid proof-of-work signature"
		}
	}

	s.mu.Lock()
	// Replay attack prevention: ensure this challenge signature wasn't used already
	if _, used := s.usedSignatures[sol.Signature]; used {
		s.mu.Unlock()
		return false, "proof-of-work challenge has already been used"
	}
	s.usedSignatures[sol.Signature] = time.Unix(sol.ExpiresAt, 0)
	s.mu.Unlock()

	// Verify the hash condition: sha256(salt + ":" + nonce) must have `difficulty` leading zeros
	data := fmt.Sprintf("%s:%s", sol.Salt, sol.Nonce)
	hash := sha256.Sum256([]byte(data))
	hashHex := hex.EncodeToString(hash[:])

	prefix := strings.Repeat("0", difficulty)
	if !strings.HasPrefix(hashHex, prefix) {
		return false, fmt.Sprintf("invalid proof-of-work solution (expected %s... prefix)", prefix)
	}

	return true, ""
}
