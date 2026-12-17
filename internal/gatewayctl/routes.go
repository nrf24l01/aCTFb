package gatewayctl

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
)

// RegisterControlRoutes mounts the machine-facing control API. The caller
// supplies the base mux so the backend controls which listener this lands on
// (private control listener, never the public proxy).
func (api *ControlAPI) RegisterControlRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /control/ready", healthHandler)
	mux.HandleFunc("POST /control/v1/enroll", api.handleEnroll)
	mux.HandleFunc("GET /control/v1/snapshot", api.handleSnapshot)
	mux.HandleFunc("POST /control/v1/ack", api.handleAck)
	mux.HandleFunc("POST /control/v1/heartbeat", api.handleHeartbeat)
}

// writeControlError emits a typed error envelope.
func writeControlError(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"code": code, "message": message})
}

// resolveGateway derives the caller's identity from the TLS peer certificate.
func (api *ControlAPI) resolveGateway(r *http.Request) (*Gateway, bool) {
	if r.TLS == nil || len(r.TLS.PeerCertificates) == 0 {
		return nil, false
	}
	fingerprint, ok := FingerprintFromTLS(r.TLS.PeerCertificates[0].PublicKey)
	if !ok {
		return nil, false
	}
	gw, err := api.service.AuthenticateIdentity(r.Context(), fingerprint)
	if err != nil {
		return nil, false
	}
	return gw, true
}

func (api *ControlAPI) handleEnroll(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Token      string `json:"token"`
		PublicKey  string `json:"publicKey"`
		BuildInfo  string `json:"buildInfo,omitempty"`
		APIVersion int    `json:"apiVersion,omitempty"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 64<<10)).Decode(&body); err != nil {
		writeControlError(w, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid request body")
		return
	}
	if strings.TrimSpace(body.Token) == "" || strings.TrimSpace(body.PublicKey) == "" {
		writeControlError(w, http.StatusUnprocessableEntity, "VALIDATION_FAILED", "token and publicKey are required")
		return
	}
	gw, err := api.service.Enroll(r.Context(), body.Token, body.PublicKey)
	if err != nil {
		writeControlError(w, http.StatusUnauthorized, "ENROLLMENT_FAILED", err.Error())
		return
	}
	snapshot, snapErr := api.service.LoadSnapshot(r.Context(), gw)
	var snapshotPayload any
	if snapErr == nil {
		snapshotPayload = snapshot
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"gateway":  gw,
		"snapshot": snapshotPayload,
	})
}

func (api *ControlAPI) handleSnapshot(w http.ResponseWriter, r *http.Request) {
	gw, ok := api.resolveGateway(r)
	if !ok {
		writeControlError(w, http.StatusUnauthorized, "UNAUTHORIZED", "Gateway identity required")
		return
	}
	snapshot, err := api.service.LoadSnapshot(r.Context(), gw)
	if err != nil {
		writeControlError(w, http.StatusInternalServerError, "SNAPSHOT_FAILED", err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(snapshot)
}

func (api *ControlAPI) handleAck(w http.ResponseWriter, r *http.Request) {
	gw, ok := api.resolveGateway(r)
	if !ok {
		writeControlError(w, http.StatusUnauthorized, "UNAUTHORIZED", "Gateway identity required")
		return
	}
	var body struct {
		Revision    int64  `json:"revision"`
		FailureCode string `json:"failureCode,omitempty"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16<<10)).Decode(&body); err != nil {
		writeControlError(w, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid request body")
		return
	}
	if err := api.service.AckApplied(r.Context(), gw, body.Revision, body.FailureCode); err != nil {
		writeControlError(w, http.StatusConflict, "ACK_REJECTED", err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"acked": true, "revision": body.Revision})
}

func (api *ControlAPI) handleHeartbeat(w http.ResponseWriter, r *http.Request) {
	gw, ok := api.resolveGateway(r)
	if !ok {
		writeControlError(w, http.StatusUnauthorized, "UNAUTHORIZED", "Gateway identity required")
		return
	}
	if err := api.service.RecordHeartbeat(r.Context(), gw.ID); err != nil {
		writeControlError(w, http.StatusInternalServerError, "HEARTBEAT_FAILED", err.Error())
		return
	}
	fresh, _ := api.service.GetGateway(r.Context(), gw.ID)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"desiredRevision": fresh.DesiredRevision,
		"appliedRevision": fresh.AppliedRevision,
		"state":           fresh.State,
	})
}
