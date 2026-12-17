package instances

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/deployment"
	"github.com/nrf24l01/actfb/internal/runtime"
)

type networkConfig struct {
	Kind      string `json:"kind"`
	Bridge    string `json:"bridge"`
	CIDR      string `json:"cidr"`
	Namespace string `json:"namespace"`
	VLANFrom  int    `json:"vlanFrom"`
	VLANTo    int    `json:"vlanTo"`
	// Fabric is the operator-owned isolation identity shared by the paired
	// integrations of one placement profile. Never a manifest value.
	Fabric string `json:"fabric"`
}

// buildClaim derives the core-owned network claim from the trusted integration
// settings and the live lease set. Nothing here comes from a client manifest.
func buildClaim(target integrationTarget, instanceID uuid.UUID, used map[string]struct{}) (runtime.NetworkClaim, error) {
	config := readNetworkConfig(target)
	kind := strings.ToLower(strings.TrimSpace(config.Kind))
	if kind == "" {
		switch target.Kind {
		case "VM":
			kind = "bridge"
		default:
			kind = "network"
		}
	}
	claim := runtime.NetworkClaim{Kind: kind, Bridge: config.Bridge, CIDR: config.CIDR, Namespace: config.Namespace}
	if config.VLANFrom > 0 && config.VLANTo >= config.VLANFrom {
		for vlan := config.VLANFrom; vlan <= config.VLANTo; vlan++ {
			key := "vlan:" + strconv.Itoa(vlan)
			if _, taken := used[key]; taken {
				continue
			}
			claim.Kind = "vlan"
			claim.VLAN = vlan
			claim.Key = key
			return claim, nil
		}
		return runtime.NetworkClaim{}, &Error{Code: CodeLimitReached, Message: "no free VLAN in the provider pool", Status: 409}
	}
	claim.Key = "net:" + instanceID.String()
	if _, taken := used[claim.Key]; taken {
		claim.Key = "net:" + instanceID.String() + "-1"
	}
	if config.Namespace != "" {
		claim.Namespace = config.Namespace
	}
	if claim.Kind == "namespace" && claim.Namespace == "" {
		return runtime.NetworkClaim{}, fmt.Errorf("instances: trusted namespace pool is missing")
	}
	return claim, nil
}

// integrationFabric reads the operator-owned fabric identity from the
// integration's network pool settings. Empty means the placement has no
// shared-fabric identity and cannot provision named secondary networks.
func integrationFabric(target integrationTarget) string {
	config := readNetworkConfig(target)
	return strings.ToLower(strings.TrimSpace(config.Fabric))
}

// namedClaimKind picks the claim kind for a named secondary network by
// driver family: cluster placements attach through the operator's Multus
// pool; container bridges through per-instance segments.
func namedClaimKind(target integrationTarget) string {
	switch target.Driver {
	case "kubernetes", "kubevirt":
		return "multus"
	default:
		return "bridge"
	}
}

// namedNetworksInUse collects the distinct logical network keys referenced by
// any node attachment, in stable order.
func namedNetworksInUse(nodes []deployment.Node) []string {
	seen := map[string]bool{}
	keys := []string{}
	for _, node := range nodes {
		ordered := make([]string, 0, len(node.Networks))
		for key := range node.Networks {
			ordered = append(ordered, key)
		}
		sort.Strings(ordered)
		for _, key := range ordered {
			if key == "" || key == "default" || seen[key] {
				continue
			}
			seen[key] = true
			keys = append(keys, key)
		}
	}
	return keys
}

// readNetworkConfig decodes the trusted operator network settings once.
func readNetworkConfig(target integrationTarget) networkConfig {
	config := networkConfig{}
	if len(target.Settings) > 0 {
		var envelope struct {
			Network *networkConfig `json:"network"`
		}
		if err := json.Unmarshal(target.Settings, &envelope); err == nil && envelope.Network != nil {
			config = *envelope.Network
		}
	}
	return config
}
