#!/usr/bin/env bash
# Builds the OpenSearch Dashboards image with the CaaS Monitoring, Fleet Console, Fleet Atlas and Fleet Map plugins
# (opensearch-dashboards/Dockerfile) and loads it into the hub's kind node, so the HelmRelease can
# use it without a registry. The first build bootstraps an OpenSearch-Dashboards source tree
# (~10 minutes); later builds reuse that layer and only rebuild the plugin.
source "$(dirname "$0")/common.sh"

OSD_VERSION="${OSD_VERSION:-3.8.0}"
PLUGIN_VERSION="$(sed -nE 's/^  "version": "(.*)",$/\1/p' "$ROOT_DIR/opensearch-dashboards/caas-monitoring-dashboard/opensearch_dashboards.json")"
IMAGE="${IMAGE:-opensearch-dashboards-caas:$OSD_VERSION-$PLUGIN_VERSION}"

log "Building $IMAGE (OpenSearch Dashboards $OSD_VERSION)"
# BUILD_NUMBER: new bundle URLs per build, so browsers don't keep a cached older plugin (see Dockerfile).
docker build --build-arg OSD_VERSION="$OSD_VERSION" --build-arg BUILD_NUMBER="$(date +%s)" \
  -t "$IMAGE" "$ROOT_DIR/opensearch-dashboards"

log "Loading $IMAGE into $HUB_CLUSTER"
kind load docker-image "$IMAGE" --name "$HUB_CLUSTER"
