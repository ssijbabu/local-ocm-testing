# Local OCM on kind, installed with Flux

One hub (`ocm-hub`) and two member clusters (`ocm-member1`, `ocm-member2`) on kind. Flux runs on
every cluster, and OCM v1.4.0 is installed through Flux HelmReleases (the hub chart from the OCM source tag
v1.4.0 until it is published to the Helm repository, the klusterlet from the public OCM Helm repository),
with the images pinned by overrides in the values files. Members register over **gRPC**: their agents
reach the hub through its gRPC server (`ocm-hub-control-plane:30090`), not the hub API server (see
[Registration over gRPC](#registration-over-grpc)).

Needs `kind`, `kubectl`, `flux` and a Docker engine. Docker Desktop works; so does
[Colima](https://github.com/abiosoft/colima), which is what this setup runs on now:

```bash
colima start --cpu 6 --memory 14 --disk 80 --vm-type vz --mount-type virtiofs
# Three kind clusters in one VM run out of inotify instances at the defaults:
colima ssh -- sudo sh -c 'printf "fs.inotify.max_user_instances=1024\nfs.inotify.max_user_watches=1048576\n" > /etc/sysctl.d/99-kind.conf && sysctl --system'
```

With everything below installed (Kyverno, Gatekeeper, OpenTelemetry, OpenSearch and Dashboards) the
three kind nodes use about 7.5 GB, 4.5 GB of it on the hub.

```bash
./scripts/up.sh      # everything below, in order
./scripts/down.sh    # delete the clusters
```

| Script | What it does |
|---|---|
| `01-create-clusters.sh` | Creates the kind clusters (they share the docker network `kind`) |
| `02-install-flux.sh` | `flux install` (source + helm controllers) on each cluster |
| `03-install-hub.sh` | `kubectl apply -k flux/hub`, waits for the hub controllers |
| `04-install-members.sh` | Creates each member's bootstrap values Secret, `kubectl apply -k flux/member/<cluster>` |
| `05-accept-members.sh` | Sets `hubAcceptsClient=true` and approves the CSRs — the gRPC ones too (what `clusteradm accept` does) |
| `06-verify.sh` | ManifestWork round-trip: a ConfigMap is delivered to each member and removed |
| `maintenance.sh <cluster> on\|off` | Not part of `up.sh`: cordons/uncordons the cluster's nodes and adds/removes a `NoSelectIfNew` taint on its ManagedCluster (no new placements; existing workloads stay) |
| `add-worker.sh <cluster>` | Not part of `up.sh`: joins another worker node (`<cluster>-worker`, `-worker2`, ...) to a running cluster with `kubeadm join`, since kind only creates nodes at cluster creation |

## Layout

```
kind/cluster.yaml                 single-node kind config, used for all three clusters
flux/hub/                         HelmRepository, GitRepository (OCM v1.4.0 source), HelmRelease cluster-manager, values.yaml
flux/member/base/                 HelmRepository, HelmRelease klusterlet 1.4.0, values.yaml (shared)
flux/member/ocm-member{1,2}/      overlay with values.yaml setting klusterlet.clusterName
flux/opentelemetry/               common/ (HelmRepository), agent/, cluster/, gateway/, one overlay per cluster
flux/opensearch/                  hub only: OpenSearch (no UI)
flux/opensearch-dashboards/       hub only: OpenSearch Dashboards with the CaaS Monitoring app
flux/traefik/                     hub only: ingress controller (the Dashboards Ingress uses it)
flux/kyverno/, policies/kyverno/  hub only: Kyverno and its audit-only policies (install-kyverno.sh)
flux/gatekeeper/, policies/gatekeeper/   members: OPA Gatekeeper and the same policies in Rego (install-gatekeeper.sh)
opensearch-dashboards/            OSD image build + four plugins: caas-monitoring-dashboard, fleet-console,
                                  fleet-atlas, fleet-map (each has its own README); design/ holds design notes
manifests/demo-app/               Placement + ManifestWorkReplicaSet demo (nginx on both members)
manifests/demo-drift/             two differing copies of one Deployment, for Fleet Console's Compare page
manifests/smoke-test-work.yaml    ManifestWork used by 06-verify.sh
manifests/hub-grpc-nodeport.yaml  exposes the hub's gRPC server on NodePort 30090
manifests/network-policies/       default-deny NetworkPolicies for the OCM namespaces (hub/, member/)
falco/falco.yaml                  Falco DaemonSet, not installed by any script (kubectl apply -f)
doc/                              hub ↔ member hardening write-ups; doc/images/ has screenshots of the plugins
flux/flux2/, flux/kyverno-aks/    AKS: vendored Flux v2.9.6 with patches, Kyverno from ACR (see CLAUDE.md)
org/                              AKS fleet GitOps tree (org/README.md)
```

Values reach the HelmReleases through `valuesFrom`: a ConfigMap generated from each `values.yaml`
(labelled so Flux re-reconciles when it changes), plus, on the members, the Secret
`klusterlet-bootstrap-values` holding `bootstrapHubKubeConfig`. That kubeconfig points at the hub
on the kind network (`https://ocm-hub-control-plane:6443`) with a token for the hub's
`agent-registration-bootstrap` ServiceAccount (`createBootstrapSA: true`), valid for
`BOOTSTRAP_TOKEN_DURATION` (default 24h); it is only needed until a cluster has joined.

### Registration over gRPC

- **Hub** (`flux/hub/values.yaml`): registration drivers `csr` and `grpc`, and `serverConfiguration`
  running `cluster-manager-grpc-server` (port 8090) with a serving certificate for the hostname
  `ocm-hub-control-plane`. `manifests/hub-grpc-nodeport.yaml` exposes it on NodePort 30090 (kind has no
  LoadBalancer). `autoApprovedIdentities` lists the bootstrap ServiceAccount, but auto-approval needs the
  `ManagedClusterAutoApproval` feature gate, which is off — `05-accept-members.sh` approves the CSR.
- **Members** (`flux/member/base/values.yaml`): `registrationDriver.authType: grpc`. The bootstrap Secret
  also gets a `config.yaml` (`grpcConfig`: url `ocm-hub-control-plane:30090`, the hub's gRPC CA from
  `ca-bundle-configmap`, the bootstrap token) from `04-install-members.sh`.
- Both registration (ManagedCluster, CSR, lease) and work (ManifestWorks, as `manifestbundles`) go over
  the gRPC connection; the hub's work controllers still use `workDriver: kube`.
- Switching an already-registered cluster from `csr` to `grpc`: after the new bootstrap Secret and
  driver are in place, delete the member's `hub-kubeconfig-secret` in `open-cluster-management-agent`
  (it holds csr-era credentials without the gRPC config, which the agent otherwise fails to load), then
  run `05-accept-members.sh`.

All OCM pods get secure defaults at creation — on the hub from the Kyverno MutatingPolicy
`policies/kyverno/ocm/ocm-pod-security-defaults.yaml`, on the members from the OPA Gatekeeper mutators
`policies/gatekeeper/mutations/ocm-pod-security-defaults.yaml` (one `AssignMetadata` per OCM component for
the name label: Gatekeeper assigns fixed values, it cannot copy a label) — OCM's operators generate their Deployments:
`automountServiceAccountToken: false`, `seccompProfile: RuntimeDefault` (when unset) and the label
`app.kubernetes.io/name` (from their `app` label), so the running pods pass all 12 pod-security policies.
They keep their API token: the ServiceAccount admission plugin injects the projected token volume before
admission webhooks run. The policy has no background scan or Deployment variants (the operator-managed
templates are unchanged and still report those three violations).

### NetworkPolicies

Every OCM namespace has a default-deny NetworkPolicy (`manifests/network-policies/`, applied by
`03-install-hub.sh` and `04-install-members.sh`; kindnet enforces them) plus only what OCM needs:

| Namespace | Allowed |
|---|---|
| all OCM namespaces (hub and members) | egress to CoreDNS (53) and to the API server (6443 on the `kind` network) |
| `open-cluster-management-hub` | ingress to the webhooks on 9443 and to `cluster-manager-grpc-server` on 8090, both only from the `kind` network (the API server and the members' NodePort traffic) |
| `open-cluster-management-agent` | egress to the hub's gRPC NodePort 30090 |
| `open-cluster-management-agent-addon` | nothing more — add-ons need their own rules (e.g. hub 6443) |

Pods outside the OCM namespaces cannot reach the gRPC server or the webhooks, and OCM pods cannot reach
anything else (other NodePorts, the internet). The `kind` network range (172.18.0.0/16) contains both
clusters' nodes, so these policies do not separate a member's own API server from the hub's — blocking
member → hub 6443 is [doc 1](doc/01-restrict-hub-api-server-access.md). Traffic between a pod and its
own node (kubelet probes) is never filtered. The operators own their Deployments and revert
`kubectl rollout restart`; to re-test, delete the pods.

## Demo workload

`manifests/demo-app` deploys an nginx Deployment + Service (namespace `hello`) to both members with
a `Placement` and a `ManifestWorkReplicaSet` (the hub values enable the `ManifestWorkReplicaSet`
feature gate for this):

```bash
kubectl --context kind-ocm-hub apply -k manifests/demo-app
kubectl --context kind-ocm-hub -n demo-apps get manifestworkreplicaset hello   # summary: applied/available
kubectl --context kind-ocm-member1 -n hello get deploy,svc
kubectl --context kind-ocm-hub delete -k manifests/demo-app                    # removes it from both members
```

The app ships its own pod defaults in the same ManifestWork: two OPA Gatekeeper mutators (the members
run Gatekeeper) matching only namespace `hello` — `AssignMetadata` `hello-team-label` (the label
`team: hello`) and `Assign` `hello-default-memory-limit` (a 64Mi memory limit on containers that set
none). Pods elsewhere are unaffected; they apply at pod creation, so existing pods change only when
recreated. The work agent may create them through
`policies/gatekeeper/mutations/ocm-work-agent-gatekeeper-rbac.yaml` (aggregated into its ClusterRole):

```bash
kubectl --context kind-ocm-member1 get assignmetadata hello-team-label
kubectl --context kind-ocm-member1 get assign hello-default-memory-limit
kubectl --context kind-ocm-member1 -n hello get pods -L team
```

The hub creates one `ManifestWork` per selected cluster, named `hello<suffix>`, in `ocm-member1` and
`ocm-member2`; the Deployment's replica counts come back in its `status.resourceStatus` via the
`WellKnownStatus` feedback rule. The `PlacementRolledOut` condition stays `Progressing`: the rollout
only counts a cluster as done once its ManifestWork reports a `Progressing=False` condition, which
the v1.3.1 work agent does not set. Use `status.summary` instead.

## OpenTelemetry

`flux/opentelemetry` installs the OpenTelemetry Collector (chart `opentelemetry-collector` 0.174.0,
image `otel/opentelemetry-collector-k8s`) with Flux, in namespace `observability` (next to OpenSearch and Dashboards on the hub):

| Release | Where | Does |
|---|---|---|
| `otel-agent` (DaemonSet) | hub and both members | kubelet stats (node/pod/container metrics) + OTLP from apps (pod port 4317/4318, no host ports), adds Kubernetes metadata and `k8s.cluster.name`, forwards to the gateway |
| `otel-cluster` (Deployment, 1 replica) | hub and both members | cluster state from the Kubernetes API: `k8s_cluster` (node conditions/allocatable, pod phase, container requests/restarts, workloads, namespaces, quotas, PVCs), `k8sobjects` (Events as they happen; every 1m the Node, Pod, DaemonSet and Job objects — the inventory of the app's Fleet, Clusters, Nodes and Workloads pages, with kubelet usage metrics joined on top — and the Flux and Kyverno objects) and the API server's `apiserver_request_total` (summed per verb/code) and `workqueue_depth`; forwards to the gateway |
| `otel-gateway` (Deployment) | hub only | receives OTLP on NodePort 30317 (`ocm-hub-control-plane:30317` on the kind network) and logs a summary of each batch (debug exporter) |

Every collector also pushes its own metrics (`otelcol_*`: accepted, refused, sent, failed, queue
size, uptime) through the pipeline every 30s (`service.telemetry` in `flux/opentelemetry/*/values.yaml`,
tagged with `service.name` and the cluster), next to its `:8888` endpoint. The CaaS Monitoring app's
**OpenTelemetry** page shows them per collector, with the age of each cluster's newest data in
OpenSearch and the `otel-*` HelmReleases. Their histograms need `scripts/opensearch-index-templates.sh`:
left to dynamic mapping, a histogram bound that is a whole number in one data point and a fraction in
another makes OpenSearch reject the gateway's whole bulk request.

```bash
for c in ocm-hub ocm-member1 ocm-member2; do
  kubectl --context kind-$c apply -k flux/opentelemetry/$c
done
kubectl --context kind-ocm-hub -n observability logs deploy/otel-gateway-opentelemetry-collector -f
```

Per-cluster values (`flux/opentelemetry/<cluster>/values.yaml`) set `k8s.cluster.name` and `deployment.environment.name` (the environment the CaaS Monitoring app shows: ocm-member2 is Production, the others Development).

### OpenSearch + OpenSearch Dashboards (hub)

The gateway (image `otel/opentelemetry-collector-contrib`, which has the `opensearch` exporter)
indexes everything into OpenSearch; OpenSearch Dashboards, with its four plugins, reads it
from there. Both run in namespace `observability` on the hub, installed with Flux:

```bash
kubectl --context kind-ocm-hub apply -k flux/opensearch             # before the gateway starts exporting
./scripts/opensearch-index-templates.sh                              # typed histogram fields (flux/opensearch/index-template-*.json)
kubectl --context kind-ocm-hub apply -k flux/traefik                # ingress controller
./scripts/build-opensearch-dashboards-image.sh                       # OSD + CaaS plugin, loaded onto the hub node
kubectl --context kind-ocm-hub apply -k flux/opensearch-dashboards
./scripts/hub-ingress-proxy.sh                                        # localhost:8080 -> hub ingress
# http://opensearch.localtest.me:8080  (no login)  ->  lands on the CaaS Monitoring app
```

#### "OCM clusters" dashboard

A regular OpenSearch Dashboards dashboard (Dashboards > OCM clusters), next to the app: tiles for
nodes ready / total, pods running / total and active alerts, a table with one row per cluster
(environment, nodes ready, pods running, CPU and memory used / allocatable) — all the current state —
and CPU and memory per cluster over the time range. Vega-Lite except for the layout, since a cluster's
values are sums over its nodes. Saved objects in
`opensearch-dashboards/saved-objects/` (generated by `build.py` there):

```bash
python3 opensearch-dashboards/saved-objects/build.py        # after editing the specs in build.py
./scripts/import-opensearch-dashboards-objects.sh            # (re)imports, overwriting; once metrics exist
```

#### CaaS Monitoring app

`opensearch-dashboards/caas-monitoring-dashboard/` is an OpenSearch Dashboards plugin (id
`caasMonitoringDashboard`) ported from a Grafana app plugin (removed in commit `ad7e935`; see git history):
the same pages (Fleet, Clusters, Nodes, Workloads, Control Plane, Storage & Quotas, Platform
Components, Alerts, Events), plus a Flux page (one sub-tab per Flux resource type, with each object's
Ready status, revision, source and conditions, from the Flux objects the cluster collectors pull every minute) and page components, fed from OpenSearch instead of Prometheus/Loki.

- **Data**: the plugin's server routes (`/api/caas_monitoring/<page>`, `server/routes.ts`) query the
  OpenTelemetry data in `ss4o_metrics-*`/`ss4o_logs-*` and return each page's props; `server/fleet.ts`
  joins the `otel-cluster` and `otel-agent` metrics into clusters, nodes and pods. All three clusters
  are real data — the Grafana version's simulated 50-cluster fleet is gone; the sections that were
  client-side mock data there (etcd/scheduler, certificates, service mesh, CNI, autoscaler, backup)
  are still shown, marked SIMULATED.
- **Alerts**: twelve OpenSearch Alerting bucket-level monitors (`caas: FluxControllerDown` / `…Missing`
  and `KyvernoControllerDown` / `…Missing` (a controller Deployment with no available replica for 5m, or
  absent from a cluster that reports), `KubeNodeNotReady`, `…NodeDown`
  (a node's own kubelet stats stopped), `…NodePressure`, `…NodeCordoned`, `…PodCrashLooping`, `…PodNotRunning`, `…DeploymentReplicasMismatch`,
  `…DaemonSetNotFullyScheduled`; `KubeNodeCordoned` reads the pulled Node objects in `ss4o_logs-*`,
  the others the metrics;
  `server/alerts.ts`), created by the plugin when OSD starts and updated only when their definition
  changes (a hash kept in each monitor's query). They replace the Prometheus `ALERTS` the Grafana version read.
- **Not collected**: API server latency histograms (the Control Plane page shows request rate by
  cluster instead of p99 latency) and LimitRanges.
- **Build**: an OSD plugin must be built inside an OpenSearch-Dashboards source tree of the exact
  version it runs on; `opensearch-dashboards/Dockerfile` clones and bootstraps OSD 3.8.0 (~10 minutes,
  then cached), builds the plugin with `yarn build` and installs it into `opensearchproject/opensearch-dashboards:3.8.0`.
  After changing the plugin, rerun `build-opensearch-dashboards-image.sh` and
  `kubectl --context kind-ocm-hub -n observability rollout restart deploy/opensearch-dashboards` (same tag).
- **Settings** (`opensearch_dashboards.yml`, in `flux/opensearch-dashboards/values.yaml`):
  `caas_monitoring_dashboard.hubCluster`, `.environment` (fallback only), `.metricsIndex`, `.logsIndex`, `.provisionMonitors`.

Ingress: Traefik (chart 41.6.0, IngressClass `traefik`, the default class) on the hub, web entrypoint
on NodePort 30080. The hub's kind node has no host port mappings, so `hub-ingress-proxy.sh` runs a
socat container (`ocm-hub-ingress-proxy`) on the kind network forwarding `127.0.0.1:8080` to it;
`down.sh` removes it. `*.localtest.me` resolves to 127.0.0.1, so any Ingress host under it works
the same way. Without the ingress: `kubectl --context kind-ocm-hub -n observability port-forward
svc/opensearch-dashboards 5601`.

| | |
|---|---|
| OpenSearch | chart `opensearch` 3.8.0, single node, HTTP, security plugin off, no Dashboards; `http://opensearch-cluster-master.observability.svc:9200` |
| Index | `ss4o_metrics-kubernetes-ocm`: one document per data point — `name`, `value@double`/`value@int`, `@timestamp`, `resource.*` (incl. `resource.k8s.cluster.name`); group by the `.keyword` subfields. `ss4o_logs-kubernetes-ocm`: Kubernetes Events (`attributes.k8s.event.*`) and Node objects (`attributes.k8s.resource.name: nodes`, object JSON in `body`) |
| OpenSearch Dashboards | chart `opensearch-dashboards` 3.8.0, security plugin removed, image `opensearch-dashboards-caas:3.8.0-1.0.0` (`opensearch-dashboards/Dockerfile`) with the CaaS Monitoring app as the default route |

Query OpenSearch directly: `kubectl --context kind-ocm-hub get --raw
"/api/v1/namespaces/observability/services/opensearch-cluster-master:9200/proxy/_cat/indices?v"`.

## Kyverno (hub)

Kyverno 1.19 (chart 3.9.1, `flux/kyverno`) on the **hub**; the members run OPA Gatekeeper instead
([below](#opa-gatekeeper-members)), with the same pod-security policies written in Rego. Validating
policies are all **Audit** — violations are recorded, nothing is blocked.

Pod security, after Azure Policy's built-in Kubernetes policies (`policies/kyverno/pod-security/`;
each has its own **excludedNamespaces** — `kube-system`, `kyverno` by default — and its settings as
variables at the top of the file):

| Policy | Azure Policy | Default setting |
|---|---|---|
| `disallow-automount-service-account-token` | …should disable automounting API credentials | pods set `automountServiceAccountToken: false` |
| `require-read-only-root-filesystem` | …containers should run with a read only root file system | |
| `restrict-host-paths` | …hostPath volumes should only use allowed host paths | `allowedHostPaths: []` (none) |
| `disallow-host-namespaces` | …containers should not share host namespaces | no hostPID / hostIPC |
| `restrict-volume-types` | …pods should only use allowed volume types | configMap, emptyDir, projected, downwardAPI, persistentVolumeClaim, secret, csi, ephemeral |
| `restrict-user-group-ids` | …should only run with approved user and group IDs | non-root user; group IDs in 1–65535 |
| `disallow-privileged-containers` | …should not allow privileged containers | |
| `restrict-host-network-ports` | …should only use approved host network and port range | no hostNetwork; host ports 0–0 (none) |
| `require-pod-labels` | …pods should use specified labels | `app.kubernetes.io/name` |
| `disallow-privilege-escalation` | …should not allow container privilege escalation | `allowPrivilegeEscalation: false` |
| `restrict-seccomp` | …containers should only use allowed seccomp profiles | `RuntimeDefault` or `Localhost` (unset = Unconfined fails) |
| `restrict-selinux` | …should follow SELinux security standards | types container_t / container_init_t / container_kvm_t, no user or role |

They skip their `excludedNamespaces`, check workloads' pod templates as well as pods, and scan
existing objects in the background.

```bash
./scripts/install-kyverno.sh                                  # Kyverno, then the policies, on the hub
kubectl --context kind-ocm-hub get validatingpolicies
kubectl --context kind-ocm-hub get policyreports -A           # results per object: pass / fail
```

To enforce one, set its `validationActions: [Deny]` and re-apply `policies/kyverno`.

### Namespaced examples for OCM

`policies/kyverno/ocm/namespaced/hub/` holds `NamespacedValidatingPolicy` examples (Audit). A
namespaced policy lives in a namespace and checks only that namespace, so a namespace's owner can own
it; it adds to the cluster-wide policies and cannot relax them. `install-kyverno.sh` applies them on the
hub; Kyverno reports them as `<namespace>/<name>`. The members' equivalents are Gatekeeper constraints
scoped with `match.namespaces` (below).

| Cluster | Namespace | Policy | Checks |
|---|---|---|---|
| hub | `open-cluster-management-hub` | `ocm-allowed-images` | images only from `quay.io/open-cluster-management/` |
| hub | `ocm-member1` (the managed cluster's namespace) | `manifestwork-require-executor` | ManifestWorks set `spec.executor` ([doc 4](doc/04-manifestwork-executor.md)) — the demo's fails |
| hub | `ocm-member1` | `manifestwork-disallow-cluster-admin` | ManifestWorks deliver no (Cluster)RoleBinding to `cluster-admin` |

The ManifestWork policies are per managed-cluster namespace: a new managed cluster needs its own copy
(a cluster-wide `ValidatingPolicy` would cover every cluster namespace at once). Their background scan
needs read access to ManifestWorks, which `kyverno-read-manifestworks.yaml` aggregates into Kyverno's
reports controller.

PolicyExceptions are enabled, from the `kyverno` namespace only (none exist).
The CaaS Monitoring
app's **Policies** page shows the hub's Kyverno — policies with status and results, policy reports,
violations and exceptions — from the Kyverno objects the cluster collectors pull every minute. Its
Policy reports tab has Kyverno's eight report categories: Policy and Cluster Policy Reports (the final
results), and the ephemeral reports Kyverno merges into them within seconds — by their source,
Admission and Background Scan Reports (which ephemeral reports replace since Kyverno 1.13), and all of
them as Ephemeral Reports; each also in its cluster-scoped form. Ephemeral reports are pulled every 30s
and only show if caught before they're merged.

## OPA Gatekeeper (members)

OPA Gatekeeper 3.23 (chart 3.23.1, `flux/gatekeeper`, namespace `gatekeeper-system`) on the **member
clusters**, in place of Kyverno. `policies/gatekeeper/` holds the same pod-security policies as
`policies/kyverno/pod-security/` (the Azure Policy table above), rewritten in Rego:

- `templates/` — one `ConstraintTemplate` per policy (Rego, sharing a small `lib.pods` library: the pod
  spec of a Pod or of a Deployment / DaemonSet / StatefulSet / Job / CronJob template, and every container
  — regular, init, ephemeral), with the policy's settings as parameters;
- `constraints/` — one constraint per policy, named like the Kyverno policy, `enforcementAction: dryrun`
  (audit only, nothing blocked), `excludedNamespaces: [kube-system, gatekeeper-system]` and the settings;
  plus the OCM namespaced examples `ocm-allowed-images` and `ocm-require-memory-limits`, scoped with
  `match.namespaces: [open-cluster-management-agent]`;
- `mutations/` — the OCM pod defaults (see above), and the work agent's permission to apply mutators
  shipped in ManifestWorks.

Gatekeeper audits every minute and keeps up to 100 violations per constraint in its status (one per
failing container or volume, where Kyverno counted resources). Both webhooks fail open (`Ignore`); the
chart's `check-ignore-label` webhook, which guards Gatekeeper's namespace exemption label, fails closed,
so namespaces cannot be created or relabelled on a member while Gatekeeper is down.

```bash
./scripts/install-gatekeeper.sh                               # Gatekeeper, then templates, constraints, mutations, on the members
kubectl --context kind-ocm-member1 get constraints            # ENFORCEMENT-ACTION, TOTAL-VIOLATIONS
kubectl --context kind-ocm-member1 get k8srestrictseccomp restrict-seccomp -o jsonpath='{.status.violations}'
```

To enforce one, set its `enforcementAction: deny` (or `warn` to also warn at admission) and re-apply
`policies/gatekeeper/constraints`. The cluster collectors pull the Gatekeeper objects into OpenSearch
(`k8sobjects/policies` in `flux/opentelemetry/<cluster>/values.yaml`); the app's Policies page reads
Kyverno only.

## Hardening

[`doc/`](doc/README.md) covers hardening the hub ↔ member trust boundary, one document per measure
(what, why, how, verify, trade-offs, rollback): restricting members' access to the hub API server,
neutralising bootstrap credentials after join, short-lived bootstrap tokens, the ManifestWork
executor, and a reference of the ports OCM uses.

## Changing things

- **Images**: edit `images.overrides` in `flux/hub/values.yaml` and `flux/member/base/values.yaml`,
  then re-run `kubectl apply -k` for that cluster (or `03`/`04`). To use your own builds, push them to
  a registry the kind nodes can pull from, or `kind load docker-image <image> --name <cluster>`.
- **Chart version**: `spec.chart.spec.version` in the two `helmrelease.yaml` files.
- **Klusterlet mode**: `klusterlet.mode` in `flux/member/base/values.yaml` (set to `Default`: separate
  registration and work agents; the chart default is `Singleton`).

## Handy commands

```bash
kubectl --context kind-ocm-hub get managedclusters
flux --context kind-ocm-member1 get helmreleases -A
flux --context kind-ocm-hub reconcile helmrelease cluster-manager -n flux-system --with-source
```
