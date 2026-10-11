# 4. ManifestWork executor (dynamic identity authorization)

## What

Make every ManifestWork run on the managed cluster **as a named, limited identity** (an *executor*
ServiceAccount on that cluster) instead of the work agent's own, highly privileged identity — and
control on the hub **who may use which executor**.

Three pieces, all in OCM v1.3.1:

| Piece | Where | Does |
|---|---|---|
| `spec.executor` on a ManifestWork | hub (per ManifestWork) | names a ServiceAccount on the managed cluster; the work agent checks (SubjectAccessReview) that it may apply every manifest before applying |
| `execute-as` RBAC verb | hub | a hub user may only set an executor they hold `execute-as` on |
| feature gate `NilExecutorValidating` | hub (`ClusterManager`) | ManifestWorks **without** an executor also require `execute-as` — on the virtual ServiceAccount `system:serviceaccount::klusterlet-work-sa` |
| feature gate `ExecutorValidatingCaches` | member (`Klusterlet`) | caches the agent's SubjectAccessReview results to cut load on the member's API server |

## Why

By default every ManifestWork is applied with the work agent's ServiceAccount
(`open-cluster-management-agent:klusterlet-work-sa`), which has, per OCM's documentation:

- the `admin` ClusterRole for common Kubernetes resources,
- management of CustomResourceDefinitions,
- management of ClusterRoles, Roles and their bindings **including `bind` and `escalate`**.

So **anyone who can create or update a ManifestWork in a cluster's namespace on the hub can deploy
almost anything to that cluster, and can grant themselves more** (`escalate`). The hub's RBAC on
ManifestWorks is effectively admin RBAC on every member. In OCM's words: "any hub user with write
access to the ManifestWork resources will be able to dispatch any resources that the work-agent can
manipulate to the managed cluster."

The executor turns that into least privilege: a team's ManifestWorks run as a ServiceAccount that can
only touch that team's namespace; the work agent refuses to apply anything the executor itself could
not.

## How

### 1. Create executor ServiceAccounts on each managed cluster

One per team or application, with only the permissions it needs — here, deploying into namespace
`hello`. (Distribute these with a ManifestWork created by a platform admin, or with Flux.)

```yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: hello-deployer
  namespace: hello
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: hello-deployer
  namespace: hello
rules:
- apiGroups: ["", "apps"]
  resources: [deployments, services, configmaps]
  verbs: [get, list, watch, create, update, patch, delete]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: hello-deployer
  namespace: hello
roleRef: {apiGroup: rbac.authorization.k8s.io, kind: Role, name: hello-deployer}
subjects:
- {kind: ServiceAccount, name: hello-deployer, namespace: hello}
```

### 2. Allow hub users to use that executor (`execute-as`)

On the hub, in the managed cluster's namespace (`ocm-member1`), grant the team the virtual verb
`execute-as` on the executor's full name:

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: hello-deployer-executor
  namespace: ocm-member1
