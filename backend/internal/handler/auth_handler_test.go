package handler

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"gamer-club/backend/internal/models"
	"gamer-club/backend/internal/service"
)

// mockUserAuthService implements service.UserService for auth handler testing
type mockUserAuthService struct {
	validUser *models.User
	validPass string
}

func (m *mockUserAuthService) Authenticate(username, password string) (string, *models.User, error) {
	if username == m.validUser.Username && password == m.validPass {
		return "mock_token_123", m.validUser, nil
	}
	return "", nil, fmt.Errorf("invalid username or password")
}

func (m *mockUserAuthService) CreateUser(dto *models.CreateUserDTO) (*models.User, error) { return nil, nil }
func (m *mockUserAuthService) UpdateUser(id int, dto *models.UserUpdateDTO) error         { return nil }
func (m *mockUserAuthService) DeleteUser(id int) error                                   { return nil }
func (m *mockUserAuthService) GetAllUsers() ([]*models.User, error)                      { return nil, nil }
func (m *mockUserAuthService) GetUserByID(id int) (*models.User, error)                  { return nil, nil }
func (m *mockUserAuthService) ValidateToken(tokenStr string) (*models.User, error)       { return nil, nil }
func (m *mockUserAuthService) GenerateTokenForUser(u *models.User) (string, error)       { return "", nil }

func solveTestPoW(salt string, difficulty int) string {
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

func TestAuthHandler_PoWWorkflow(t *testing.T) {
	userSvc := &mockUserAuthService{
		validUser: &models.User{ID: 1, Username: "admin", Role: "admin"},
		validPass: "admin",
	}
	powSvc := service.NewPoWService()
	h := NewAuthHandler(userSvc, powSvc)

	// 1. Initial attempt with wrong password
	reqBody1, _ := json.Marshal(map[string]string{
		"username": "admin",
		"password": "wrongpassword",
	})
	req1 := httptest.NewRequest("POST", "/api/auth/login", bytes.NewBuffer(reqBody1))
	req1.RemoteAddr = "10.0.0.1:1234"
	rr1 := httptest.NewRecorder()

	h.Login(rr1, req1)
	if rr1.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 Unauthorized on first failed attempt, got %d", rr1.Code)
	}

	var resp1 struct {
		Error           string                `json:"error"`
		CaptchaRequired bool                  `json:"captcha_required"`
		PoWChallenge    *service.PoWChallenge `json:"pow_challenge"`
	}
	if err := json.NewDecoder(rr1.Body).Decode(&resp1); err != nil {
		t.Fatalf("failed to decode response: %v", err)
	}

	if !resp1.CaptchaRequired || resp1.PoWChallenge == nil {
		t.Fatal("expected captcha_required to be true and pow_challenge to be present after 1st failure")
	}

	// 2. Second attempt with wrong password WITHOUT solving PoW -> must be rejected
	reqBody2, _ := json.Marshal(map[string]string{
		"username": "admin",
		"password": "wrongpassword2",
	})
	req2 := httptest.NewRequest("POST", "/api/auth/login", bytes.NewBuffer(reqBody2))
	req2.RemoteAddr = "10.0.0.1:1234"
	rr2 := httptest.NewRecorder()

	h.Login(rr2, req2)
	if rr2.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 Unauthorized when PoW solution is missing, got %d", rr2.Code)
	}

	// 3. Third attempt: solve PoW and provide CORRECT credentials -> must succeed (200 OK)
	nonce := solveTestPoW(resp1.PoWChallenge.Salt, resp1.PoWChallenge.Difficulty)
	if nonce == "" {
		t.Fatal("failed to solve PoW challenge in test")
	}

	reqBody3, _ := json.Marshal(map[string]interface{}{
		"username": "admin",
		"password": "admin",
		"pow": map[string]interface{}{
			"salt":       resp1.PoWChallenge.Salt,
			"nonce":      nonce,
			"expires_at": resp1.PoWChallenge.ExpiresAt,
			"signature":  resp1.PoWChallenge.Signature,
		},
	})
	req3 := httptest.NewRequest("POST", "/api/auth/login", bytes.NewBuffer(reqBody3))
	req3.RemoteAddr = "10.0.0.1:1234"
	rr3 := httptest.NewRecorder()

	h.Login(rr3, req3)
	if rr3.Code != http.StatusOK {
		t.Fatalf("expected 200 OK after solving PoW with correct credentials, got %d (body: %s)", rr3.Code, rr3.Body.String())
	}

	var resp3 struct {
		Token string       `json:"token"`
		User  *models.User `json:"user"`
	}
	if err := json.NewDecoder(rr3.Body).Decode(&resp3); err != nil {
		t.Fatalf("failed to decode success response: %v", err)
	}
	if resp3.Token == "" || resp3.User.Username != "admin" {
		t.Error("expected valid token and admin user in response")
	}

	// 4. Verify that failures were reset: PoW should no longer be required
	if powSvc.IsPoWRequired("10.0.0.1") {
		t.Error("expected PoW requirement to be cleared after successful login")
	}
}
