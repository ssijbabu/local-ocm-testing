#!/usr/bin/env bash
# Publishes the hub's ingress controller (Traefik, NodePort 30080) on http://localhost:$INGRESS_PORT.
#
# The hub's kind node was created without extraPortMappings, and on macOS the Docker VM (Docker
# Desktop or Colima) does not route from the Mac to container IPs, so a small socat container on the
# "kind" network does the forwarding.
# Hostnames under *.localtest.me resolve to 127.0.0.1, e.g. http://opensearch.localtest.me:8080.
source "$(dirname "$0")/common.sh"

INGRESS_PORT="${INGRESS_PORT:-8080}"
PROXY_NAME="${PROXY_NAME:-$HUB_CLUSTER-ingress-proxy}"

docker rm -f "$PROXY_NAME" >/dev/null 2>&1 || true
# TCP4: the node's name also resolves to an IPv6 address.
docker run -d --name "$PROXY_NAME" --restart=unless-stopped --network kind \
  -p "127.0.0.1:$INGRESS_PORT:8080" alpine/socat:1.8.0.3 \
  TCP-LISTEN:8080,fork,reuseaddr "TCP4:$HUB_CLUSTER-control-plane:30080"
echo "hub ingress: http://localhost:$INGRESS_PORT (e.g. http://opensearch.localtest.me:$INGRESS_PORT)"
