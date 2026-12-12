package service

import (
	"errors"
	"fmt"
	"log"
	"strings"
	"time"
	"unicode/utf8"

	"gamer-club/backend/internal/models"
	"gamer-club/backend/internal/repository"
)

// GameService defines the business logic interface for games and reviews
type GameService interface {
	ListGames() ([]*models.Game, error)
	GetGameDetails(gameID int, userID int) (*models.GameDetailsDTO, error)
	SubmitReview(userID int, username string, gameID int, r *models.Review) error
	SetActiveGame(gameID int) error
	DeactivateActiveGame() error
	DeleteReview(userID, gameID int) error
	DeleteGame(id int) error
	UpdateGame(id int, dto *models.UpdateGameDTO) (*models.Game, error)
	ToggleReaction(reviewID, userID int, emoji string) error
}

type gameService struct {
	repo       repository.GameRepository
	igdbClient IGDBClient
}

// NewGameService creates a new GameService implementation
func NewGameService(repo repository.GameRepository, igdbClient IGDBClient) GameService {
	return &gameService{
		repo:       repo,
		igdbClient: igdbClient,
	}
}

func (s *gameService) ListGames() ([]*models.Game, error) {
	games, err := s.repo.GetAllGames()
	if err != nil {
		return nil, err
	}

	for _, g := range games {
		reviews, err := s.repo.GetReviewsByGameID(g.ID)
		if err == nil && len(reviews) > 0 {
			avg := s.calculateAverages(reviews)
			g.AverageScore = avg.Overall
		}
	}

	return games, nil
}

func (s *gameService) ToggleReaction(reviewID, userID int, emoji string) error {
	runeCount := utf8.RuneCountInString(emoji)
	if runeCount == 0 || runeCount > 4 {
		return errors.New("invalid or unsupported emoji reaction length")
	}
	return s.repo.ToggleReaction(reviewID, userID, emoji)
}

func (s *gameService) GetGameDetails(gameID int, userID int) (*models.GameDetailsDTO, error) {
	// 1. Check if game exists in local DB
	g, err := s.repo.GetGameByID(gameID)
	if err != nil {
		return nil, err
	}

	// If game does not exist locally or is missing TimeToBeat metadata, fetch from IGDB and update local DB
	if g == nil || (g.TimeToBeat == "" && g.TimeToBeatNormal == "") {
		igdbGame, err := s.igdbClient.GetGameDetails(gameID)
		if err == nil && igdbGame != nil {
			if g == nil {
				g = igdbGame
			} else {
				if g.TimeToBeat == "" {
					g.TimeToBeat = igdbGame.TimeToBeat
				}
				if g.TimeToBeatNormal == "" {
					g.TimeToBeatNormal = igdbGame.TimeToBeatNormal
				}
				if g.TimeToBeatHastily == "" {
					g.TimeToBeatHastily = igdbGame.TimeToBeatHastily
				}
				if g.TimeToBeatCompletely == "" {
					g.TimeToBeatCompletely = igdbGame.TimeToBeatCompletely
				}
			}
			_ = s.repo.SaveGame(g)
		} else if g == nil {
			return nil, fmt.Errorf("failed to fetch game details from IGDB: %w", err)
		}
	}

	// 2. Fetch reviews
	reviews, err := s.repo.GetReviewsByGameID(gameID)
	if err != nil {
		return nil, fmt.Errorf("failed to retrieve reviews: %w", err)
	}

	// Fetch reactions for this game
	reactions, err := s.repo.GetReactionsForGame(gameID, userID)
	if err != nil {
		log.Printf("Warning: failed to retrieve reactions for game %d: %v", gameID, err)
	} else {
		for _, r := range reviews {
			r.Reactions = reactions[r.ID]
		}
	}

	// 3. Calculate averages, excluding 0-scores per category
	averages := s.calculateAverages(reviews)

	return &models.GameDetailsDTO{
		Game:     g,
		Averages: averages,
		Reviews:  reviews,
	}, nil
}

func (s *gameService) SubmitReview(userID int, username string, gameID int, r *models.Review) error {
	if r.Gameplay < 0 || r.Gameplay > 5 ||
		r.Art < 0 || r.Art > 5 ||
		r.Story < 0 || r.Story > 5 ||
		r.Soundtrack < 0 || r.Soundtrack > 5 ||
		r.Fun < 0 || r.Fun > 5 {
		return errors.New("review ratings must be between 0 and 5")
	}

	if len(r.Title) > 200 {
		return errors.New("review title cannot exceed 200 characters")
	}
	if len(r.Comment) > 5000 {
		return errors.New("review comment cannot exceed 5000 characters")
	}
	if r.AvatarURL != "" {
		if len(r.AvatarURL) > 500 || (!strings.HasPrefix(r.AvatarURL, "http://") && !strings.HasPrefix(r.AvatarURL, "https://")) {
			return errors.New("avatar_url must start with http:// or https:// and cannot exceed 500 characters")
		}
	}

	// Ensure the game exists in our local DB before saving the review (since reviews reference games)
	g, err := s.repo.GetGameByID(gameID)
	if err != nil {
		return err
	}

	if g == nil {
		g, err = s.igdbClient.GetGameDetails(gameID)
		if err != nil {
			return fmt.Errorf("failed to import game details for review: %w", err)
		}
		if err := s.repo.SaveGame(g); err != nil {
			return fmt.Errorf("failed to save imported game for review: %w", err)
		}
	}

	r.GameID = gameID
	r.UserID = userID
	r.Username = username
	r.CreatedAt = time.Now()

	return s.repo.SaveReview(r)
}

