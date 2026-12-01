# 1. Restrict members' access to the hub API server

## What

Allow managed clusters to reach **only the hub's OCM gRPC server** (`cluster-manager-grpc-server`,
here `ocm-hub-control-plane:30090`), and block their network access to the **hub's Kubernetes API
server** (`ocm-hub-control-plane:6443`).

## Why

With `authType: csr`, every member talks straight to the hub's Kubernetes API server. RBAC limits what
a member may *do*, but the whole API server is exposed to every member, so a compromised member can:

- probe and attack the API server itself (an exploitable bug or misconfiguration affects the whole
  control plane of the fleet);
- benefit from any RBAC mistake on the hub, since it can call the entire Kubernetes API.

gRPC registration exists to remove that exposure: the agents only need the gRPC server, which exposes
a narrow CloudEvents API for a handful of OCM types (ManagedCluster, Lease, CSR, ManifestWork,
ManagedClusterAddOn). **But switching to gRPC alone does not close the API server** — it is still
reachable until the network says otherwise. In this repository, today, members can still reach
`ocm-hub-control-plane:6443`.

## Before you start

Check what still uses the hub API server from members, because blocking it breaks those:

| Dependency | Status in this setup | Effect of blocking 6443 |
|---|---|---|
| Registration and work agents | over gRPC (`grpc is connected` to `:30090`) | none |
| Bootstrap Secret's `kubeconfig` key (server `https://ocm-hub-control-plane:6443`) | still present; the klusterlet chart requires it | the operator's bootstrap check fails (see below); joining itself goes over gRPC |
| Klusterlet operator's SelfSubjectAccessReview health check | uses the hub kubeconfig against 6443 | the `HubConnectionDegraded` condition stays `True` — status only |
| **Add-ons** | none installed | **add-ons always talk to the hub API server** (OCM docs: they cannot use the gRPC endpoint yet) — do not block 6443 if you run add-ons |
| Anything else on the member pointing at the hub API (CI jobs, kubeconfigs, other tools) | none | breaks |

Note: the klusterlet already reports `HubConnectionDegraded=True (HubKubeConfigError)` under gRPC,
before any blocking. Its operator checks the agent's hub credentials with a SelfSubjectAccessReview
against the hub API server, but under gRPC the agent's client certificate is issued by OCM's own CA,
which the hub API server does not trust. Registration and work are unaffected; treat this condition
as cosmetic in gRPC mode and do not alert on it.

## How

### Real environments (cloud, on-prem)

Do it in the network, as close to the hub as possible:

1. **Hub API server**: allow only administrators, CI and the hub's own components. On a managed
   Kubernetes service, use its authorised-IP-ranges / private-endpoint setting (e.g. AKS
   `--api-server-authorized-ip-ranges` or a private cluster) and leave members' egress IPs out.
2. **gRPC endpoint**: expose `cluster-manager-grpc-server` through a TCP-passthrough load balancer
   (`serverConfiguration.endpointsExposure[].grpc.type: loadBalancer`), and restrict it to the
   members' egress IPs (`loadBalancerSourceRanges` on the Service, or a firewall/NSG rule).
   Never terminate TLS in front of it — the hub authenticates members by their client certificates.
3. **Member egress**: on members, allow egress to the hub only on the gRPC port (firewall, egress
   gateway or a Kubernetes NetworkPolicy on the `open-cluster-management-agent` namespace).
4. **Inside the hub**: a NetworkPolicy on `open-cluster-management-hub` allowing ingress to the gRPC
   server pods only on 8090.

### This repository (kind)

All clusters are containers on the docker network `kind`; the hub's API server listens on the hub
node's IP (port 6443, host network), so a NetworkPolicy cannot protect it. Use an iptables rule on the
hub node that drops new connections to 6443 from the members' node IPs — not from the whole `kind`
network, which also carries the host's own `kubectl` access (through docker's port mapping) and the
hub's internal traffic.

```bash
# Members' node IPs on the docker network "kind"
for c in ocm-member1 ocm-member2; do
  docker inspect -f "{{.NetworkSettings.Networks.kind.IPAddress}}" "$c-control-plane"
done

# On the hub node: drop new connections to the API server from each member IP
docker exec ocm-hub-control-plane \
  iptables -I INPUT -s <member-ip> -p tcp --dport 6443 -m conntrack --ctstate NEW -j DROP
```

The rule lives in the hub node container: it is lost when the node restarts, and must be added again
for every new member (or its IP range). For a persistent version, script it next to
`scripts/hub-ingress-proxy.sh` and run it from `up.sh` after the members exist.

## Verify

```bash
# From a member node (no bash there, but openssl): the API server is now unreachable, the gRPC server
# still answers
for port in 6443 30090; do
  docker exec ocm-member1-control-plane sh -c "timeout 5 openssl s_client -connect ocm-hub-control-plane:$port </dev/null >/dev/null 2>&1 && echo $port open || echo $port blocked"
done
# expect: 6443 blocked, 30090 open

# OCM still healthy: cluster available, lease renewing, ManifestWork round trip
kubectl --context kind-ocm-hub get managedcluster
kubectl --context kind-ocm-hub -n ocm-member1 get lease managed-cluster-lease -o jsonpath='{.spec.renewTime}{"\n"}'
./scripts/06-verify.sh
```

Watch the agents' logs for errors for a few minutes afterwards, and restart one agent pod to confirm
it reconnects over gRPC alone.

## Trade-offs

- **Add-ons stop working** if any are installed — the main reason not to do this yet in some fleets.
- Joining a **new** cluster still works over gRPC, but `kubectl` access from members to the hub (for
  debugging) is gone by design.
- The klusterlet's `HubConnectionDegraded` condition keeps reporting `True`.

## Rollback

```bash
docker exec ocm-hub-control-plane \
  iptables -D INPUT -s <member-ip> -p tcp --dport 6443 -m conntrack --ctstate NEW -j DROP
```

In real environments, re-add the members' egress IPs to the API server's allowed ranges.
