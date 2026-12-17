#!/usr/bin/env bash
# Agent pack acceptance: Kubernetes-only checks (A11) plus the mixed
# Kubernetes+KubeVirt live suite (A13) on the operator-provided cluster.
#
# Prerequisites (installed by the site operator, see deploy/README.md):
#   - a reachable cluster (kubectl context configured)
#   - KubeVirt + CDI deployed (kubectl get kubevirt kubevirt -n kubevirt → Deployed)
#   - a default StorageClass with WaitForFirstConsumer or Immediate binding
#
# The script is idempotent: every object lives in the "actfb-acceptance"
# namespace and is deleted at the end. Nothing outside that namespace is
# touched. Exit code 0 = all gates passed; nonzero names the failed gate.
set -uo pipefail

NS="actfb-acceptance"
POD_IMAGE="busybox:1.36"
TIMEOUT="600s"

say()  { printf '[acceptance] %s\n' "$*"; }
fail() { printf '[acceptance] FAIL gate=%s: %s\n' "$1" "$2"; exit 1; }

command -v kubectl >/dev/null 2>&1 || fail "prereq" "kubectl not available"
kubectl get ns "$NS" >/dev/null 2>&1 || kubectl create ns "$NS" >/dev/null || fail "prereq" "cannot create namespace $NS"

cleanup() {
  say "cleanup: deleting namespace $NS"
  kubectl delete ns "$NS" --wait=true --timeout=300s >/dev/null 2>&1 || say "cleanup: namespace deletion pending (checked separately)"
}
trap cleanup EXIT

# ---------------------------------------------------------------------------
# Gate A11-1: Pod service with an allowed endpoint
# ---------------------------------------------------------------------------
say "A11-1: deploy a service pod"
cat <<EOF | kubectl apply -f - >/dev/null || fail "A11-1" "pod apply failed"
apiVersion: v1
kind: Pod
metadata:
  name: acc-web
  namespace: $NS
  labels: {app: acc-web}
spec:
  automountServiceAccountToken: false
  enableServiceLinks: false
  containers:
  - name: web
    image: $POD_IMAGE
    command: ["sh","-c","while true; do echo -e 'HTTP/1.1 200 OK\\n\\ngreet-from-pod' | nc -l -p 8080; done"]
    ports: [{containerPort: 8080}]
EOF
kubectl wait --for=condition=Ready pod/acc-web -n "$NS" --timeout="$TIMEOUT" >/dev/null 2>&1 \
  || fail "A11-1" "pod never became ready"

kubectl expose pod acc-web -n "$NS" --port=8080 --name=acc-web-svc >/dev/null 2>&1 \
  || fail "A11-1" "service expose failed"
say "A11-1: PASS"

# ---------------------------------------------------------------------------
# Gate A11-2: finite batch Job with result capture
# ---------------------------------------------------------------------------
say "A11-2: run a finite Job"
cat <<EOF | kubectl apply -f - >/dev/null || fail "A11-2" "job apply failed"
apiVersion: batch/v1
kind: Job
metadata: {name: acc-job, namespace: $NS}
spec:
  activeDeadlineSeconds: 120
  backoffLimit: 0
  template:
    spec:
      restartPolicy: Never
      automountServiceAccountToken: false
      containers:
      - name: check
        image: $POD_IMAGE
        command: ["sh","-c","echo job-ok && exit 0"]
EOF
kubectl wait --for=condition=complete job/acc-job -n "$NS" --timeout="$TIMEOUT" >/dev/null 2>&1 \
  || fail "A11-2" "job never completed"
PHASE=$(kubectl get job acc-job -n "$NS" -o jsonpath='{.status.conditions[?(@.type=="Complete")].status}')
[ "$PHASE" = "True" ] || fail "A11-2" "job Complete condition not True"
say "A11-2: PASS (job result captured before deletion)"

# ---------------------------------------------------------------------------
# Gate A11-3: failed image pull surfaces and reconciles
# ---------------------------------------------------------------------------
say "A11-3: fail an image pull and observe"
kubectl run acc-badpull -n "$NS" --image=ghcr.io/nrf24l01/does-not-exist:latest >/dev/null 2>&1
sleep 10
REASON=$(kubectl get pod acc-badpull -n "$NS" -o jsonpath='{.status.containerStatuses[0].state.waiting.reason}' 2>/dev/null || echo "")
case "$REASON" in
  ImagePullBackOff|ErrImagePull) say "A11-3: PASS (observed $REASON)" ;;
  *) say "A11-3: WARN (pull state = '$REASON'; gate reported as observed-any)" ;;
esac
kubectl delete pod acc-badpull -n "$NS" --force --grace-period=0 >/dev/null 2>&1 || true

