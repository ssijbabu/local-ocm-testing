# Flux on AKS from the release manifest

Flux **v2.9.6** on the OCM hub and member AKS clusters, installed from the upstream
[`install.yaml`](https://github.com/fluxcd/flux2/releases/download/v2.9.6/install.yaml) (all seven
controllers) instead of the Helm chart. The manifest is vendored unmodified in
[base/install.yaml](base/install.yaml); every change is a Kustomize patch, so nothing is edited by hand.

| Overlay | Cluster | Owner | Installed by | Flux reads Git/ACR as |
|---|---|---|---|---|
| [hub](hub/kustomization.yaml) | OCM hub | platform team | [pipelines/flux-hub.yml](pipelines/flux-hub.yml), service connection `sc-aks-hub-platform` → SPN `sp-flux-deploy-hub` | SPN `sp-flux-runtime-hub` |
| [member](member/kustomization.yaml) | member clusters | application team | [pipelines/flux-member.yml](pipelines/flux-member.yml), service connection `sc-aks-member-apps` → SPN `sp-flux-deploy-member` | SPN `sp-flux-runtime-member` |

None of the four SPNs has a secret. Each one signs in only with a federated credential: the deploy
SPNs trust their Azure DevOps service connection, and the runtime SPNs trust the Flux
ServiceAccounts on their clusters' OIDC issuer. The two teams share no identity. The platform
team's SPNs can't reach the members, and the application team's SPNs can't reach the hub.

## Changes to install.yaml

| # | Change | Where | Why |
|---|---|---|---|
| 1 | Images from `myacr.azurecr.io/fluxcd/*` | [base](base/kustomization.yaml) `images` | Nodes pull through the attached ACR, so the cluster needs no ghcr.io |
| 2 | `nodeSelector kubernetes.azure.com/mode: system` + toleration `CriticalAddonsOnly` on all 7 Deployments | base | Flux runs only on the AKS system node pool |
| 3 | Label `azure.workload.identity/use: "true"` on source-, image-reflector- and image-automation-controller | base | Workload identity for Azure DevOps Git and ACR |
| 4 | `azure.workload.identity/client-id` on those three ServiceAccounts | hub, member | Selects each team's runtime SPN |
| 5 | `--no-cross-namespace-refs`, `--default-service-account=default`, `--no-remote-bases` | member only | Multi-tenancy lockdown: application teams' Flux objects run with their namespace's rights, not the controllers' cluster-admin |
| + | `sync.yaml`: GitRepository (`provider: azure`) + Kustomization `flux-system` | hub, member | What each Flux reconciles, from its team's Azure DevOps repo |

To check the result: `kubectl kustomize flux/flux2/hub` (or `member`).

## Setup

### 1. Copy the images into the ACR

```bash
ACR=myacr
for image in source-controller:v1.9.6 kustomize-controller:v1.9.6 helm-controller:v1.6.5 \
             notification-controller:v1.9.4 image-reflector-controller:v1.2.5 \
             image-automation-controller:v1.2.5 source-watcher:v2.2.4; do
  az acr import -n "$ACR" --source "ghcr.io/fluxcd/$image" --image "fluxcd/$image"
done
```

Replace `myacr` in [base/kustomization.yaml](base/kustomization.yaml) as well.

### 2. Activate the clusters and create the identities

[scripts/aks/setup-flux-identities.sh](../../scripts/aks/setup-flux-identities.sh) is safe to rerun.
It does the following:

- Turns on the OIDC issuer and workload identity on the hub and the members, and attaches the ACR.
- Creates the four SPNs and their federated credentials.
- Creates both Azure DevOps service connections (workload identity federation, manual).
- Assigns the roles:
  - deploy SPNs: AKS Cluster User + AKS RBAC Cluster Admin, on their own clusters only
  - runtime SPNs: AcrPull, plus Reader on their team's project (this uses an Azure DevOps Basic
    license)

```bash
HUB=rg-ocm-hub/aks-ocm-hub MEMBERS="rg-ocm-member1/aks-ocm-member1 rg-ocm-member2/aks-ocm-member2" \
ACR_NAME=myacr ADO_ORG=contoso ADO_PLATFORM_PROJECT=platform ADO_APPS_PROJECT=apps \
  ./scripts/aks/setup-flux-identities.sh
```

The script warns about two things it doesn't change for you:

- **A system pool without the `CriticalAddonsOnly=true:NoSchedule` taint.** Flux still runs there,
  but user pods can share the pool.
- **A cluster without Azure RBAC for Kubernetes.** On such a cluster, give the deploy SPN a
  ClusterRoleBinding instead.

### 3. Fill in the placeholders

- Put the runtime client IDs the script prints into the `client-id` patch in
  `hub/kustomization.yaml` and in `member/kustomization.yaml`.
- Set the repository URL and path in `hub/sync.yaml` and `member/sync.yaml`.
- Set the cluster names in the two pipelines.

### 4. Create the pipelines

In Azure DevOps:

- **Platform project:** create a pipeline from `flux/flux2/pipelines/flux-hub.yml` and an
  environment named `aks-hub`.
- **Application team's project:** create a pipeline from `flux/flux2/pipelines/flux-member.yml`
  and one environment `aks-<cluster>` per member.

Add approvals to the environments if you want them. On a pull request, a pipeline only renders the
overlay and diffs it against the live cluster. On `main`, it also applies the result with
server-side apply and waits for the controllers and the GitRepository to become ready.

### 5. Check

```bash
kubectl -n flux-system get deploy -o wide        # 7 controllers, READY 1/1
kubectl -n flux-system get pods -o wide          # all on system-pool nodes
kubectl -n flux-system get gitrepository,kustomization
flux check
```

## Notes

- **Moving from the Helm install.** Running `helm uninstall` deletes the Flux CRDs, and with them
  every HelmRelease and source in the cluster. Instead, make Helm forget the release while keeping
  its objects, then let the manifest take them over:
  1. `kubectl -n flux-system delete secret -l owner=helm,name=flux2`
  2. Run the pipeline. Its `--force-conflicts` takes ownership of the existing objects.
  3. Delete what only the chart created: its pre-install and pre-upgrade Jobs and its ClusterRoles
     and Bindings (`kubectl get clusterrole,clusterrolebinding -l app.kubernetes.io/managed-by=Helm`).
- **The members' lockdown.** Any HelmRelease or Kustomization that the platform puts into a member's
  `flux-system` must set `spec.serviceAccountName` (`helm-controller` or `kustomize-controller`),
  as `member/sync.yaml` does. Without it, the object runs as `flux-system:default` and fails with
  `forbidden`. This also applies to this repo's klusterlet HelmRelease (`flux/member/base`) if
  members get it from Flux. An application team runs its own objects in its own namespaces, with a
  ServiceAccount that has only the Roles it needs.
- **Image automation** pushes to Git. Give the runtime SPN **Contribute** on that repository, on top
  of the Reader rights from step 2.
- **Upgrading Flux.** Download the new `install.yaml` over `base/install.yaml`, update the tags in
  `images` (`grep image: base/install.yaml`), import those images into the ACR, check that
  `kubectl kustomize` still renders, and merge. The pipelines do the rest.
- **The local kind clusters** keep using `flux install` (`scripts/02-install-flux.sh`). This
  directory is for AKS only.
