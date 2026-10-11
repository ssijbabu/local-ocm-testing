#!/usr/bin/env bash
# Builds this plugin and installs it into the running Grafana pod
# (monitoring/grafana in the local cluster). Grafana only scans its
# plugins directory at startup, so this restarts the deployment; on
# Docker Desktop's hostpath storage, PVC-backed persistence means the
# plugin survives future restarts without redoing this.
#
# Prerequisites (one-time, already applied via K8s/grafana/values.yaml):
#   - GF_PLUGINS_ALLOW_LOADING_UNSIGNED_PLUGINS set to this plugin's id
#     (it's unsigned/unpublished, so Grafana refuses to load it otherwise)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_ID=$(grep '"id"' < "${SCRIPT_DIR}/src/plugin.json" | sed -E 's/.*"id" *: *"(.*)".*/\1/' | tr -cd 'a-zA-Z0-9._-')
NAMESPACE="monitoring"

echo "== Building plugin (${PLUGIN_ID}) =="
cd "${SCRIPT_DIR}"
npm run build

GRAFANA_POD=$(kubectl get pods -n "${NAMESPACE}" -l app.kubernetes.io/name=grafana -o jsonpath='{.items[0].metadata.name}')
echo "== Copying dist/ into ${GRAFANA_POD}:/var/lib/grafana/plugins/${PLUGIN_ID} =="
kubectl exec -n "${NAMESPACE}" "${GRAFANA_POD}" -c grafana -- rm -rf "/var/lib/grafana/plugins/${PLUGIN_ID}"
kubectl cp "${SCRIPT_DIR}/dist" "${NAMESPACE}/${GRAFANA_POD}:/var/lib/grafana/plugins/${PLUGIN_ID}" -c grafana

echo "== Restarting Grafana to load the updated plugin =="
kubectl rollout restart deployment -n "${NAMESPACE}" grafana
kubectl rollout status deployment -n "${NAMESPACE}" grafana --timeout=180s

echo "== Enabling and pinning the plugin =="
ADMIN_PASS=$(kubectl get secret -n "${NAMESPACE}" grafana -o jsonpath="{.data.admin-password}" | base64 --decode)
kubectl port-forward -n "${NAMESPACE}" svc/grafana 13000:80 >/tmp/caas-plugin-deploy-pf.log 2>&1 &
PF_PID=$!
trap 'kill ${PF_PID} 2>/dev/null || true' EXIT
sleep 4
curl -sf -X POST -u "admin:${ADMIN_PASS}" -H "Content-Type: application/json" \
  -d '{"enabled": true, "pinned": true}' \
  "http://127.0.0.1:13000/api/plugins/${PLUGIN_ID}/settings" >/dev/null

echo "Done. Visit http://grafana.local/a/${PLUGIN_ID}/overview (via kubectl port-forward -n ingress-nginx svc/ingress-nginx-controller 8080:80)."
