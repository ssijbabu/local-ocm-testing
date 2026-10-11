#!/usr/bin/env bash
# Smoke test: sends a ManifestWork with a ConfigMap to each member, checks it lands, then removes it.
source "$(dirname "$0")/common.sh"
HUB="$(ctx "$HUB_CLUSTER")"

for cluster in "${MEMBER_CLUSTERS[@]}"; do
  MEMBER="$(ctx "$cluster")"
  log "ManifestWork round-trip on $cluster"
  sed "s/__CLUSTER__/$cluster/g" "$ROOT_DIR/manifests/smoke-test-work.yaml" |
    kubectl --context "$HUB" apply -f -
  kubectl --context "$HUB" -n "$cluster" wait manifestwork/smoke-test --for=condition=Available --timeout=2m
  retry 24 5 kubectl --context "$MEMBER" -n default get configmap ocm-smoke-test
  kubectl --context "$HUB" -n "$cluster" delete manifestwork smoke-test --wait
  retry 24 5 bash -c "! kubectl --context $MEMBER -n default get configmap ocm-smoke-test >/dev/null 2>&1"
  echo "ok: ConfigMap delivered and removed"
done
