#!/usr/bin/env bash
# The csr driver's double opt-in, done by hand on the hub (what `clusteradm accept` does): set
# hubAcceptsClient=true on each member's ManagedCluster and approve its pending CSR.
source "$(dirname "$0")/common.sh"
HUB="$(ctx "$HUB_CLUSTER")"

# Approves the cluster's CSRs that have neither been approved nor denied; succeeds once it joined.
approve_and_check_joined() {
  local cluster=$1 csr
  for csr in $(kubectl --context "$HUB" get csr -l "open-cluster-management.io/cluster-name=$cluster" \
    -o go-template='{{range .items}}{{if not .status.conditions}}{{.metadata.name}}{{"\n"}}{{end}}{{end}}'); do
    kubectl --context "$HUB" certificate approve "$csr"
  done
  [ "$(kubectl --context "$HUB" get managedcluster "$cluster" \
    -o jsonpath='{.status.conditions[?(@.type=="ManagedClusterJoined")].status}')" = "True" ]
}

for cluster in "${MEMBER_CLUSTERS[@]}"; do
  log "Accepting $cluster"
  retry 60 5 kubectl --context "$HUB" get managedcluster "$cluster" >/dev/null
  kubectl --context "$HUB" patch managedcluster "$cluster" --type=merge \
    -p '{"spec":{"hubAcceptsClient":true}}'
  retry 60 5 approve_and_check_joined "$cluster"
done

for cluster in "${MEMBER_CLUSTERS[@]}"; do
  kubectl --context "$HUB" wait managedcluster "$cluster" \
    --for=condition=ManagedClusterConditionAvailable --timeout=5m
done
kubectl --context "$HUB" get managedclusters