func (s *gameService) SetActiveGame(gameID int) error {
	g, err := s.repo.GetGameByID(gameID)
	if err != nil {
		return err
	}

	// Ensure the game exists locally with TimeToBeat metadata
	if g == nil || (g.TimeToBeat == "" && g.TimeToBeatNormal == "") {
		igdbGame, err := s.igdbClient.GetGameDetails(gameID)
		if err == nil && igdbGame != nil {
			if g == nil {
				g = igdbGame
			} else {
				if g.TimeToBeat == "" {
					g.TimeToBeat = igdbGame.TimeToBeat
				}
				if g.TimeToBeatNormal == "" {
					g.TimeToBeatNormal = igdbGame.TimeToBeatNormal
				}
				if g.TimeToBeatHastily == "" {
					g.TimeToBeatHastily = igdbGame.TimeToBeatHastily
				}
				if g.TimeToBeatCompletely == "" {
					g.TimeToBeatCompletely = igdbGame.TimeToBeatCompletely
				}
			}
			if err := s.repo.SaveGame(g); err != nil {
				return fmt.Errorf("failed to save imported game: %w", err)
			}
		} else if g == nil {
			return fmt.Errorf("failed to import game details: %w", err)
		}
	}

	return s.repo.SetActiveGame(gameID)
}

func (s *gameService) DeactivateActiveGame() error {
	return s.repo.DeactivateActiveGame()
}

func (s *gameService) calculateAverages(reviews []*models.Review) *models.ReviewAverages {
	var gameplaySum, gameplayCount int
	var artSum, artCount int
	var storySum, storyCount int
	var soundtrackSum, soundtrackCount int
	var funSum, funCount int

	for _, r := range reviews {
		if r.Gameplay > 0 {
			gameplaySum += r.Gameplay
			gameplayCount++
		}
		if r.Art > 0 {
			artSum += r.Art
			artCount++
		}
		if r.Story > 0 {
			storySum += r.Story
			storyCount++
		}
		if r.Soundtrack > 0 {
			soundtrackSum += r.Soundtrack
			soundtrackCount++
		}
		if r.Fun > 0 {
			funSum += r.Fun
			funCount++
		}
	}

	averages := &models.ReviewAverages{}
	var nonZeroCategories int
	var categoryAveragesSum float64

	if gameplayCount > 0 {
		averages.Gameplay = float64(gameplaySum) / float64(gameplayCount)
		categoryAveragesSum += averages.Gameplay
		nonZeroCategories++
	}
	if artCount > 0 {
		averages.Art = float64(artSum) / float64(artCount)
		categoryAveragesSum += averages.Art
		nonZeroCategories++
	}
	if storyCount > 0 {
		averages.Story = float64(storySum) / float64(storyCount)
		categoryAveragesSum += averages.Story
		nonZeroCategories++
	}
	if soundtrackCount > 0 {
		averages.Soundtrack = float64(soundtrackSum) / float64(soundtrackCount)
		categoryAveragesSum += averages.Soundtrack
		nonZeroCategories++
	}
	if funCount > 0 {
		averages.Fun = float64(funSum) / float64(funCount)
		categoryAveragesSum += averages.Fun
		nonZeroCategories++
	}

	if nonZeroCategories > 0 {
		averages.Overall = categoryAveragesSum / float64(nonZeroCategories)
	}

	return averages
}

func (s *gameService) DeleteReview(userID, gameID int) error {
	return s.repo.DeleteReview(userID, gameID)
}

func (s *gameService) DeleteGame(id int) error {
	return s.repo.DeleteGame(id)
}

func (s *gameService) UpdateGame(id int, dto *models.UpdateGameDTO) (*models.Game, error) {
	g, err := s.repo.GetGameByID(id)
	if err != nil {
		return nil, err
	}
	if g == nil {
		return nil, errors.New("game not found")
	}

	name := strings.TrimSpace(dto.Name)
	if name == "" {
		return nil, errors.New("game name cannot be empty")
	}
	if len(name) > 200 {
		return nil, errors.New("game name cannot exceed 200 characters")
	}
	g.Name = name

	g.Summary = strings.TrimSpace(dto.Summary)

	// Update release date if provided
	if dto.ReleaseDate != "" {
		var parsedTime time.Time
		if t, err := time.Parse("2006-01-02", dto.ReleaseDate); err == nil {
			parsedTime = t
			g.ReleaseDate = &parsedTime
		} else if t, err := time.Parse(time.RFC3339, dto.ReleaseDate); err == nil {
			parsedTime = t
			g.ReleaseDate = &parsedTime
		} else {
			return nil, errors.New("invalid release date format, expected YYYY-MM-DD")
		}
	}

	// Helper to normalize hour strings
	normalizeHours := func(val string) string {
		v := strings.TrimSpace(val)
		if v == "" {
			return ""
		}
		if !strings.Contains(strings.ToLower(v), "hour") {
			return v + " hours"
		}
		return v
	}

	// Update Main Story / Normal time to beat
	mainTTB := dto.TimeToBeatNormal
	if mainTTB == "" {
		mainTTB = dto.TimeToBeat
	}
	g.TimeToBeat = normalizeHours(mainTTB)
	g.TimeToBeatNormal = normalizeHours(mainTTB)

	// Update Hastily time to beat
	g.TimeToBeatHastily = normalizeHours(dto.TimeToBeatHastily)

	// Update Completely / 100% time to beat
	g.TimeToBeatCompletely = normalizeHours(dto.TimeToBeatCompletely)

	if err := s.repo.UpdateGame(g); err != nil {
		return nil, err
	}

	return g, nil
}
