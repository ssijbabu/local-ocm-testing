#!/usr/bin/env bash
# Adds a worker node to a running kind cluster: ./scripts/add-worker.sh <cluster> [node-name]
#
# kind can only create nodes with the cluster, so this does what kind does for a worker: start a
# container from the cluster's own node image on the "kind" network (same flags as kind's nodes) and
# `kubeadm join` it with a fresh bootstrap token. down.sh / `kind delete cluster` removes it with
# the rest of the cluster (it carries kind's cluster label).
source "$(dirname "$0")/common.sh"

cluster="${1:?usage: $0 <cluster> [node-name]}"
cp_node="$cluster-control-plane"
name="${2:-}"
# kind's naming: <cluster>-worker, <cluster>-worker2, ...
worker_name() { if [ "$1" -gt 1 ]; then echo "$cluster-worker$1"; else echo "$cluster-worker"; fi; }
if [ -z "$name" ]; then
  n=1
  while docker inspect "$(worker_name $n)" >/dev/null 2>&1; do n=$((n + 1)); done
  name="$(worker_name $n)"
fi
image="$(docker inspect "$cp_node" --format '{{.Config.Image}}')"

log "Starting node container $name ($image)"
docker run -d --name "$name" --hostname "$name" \
  --label "io.x-k8s.kind.cluster=$cluster" --label io.x-k8s.kind.role=worker \
  --privileged --cgroupns=private --restart=on-failure:1 \
  --security-opt seccomp=unconfined --security-opt apparmor=unconfined --security-opt label=disable \
  --tmpfs /run --tmpfs /tmp --volume /var --volume /lib/modules:/lib/modules:ro \
  --network kind "$image" >/dev/null
retry 60 2 docker exec "$name" systemctl is-active --quiet containerd

ip="$(docker inspect "$name" --format '{{(index .NetworkSettings.Networks "kind").IPAddress}}')"
join="$(docker exec "$cp_node" kubeadm token create --print-join-command --ttl 15m)"
token="$(sed -E 's/.*--token ([^ ]+).*/\1/' <<<"$join")"
ca_hash="$(sed -E 's/.*--discovery-token-ca-cert-hash ([^ ]+).*/\1/' <<<"$join")"

log "Joining $name ($ip) to $cluster"
# kind's own JoinConfiguration for a worker, with a real token and CA pin.
docker exec -i "$name" sh -c 'cat > /kind/kubeadm-join.conf' <<EOF
apiVersion: kubeadm.k8s.io/v1beta3
kind: JoinConfiguration
discovery:
  bootstrapToken:
    apiServerEndpoint: $cp_node:6443
    token: $token
    caCertHashes: [$ca_hash]
nodeRegistration:
  criSocket: unix:///run/containerd/containerd.sock
  kubeletExtraArgs:
    node-ip: $ip
    node-labels: ""
    provider-id: kind://docker/$cluster/$name
skipPhases:
- preflight
EOF
docker exec "$name" kubeadm join --config /kind/kubeadm-join.conf --skip-phases=preflight >/dev/null

ctx="$(ctx "$cluster")"
kubectl --context "$ctx" label node "$name" node-role.kubernetes.io/worker= --overwrite >/dev/null
kubectl --context "$ctx" wait node "$name" --for=condition=Ready --timeout=3m
kubectl --context "$ctx" get nodes -o wide
