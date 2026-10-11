# 3. Short-lived bootstrap tokens

## What

Issue the token a managed cluster joins with for **the shortest time that still covers a join** —
minutes to a couple of hours instead of the current 24 hours — and only when a cluster is actually
joining.

## Why

The bootstrap token (a bound token for the hub ServiceAccount
`open-cluster-management:agent-registration-bootstrap`) can register clusters with the hub and call
the hub API server as that ServiceAccount. Its lifetime is its exposure window: it is written into
Flux values, a Secret on the member, and possibly shell history or CI logs. A token that expires
shortly after the join:

- limits what a leak is worth — the main control, since bound tokens cannot be revoked individually
  (only by deleting the ServiceAccount, see [document 2](02-neutralise-bootstrap-credentials.md));
- neutralises the credential left on every member automatically (document 2, Option A);
- forces joins to be deliberate, issued per cluster at the time it joins.

Joined clusters never need it again unless they are offline longer than their client certificate's
validity (30 days), so a short lifetime costs nothing in normal operation.

## How

This repository issues the token in `scripts/04-install-members.sh`:

```bash
token="$(kubectl --context "$HUB" -n open-cluster-management create token \
  agent-registration-bootstrap --duration="$BOOTSTRAP_TOKEN_DURATION")"
```

`BOOTSTRAP_TOKEN_DURATION` comes from `scripts/common.sh` (default `24h`).

1. Lower the default in `scripts/common.sh`:

   ```bash
   BOOTSTRAP_TOKEN_DURATION="${BOOTSTRAP_TOKEN_DURATION:-1h}"
   ```

   One hour covers creating the cluster, installing the klusterlet and approving the CSR
   (`05-accept-members.sh`). Kubernetes enforces a minimum of 10 minutes for requested durations, and
   the API server may cap the maximum (`--service-account-max-token-expiration`).

2. Join, then approve promptly — the approval must happen before the token expires:

   ```bash
   ./scripts/04-install-members.sh && ./scripts/05-accept-members.sh
   ```

3. In other environments, the same applies to `clusteradm get token`, which wraps the same
   ServiceAccount: generate it right before `clusteradm join`, never store it, and prefer a dedicated
   bootstrap ServiceAccount per environment or per team so revoking one (document 2, Option B) does
   not affect others.

## Verify

```bash
# The token's issue and expiry times (iat, exp claims): ~1h apart
TOKEN=$(kubectl --context kind-ocm-member1 -n open-cluster-management-agent get secret bootstrap-hub-kubeconfig \
  -o jsonpath='{.data.config\.yaml}' | base64 -d | sed -n 's/^token: //p')
python3 -c 'import json,sys,base64,datetime as d; p=sys.argv[1].split(".")[1]; c=json.loads(base64.urlsafe_b64decode(p+"="*(-len(p)%4))); print(d.datetime.utcfromtimestamp(c["iat"]), "->", d.datetime.utcfromtimestamp(c["exp"]))' "$TOKEN"

# Test the token on its own (KUBECONFIG=/dev/null: no admin certificate from your kubeconfig;
# with --context, kubectl would also send the context's client certificate and report kubernetes-admin)
SERVER=$(kubectl config view --minify --context kind-ocm-hub -o jsonpath='{.clusters[0].cluster.server}')
KUBECONFIG=/dev/null kubectl --server="$SERVER" --insecure-skip-tls-verify --token="$TOKEN" auth whoami
# before expiry: Username system:serviceaccount:open-cluster-management:agent-registration-bootstrap
# after expiry:  error: You must be logged in to the server (Unauthorized)

# ...while the member stays Available
kubectl --context kind-ocm-hub get managedcluster
```

## Trade-offs

- **A join that takes longer than the token's lifetime fails** (slow image pulls, approval delayed).
  Re-run `04-install-members.sh` for a fresh token.
- **Members offline for more than 30 days** need a new token to rejoin (their client certificate
  expired); that becomes an explicit operator action instead of automatic — which is the point.
- A token in the member's Secret is still readable until it expires; for zero exposure, combine with
  document 2, Option C.

## Rollback

Set `BOOTSTRAP_TOKEN_DURATION` back (e.g. `BOOTSTRAP_TOKEN_DURATION=24h ./scripts/04-install-members.sh`).
