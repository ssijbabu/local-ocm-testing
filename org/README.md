# org: the AKS fleet, managed with Flux and OCM

Each platform component is defined once, under `components/`, and Flux installs it on every cluster.
OCM decides which members get it. The hub's Flux installs components on the hub directly. Members get
them through OCM: a ManifestWorkReplicaSet on the hub delivers a small Flux Kustomization, and the
member's own Flux installs the component from Git.

```
org/
  hub/                    what the hub's Flux syncs: one Flux Kustomization per component, with dependsOn
  member/                 what every member's Flux syncs: only the klusterlet (no per-member files)
  components/<name>/      the component itself: HelmRepository + HelmRelease + values.yaml, or plain manifests
    hub/  member/         overlays, only when the hub and members differ
  fleet/                  OCM on the hub
    clusterset.yaml       members = every cluster without role=hub, by label
    placements/           all-members, canary
    deliveries/<name>     one ManifestWorkReplicaSet per component that members get
```

| Component | Hub | Members | Status |
|---|---|---|---|
| `ocm-cluster-manager` | `hub/ocm.yaml` | | placeholder (from `flux/hub`) |
| `ocm-klusterlet` | `hub/ocm.yaml` (as `local-cluster`) | `member/ocm.yaml` | placeholder (from `flux/member`); member work-agent RBAC done |
| `network-policies` | `hub/platform.yaml` | `fleet/deliveries` | placeholder (from `manifests/network-policies`) |
| `kyverno`, `kyverno-policies` | `hub/platform.yaml` | | Kyverno done (chart and images from ACR); policies placeholder |
| `gatekeeper`, `gatekeeper-policies` | | `fleet/deliveries` | placeholder (from `flux/gatekeeper`, `policies/gatekeeper`) |
| `falco` | `hub/platform.yaml` | `fleet/deliveries` | placeholder (from `falco/`) |
| `opentelemetry` | `hub/platform.yaml` | `fleet/deliveries` | placeholder (from `flux/opentelemetry`) |

## How a cluster gets its configuration

- **The hub:** the hub pipeline installs Flux from `flux/flux2/hub`. Its sync (`sync.yaml`, path
  `./org/hub`) applies everything in `hub/`, in `dependsOn` order: the cluster-manager first, then
  the hub's own klusterlet, the platform components and `fleet/`.
- **A member:** the member pipeline installs Flux from `flux/flux2/member` and writes two objects:
  - the ConfigMap `cluster-info` (`cluster_name`, `hub_api_url`)
  - the Secret `klusterlet-bootstrap`

  Flux applies `member/`, the klusterlet joins the hub, the hub's auto-approval accepts it, and the
  `members` cluster set picks it up by label. Every delivery in `fleet/deliveries` then reaches it,
  10% of members at a time.

Nothing in Git names a member, so adding a member is only a pipeline run.

## Common changes

- **Add a component.**
  1. Create `components/<name>/` with its `kustomization.yaml`. Copy images and charts into ACR first.
     HelmRepositories use `type: oci` and `provider: azure` (see `components/kyverno`).
  2. For the hub, add a Flux Kustomization to `hub/platform.yaml`.
  3. For members, add `fleet/deliveries/<name>.yaml` (copy one) and list it in `fleet/kustomization.yaml`.
- **Change what a component looks like on one side:** add a `hub/` or `member/` overlay to it, with
  `../base` or the component directory as its resource, and point the Flux Kustomization at the overlay.
- **Give some members something different:** label them on the hub (`kubectl label managedcluster <name> ...`),
  add a Placement that selects the label, and point a delivery at it. Don't add per-member folders.
- **Roll out a risky change:** point its delivery at `placements/canary` (members labelled
  `canary=true`) first, then back at `all-members`.
- **Upgrade a component:** copy the new chart and images into ACR, then bump the chart version (and any
  tags) in its HelmRelease or values. On members, deliveries roll the change out progressively.

## Rules

- **Members run Flux with the multi-tenancy lockdown** (`flux/flux2/member`). Every Flux Kustomization
  in a member's `flux-system`, whether from `member/` or delivered by OCM, sets
  `serviceAccountName: kustomize-controller`.
- **No secrets in Git.** Per-cluster values come from `cluster-info` through `postBuild.substituteFrom`.
  Credentials are written by pipelines.
- **Treat the `fleet` namespace on the hub like cluster-admin on every member.** Its
  ManifestWorkReplicaSets create Flux Kustomizations that members apply with full rights.
