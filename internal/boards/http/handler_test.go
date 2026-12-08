package http

import (
	"strings"
	"testing"

	"github.com/labstack/echo/v5"

	"github.com/nrf24l01/actfb/internal/boards"
)

func TestRegisterRoutesExactFirstSliceCount(t *testing.T) {
	router := echo.New()
	handler := NewHandler(boards.NewService(nil, nil, nil, nil), nil)
	handler.RegisterRoutes(router)

	count := 0
	for _, route := range router.Router().Routes() {
		if strings.HasPrefix(route.Path, "/api/v2/boards") ||
			strings.HasPrefix(route.Path, "/api/v2/admin/boards") {
			count++
		}
	}
	// 79 routes before code-only enrollment plus the three additive enrollment
	// routes: the canonical POST /boards/join and the admin join-code
	// status/generate pair. The additive scoreboard matrix adds one read route.
	if count != 83 {
		t.Fatalf("registered board routes = %d, want 83", count)
	}
}
