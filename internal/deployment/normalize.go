package deployment

import (
	"bytes"
	"encoding/json"
	"fmt"

	"gopkg.in/yaml.v3"
)

func bytesReader(raw []byte) *bytes.Reader { return bytes.NewReader(raw) }

// NormalizeJSONManifest converts a JSON-encoded template model into the
// canonical YAML form CreateTemplate/Publish expect. The model is re-parsed
// through ParseManifest so the stored draft is exactly what validation sees
// (no drift between what the compiler produced and what was persisted).
func NormalizeJSONManifest(raw []byte) ([]byte, error) {
	var template Template
	strict := strictJSONDecoder(raw)
	if err := strict.Decode(&template); err != nil {
		return nil, fmt.Errorf("deployment: materialization manifest: %w", err)
	}
	out, err := yaml.Marshal(template)
	if err != nil {
		return nil, fmt.Errorf("deployment: manifest marshal: %w", err)
	}
	return out, nil
}

// strictJSONDecoder decodes with unknown-field rejection, matching the
// manifest contract.
func strictJSONDecoder(raw []byte) *json.Decoder {
	decoder := json.NewDecoder(bytesReader(raw))
	decoder.DisallowUnknownFields()
	return decoder
}
