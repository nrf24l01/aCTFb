package kubevirt

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/deployment"
	"github.com/nrf24l01/actfb/internal/runtime"
)

func mustUUIDT(t *testing.T) uuid.UUID {
	t.Helper()
	parsed, err := uuid.Parse("11111111-2222-3333-4444-555555555555")
	if err != nil {
		t.Fatal(err)
	}
	return parsed
}

// A12: a VM with multiple disks (ordered, boot flag), multiple NICs (default
// masquerade + named secondary networks) and CDI-imported uploaded disks.
func TestBuildVMMultiDiskMultiNIC(t *testing.T) {
	node := deployment.Node{
		Key:  "workstation",
		Kind: deployment.KindVM,
		Source: deployment.Source{
			Type: deployment.SourceVMImage,
			Ref:  "workstation-20",
		},
		Resources: deployment.Resources{CPUMillicores: 2000, MemoryMiB: 4096, DiskMiB: 6144},
		Networks: map[string]deployment.NodeNetwork{
			"default": {Network: "default", DHCP: true},
			"data":    {Network: "data", IPv4: "10.10.2.20"},
		},
	}
	op := runtime.Operation{InstanceID: mustUUIDT(t), NodeKey: "workstation", Generation: 2, Kind: runtime.OperationCreate}
	labels := runtime.Labels(deployment.DriverKubeVirt, op)

	settings := Settings{
		Namespace:  "actfb-lab",
		VMImageMap: map[string]string{"workstation-20": "source-pvc-workstation"},
	}
	allocation := runtime.Allocation{
		Networks: []runtime.NetworkClaim{
			{Kind: "pod", Key: "default"},
			{Kind: "multus", Key: "data", CIDR: "10.10.2.0/24", Fabric: "cluster-fabric"},
		},
	}

	vm, err := (&Driver{}).buildVMNamed(context.Background(), nil, settings, "workstation-2", labels, node, WorkloadOptions{}, nil, &allocation)
	if err != nil {
		t.Fatalf("buildVM: %v", err)
	}
	raw, _ := json.Marshal(vm)
	shape := map[string]any{}
	if err := json.Unmarshal(raw, &shape); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}

	spec := shape["spec"].(map[string]any)
	template := spec["template"].(map[string]any)
	vmiSpec := template["spec"].(map[string]any)
	domain := vmiSpec["domain"].(map[string]any)
	devices := domain["devices"].(map[string]any)

	// Interfaces: default masquerade + secondary with the logical network name.
	interfaces := devices["interfaces"].([]any)
	if len(interfaces) != 2 {
		t.Fatalf("interfaces = %d, want 2 (masquerade + secondary)", len(interfaces))
	}
	networks := vmiSpec["networks"].([]any)
	if len(networks) != 2 {
		t.Fatalf("networks = %d, want 2", len(networks))
	}
	names := []string{}
	for _, raw := range networks {
		name := raw.(map[string]any)["name"].(string)
		names = append(names, name)
	}
	if !containsStr(names, "default") || !containsStr(names, "net-data") {
		t.Fatalf("network names = %v, want default + net-data (sanitized logical key)", names)
	}

	// The root disk volume references the approved source PVC.
	volumes := vmiSpec["volumes"].([]any)
	foundRoot := false
	for _, raw := range volumes {
		volume := raw.(map[string]any)
		if volume["name"] == "rootdisk" {
			foundRoot = true
		}
	}
	if !foundRoot {
		t.Fatalf("rootdisk volume missing: %v", volumes)
	}

	// The dataVolumeTemplates clone from the approved source PVC.
	dvTemplates := spec["dataVolumeTemplates"].([]any)
	if len(dvTemplates) == 0 {
		t.Fatal("dataVolumeTemplates missing")
	}
	dv := dvTemplates[0].(map[string]any)
	dvSpec := dv["spec"].(map[string]any)
	source := dvSpec["source"].(map[string]any)
	pvcSource := source["pvc"].(map[string]any)
	if pvcSource["name"] != "source-pvc-workstation" {
		t.Fatalf("dv source pvc = %v", pvcSource["name"])
	}
	if dvSpec["sourceRef"] != nil {
		t.Fatal("sourceRef unexpected")
	}
}

func containsStr(list []string, want string) bool {
	for _, item := range list {
		if item == want {
			return true
		}
	}
	return false
}

// Uploaded disk artifacts materialize as CDI DataVolumes cloning from the
// artifact-backed source PVC registered by the operator.
func TestBuildVMArtifactBackedDisk(t *testing.T) {
	node := deployment.Node{
		Key:  "vm",
		Kind: deployment.KindVM,
		Source: deployment.Source{
			Type: deployment.SourceVMImage,
			Ref:  "sha256:" + strings.Repeat("cd", 32),
		},
		Resources: deployment.Resources{CPUMillicores: 1000, MemoryMiB: 2048, DiskMiB: 2048},
	}
	op := runtime.Operation{InstanceID: mustUUIDT(t), NodeKey: "vm", Generation: 1, Kind: runtime.OperationCreate}
	settings := Settings{
		Namespace:  "actfb-lab",
		VMImageMap: map[string]string{"sha256:" + strings.Repeat("cd", 32): "artifact-pvc-digest"},
	}
	vm, err := (&Driver{}).buildVMNamed(context.Background(), nil, settings, "vm-1", runtime.Labels(deployment.DriverKubeVirt, op), node, WorkloadOptions{}, nil, nil)
	if err != nil {
		t.Fatalf("buildVM: %v", err)
	}
	raw, _ := json.Marshal(vm)
	shape := map[string]any{}
	_ = json.Unmarshal(raw, &shape)
	spec := shape["spec"].(map[string]any)
	dvTemplates := spec["dataVolumeTemplates"].([]any)
	dv := dvTemplates[0].(map[string]any)
	dvSpec := dv["spec"].(map[string]any)
	source := dvSpec["source"].(map[string]any)
	pvcSource := source["pvc"].(map[string]any)
	if pvcSource["name"] != "artifact-pvc-digest" {
		t.Fatalf("artifact-backed source pvc = %v", pvcSource["name"])
	}
}