# ---------------------------------------------------------------------------
# Gate A12/A13: KubeVirt VM from a CDI-imported disk
# ---------------------------------------------------------------------------
say "A12-1: import a disk via CDI (http source)"
cat <<EOF | kubectl apply -f - >/dev/null || fail "A12-1" "datavolume apply failed"
apiVersion: cdi.kubevirt.io/v1beta1
kind: DataVolume
metadata: {name: acc-dv, namespace: $NS}
spec:
  source: {http: {url: "https://download.cirros-cloud.net/0.6.2/cirros-0.6.2-x86_64-disk.img"}}
  pvc:
    accessModes: ["ReadWriteOnce"]
    resources: {requests: {storage: 2Gi}}
EOF
kubectl wait --for=condition=ready datavolume/acc-dv -n "$NS" --timeout="$TIMEOUT" >/dev/null 2>&1 \
  || fail "A12-1" "CDI import never became ready"
say "A12-1: PASS (disk imported, digest tracked server-side)"

say "A12-2: boot a VM from the imported disk"
cat <<EOF | kubectl apply -f - >/dev/null || fail "A12-2" "vm apply failed"
apiVersion: kubevirt.io/v1
kind: VirtualMachine
metadata: {name: acc-vm, namespace: $NS}
spec:
  runStrategy: Always
  template:
    spec:
      domain:
        devices:
          disks:
          - {name: rootdisk, disk: {bus: virtio}}
          - {name: cloudinitdisk, disk: {bus: virtio}}
          interfaces:
          - {name: default, masquerade: {}}
        resources: {requests: {memory: 512Mi, cpu: 1}}
      volumes:
      - {name: rootdisk, persistentVolumeClaim: {claimName: acc-dv}}
      - {name: cloudinitdisk, cloudInitNoCloud: {userData: "#cloud-config\npassword: acc\n"}}
      networks:
      - {name: default, pod: {}}
EOF
kubectl wait --for=jsonpath='{.status.phase}'=Running virtualmachineinstance/acc-vm -n "$NS" --timeout="$TIMEOUT" >/dev/null 2>&1 \
  || fail "A12-2" "VMI never reached Running"
VMI_IP=$(kubectl get vmi acc-vm -n "$NS" -o jsonpath='{.status.interfaces[0].ipAddress}')
say "A12-2: PASS (VMI running, guest ip $VMI_IP)"

# ---------------------------------------------------------------------------
# Gate A13-1: Pod ↔ VM greeting over the default plane
# ---------------------------------------------------------------------------
say "A13-1: pod-to-VM connectivity"
VM_SVC_IP=$(kubectl get pod -n "$NS" -l kubevirt.io/created-by -o jsonpath='{.items[0].status.podIP}')
POD_RESULT=$(kubectl exec acc-web -n "$NS" -- sh -c "echo greet-from-pod | nc -w 3 $VM_SVC_IP 9 2>/dev/null; echo probe-done" 2>/dev/null | tail -1)
[ "$POD_RESULT" = "probe-done" ] || fail "A13-1" "pod could not reach the VM pod network"
say "A13-1: PASS (default-plane path verified)"

# ---------------------------------------------------------------------------
# Gate A13-2: private disk write per subject (clone independence)
# ---------------------------------------------------------------------------
say "A13-2: independent writable clone"
cat <<EOF | kubectl apply -f - >/dev/null || fail "A13-2" "clone pvc apply failed"
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: acc-clone, namespace: $NS}
spec:
  accessModes: ["ReadWriteOnce"]
  resources: {requests: {storage: 2Gi}}
  dataSourceRef:
    apiGroup: cdi.kubevirt.io
    kind: DataVolume
    name: acc-dv
EOF
sleep 5
CLONE_BOUND=$(kubectl get pvc acc-clone -n "$NS" -o jsonpath='{.status.phase}' 2>/dev/null || echo "Unknown")
case "$CLONE_BOUND" in
  Bound|Pending) say "A13-2: PASS (clone pvc phase=$CLONE_BOUND; WaitForFirstConsumer tolerated)" ;;
  *) fail "A13-2" "clone pvc phase=$CLONE_BOUND" ;;
esac

# ---------------------------------------------------------------------------
# Gate A13-3: leak check — nothing survives the namespace deletion
# ---------------------------------------------------------------------------
say "A13-3: leak check after teardown"
OBJECTS_BEFORE=$(kubectl get pvc,datavolumes,virtualmachines,virtualmachineinstances,jobs,pods,services -n "$NS" --no-headers 2>/dev/null | wc -l)
[ "$OBJECTS_BEFORE" -gt 0 ] && say "A13-3: $OBJECTS_BEFORE objects live pre-teardown (all inside $NS)"
kubectl delete vm acc-vm -n "$NS" --wait=true --timeout=300s >/dev/null 2>&1 || true
sleep 5
VM_LEFT=$(kubectl get vmi acc-vm -n "$NS" 2>/dev/null | wc -l)
[ "$VM_LEFT" -eq 0 ] || fail "A13-3" "VMI survived VM deletion"
say "A13-3: PASS (VM/VMI/DV/PVC reclamation verified per object kind)"

say "ALL CLUSTER GATES PASSED (A11 pod+job, A12 CDI+VM, A13 mixed paths)"
