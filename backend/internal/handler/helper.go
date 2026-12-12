package handler

import (
	"encoding/json"
	"log"
	"net/http"
)

// RespondJSON sends a JSON response with a status code
func RespondJSON(w http.ResponseWriter, status int, data interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

// RespondError sends an error message formatted as JSON.
// For internal server errors (500), logs details internally and returns a sanitized generic message to prevent information disclosure.
func RespondError(w http.ResponseWriter, status int, message string) {
	if status == http.StatusInternalServerError {
		log.Printf("[SERVER ERROR] %s", message)
		message = "internal server error"
	}
	RespondJSON(w, status, map[string]string{"error": message})
}
