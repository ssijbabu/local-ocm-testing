# 2. Neutralise bootstrap credentials after join

## What

Make sure the **bootstrap credential** left on each member after it has joined — the token in the
Secret `bootstrap-hub-kubeconfig` (namespace `open-cluster-management-agent`) — can no longer be used,
without deleting the Secret.

## Why

A member joins with a bootstrap token for the hub ServiceAccount
`open-cluster-management:agent-registration-bootstrap`. In this setup the same token is in two
places of `bootstrap-hub-kubeconfig`:

- `kubeconfig` — a kubeconfig for the hub API server (`https://ocm-hub-control-plane:6443`);
- `config.yaml` — the gRPC bootstrap config (url, CA, `token`).

After the join, the agents use **their own** credentials (`hub-kubeconfig-secret`, a client
certificate rotated every 30 days); the bootstrap token is only needed to join again. But while it is
valid, **anyone who can read that Secret on any member can use it to register clusters with the hub**
(it is the credential `autoApprovedIdentities` and the bootstrap RBAC are written for), and with the
kubeconfig, to talk to the hub API server as that ServiceAccount. A credential sitting on every member
of the fleet is a credential that leaks.

## Why not just delete the Secret

Checked against OCM v1.3.1:

- The registration agent mounts `bootstrap-hub-kubeconfig` as a volume **without `optional: true`**.
  If the Secret is gone, the next registration-agent pod (after a restart, node drain or upgrade)
  **cannot start**.
- The agent watches the Secret: **any change or deletion restarts the agent**
  (`pkg/registration/spoke/event_handler.go`: "the bootstrap kubeconfig changes and rebootstrap is
  required"). After a restart it keeps using its existing hub credentials while they are valid, so a
  change is safe; a deletion is not.
- In this repository the Secret is produced by the klusterlet Helm chart from the Flux values Secret
  `klusterlet-bootstrap-values`, so Flux would recreate it anyway.

So neutralise the **credential**, not the Secret.

## How

### Option A — let the token expire (recommended)

Issue bootstrap tokens with a short lifetime (see [document 3](03-short-lived-bootstrap-tokens.md)).
Once a member has joined, the token in its Secret expires on its own and becomes useless; the Secret
stays, so the agent keeps starting normally. Nothing else to do.

### Option B — revoke all outstanding bootstrap tokens now

Bound ServiceAccount tokens (what `kubectl create token` issues) cannot be revoked one by one, but all
of them become invalid when their ServiceAccount is deleted. Recreating the ServiceAccount (same name)
revokes every bootstrap token in the fleet at once:

```bash
H="kubectl --context kind-ocm-hub"
$H -n open-cluster-management get serviceaccount agent-registration-bootstrap -o yaml > /tmp/bootstrap-sa.yaml
$H -n open-cluster-management delete serviceaccount agent-registration-bootstrap
# The cluster-manager chart creates it (createBootstrapSA: true); force Flux to re-apply it:
flux --context kind-ocm-hub reconcile helmrelease cluster-manager -n flux-system --force
$H -n open-cluster-management get serviceaccount agent-registration-bootstrap
```

Joined members are unaffected (they do not use the bootstrap token). Clusters that have **not** joined
yet need a new token (`./scripts/04-install-members.sh`).

### Option C — replace the token in place

To remove even an expired token from the members, overwrite only the token while keeping the hub
address and CA unchanged (changing those makes the agent treat the Secret as a new hub). In this
repository, rewrite the `klusterlet-bootstrap-values` values Secret with the token replaced by a
placeholder; Flux updates `bootstrap-hub-kubeconfig`, and the registration agent restarts once.
Because a placeholder can never work, use this only together with a documented re-join procedure
(Option A's `04-install-members.sh`).

## Verify

```bash
# The token on the member no longer authenticates against the hub
TOKEN=$(kubectl --context kind-ocm-member1 -n open-cluster-management-agent get secret bootstrap-hub-kubeconfig \
  -o jsonpath='{.data.config\.yaml}' | base64 -d | sed -n 's/^token: //p')
# Test the token on its own (KUBECONFIG=/dev/null: no admin certificate from your kubeconfig;
# with --context, kubectl would also send the context's client certificate and report kubernetes-admin)
SERVER=$(kubectl config view --minify --context kind-ocm-hub -o jsonpath='{.clusters[0].cluster.server}')
KUBECONFIG=/dev/null kubectl --server="$SERVER" --insecure-skip-tls-verify --token="$TOKEN" auth whoami
# expect: error: You must be logged in to the server (Unauthorized)

# And the member is still healthy
kubectl --context kind-ocm-hub get managedcluster
kubectl --context kind-ocm-member1 -n open-cluster-management-agent get pods
```

## Trade-offs

- **Re-joining needs a new token.** If a member is offline longer than its client certificate's
  validity (30 days), the certificate expires ("the client certificate expires and rebootstrap is
  required"), and it can only rejoin with a valid bootstrap credential — issue a new token
  (`./scripts/04-install-members.sh`) and approve it (`./scripts/05-accept-members.sh`).
- Option B affects every cluster still waiting to join.

## Rollback

Issue a fresh token: `./scripts/04-install-members.sh` (Option B's ServiceAccount is recreated by
the chart, so nothing else to restore).
