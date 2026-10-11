#!/usr/bin/env bash
# Puts a member cluster in or out of maintenance mode: ./scripts/maintenance.sh <cluster> on|off
#
# on:  cordons every node of the cluster (no new pods; running pods stay — no drain), and taints its
#      ManagedCluster on the hub with effect NoSelectIfNew, so Placements stop choosing it for new
#      workloads while the ones already placed there (e.g. manifests/demo-app) keep running.
# off: uncordons the nodes and removes the taint.
#
# The CaaS Monitoring app shows cordoned nodes as "Cordoned" (Maintenance column, warning status).
source "$(dirname "$0")/common.sh"

cluster="${1:?usage: $0 <cluster> on|off}"
mode="${2:?usage: $0 <cluster> on|off}"
HUB="$(ctx "$HUB_CLUSTER")"
MEMBER="$(ctx "$cluster")"
TAINT_KEY=maintenance.caas.local/active

case "$mode" in
  on)
    log "Cordoning the nodes of $cluster"
    kubectl --context "$MEMBER" get nodes -o name | xargs kubectl --context "$MEMBER" cordon
    log "Tainting ManagedCluster $cluster ($TAINT_KEY, NoSelectIfNew)"
    if ! kubectl --context "$HUB" get managedcluster "$cluster" -o jsonpath='{.spec.taints[*].key}' | grep -qw "$TAINT_KEY"; then
      kubectl --context "$HUB" patch managedcluster "$cluster" --type=json -p "[
        {\"op\": \"add\", \"path\": \"/spec/taints/-\",
         \"value\": {\"key\": \"$TAINT_KEY\", \"value\": \"true\", \"effect\": \"NoSelectIfNew\"}}]" 2>/dev/null ||
        kubectl --context "$HUB" patch managedcluster "$cluster" --type=merge -p "{\"spec\": {\"taints\": [
          {\"key\": \"$TAINT_KEY\", \"value\": \"true\", \"effect\": \"NoSelectIfNew\"}]}}"
    fi
    ;;
  off)
    log "Uncordoning the nodes of $cluster"
    kubectl --context "$MEMBER" get nodes -o name | xargs kubectl --context "$MEMBER" uncordon
    log "Removing the $TAINT_KEY taint from ManagedCluster $cluster"
    taints="$(kubectl --context "$HUB" get managedcluster "$cluster" -o json |
      python3 -c "import json,sys; t=json.load(sys.stdin)['spec'].get('taints') or []; print(json.dumps([x for x in t if x['key'] != '$TAINT_KEY']))")"
    kubectl --context "$HUB" patch managedcluster "$cluster" --type=merge -p "{\"spec\": {\"taints\": $taints}}"
    ;;
  *)
    echo "usage: $0 <cluster> on|off" >&2
    exit 1
    ;;
esac

kubectl --context "$MEMBER" get nodes
kubectl --context "$HUB" get managedcluster "$cluster" -o jsonpath='{range .spec.taints[*]}{.key}={.value}:{.effect}{"\n"}{end}'
