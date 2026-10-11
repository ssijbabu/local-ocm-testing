#!/usr/bin/env bash
# Installs OPA Gatekeeper (flux/gatekeeper) on every member cluster, then its policies
# (policies/gatekeeper) once Gatekeeper is up, in order:
#   templates/    ConstraintTemplates (Rego) — each creates the CRD its constraint needs;
#   constraints/  the pod-security constraints and the OCM namespaced examples, dryrun only —
#                 violations are audited into each constraint's status, nothing is blocked;
#   mutations/    the OCM pod defaults, and the work agent's permission to apply the demo app's own.
# The hub runs Kyverno instead (scripts/install-kyverno.sh).
source "$(dirname "$0")/common.sh"

for cluster in "${MEMBER_CLUSTERS[@]}"; do
  c="$(ctx "$cluster")"
  log "Gatekeeper on $cluster"
  kubectl --context "$c" apply -k "$ROOT_DIR/flux/gatekeeper"
  kubectl --context "$c" -n flux-system wait helmrelease/gatekeeper --for=condition=Ready --timeout=10m
  kubectl --context "$c" -n gatekeeper-system wait deployment --all --for=condition=Available --timeout=5m

  log "Gatekeeper constraint templates on $cluster"
  retry 12 5 kubectl --context "$c" apply -k "$ROOT_DIR/policies/gatekeeper/templates"
  # A template is ready once Gatekeeper has compiled its Rego and created its constraint CRD.
  kubectl --context "$c" wait constrainttemplates --all --for=jsonpath='{.status.created}'=true --timeout=2m

  log "Gatekeeper constraints and mutations on $cluster"
  retry 12 5 kubectl --context "$c" apply -k "$ROOT_DIR/policies/gatekeeper/constraints"
  retry 12 5 kubectl --context "$c" apply -k "$ROOT_DIR/policies/gatekeeper/mutations"
  kubectl --context "$c" get constraints
done
