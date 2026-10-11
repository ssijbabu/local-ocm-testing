# Fleet Atlas (OpenSearch Dashboards plugin)

An isometric map of the fleet: the OCM hub in the middle, its members around it, one platform per cluster and one
block per node (block height = CPU use, one level per 30%), dashed links for the telemetry each member sends to the
hub. Five modes recolour the same map — **Health**, **Lifecycle**, **Policy**, **Telemetry**, **Changes** — and a
click on a cluster opens its own map (node pools as regions, the selected node, lifecycle, policy and the last 30
minutes). Pages: **Fleet**, **Clusters**, **Policies**, **Changes**, **Key** (every mark and where its data comes
from). Drag to orbit, shift-drag to pan, scroll to zoom; arrow keys and + / − on the focused map.

Read-only. Everything comes from what the OpenTelemetry collectors write to OpenSearch:

| Mark | Source |
|---|---|
| Platforms, blocks, pools, node status | cluster collector `k8sobjects` → Node objects (`ss4o_logs-*`) |
| Block height, node CPU / memory | agent `kubeletstats` → `k8s.node.cpu.usage`, `k8s.node.memory.working_set` |
| Hub and members | `k8sobjects` → ManagedCluster objects on the hub |
| Policy counts | Gatekeeper constraints' `status.violations` (members), Kyverno PolicyReports (hub) |
| Links, pipeline card | the collectors' own metrics: `otelcol_exporter_sent_*`, gateway `otelcol_receiver_refused/failed_*`, `otelcol_exporter_queue_size` |
| Lifecycle (↑ behind, ≠ skew) | derived: each cluster's kubelet versions against the newest in the fleet |
| Changes, timeline | pull-to-pull diffs of workloads, nodes, services, namespaces, HelmReleases and OCM objects; Warning and Node events |

Not collected on this fleet (shown as such in **Key**): provider upgrades and retirement dates, diagnostic settings —
they need cloud receivers (e.g. AKS updates / diagnostics) that the local clusters don't run.

Code: `server/atlas.ts` (fleet, cluster, policies, changes, search), `server/routes.ts` (`GET /api/fleet_atlas/*`),
`public/lib/iso.ts` (orthographic projection, face culling, depth order), `public/components/IsoMap.tsx` (the map),
`public/pages/*`. Built into the same image as CaaS Monitoring and Fleet Console (`opensearch-dashboards/Dockerfile`,
`scripts/build-opensearch-dashboards-image.sh`); config keys `fleet_atlas.*` (indices, `hubCluster`, `consoleApp`).
