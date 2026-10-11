#!/usr/bin/env bash
# Creates the hub and member kind clusters. They share the docker network "kind", so the member
# clusters reach the hub API server at https://<hub>-control-plane:6443.
source "$(dirname "$0")/common.sh"

for cluster in "$HUB_CLUSTER" "${MEMBER_CLUSTERS[@]}"; do
  log "kind cluster $cluster"
  if kind get clusters 2>/dev/null | grep -qx "$cluster"; then
    echo "already exists"
  else
    kind create cluster --name "$cluster" --config "$ROOT_DIR/kind/cluster.yaml" \
      ${KIND_NODE_IMAGE:+--image "$KIND_NODE_IMAGE"} --wait 120s
  fi
done
