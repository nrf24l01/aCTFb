package kubernetes

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/nrf24l01/actfb/internal/deployment"
	"github.com/nrf24l01/actfb/internal/runtime"
)

// JobOptions bounds a finite check job. Zero values map onto safe defaults.
type JobOptions struct {
	ActiveDeadlineSeconds int64
	BackoffLimit          int32
}

// jobDefaults are the bounded defaults for finite checks.
const (
	defaultJobDeadlineSeconds = int64(600)
	defaultJobBackoffLimit    = int32(0)
	maxJobDeadlineSeconds     = int64(3600)
	maxJobBackoffLimit        = int32(5)
)

// buildJob constructs a batch/v1 Job for one finite check. restartPolicy is
// Never, the service account token is never mounted and the pod shape mirrors
// buildPod's isolation profile.
func buildJob(namespace, name string, labels map[string]string, node deployment.Node, options JobOptions) (map[string]any, error) {
	deadline := options.ActiveDeadlineSeconds
	if deadline <= 0 {
		deadline = defaultJobDeadlineSeconds
	}
	if deadline > maxJobDeadlineSeconds {
		deadline = maxJobDeadlineSeconds
	}
	backoff := options.BackoffLimit
	if backoff < 0 {
		backoff = defaultJobBackoffLimit
	}
	if backoff > maxJobBackoffLimit {
		backoff = maxJobBackoffLimit
	}

	resources := map[string]any{
		"limits": map[string]any{
			"cpu":               fmt.Sprintf("%dm", node.Resources.CPUMillicores),
			"memory":            fmt.Sprintf("%dMi", node.Resources.MemoryMiB),
			"ephemeral-storage": fmt.Sprintf("%dMi", node.Resources.DiskMiB),
		},
	}

	container := map[string]any{
		"name":           node.Key,
		"image":          node.Source.Ref,
		"imagePullPolicy": "IfNotPresent",
		"resources":      resources,
		"securityContext": map[string]any{
			"allowPrivilegeEscalation": false,
			"runAsNonRoot":             true,
			"capabilities": map[string]any{
				"drop": []string{"ALL"},
			},
		},
	}

	podSpec := map[string]any{
		"restartPolicy":                 "Never",
		"automountServiceAccountToken":  false,
		"enableServiceLinks":            false,
		"terminationGracePeriodSeconds": int64(30),
		"containers":                    []any{container},
	}
	job := map[string]any{
		"apiVersion": "batch/v1",
		"kind":       "Job",
		"metadata": map[string]any{
			"namespace": namespace,
			"name":      name,
			"labels":    labels,
		},
		"spec": map[string]any{
			"activeDeadlineSeconds": deadline,
			"backoffLimit":          backoff,
			"manualSelector":        false,
			"template": map[string]any{
				"metadata": map[string]any{
					"labels": labels,
				},
				"spec": podSpec,
			},
		},
	}
	return job, nil
}

// RunJobResult is the observed terminal state of one finite check.
type RunJobResult struct {
	Phase     string // Pending | Running | Succeeded | Failed
	Succeeded bool
	ExitCode  int32
	Reason    string
	Message   string
}

// RunJob applies one batch/v1 Job and observes it to a terminal state under
// the caller's deadline. Status is captured BEFORE any TTL deletion: the job
// is deleted only after its terminal condition is recorded.
func (d *Driver) RunJob(ctx context.Context, target runtime.Target, node deployment.Node, op runtime.Operation, options JobOptions) (*RunJobResult, error) {
	settings, err := decodeSettings(target)
	if err != nil {
		return nil, &runtime.CapabilityError{Driver: deployment.DriverKubernetes, Capability: "settings", Detail: err.Error()}
	}
	client, err := NewClientForNamespace(target, settings.Namespace, settings.APIPath)
	if err != nil {
		return nil, err
	}
	labels := runtime.Labels(deployment.DriverKubernetes, op)
	name := runtime.SanitizeName("actfb-job", op.InstanceID.String(), op.NodeKey, fmt.Sprintf("g%d", op.Generation))

	// Idempotent adoption: an existing job owned by this instance/node/generation
	// is reused, never duplicated.
	existing := map[string]any{}
	if err := client.Do(ctx, "GET", "/apis/batch/v1/namespaces/"+settings.Namespace+"/jobs/"+name, nil, &existing); err == nil {
		return d.observeJob(ctx, client, settings.Namespace, name)
	}

	job, err := buildJob(settings.Namespace, name, labels, node, options)
	if err != nil {
		return nil, err
	}
	created := map[string]any{}
	if err := client.Do(ctx, "POST", "/apis/batch/v1/namespaces/"+settings.Namespace+"/jobs", job, &created); err != nil {
		return nil, err
	}
	return d.observeJob(ctx, client, settings.Namespace, name)
}

// observeJob polls the job until a terminal condition or the context ends.
func (d *Driver) observeJob(ctx context.Context, client *Client, namespace, name string) (*RunJobResult, error) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		job := map[string]any{}
		if err := client.Do(ctx, "GET", "/apis/batch/v1/namespaces/"+namespace+"/jobs/"+name, nil, &job); err != nil {
			return nil, err
		}
		raw, _ := json.Marshal(job)
		shape := struct {
			Status struct {
				Conditions []struct {
					Type   string `json:"type"`
					Status string `json:"status"`
					Reason string `json:"reason"`
				} `json:"conditions"`
			} `json:"status"`
		}{}
		_ = json.Unmarshal(raw, &shape)
		for _, condition := range shape.Status.Conditions {
			if condition.Status != "True" {
				continue
			}
			switch condition.Type {
			case "Failed":
				return &RunJobResult{Phase: "Failed", Succeeded: false, Reason: condition.Reason}, nil
			case "Complete":
				return &RunJobResult{Phase: "Succeeded", Succeeded: true, Reason: condition.Reason}, nil
			case "DeadlineExceeded":
				return &RunJobResult{Phase: "Failed", Succeeded: false, Reason: "DeadlineExceeded"}, nil
			}
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-ticker.C:
		}
	}
}

// DeleteJob removes one finite check job after its status was captured.
func (d *Driver) DeleteJob(ctx context.Context, target runtime.Target, op runtime.Operation) error {
	settings, err := decodeSettings(target)
	if err != nil {
		return err
	}
	client, err := NewClientForNamespace(target, settings.Namespace, settings.APIPath)
	if err != nil {
		return err
	}
	name := runtime.SanitizeName("actfb-job", op.InstanceID.String(), op.NodeKey, fmt.Sprintf("g%d", op.Generation))
	return client.Do(ctx, "DELETE", "/apis/batch/v1/namespaces/"+settings.Namespace+"/jobs/"+name, nil, nil)
}
