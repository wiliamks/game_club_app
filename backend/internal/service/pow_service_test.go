package service

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strconv"
	"strings"
	"testing"
	"time"
)

// Helper to solve PoW challenge in test
func solveChallenge(salt string, difficulty int) string {
	prefix := strings.Repeat("0", difficulty)
	for i := 0; i < 500000; i++ {
		nonce := strconv.Itoa(i)
		data := fmt.Sprintf("%s:%s", salt, nonce)
		hash := sha256.Sum256([]byte(data))
		if strings.HasPrefix(hex.EncodeToString(hash[:]), prefix) {
			return nonce
		}
	}
	return ""
}

func TestPoWService(t *testing.T) {
	pow := NewPoWService()
	ip := "127.0.0.1"

	// 1. Initial state: no failure, no PoW required
	if pow.IsPoWRequired(ip) {
		t.Error("expected PoW not to be required initially")
	}

	// 2. Record 1 failure -> PoW now required
	count := pow.RecordFailure(ip)
	if count != 1 {
		t.Errorf("expected 1 failure, got %d", count)
	}
	if !pow.IsPoWRequired(ip) {
		t.Error("expected PoW to be required after 1 failure")
	}

	// 3. Generate challenge
	challenge := pow.GenerateChallenge(ip)
	if challenge.Difficulty != 4 {
		t.Errorf("expected difficulty 4, got %d", challenge.Difficulty)
	}
	if challenge.Salt == "" || challenge.Signature == "" {
		t.Error("expected non-empty salt and signature")
	}

	// 4. Solve challenge
	nonce := solveChallenge(challenge.Salt, challenge.Difficulty)
	if nonce == "" {
		t.Fatal("failed to solve challenge within iteration limit")
	}

	sol := &PoWSolution{
		Salt:      challenge.Salt,
		Nonce:     nonce,
		ExpiresAt: challenge.ExpiresAt,
		Signature: challenge.Signature,
	}

	// 5. Verify valid solution
	valid, errReason := pow.VerifySolution(ip, sol)
	if !valid {
		t.Fatalf("expected solution to be valid, got false: %s", errReason)
	}

	// 6. Replay attack: verify same solution again -> must be rejected
	validReplay, _ := pow.VerifySolution(ip, sol)
	if validReplay {
		t.Error("expected replay of solution to be rejected")
	}

	// 7. Tampered signature test
	badSigSol := &PoWSolution{
		Salt:      challenge.Salt,
		Nonce:     nonce,
		ExpiresAt: challenge.ExpiresAt,
		Signature: "tampered_signature_12345",
	}
	validBadSig, _ := pow.VerifySolution(ip, badSigSol)
	if validBadSig {
		t.Error("expected tampered signature to be rejected")
	}

	// 8. Expired challenge test
	expiredChallenge := pow.GenerateChallenge(ip)
	expiredChallenge.ExpiresAt = time.Now().Add(-1 * time.Minute).Unix()
	expiredSol := &PoWSolution{
		Salt:      expiredChallenge.Salt,
		Nonce:     nonce,
		ExpiresAt: expiredChallenge.ExpiresAt,
		Signature: expiredChallenge.Signature,
	}
	validExpired, _ := pow.VerifySolution(ip, expiredSol)
	if validExpired {
		t.Error("expected expired challenge to be rejected")
	}

	// 9. Reset failures
	pow.ResetFailures(ip)
	if pow.IsPoWRequired(ip) {
		t.Error("expected PoW not to be required after reset")
	}
}
