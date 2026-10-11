#!/usr/bin/env bash
# Installs Flux on the hub and the member clusters. Only the source and helm controllers are needed
# for HelmReleases.
source "$(dirname "$0")/common.sh"

for cluster in "$HUB_CLUSTER" "${MEMBER_CLUSTERS[@]}"; do
  log "Flux on $cluster"
  flux install --context "$(ctx "$cluster")" --components=source-controller,helm-controller
done
