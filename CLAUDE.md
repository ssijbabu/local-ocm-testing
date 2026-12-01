# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A testbed for Open Cluster Management (OCM) v1.4.0. Everything is installed through Flux HelmReleases.
There are two environments:

- **kind (local):** hub `ocm-hub` and members `ocm-member1` and `ocm-member2`. kube contexts are `kind-<cluster>`; see
  `ctx()` in `scripts/common.sh`. Docker runs on Colima, not Docker Desktop: `colima start` after a reboot.
- **AKS:** hub `ocm-hub-aks` in resource group `ocm-azure-auth-test-rg`, with ACR `ocmazureauth1a3a21`.
  The AKS clusters are usually **stopped**: run `az aks start` first, and `az aks stop` when done.

`README.md` documents every component in detail (OCM over gRPC, NetworkPolicies, the
Kyverno/Gatekeeper policy tables, OpenSearch). `doc/` holds the hub ↔ member hardening write-ups.
Update the README when you change behaviour it describes.

## Commands

```bash
./scripts/up.sh          # kind: create clusters, Flux, OCM hub + members, accept them, verify (01..06 in order)
./scripts/down.sh        # delete the kind clusters
./scripts/06-verify.sh   # ManifestWork round-trip to each member: the end-to-end check
MEMBER_CLUSTERS="ocm-member1" ./scripts/up.sh   # settings in scripts/common.sh are env-overridable

kubectl kustomize <dir>  # render any flux/... or policies/... directory before applying it
kubectl --context kind-ocm-hub apply -k flux/<component>     # how components are applied on kind
flux --context <ctx> get helmreleases -A                      # did it install
```

There is no unit test suite or linter. To verify a change:

1. Render it with `kubectl kustomize`.
2. Do a server-side dry run against a live cluster (`kubectl apply --server-side --dry-run=server`).
3. Check that the HelmRelease or Kustomization becomes Ready.

The OpenSearch Dashboards plugins can only be built inside an OSD source tree, which happens in
Docker: run `./scripts/build-opensearch-dashboards-image.sh`. The first build takes about 10 minutes
and is cached after that. Then run `kubectl -n observability rollout restart deploy/opensearch-dashboards`.

## Architecture

### The Flux component pattern (kind)

Each `flux/<component>/` directory contains:

- a HelmRepository (or GitRepository) and a HelmRelease
- a `values.yaml`, which `configMapGenerator` turns into a ConfigMap. It uses
  `disableNameSuffixHash: true` and the label `reconcile.fluxcd.io/watch: Enabled`, so editing the
  values re-reconciles the release. The HelmRelease reads it through `valuesFrom`.

On kind these directories are applied with `kubectl apply -k`, not synced from Git by Flux. Per-cluster
differences live in overlays: `flux/member/<cluster>`, `flux/opentelemetry/<cluster>` (built from
`common/`, `agent/`, `cluster/` and `gateway/`). Secrets never go in values files: the scripts create
them, for example `04-install-members.sh` writes the members' `klusterlet-bootstrap-values` Secret.

### OCM

- **Hub:** the cluster-manager chart comes from a GitRepository at the OCM `v1.4.0` source tag, because
  that chart isn't published yet (`flux/hub/gitrepository.yaml`).
- **Members:** the klusterlet chart comes from the public OCM Helm repository.
- **Registration and work use gRPC:** members reach the hub's gRPC server on NodePort 30090.
- **Auto-approval is off,** so `05-accept-members.sh` accepts members and approves their CSRs.
- **Image overrides:** set in `flux/hub/values.yaml` and `flux/member/base/values.yaml`.

### Policies

The pod-security policy set (modelled on Azure Policy's built-in Kubernetes policies) exists twice:

- **Kyverno on the hub:** `flux/kyverno`, `policies/kyverno`.
- **OPA Gatekeeper on the members:** `flux/gatekeeper`, `policies/gatekeeper`, the same policies in Rego.

Both are audit-only. Run `install-kyverno.sh` or `install-gatekeeper.sh`; each installs the policy
engine first, then the policies, which need its CRDs.

### Observability

Each cluster runs two OpenTelemetry collectors, `otel-agent` (DaemonSet) and `otel-cluster`. Both send
to `otel-gateway` on the hub, which writes to OpenSearch indices `ss4o_metrics-*` and `ss4o_logs-*`.
OpenSearch Dashboards (namespace `observability`) has four plugins under `opensearch-dashboards/`:
`caas-monitoring-dashboard`, `fleet-console`, `fleet-atlas` and `fleet-map`. They're all built into one
image by `opensearch-dashboards/Dockerfile`. Each plugin's `server/` queries OpenSearch, and `public/`
renders it.

### AKS path (`flux/flux2`, `flux/kyverno-aks`, `scripts/aks`)

- **Flux v2.9.6:** `flux/flux2/base/install.yaml` is the upstream release manifest, vendored
  **unmodified**. Every change is a numbered, commented Kustomize patch in `base/`, `hub/` or `member/`.
  Keep it that way, so upgrades stay a file swap.
- **Patches:**
  - images come from ACR
  - controllers run only on the system node pool
  - Azure workload identity, set per overlay
  - the member overlay adds Flux's multi-tenancy lockdown
- **Images and charts** are copied into ACR with `az acr import`. Flux pulls charts from ACR as OCI with
  `provider: azure`, so no secrets are needed. `flux/kyverno-aks` shows how to adapt a kind component this way.
- **Hub access:** `ocm-hub-aks` uses Entra ID with **Kubernetes RBAC** (not Azure RBAC), so use the admin
  context `ocm-hub-aks-admin-admin` (`az aks get-credentials --admin`).
- **Identities:** `scripts/aks/setup-flux-identities.sh` creates the SPNs, federated credentials and
  Azure DevOps service connections. `flux/flux2/pipelines/` holds the Azure DevOps pipelines (Azure
  DevOps org `ssijbabu`, project `OCM`).

### Fleet layout (`org/`, AKS)

This is the GitOps tree the AKS Flux syncs: `flux/flux2/{hub,member}/sync.yaml` point at `./org/hub`
and `./org/member`. Each component is defined once in `org/components/<name>`. The hub's Flux applies
components directly (`org/hub`). Members get theirs through OCM: ManifestWorkReplicaSets in
`org/fleet/deliveries` carry a Flux Kustomization, and the member's own Flux installs the component.

Members are created thousands of times, so nothing in `org/` may name a member. Per-member values come
from the ConfigMap `cluster-info`, written by the pipeline. Most components are still placeholders that
name their kind source. `org/README.md` has the status table and how-tos; the design is in
[OCM Fleet Bootstrap](https://claude.ai/code/artifact/8b6dd091-6eb1-4f91-b6e9-3204d598ab15).
