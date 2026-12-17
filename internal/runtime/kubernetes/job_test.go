package kubernetes

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/deployment"
	"github.com/nrf24l01/actfb/internal/runtime"
)

// Finite checks map onto batch/v1 Jobs with restartPolicy Never, an active
// deadline and controlled retries; the Pod service path stays untouched.
func TestBuildJobShape(t *testing.T) {
	node := deployment.Node{
		Key:  "check",
		Kind: deployment.KindContainer,
		Source: deployment.Source{
			Type: deployment.SourceOCIImage,
			Ref:  "checker@sha256:" + strings.Repeat("ab", 32),
		},
		Resources: deployment.Resources{CPUMillicores: 500, MemoryMiB: 256, DiskMiB: 512},
	}
	op := runtime.Operation{InstanceID: mustUUID(t), NodeKey: "check", Generation: 3, Kind: runtime.OperationCreate}
	labels := runtime.Labels(deployment.DriverKubernetes, op)

	job, err := buildJob("ns", "check-3", labels, node, JobOptions{
		ActiveDeadlineSeconds: 300,
		BackoffLimit:          2,
	})
	if err != nil {
		t.Fatalf("buildJob: %v", err)
	}
	raw, _ := json.Marshal(job)
	shape := map[string]any{}
	if err := json.Unmarshal(raw, &shape); err != nil {
		t.Fatalf("marshal: %v", err)
	}
	if shape["apiVersion"] != "batch/v1" || shape["kind"] != "Job" {
		t.Fatalf("job envelope = %v/%v", shape["apiVersion"], shape["kind"])
	}
	metadata := shape["metadata"].(map[string]any)
	if metadata["namespace"] != "ns" || metadata["name"] != "check-3" {
		t.Fatalf("metadata = %v", metadata)
	}
	spec := shape["spec"].(map[string]any)
	if spec["activeDeadlineSeconds"] != float64(300) {
		t.Fatalf("deadline = %v", spec["activeDeadlineSeconds"])
	}
	if spec["backoffLimit"] != float64(2) {
		t.Fatalf("backoff = %v", spec["backoffLimit"])
	}
	template := spec["template"].(map[string]any)
	podSpec := template["spec"].(map[string]any)
	if podSpec["restartPolicy"] != "Never" {
		t.Fatalf("restartPolicy = %v", podSpec["restartPolicy"])
	}
	if podSpec["automountServiceAccountToken"] != false {
		t.Fatal("job pod must not mount a service account token")
	}
	containers := podSpec["containers"].([]any)
	container := containers[0].(map[string]any)
	if container["image"] != node.Source.Ref {
		t.Fatalf("image = %v", container["image"])
	}
}

func TestJobOptionsDefaults(t *testing.T) {
	job, err := buildJob("ns", "check-1", map[string]string{}, deployment.Node{
		Key:       "check",
		Kind:      deployment.KindContainer,
		Source:    deployment.Source{Type: deployment.SourceOCIImage, Ref: "x@sha256:" + strings.Repeat("11", 32)},
		Resources: deployment.Resources{CPUMillicores: 100, MemoryMiB: 64, DiskMiB: 64},
	}, JobOptions{})
	if err != nil {
		t.Fatalf("buildJob: %v", err)
	}
	raw, _ := json.Marshal(job)
	shape := map[string]any{}
	_ = json.Unmarshal(raw, &shape)
	spec := shape["spec"].(map[string]any)
	if spec["activeDeadlineSeconds"] == nil {
		t.Fatal("default deadline missing")
	}
	if spec["backoffLimit"] == nil {
		t.Fatal("default backoff missing")
	}
}

func mustUUID(t *testing.T) uuid.UUID {
	t.Helper()
	parsed, err := uuid.Parse("11111111-2222-3333-4444-555555555555")
	if err != nil {
		t.Fatal(err)
	}
	return parsed
}