rules:
- apiGroups: [work.open-cluster-management.io]
  resources: [manifestworks]
  verbs: [execute-as]
  resourceNames: ["system:serviceaccount:hello:hello-deployer"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: hello-deployer-executor
  namespace: ocm-member1
roleRef: {apiGroup: rbac.authorization.k8s.io, kind: Role, name: hello-deployer-executor}
subjects:
- {kind: Group, apiGroup: rbac.authorization.k8s.io, name: team-hello}   # your hub identity
```

The same team also needs ordinary `create/update/get` on `manifestworks` in that namespace.

### 3. Set the executor on ManifestWorks

```yaml
apiVersion: work.open-cluster-management.io/v1
kind: ManifestWork
metadata:
  name: hello
  namespace: ocm-member1
spec:
  executor:
    subject:
      type: ServiceAccount
      serviceAccount:
        namespace: hello
        name: hello-deployer
  workload:
    manifests: [...]
```

For the demo in this repository, add the same `executor` to the `manifestWorkTemplate` of
`manifests/demo-app/manifestworkreplicaset.yaml`. Its `Namespace` manifest has to move out (the
executor can only manage its own namespace), e.g. into a platform-admin ManifestWork that also
creates the executor ServiceAccount of step 1.

### 4. Require an executor everywhere (`NilExecutorValidating`)

Without this gate, ManifestWorks that simply omit `executor` still run as the full work agent. Enable
it on the hub in `flux/hub/values.yaml`:

```yaml
clusterManager:
  workConfiguration:
    workDriver: kube
    featureGates:
    - feature: ManifestWorkReplicaSet
      mode: Enable
    - feature: NilExecutorValidating
      mode: Enable
```

Then only hub users with `execute-as` on `system:serviceaccount::klusterlet-work-sa` (note the empty
namespace) may create ManifestWorks without an executor — keep that to platform administrators.

**Check the controllers that create ManifestWorks for you before enabling it.** In this repository the
hub's `cluster-manager-work-controller` (ServiceAccount
`open-cluster-management-hub:work-controller-sa`) creates the demo's ManifestWorks from the
ManifestWorkReplicaSet. Either give the ManifestWorkReplicaSet template an executor (step 3), or grant
that ServiceAccount `execute-as` on the virtual work agent identity. Same for add-on managers and any
GitOps tool writing ManifestWorks.

### 5. Cache permission checks on members (`ExecutorValidatingCaches`)

The work agent sends a SubjectAccessReview for each executor check; enable caching in
`flux/member/base/values.yaml` (the klusterlet chart passes `klusterlet.workConfiguration` through):

```yaml
klusterlet:
  workConfiguration:
    featureGates:
    - feature: ExecutorValidatingCaches
      mode: Enable
```

It only works when the managed cluster uses RBAC authorization (true for kind and AKS).

### 6. Reduce the work agent's own permissions

With executors in place, the agent's broad defaults matter less, but anything without an executor
(platform-admin works) still uses them. Grant extra permissions only through ClusterRoles labelled
`open-cluster-management.io/aggregate-to-work: "true"` (OCM's recommended way), and review what is
aggregated today:

```bash
kubectl --context kind-ocm-member1 get clusterroles -l open-cluster-management.io/aggregate-to-work=true
```

## Verify

```bash
# A ManifestWork whose executor may not create the resource is refused by the work agent:
# its status reports the executor lacks permission, and nothing is applied on the member.
kubectl --context kind-ocm-hub -n ocm-member1 get manifestwork hello -o jsonpath='{.status.conditions}'

# A hub user without execute-as cannot set the executor (rejected by the work webhook):
# (kubectl warns "verb 'execute-as' is not a known verb" — expected for this virtual verb; answer: no)
kubectl --context kind-ocm-hub -n ocm-member1 auth can-i execute-as manifestworks.work.open-cluster-management.io/system:serviceaccount:hello:hello-deployer --as=someone-else

# With NilExecutorValidating: a ManifestWork without executor is rejected for non-admins
kubectl --context kind-ocm-hub -n ocm-member1 apply -f manifests/smoke-test-work.yaml --as=someone-else
```

Run `./scripts/06-verify.sh` (as cluster-admin, which holds every verb) and check that the demo
ManifestWorkReplicaSet still reports `ManifestworkApplied=True`.

## Trade-offs

- **Every ManifestWork needs an executor, an executor ServiceAccount with RBAC on each target cluster,
  and an `execute-as` grant on the hub** — more objects to manage, best generated per team.
- **Controllers that create ManifestWorks break** under `NilExecutorValidating` until they set an
  executor or get `execute-as` on the work agent identity (see step 4).
- The work agent makes extra SubjectAccessReview calls (mitigated by `ExecutorValidatingCaches`).
- `NilExecutorValidating` and `ExecutorValidatingCaches` are **alpha** feature gates in OCM v1.3.1.

## Rollback

Remove the feature gates from `flux/hub/values.yaml` and `flux/member/base/values.yaml` and re-apply
(`kubectl apply -k flux/hub`, `kubectl apply -k flux/member/<cluster>`). ManifestWorks with an
executor keep working; ManifestWorks without one go back to running as the work agent.
