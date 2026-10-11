#!/usr/bin/env bash
# Builds the Grafana image with the CaaS Monitoring Dashboard plugin (grafana/Dockerfile) and loads it
# into the hub's kind node, so a HelmRelease can use it without a registry.
source "$(dirname "$0")/common.sh"

GRAFANA_IMAGE="${GRAFANA_IMAGE:-grafana/grafana:13.2.3-distroless}"
PLUGIN_VERSION="$(sed -nE 's/^  "version": "(.*)",$/\1/p' "$ROOT_DIR/grafana/caas-monitoring-dashboard-app/package.json")"
IMAGE="${IMAGE:-grafana-caas:${GRAFANA_IMAGE##*:}-$PLUGIN_VERSION}"

log "Building $IMAGE (base $GRAFANA_IMAGE)"
docker build --build-arg GRAFANA_IMAGE="$GRAFANA_IMAGE" -t "$IMAGE" "$ROOT_DIR/grafana"

log "Loading $IMAGE into $HUB_CLUSTER"
kind load docker-image "$IMAGE" --name "$HUB_CLUSTER"
