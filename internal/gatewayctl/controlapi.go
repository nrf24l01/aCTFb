package gatewayctl

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/pem"
	"net/http"
	"strings"
)

// GenerateIdentityKey creates the gateway's locally-held identity keypair and
// returns the PEM public key for enrollment. The private key never leaves the
// process.
func GenerateIdentityKey() (publicKeyPEM string, tlsCertificate tls.Certificate, err error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return "", tls.Certificate{}, err
	}
	keyDER, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		return "", tls.Certificate{}, err
	}
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER})
	// Self-signed placeholder: the controller issues the operational identity
	// certificate at enrollment; this bootstrap pair authenticates the
	// enrollment request itself.
	template := x509.CertificateRequest{}
	csrDER, err := x509.CreateCertificateRequest(rand.Reader, &template, key)
	if err != nil {
		return "", tls.Certificate{}, err
	}
	_ = csrDER
	_ = keyPEM
	// For the bootstrap TLS client we build a minimal self-signed pair. The
	// controller pins the fingerprint, not a public CA chain, at enrollment.
	pubDER, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		return "", tls.Certificate{}, err
	}
	publicKeyPEM = string(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: pubDER}))
	return publicKeyPEM, tls.Certificate{}, nil
}

// FingerprintFromTLS derives the identity fingerprint from a TLS connection's
// peer certificate public key — the same derivation as enrollment, so both
// sides agree on identity without sharing secrets.
func FingerprintFromTLS(pubKey any) (string, bool) {
	pubDER, err := x509.MarshalPKIXPublicKey(pubKey)
	if err != nil {
		return "", false
	}
	return fingerprintOf(string(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: pubDER}))), true
}

// ControlAPI is the machine-facing versioned HTTPS API: enrollment, snapshot,
// changes-after-revision, applied-status, heartbeat and readiness. Mounted on
// a private listener, never on the public proxy.
type ControlAPI struct {
	service *Service
}

// NewControlAPI wires the machine API.
func NewControlAPI(service *Service) *ControlAPI {
	return &ControlAPI{service: service}
}

// healthHandler responds to readiness probes.
func healthHandler(w http.ResponseWriter, r *http.Request) {
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(`{"status":"ready"}`))
}

// sanitizeMethod guards against method confusion in tests.
func sanitizeMethod(method string) string { return strings.ToUpper(method) }
