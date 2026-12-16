package deployment

import (
	"context"
	"testing"
)

// mixedLabManifest is the mixed container+VM lab from the pack: two networks,
// one container (two NICs) and one VM (two NICs, static addresses).
func mixedLabManifest() string {
	return `apiVersion: actfb.dev/v1alpha1
kind: DeploymentTemplate
metadata:
  name: Mixed lab
  slug: mixed-lab
  description: Container and VM on shared named networks
networks:
  front:
    ipv4: 10.10.1.0/24
    dhcp: false
    internet: false
  data:
    ipv4: 10.10.2.0/24
    dhcp: false
    internet: false
nodes:
  - key: portal
    name: Portal
    kind: CONTAINER
    source: {type: OCI_IMAGE, ref: nginx@sha256:1111111111111111111111111111111111111111111111111111111111111111}
    resources: {cpuMillicores: 500, memoryMiB: 256, diskMiB: 512}
    networks:
      front: {ipv4: 10.10.1.10}
      data: {ipv4: 10.10.2.10}
    endpoints:
      - {key: web, protocol: http, targetPort: 8080, exposure: PRIVATE}
  - key: workstation
    name: Workstation
    kind: VM
    source: {type: VM_IMAGE, ref: workstation-20}
    resources: {cpuMillicores: 2000, memoryMiB: 4096, diskMiB: 6144}
    networks:
      front: {ipv4: 10.10.1.20}
      data: {ipv4: 10.10.2.20}
lifecycle:
  reset: RECREATE
`
}

// Mixed VM+CONTAINER manifests are accepted when every node attaches to
// declared named networks (the S3 inter-node network policy).
func TestMixedKindsAcceptedWithNamedNetworks(t *testing.T) {
	template, findings := ParseManifest([]byte(mixedLabManifest()))
	if len(findings) > 0 {
		for _, finding := range findings {
			t.Logf("parse finding: %s %s", finding.Code, finding.Message)
		}
	}
	if template == nil {
		t.Fatalf("parse failed: %+v", findings)
	}
	if len(template.Networks) != 2 {
		t.Fatalf("networks = %d, want 2", len(template.Networks))
	}
	if len(template.Nodes) != 2 {
		t.Fatalf("nodes = %d", len(template.Nodes))
	}
	portal := template.Nodes[0]
	if len(portal.Networks) != 2 {
		t.Fatalf("portal networks = %d, want 2", len(portal.Networks))
	}

	result, err := ValidateTemplate(context.Background(), template, map[string][]byte{}, nil)
	if err != nil {
		t.Fatalf("ValidateTemplate: %v", err)
	}
	if !result.Valid {
		for _, finding := range result.Findings {
			if finding.Severity == SeverityError {
				t.Logf("error: %s %s", finding.Code, finding.Message)
			}
		}
		t.Fatal("mixed manifest with named networks rejected")
	}
}

// Mixed manifests without named networks stay rejected.
func TestMixedKindsRejectedWithoutNetworks(t *testing.T) {
	manifest := `apiVersion: actfb.dev/v1alpha1
kind: DeploymentTemplate
metadata: {name: Mixed, slug: mixed, description: no networks}
nodes:
  - key: a
    name: Node A
    kind: CONTAINER
    source: {type: OCI_IMAGE, ref: nginx@sha256:1111111111111111111111111111111111111111111111111111111111111111}
    resources: {cpuMillicores: 100, memoryMiB: 64, diskMiB: 64}
  - key: b
    name: Node B
    kind: VM
    source: {type: VM_IMAGE, ref: vm-20}
    resources: {cpuMillicores: 1000, memoryMiB: 1024, diskMiB: 1024}
`
	template, parseFindings := ParseManifest([]byte(manifest))
	if template == nil {
		t.Fatalf("parse failed: %+v", parseFindings)
	}
	result, err := ValidateTemplate(context.Background(), template, map[string][]byte{}, nil)
	if err != nil {
		t.Fatalf("ValidateTemplate: %v", err)
	}
	if result.Valid {
		t.Fatal("mixed manifest without networks accepted")
	}
	found := false
	for _, finding := range result.Findings {
		if finding.Code == "MIXED_KIND_UNSUPPORTED" {
			found = true
		}
	}
	if !found {
		t.Fatalf("MIXED_KIND_UNSUPPORTED missing: %+v", result.Findings)
	}
}

// Duplicate static addresses on one network are an error; missing network
// references are an error.
func TestNetworkValidationFindings(t *testing.T) {
	manifest := `apiVersion: actfb.dev/v1alpha1
kind: DeploymentTemplate
metadata: {name: Dup, slug: dup, description: dup addresses}
networks:
  front:
    ipv4: 10.10.1.0/24
    dhcp: false
    internet: false
nodes:
  - key: a
    name: Node A
    kind: CONTAINER
    source: {type: OCI_IMAGE, ref: nginx@sha256:1111111111111111111111111111111111111111111111111111111111111111}
    resources: {cpuMillicores: 100, memoryMiB: 64, diskMiB: 64}
    networks:
      front: {ipv4: 10.10.1.10}
      ghost: {ipv4: 10.10.9.9}
  - key: b
    name: Node B
    kind: CONTAINER
    source: {type: OCI_IMAGE, ref: nginx@sha256:2222222222222222222222222222222222222222222222222222222222222222}
    resources: {cpuMillicores: 100, memoryMiB: 64, diskMiB: 64}
    networks:
      front: {ipv4: 10.10.1.10}
`
	template, _ := ParseManifest([]byte(manifest))
	if template == nil {
		t.Fatal("parse failed")
	}
	result, err := ValidateTemplate(context.Background(), template, map[string][]byte{}, nil)
	if err != nil {
		t.Fatalf("ValidateTemplate: %v", err)
	}
	codes := map[string]int{}
	for _, finding := range result.Findings {
		if finding.Severity == SeverityError {
			codes[finding.Code]++
		}
	}
	if codes["NETWORK_ADDRESS_DUPLICATE"] == 0 {
		t.Fatalf("duplicate address not reported: %+v", result.Findings)
	}
	if codes["NETWORK_UNKNOWN"] == 0 {
		t.Fatalf("dangling network reference not reported: %+v", result.Findings)
	}
}
