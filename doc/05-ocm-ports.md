# 5. Ports used by OCM

## What

Every network port Open Cluster Management (OCM) v1.3.1 uses in this setup: which ones cross between
clusters (and need firewall rules), and which ones stay inside a cluster.

Collected from the running components (container ports, probes, arguments and Services in the
`open-cluster-management*` namespaces of `ocm-hub` and `ocm-member1`) and checked against the upstream
OCM documentation (installation network requirements, gRPC registration, placement).

![OCM components, ports and connections](ocm-ports.svg)

## Why

Firewall rules, NetworkPolicies and load balancers should allow exactly what OCM needs and nothing
more. With gRPC registration that is a single member → hub port; knowing the rest prevents breaking
OCM's own webhooks and health checks when locking clusters down
(see [document 1](01-restrict-hub-api-server-access.md)).

## Between clusters — firewall rules

| Port | Endpoint | Direction | Used for | Needed? |
|---|---|---|---|---|
| **30090** (NodePort → 8090) | hub, Service `cluster-manager-grpc-server-nodeport` (`manifests/hub-grpc-nodeport.yaml`) | member → hub | **gRPC registration and work**: ManagedCluster, Lease, CSR, ManifestWork streams — the only port the OCM agents use | **yes**. Behind a LoadBalancer (`grpc.type: loadBalancer`) it is **443** |
| **6443** | hub Kubernetes API server | member → hub | the klusterlet operator's health check (`HubConnectionDegraded`), the bootstrap `kubeconfig`, and **add-on agents** (they cannot use gRPC yet). The upstream install guides list this as the only required port with `authType: csr` | no for the gRPC agents; **yes if add-ons are installed** |

Nothing is opened from the hub to a member: OCM uses the pull model, so **members need no inbound
ports**.

## Inside the hub — cluster-internal only

| Port | Component | Purpose |
|---|---|---|
| 8090 | `cluster-manager-grpc-server` (ClusterIP Service) | the gRPC server; target of NodePort 30090 |
| 9443 | registration, work and add-on webhooks (Services `cluster-manager-registration-webhook`, `-work-webhook`, `-addon-webhook`) | admission webhooks called by the hub API server |
| 9443 | placement controller's `debug-server` sidecar (Service `cluster-manager-placement`) | Placement debug API (feature gate `PlacementDebugServer`, enabled by the chart) |
| 8443 | cluster-manager operator, hub controllers (registration, work, placement, add-on manager), gRPC server | health checks (`/healthz`) and HTTPS metrics |
| 8000 | the three webhooks | health checks (`--health-probe-port=8000`) |
| 8080 | the three webhooks | metrics (`--metrics-port=8080`) |

## Inside each member — cluster-internal only

| Port | Component | Purpose |
|---|---|---|
| 8443 | klusterlet operator, registration agent, work agent | health checks and HTTPS metrics |
| 443 → 6443 | the member's own Kubernetes API (`kubernetes` Service) | where the agents apply ManifestWorks and keep their state |

## How

### Firewall / network rules

- **Members → hub**: allow TCP **30090** (or 443 behind a LoadBalancer) to the hub's gRPC endpoint,
  only from the members' egress addresses. Add TCP **6443** only if add-ons are installed.
- **Hub → members**: nothing.
- **Inside the clusters**: this repository puts a default-deny NetworkPolicy on every OCM namespace
  (`manifests/network-policies/`, see the main [README](../README.md#networkpolicies)) and allows only:
  DNS and API server (6443) egress everywhere; ingress to the hub webhooks on **9443** from the API
  server and to `cluster-manager-grpc-server` on **8090** from the members; egress from the member
  agents to the hub's gRPC port. Probes on **8443/8000** come from the kubelet on the same node, which
  NetworkPolicies do not filter.

### Check the ports on your clusters

```bash
for ns in open-cluster-management open-cluster-management-hub; do
  kubectl --context kind-ocm-hub -n "$ns" get svc
done
kubectl --context kind-ocm-hub -n open-cluster-management-hub get deploy \
  -o jsonpath='{range .items[*]}{.metadata.name}{" "}{.spec.template.spec.containers[*].ports}{"\n"}{end}'

# From a member node: what it can reach on the hub (openssl is present on kind nodes, bash is not)
for port in 30090 6443; do
  docker exec ocm-member1-control-plane sh -c "timeout 5 openssl s_client -connect ocm-hub-control-plane:$port </dev/null >/dev/null 2>&1 && echo $port open || echo $port blocked"
done
```

## Notes

- **Placement debug port.** OCM's placement documentation port-forwards the debug API on 8443, but in
  v1.3.1 the debug server runs on **9443** (its probes and Service use 9443):
  `kubectl --context kind-ocm-hub -n open-cluster-management-hub port-forward svc/cluster-manager-placement 9443:9443`.
- **Add-ons open their own ports** (cluster-proxy, for example, runs gRPC tunnels and a user-facing
  server — 9092 in OCM's examples). None are installed here; any add-on also needs 6443 to the hub.
- **Not OCM's ports**, for reference: Traefik ingress (NodePort 30080), OpenTelemetry gateway (NodePort
  30317), OpenSearch (9200), and the host proxy `127.0.0.1:8080` for the dashboards.
