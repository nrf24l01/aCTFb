package http

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"sort"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/project"
)

// stagedImportTTL bounds how long an analyzed package stays applicable.
const stagedImportTTL = 30 * time.Minute

// stagedStore holds analyzed package trees in memory between the analyze and
// apply calls. Entries expire and the store never grows beyond a bounded
// number of staged imports; the S2 durable uploads path supersedes this for
// large artifacts.
type stagedStore struct {
	mu      sync.Mutex
	entries map[uuid.UUID]*project.StagedImport
	max     int
}

func newStagedStore() *stagedStore {
	return &stagedStore{entries: make(map[uuid.UUID]*project.StagedImport, 8), max: 32}
}

// planHashOf derives the plan hash from the classification and tree shape so
// apply can prove the reviewer saw exactly this plan.
func planHashOf(classification *project.PackageClassification, tree map[string]project.CommitFile) string {
	hash := sha256.New()
	paths := make([]string, 0, len(tree))
	for path := range tree {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	hash.Write([]byte(fmt.Sprintf("%d", len(paths))))
	hash.Write([]byte(classification.Root.Kind))
	hash.Write([]byte(classification.Root.File))
	for _, path := range paths {
		hash.Write([]byte(path))
		hash.Write([]byte{0})
	}
	return hex.EncodeToString(hash.Sum(nil))
}

// put stages one analyzed import, evicting expired entries first.
func (s *stagedStore) put(tree map[string]project.CommitFile, classification *project.PackageClassification) *project.StagedImport {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	for id, entry := range s.entries {
		if now.After(entry.ExpiresAt) {
			delete(s.entries, id)
		}
	}
	if len(s.entries) >= s.max {
		// Evict the oldest entry when still full.
		var oldestID uuid.UUID
		var oldest time.Time
		first := true
		for id, entry := range s.entries {
			if first || entry.ExpiresAt.Before(oldest) {
				oldestID, oldest, first = id, entry.ExpiresAt, false
			}
		}
		delete(s.entries, oldestID)
	}
	staged := &project.StagedImport{
		ID:        uuid.New(),
		PlanHash:  planHashOf(classification, tree),
		Tree:      tree,
		ExpiresAt: now.Add(stagedImportTTL),
	}
	s.entries[staged.ID] = staged
	return staged
}

// take removes and returns one staged import when the plan hash matches.
func (s *stagedStore) take(id uuid.UUID, planHash string) (*project.StagedImport, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	entry, ok := s.entries[id]
	if !ok || time.Now().After(entry.ExpiresAt) {
		delete(s.entries, id)
		return nil, project.ErrValidation
	}
	if entry.PlanHash != planHash {
		return nil, project.ErrStaleRevision
	}
	delete(s.entries, id)
	return entry, nil
}

// stagedImport stages the tree and classification for later apply.
func (h *Handler) stagedImport(tree map[string]project.CommitFile, classification *project.PackageClassification) *project.StagedImport {
	if h.staged == nil {
		h.staged = newStagedStore()
	}
	return h.staged.put(tree, classification)
}

// applyStagedImport validates the staged plan and writes the tree into the
// project draft with compare-and-swap.
func (h *Handler) applyStagedImport(
	actor authorization.Principal,
	importID string,
	planHash string,
	projectID uuid.UUID,
	expectedRevision int64,
) ([]project.DraftPath, error) {
	if h.staged == nil {
		return nil, project.ErrValidation
	}
	id, err := uuid.Parse(importID)
	if err != nil {
		return nil, project.ErrValidation
	}
	staged, err := h.staged.take(id, planHash)
	if err != nil {
		return nil, err
	}
	paths := make([]project.DraftPath, 0, len(staged.Tree))
	for _, path := range sortedTreePaths(staged.Tree) {
		file := staged.Tree[path]
		paths = append(paths, project.DraftPath{Path: path, Mode: file.Mode, Content: file.Content})
	}
	if applier, ok := h.service.(DraftApplier); ok {
		if err := applier.ApplyDraft(actor, projectID, expectedRevision, paths); err != nil {
			return nil, err
		}
		return paths, nil
	}
	return paths, project.ErrNoApplier
}

// DraftApplier is the optional direct-apply extension of the service.
type DraftApplier interface {
	ApplyDraft(actor authorization.Principal, projectID uuid.UUID, expectedRevision int64, paths []project.DraftPath) error
}

func sortedTreePaths(tree map[string]project.CommitFile) []string {
	paths := make([]string, 0, len(tree))
	for path := range tree {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	return paths
}
