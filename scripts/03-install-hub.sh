#!/usr/bin/env bash
# Installs the OCM hub (cluster-manager chart) through a Flux HelmRelease and waits until the hub
# controllers are up.
source "$(dirname "$0")/common.sh"
HUB="$(ctx "$HUB_CLUSTER")"

log "cluster-manager HelmRelease on $HUB_CLUSTER"
kubectl --context "$HUB" apply -k "$ROOT_DIR/flux/hub"
kubectl --context "$HUB" -n flux-system wait helmrelease/cluster-manager --for=condition=Ready --timeout=5m

log "Waiting for the ClusterManager to be applied"
retry 60 5 kubectl --context "$HUB" get clustermanager cluster-manager >/dev/null
kubectl --context "$HUB" wait clustermanager/cluster-manager --for=condition=Applied --timeout=5m
retry 60 5 kubectl --context "$HUB" get crd managedclusters.cluster.open-cluster-management.io >/dev/null
kubectl --context "$HUB" -n open-cluster-management-hub wait deployment --all --for=condition=Available --timeout=5m

log "NetworkPolicies (default deny) in the OCM namespaces"
kubectl --context "$HUB" apply -k "$ROOT_DIR/manifests/network-policies/hub" >/dev/null
kubectl --context "$HUB" -n open-cluster-management-hub get pods
