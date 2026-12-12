package repository

import (
	"database/sql"
	"os"
	"testing"

	_ "github.com/mattn/go-sqlite3"
)

func TestGameRepository_Reactions(t *testing.T) {
	// Create temporary database
	dbFile := "./test_gamer_club_reactions.db"
	defer os.Remove(dbFile)

	db, err := sql.Open("sqlite3", dbFile)
	if err != nil {
		t.Fatalf("failed to open test database: %v", err)
	}
	defer db.Close()

	// Initialize schema
	queries := []string{
		`CREATE TABLE IF NOT EXISTS users (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			username TEXT UNIQUE NOT NULL,
			password TEXT NOT NULL,
			role TEXT NOT NULL CHECK(role IN ('admin', 'user')),
			avatar_url TEXT
		);`,
		`CREATE TABLE IF NOT EXISTS games (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			summary TEXT,
			cover_url TEXT,
			rating REAL,
			is_active INTEGER NOT NULL DEFAULT 1
		);`,
		`CREATE TABLE IF NOT EXISTS reviews (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			username TEXT NOT NULL,
			game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
			gameplay INTEGER NOT NULL,
			art INTEGER NOT NULL,
			story INTEGER NOT NULL,
			soundtrack INTEGER NOT NULL,
			fun INTEGER NOT NULL,
			comment TEXT,
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
			title TEXT NOT NULL DEFAULT '',
			avatar_url TEXT NOT NULL DEFAULT ''
		);`,
		`CREATE TABLE IF NOT EXISTS review_reactions (
			review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			emoji TEXT NOT NULL,
			created_at DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
			PRIMARY KEY (review_id, user_id, emoji)
		);`,
	}

	for _, q := range queries {
		if _, err := db.Exec(q); err != nil {
			t.Fatalf("failed to run schema query: %v", err)
		}
	}

	// Insert test data
	_, err = db.Exec("INSERT INTO users (id, username, password, role) VALUES (1, 'alice', 'pw', 'user')")
	if err != nil {
		t.Fatalf("failed to insert user: %v", err)
	}
	_, err = db.Exec("INSERT INTO users (id, username, password, role) VALUES (2, 'bob', 'pw', 'user')")
	if err != nil {
		t.Fatalf("failed to insert user 2: %v", err)
	}

	_, err = db.Exec("INSERT INTO games (id, name, summary, is_active) VALUES (10, 'Zelda', 'Epic', 1)")
	if err != nil {
		t.Fatalf("failed to insert game: %v", err)
	}

	_, err = db.Exec("INSERT INTO reviews (id, user_id, username, game_id, gameplay, art, story, soundtrack, fun, comment) VALUES (100, 1, 'alice', 10, 5, 5, 5, 5, 5, 'Great game!')")
	if err != nil {
		t.Fatalf("failed to insert review: %v", err)
	}

	repo := NewGameRepository(db)

	// Toggle reaction 1 (Alice adds 👍)
	err = repo.ToggleReaction(100, 1, "👍")
	if err != nil {
		t.Fatalf("failed to toggle reaction: %v", err)
	}

	// Toggle reaction 2 (Bob adds ❤️)
	err = repo.ToggleReaction(100, 2, "❤️")
	if err != nil {
		t.Fatalf("failed to toggle reaction for bob: %v", err)
	}

	// Fetch reactions and verify order
	reactionsMap, err := repo.GetReactionsForGame(10, 1)
	if err != nil {
		t.Fatalf("failed to get reactions for game: %v", err)
	}

	reactions, exists := reactionsMap[100]
	if !exists {
		t.Fatal("expected reactions for review 100, but none found")
	}

	if len(reactions) != 2 {
		t.Fatalf("expected 2 reactions, got %d", len(reactions))
	}

	// Check order of arrival: Alice added 👍 first, then Bob added ❤️.
	// So 👍 must be first, ❤️ second.
	if reactions[0].Emoji != "👍" {
		t.Errorf("expected 1st reaction to be 👍, got %s", reactions[0].Emoji)
	}
	if reactions[1].Emoji != "❤️" {
		t.Errorf("expected 2nd reaction to be ❤️, got %s", reactions[1].Emoji)
	}

	// Bob also adds 👍 (should increment 👍 count, but not change order)
	err = repo.ToggleReaction(100, 2, "👍")
	if err != nil {
		t.Fatalf("failed to toggle second 👍: %v", err)
	}

	reactionsMap, err = repo.GetReactionsForGame(10, 1)
	if err != nil {
		t.Fatalf("failed to get reactions: %v", err)
	}
	reactions = reactionsMap[100]

	if len(reactions) != 2 {
		t.Fatalf("expected 2 reaction types, got %d", len(reactions))
	}

	// 👍 should still be first because Alice's 👍 is the oldest
	if reactions[0].Emoji != "👍" || reactions[0].Count != 2 {
		t.Errorf("expected 1st reaction to be 👍 with count 2, got %s with count %d", reactions[0].Emoji, reactions[0].Count)
	}
}
