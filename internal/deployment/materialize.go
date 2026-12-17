package deployment

import (
	"context"
	"fmt"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
)

// MaterializationPublisher implements project.NativeTemplatePublisher on the
// catalog service: boot wiring adapts the deployment service onto the two
// methods the project package needs, so authoring releases materialize into
// immutable native template versions without the project package importing
// the deployment service.
type MaterializationPublisher struct {
	service *Service
}

// NewMaterializationPublisher wires the adapter.
func NewMaterializationPublisher(service *Service) *MaterializationPublisher {
	if service == nil {
		return nil
	}
	return &MaterializationPublisher{service: service}
}

// CreateTemplateNative creates a native template whose draft is the compiled
// manifest (normalized to the canonical YAML form). The slug is derived from
// the project materialization and stays stable across releases of the same
// project+kind, so re-publishing advances the version rather than forking a
// second template.
func (p *MaterializationPublisher) CreateTemplateNative(ctx context.Context, actor authorization.Principal, slug, name, description string, manifest []byte) (uuid.UUID, error) {
	if p == nil || p.service == nil {
		return uuid.Nil, fmt.Errorf("deployment: no catalog configured")
	}
	yamlManifest, err := NormalizeJSONManifest(manifest)
	if err != nil {
		return uuid.Nil, err
	}
	// Reuse an existing materialization template by slug so versions advance
	// in one place.
	if existing, getErr := p.service.TemplateBySlug(ctx, actor, slug); getErr == nil && existing != nil {
		if err := p.service.ReplaceDraft(ctx, actor, existing.UUID, yamlManifest); err != nil {
			return uuid.Nil, err
		}
		return existing.UUID, nil
	}
	created, err := p.service.CreateTemplate(ctx, actor, CreateInput{ManifestYAML: yamlManifest})
	if err != nil {
		return uuid.Nil, err
	}
	return created.UUID, nil
}

// PublishNative validates and publishes the draft as the next immutable
// version.
func (p *MaterializationPublisher) PublishNative(ctx context.Context, actor authorization.Principal, templateID uuid.UUID) (*TemplateVersion, error) {
	if p == nil || p.service == nil {
		return nil, fmt.Errorf("deployment: no catalog configured")
	}
	return p.service.Publish(ctx, actor, templateID)
}

// TemplateBySlug loads one template by its unique slug (nil when absent).
func (s *Service) TemplateBySlug(ctx context.Context, actor authorization.Principal, slug string) (*TemplateRecord, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return nil, ErrNoDatabase
	}
	record := &TemplateRecord{}
	err := s.db.Pool.QueryRow(ctx, `
		SELECT id, slug, name, description, created_at, updated_at
		FROM deployment_templates WHERE slug = $1
	`, slug).Scan(&record.UUID, &record.Slug, &record.Name, &record.Description, &record.CreatedAt, &record.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return record, nil
}

// ReplaceDraft overwrites a template's draft with a new manifest. It is the
// materialization write path: the draft is a staging area, published versions
// stay immutable.
func (s *Service) ReplaceDraft(ctx context.Context, actor authorization.Principal, templateID uuid.UUID, manifest []byte) error {
	if _, err := s.SaveDraft(ctx, actor, templateID, manifest, nil); err != nil {
		return err
	}
	return nil
}
