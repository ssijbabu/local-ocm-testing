# Hardening OCM hub ↔ managed-cluster connectivity

How to tighten the trust boundary between an Open Cluster Management (OCM) hub and its managed
clusters. Each document covers one measure: **what** it is, **why** it matters, and **how** to apply
it — in this repository's kind setup and in a real environment — with verification, trade-offs and
rollback.

Written against OCM **v1.3.1** with members registering over **gRPC** (`authType: grpc`, see the main
[README](../README.md#registration-over-grpc)). Behaviour quoted from OCM was checked against the v1.3.1
source and documentation.

| # | Document | Protects against | Effort |
|---|---|---|---|
| 1 | [Restrict members' access to the hub API server](01-restrict-hub-api-server-access.md) | a compromised member reaching the hub's full Kubernetes API | low–medium |
| 2 | [Neutralise bootstrap credentials after join](02-neutralise-bootstrap-credentials.md) | a long-lived join credential lying around on every member | low |
| 3 | [Short-lived bootstrap tokens](03-short-lived-bootstrap-tokens.md) | a leaked join token being usable for a long time | low |
| 4 | [ManifestWork executor (dynamic identity authorization)](04-manifestwork-executor.md) | anyone who can write a ManifestWork getting admin-level power on a member | medium |
| 5 | [Ports used by OCM](05-ocm-ports.md) | reference: which ports cross clusters (firewall rules) and which stay internal | — |

They build on each other: **3** makes **2** simple, and **1** only pays off once members no longer
need the hub API server for anything (no add-ons, see document 1).

## What is already in place

- **Pull model.** Members open every connection, outbound to the hub; the hub holds no credentials
  for, or address of, its members.
- **Mutual TLS on the gRPC connection.** The member verifies the hub's gRPC server against the hub's
  CA (pinned in the bootstrap Secret's `config.yaml`); the hub authenticates each member by its client
  certificate.
- **Automatic certificate rotation.** OCM issues and rotates the gRPC server's certificate (30 days)
  and each member's client certificate (30 days) from its own CA (1 year).
- **Manual join approval.** Auto-approval is off (`ManagedClusterAutoApproval` disabled), so a
  cluster joins only after `scripts/05-accept-members.sh` (or `clusteradm accept`).
- **Pod hardening of OCM itself.** OCM's pods run with `automountServiceAccountToken: false`,
  `RuntimeDefault` seccomp and the required labels (Kyverno
  `policies/kyverno/ocm/ocm-pod-security-defaults.yaml` on the hub, OPA Gatekeeper
  `policies/gatekeeper/mutations/ocm-pod-security-defaults.yaml` on the members).
- **Default-deny NetworkPolicies** in every OCM namespace, allowing only DNS, the API server, the hub
  webhooks and the gRPC connection (`manifests/network-policies/`, see
  [document 5](05-ocm-ports.md#firewall--network-rules)).

## About the certificates

The gRPC server's certificate is issued by OCM's own self-signed CA, and **OCM v1.3.1 does not support
replacing it**: the cluster-manager operator re-issues any serving certificate whose issuer is not in
its own CA bundle, and the OCM gRPC guide states that a custom CA bundle is not supported.
Terminating TLS in front of the gRPC server with a public certificate is not an option either: it
would strip the members' client certificates, which is how the hub authenticates them.

This is not a weakness in itself: members do not trust public CAs for this connection, they pin the
hub's CA, so only the real hub can present a valid certificate. If your organisation requires
certificates from a corporate CA on every TLS endpoint, track it as an upstream OCM feature request.
