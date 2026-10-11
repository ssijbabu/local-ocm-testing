#!/usr/bin/env bash
# Deletes the hub and member kind clusters, and the hub ingress proxy container if present.
source "$(dirname "$0")/common.sh"

docker rm -f "$HUB_CLUSTER-ingress-proxy" >/dev/null 2>&1 || true

for cluster in "$HUB_CLUSTER" "${MEMBER_CLUSTERS[@]}"; do
  kind delete cluster --name "$cluster"
done
