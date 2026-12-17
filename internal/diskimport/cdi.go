// Package diskimport bridges verified disk artifacts into provider
// materializations: for KubeVirt a CDI DataVolume import that lands the
// digest-verified bytes into a source PVC the VM driver can clone from; for
// Proxmox the managed-template preparation contract (implemented by the
// trusted operator path, not this package).
package diskimport

import (
	"fmt"
	"strings"

	"github.com/nrf24l01/actfb/internal/runtime"
)

// ImportSource describes one verified disk artifact.
type ImportSource struct {
	// Digest is the content-addressed artifact digest (sha256:...).
	Digest string
	// Endpoint is the trusted internal URL the CDI importer pulls from (an
	// object-storage URL scoped to the artifact, never a user-supplied value).
	Endpoint string
	// Format is the disk format the artifact was inspected as.
	Format string
	// VirtualBytes is the guest-visible size the PVC must hold.
	VirtualBytes int64
	// CertConfigMap names the operator-provisioned TLS trust bundle for the
	// endpoint (empty for plain HTTP inside the cluster).
	CertConfigMap string
}

// CertConfigMapOrEmpty returns the configured TLS trust bundle reference.
func (s ImportSource) CertConfigMapOrEmpty() string {
	if s.CertConfigMap == "" {
		return ""
	}
	return s.CertConfigMap
}

// CDIDataVolume renders the CDI DataVolume manifest that imports one verified
// disk into an approved source PVC. The caller (trusted worker/operator path)
// applies it; this package never talks to a cluster.
func CDIDataVolume(namespace, name string, source ImportSource) (map[string]any, error) {
	if !validDigest(source.Digest) {
		return nil, fmt.Errorf("diskimport: artifact digest %q is not a sha256 reference", source.Digest)
	}
	if strings.ContainsAny(namespace, "/\\") || namespace == "" || len(namespace) > 63 {
		return nil, fmt.Errorf("diskimport: namespace %q is not a DNS label", namespace)
	}
	if !validName(name) {
		return nil, fmt.Errorf("diskimport: name %q is not a DNS subdomain label", name)
	}
	if source.VirtualBytes <= 0 {
		return nil, fmt.Errorf("diskimport: virtual size %d is not a positive disk size", source.VirtualBytes)
	}
	storageSize := fmt.Sprintf("%dMi", (source.VirtualBytes+(1<<20)-1)/(1<<20))
	return map[string]any{
		"apiVersion": "cdi.kubevirt.io/v1beta1",
		"kind":       "DataVolume",
		"metadata": map[string]any{
			"name":      name,
			"namespace": namespace,
			"labels": map[string]string{
				runtime.LabelManaged: "true",
				"actfb.disk.digest":  source.Digest,
				"actfb.disk.format":  source.Format,
			},
			"annotations": map[string]string{
				// The importer authenticates against the trusted endpoint; the
				// secret reference is operator-provisioned, never per-request.
				"cdi.kubevirt.io/storage.bind.immediate-requested": "true",
			},
		},
		"spec": map[string]any{
			"source": map[string]any{
				"http": map[string]any{
					"url": source.Endpoint,
					"certConfigMap": source.CertConfigMapOrEmpty(),
				},
			},
			"pvc": map[string]any{
				"accessModes": []string{"ReadWriteOnce"},
				"resources": map[string]any{
					"requests": map[string]string{"storage": storageSize},
				},
			},
		},
	}, nil
}


// validDigest checks the canonical sha256 digest form.
func validDigest(digest string) bool {
	if !strings.HasPrefix(digest, "sha256:") || len(digest) != 71 {
		return false
	}
	for _, r := range digest[7:] {
		if !((r >= '0' && r <= '9') || (r >= 'a' && r <= 'f')) {
			return false
		}
	}
	return true
}

// validName checks a DNS-1123 label/subdomain-safe name.
func validName(name string) bool {
	if name == "" || len(name) > 253 {
		return false
	}
	for _, r := range name {
		if !((r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '.') {
			return false
		}
	}
	return true
}
