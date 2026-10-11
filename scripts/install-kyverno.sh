#!/usr/bin/env bash
# Installs Kyverno (flux/kyverno) on the hub, then its policies (policies/kyverno) once Kyverno is up —
# the policies' resource types come with Kyverno. The policies are Audit-only:
# `kubectl get policyreports -A` lists what violates them. The member clusters run OPA Gatekeeper
# instead (scripts/install-gatekeeper.sh).
source "$(dirname "$0")/common.sh"

cluster="$HUB_CLUSTER"
c="$(ctx "$cluster")"
log "Kyverno on $cluster"
kubectl --context "$c" apply -k "$ROOT_DIR/flux/kyverno"
kubectl --context "$c" -n flux-system wait helmrelease/kyverno --for=condition=Ready --timeout=10m
kubectl --context "$c" -n kyverno wait deployment --all --for=condition=Available --timeout=5m

log "Kyverno policies on $cluster"
retry 12 5 kubectl --context "$c" apply -k "$ROOT_DIR/policies/kyverno"
# Kyverno reports readiness in status.conditionStatus.ready, not as a Ready condition.
kubectl --context "$c" wait validatingpolicies --all --for=jsonpath='{.status.conditionStatus.ready}'=true --timeout=2m
kubectl --context "$c" get validatingpolicies

# Namespaced examples for OCM's hub namespaces.
kubectl --context "$c" apply -k "$ROOT_DIR/policies/kyverno/ocm/namespaced/hub"
kubectl --context "$c" get namespacedvalidatingpolicies -A
