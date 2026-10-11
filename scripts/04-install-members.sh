#!/usr/bin/env bash
# Installs the klusterlet chart on each member cluster through a Flux HelmRelease. The bootstrap
# kubeconfig is built from a token for the hub's agent-registration-bootstrap ServiceAccount and
# the hub API server's address on the kind network, and handed to the HelmRelease as a values Secret
# along with the gRPC config (the agents register through the hub's gRPC server — authType grpc in
# flux/member/base/values.yaml; the server is exposed by manifests/hub-grpc-nodeport.yaml).
source "$(dirname "$0")/common.sh"
HUB="$(ctx "$HUB_CLUSTER")"

hub_server="https://$HUB_CLUSTER-control-plane:6443"
hub_ca="$(kubectl --context "$HUB" config view --raw --minify \
  -o jsonpath='{.clusters[0].cluster.certificate-authority-data}')"

# The hub's gRPC server: NodePort 30090 on the hub's node, its CA from the cluster manager.
kubectl --context "$HUB" apply -f "$ROOT_DIR/manifests/hub-grpc-nodeport.yaml" >/dev/null
grpc_server="$HUB_CLUSTER-control-plane:30090"
retry 60 5 kubectl --context "$HUB" -n open-cluster-management-hub get configmap ca-bundle-configmap >/dev/null
grpc_ca="$(kubectl --context "$HUB" -n open-cluster-management-hub get configmap ca-bundle-configmap \
  -o jsonpath='{.data.ca-bundle\.crt}' | base64 | tr -d '\n')"

for cluster in "${MEMBER_CLUSTERS[@]}"; do
  MEMBER="$(ctx "$cluster")"
  log "klusterlet HelmRelease on $cluster"

  token="$(kubectl --context "$HUB" -n open-cluster-management create token \
    agent-registration-bootstrap --duration="$BOOTSTRAP_TOKEN_DURATION")"

  # Values Secret: the klusterlet chart turns bootstrapHubKubeConfig and grpcConfig into the
  # bootstrap-hub-kubeconfig Secret (keys kubeconfig and config.yaml) the registration agent joins with.
  kubectl --context "$MEMBER" -n flux-system create secret generic klusterlet-bootstrap-values \
    --dry-run=client -o yaml --from-file=values.yaml=/dev/stdin <<EOF | kubectl --context "$MEMBER" apply -f -
bootstrapHubKubeConfig: |
  apiVersion: v1
  kind: Config
  clusters:
  - name: hub
    cluster:
      server: $hub_server
      certificate-authority-data: $hub_ca
  users:
  - name: bootstrap
    user:
      token: $token
  contexts:
  - name: bootstrap
    context:
      cluster: hub
      user: bootstrap
  current-context: bootstrap
grpcConfig: |
  url: $grpc_server
  caData: $grpc_ca
  token: $token
EOF
  kubectl --context "$MEMBER" -n flux-system label secret klusterlet-bootstrap-values \
    reconcile.fluxcd.io/watch=Enabled --overwrite >/dev/null

  kubectl --context "$MEMBER" apply -k "$ROOT_DIR/flux/member/$cluster"
done

for cluster in "${MEMBER_CLUSTERS[@]}"; do
  MEMBER="$(ctx "$cluster")"
  kubectl --context "$MEMBER" -n flux-system wait helmrelease/klusterlet --for=condition=Ready --timeout=5m
  retry 60 5 kubectl --context "$MEMBER" get deployment -n open-cluster-management-agent \
    klusterlet-registration-agent >/dev/null
  kubectl --context "$MEMBER" -n open-cluster-management-agent wait deployment --all \
    --for=condition=Available --timeout=5m
  kubectl --context "$MEMBER" create namespace open-cluster-management-agent-addon \
    --dry-run=client -o yaml | kubectl --context "$MEMBER" apply -f - >/dev/null
  kubectl --context "$MEMBER" apply -k "$ROOT_DIR/manifests/network-policies/member" >/dev/null
  kubectl --context "$MEMBER" -n open-cluster-management-agent get pods
done
