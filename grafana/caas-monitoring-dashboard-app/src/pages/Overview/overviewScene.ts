import React from 'react';
import { EmbeddedScene, SceneFlexItem, SceneFlexLayout, SceneQueryRunner, SceneTimeRange, sceneGraph } from '@grafana/scenes';
import { PROMETHEUS_DATASOURCE_REF } from '../../constants';
import { DataConsumer, valueForRefId, labelsForRefId, rowsForRefId } from '../../utils/utils.sceneData';
import { FleetBody } from './FleetBody';

// kube_node_info's provider_id label is set by the cloud-controller-manager
// (e.g. "azure:///subscriptions/…/virtualMachines/…" on AKS) and is empty
// on any cluster with no cloud integration — kubeadm-provisioned bare metal,
// and also this repo's own local Docker Desktop cluster, which has no
// recognized cloud provider either. Real, queried signal (not fabricated),
// but given only these two buckets, "no cloud provider id" reads as "Bare
// metal" even though this specific cluster is a local dev VM, not literal
// hardware — worth knowing when reading this cluster's own row.
function deploymentFromProviderId(providerId: string | undefined): string {
  return providerId?.startsWith('azure://') ? 'Azure' : 'Bare metal';
}

export function overviewScene() {
  const data = new SceneQueryRunner({
    datasource: PROMETHEUS_DATASOURCE_REF,
    queries: [
      { refId: 'nodesReady', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'sum(k8s_node_condition_ready)', instant: true },
      { refId: 'nodesTotal', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'count(k8s_node_condition_ready)', instant: true },
      { refId: 'podsRunning', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'count(k8s_pod_phase == 2)', instant: true },
      { refId: 'podsTotal', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'count(k8s_pod_phase)', instant: true },
      // Real, live-firing alerts, listed inside the real cluster's own
      // card — same query the Nodes/Workloads/Clusters pages read, no
      // hardcoded alertname list.
      { refId: 'alerts', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'ALERTS{alertstate="firing"}', instant: true },
      {
        refId: 'criticalAlerts',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'count(ALERTS{alertstate="firing",severity="critical"}) or vector(0)',
        instant: true,
      },
      {
        refId: 'warningAlerts',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'count(ALERTS{alertstate="firing",severity="warning"}) or vector(0)',
        instant: true,
      },
      // Raw used/total (not a pre-computed ratio) so the UI can show both
      // the percentage and the "x/y" values from the exact same numbers.
      { refId: 'cpuUsedCores', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'avg(k8s_node_cpu_usage)', instant: true },
      {
        refId: 'cpuTotalCores',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum(kube_node_status_allocatable{resource="cpu"})',
        instant: true,
      },
      { refId: 'memUsedBytes', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'avg(k8s_node_memory_usage_bytes)', instant: true },
      {
        refId: 'memTotalBytes',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum(kube_node_status_allocatable{resource="memory"})',
        instant: true,
      },
      { refId: 'diskUsedBytes', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'avg(k8s_node_filesystem_usage_bytes)', instant: true },
      {
        refId: 'diskTotalBytes',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum(k8s_node_filesystem_capacity_bytes)',
        instant: true,
      },
      // Unaggregated, just to read the k8s_node_name label for display.
      { refId: 'nodeIdentity', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'k8s_node_condition_ready', instant: true },
      { refId: 'k8sVersion', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'kubernetes_build_info', instant: true },
      // Real node tags (not fabricated env/cloud/tenant labels — this is a
      // single local cluster, so those don't apply) from kube-state-metrics.
      { refId: 'nodeRole', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'kube_node_role', instant: true },
      { refId: 'nodeInfo', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'kube_node_info', instant: true },

      // Simulated 50-cluster fleet, aggregated per cluster — a real scrape
      // target (see K8s/simulated-fleet/), not client-side mock data.
      // Metric names are prefixed `simulated_` so they never collide with
      // the fleet-wide real aggregates above.
      {
        refId: 'simNodesReady',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'count by (cluster, environment, cluster_group) (simulated_kube_node_status{status!="critical"})',
        instant: true,
      },
      {
        refId: 'simNodesTotal',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'count by (cluster, environment, cluster_group) (simulated_kube_node_status)',
        instant: true,
      },
      {
        refId: 'simCpuUsed',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (cluster, environment, cluster_group) (simulated_k8s_node_cpu_usage)',
        instant: true,
      },
      {
        refId: 'simCpuTotal',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (cluster, environment, cluster_group) (simulated_kube_node_status_allocatable{resource="cpu"})',
        instant: true,
      },
      {
        refId: 'simMemUsed',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (cluster, environment, cluster_group) (simulated_k8s_node_memory_usage_bytes)',
        instant: true,
      },
      {
        refId: 'simMemTotal',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (cluster, environment, cluster_group) (simulated_kube_node_status_allocatable{resource="memory"})',
        instant: true,
      },
      {
        refId: 'simDiskUsed',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (cluster, environment, cluster_group) (simulated_k8s_node_filesystem_usage_bytes)',
        instant: true,
      },
      {
        refId: 'simDiskTotal',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (cluster, environment, cluster_group) (simulated_k8s_node_filesystem_capacity_bytes)',
        instant: true,
      },
      // Per-node, not pre-aggregated — used client-side to pick one
      // representative k8s version / role / OS per cluster (same "read the
      // first row" pattern the real single-node cluster already uses).
      { refId: 'simNodeInfo', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_kube_node_info', instant: true },
      { refId: 'simNodeRole', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_kube_node_role', instant: true },
      // Cluster-level aggregates that have no per-node equivalent to derive
      // from (pods aren't modeled per-pod for the simulated fleet; there's
      // no simulated equivalent of a node providerID for deployment type).
      { refId: 'simPodsTotal', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_cluster_pods_total', instant: true },
      { refId: 'simPodsRunning', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_cluster_pods_running', instant: true },
      { refId: 'simDeployment', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_cluster_deployment', instant: true },
    ],
  });

  return new EmbeddedScene({
    $timeRange: new SceneTimeRange({ from: 'now-3h', to: 'now' }),
    $data: data,
    body: new SceneFlexLayout({
      children: [
        new SceneFlexItem({
          body: new DataConsumer({
            render: (d) => {
              const podsTotal = valueForRefId(d, 'podsTotal') ?? 0;
              const podsRunning = valueForRefId(d, 'podsRunning') ?? 0;

              const realCluster = {
                key: labelsForRefId(d, 'nodeIdentity').k8s_node_name ?? 'cluster',
                clusterName: labelsForRefId(d, 'nodeIdentity').k8s_node_name ?? 'cluster',
                // This is a real, single-node local dev cluster —
                // "Development" environment / "local" cluster group is an
                // honest description of what it actually is, not a
                // fabricated label, same convention the Nodes/Workloads/
                // Clusters pages already use for this cluster's own rows.
                environment: 'Development',
                clusterGroup: 'local',
                nodesReady: valueForRefId(d, 'nodesReady') ?? 0,
                nodesTotal: valueForRefId(d, 'nodesTotal') ?? 0,
                podsRunning,
                podsTotal,
                podsPending: Math.max(0, podsTotal - podsRunning),
                criticalAlerts: valueForRefId(d, 'criticalAlerts') ?? 0,
                warningAlerts: valueForRefId(d, 'warningAlerts') ?? 0,
                cpuUsedCores: valueForRefId(d, 'cpuUsedCores') ?? 0,
                cpuTotalCores: valueForRefId(d, 'cpuTotalCores') ?? 0,
                memUsedBytes: valueForRefId(d, 'memUsedBytes') ?? 0,
                memTotalBytes: valueForRefId(d, 'memTotalBytes') ?? 0,
                diskUsedBytes: valueForRefId(d, 'diskUsedBytes') ?? 0,
                diskTotalBytes: valueForRefId(d, 'diskTotalBytes') ?? 0,
                k8sVersion: labelsForRefId(d, 'k8sVersion').git_version ?? '—',
                tags: [labelsForRefId(d, 'nodeRole').role, labelsForRefId(d, 'nodeInfo').os_image].filter(
                  (t): t is string => Boolean(t)
                ),
                deployment: deploymentFromProviderId(labelsForRefId(d, 'nodeInfo').provider_id),
                isReal: true as const,
              };

              const byCluster = <T,>(refId: string, pick: (labels: Record<string, string>, value: number | undefined) => T) => {
                const map = new Map<string, T>();
                for (const row of rowsForRefId(d, refId)) {
                  const key = row.labels.cluster;
                  if (key) {
                    map.set(key, pick(row.labels, row.value));
                  }
                }
                return map;
              };

              const simNodesTotalRows = rowsForRefId(d, 'simNodesTotal');
              const simNodesReady = byCluster('simNodesReady', (_l, v) => v ?? 0);
              const simCpuUsed = byCluster('simCpuUsed', (_l, v) => v ?? 0);
              const simCpuTotal = byCluster('simCpuTotal', (_l, v) => v ?? 0);
              const simMemUsed = byCluster('simMemUsed', (_l, v) => v ?? 0);
              const simMemTotal = byCluster('simMemTotal', (_l, v) => v ?? 0);
              const simDiskUsed = byCluster('simDiskUsed', (_l, v) => v ?? 0);
              const simDiskTotal = byCluster('simDiskTotal', (_l, v) => v ?? 0);
              const simPodsTotal = byCluster('simPodsTotal', (_l, v) => v ?? 0);
              const simPodsRunning = byCluster('simPodsRunning', (_l, v) => v ?? 0);
              const simDeployment = byCluster('simDeployment', (l) => l.deployment ?? 'Bare metal');

              // First matching node's info/role per cluster — same
              // "representative sample" approach the real single-node
              // cluster already uses for its own k8s version/tags.
              const simK8sVersion = new Map<string, string>();
              const simOsImage = new Map<string, string>();
              for (const row of rowsForRefId(d, 'simNodeInfo')) {
                const key = row.labels.cluster;
                if (key && !simK8sVersion.has(key)) {
                  simK8sVersion.set(key, row.labels.kubelet_version ?? '—');
                  simOsImage.set(key, row.labels.os_image ?? '');
                }
              }
              const simRole = new Map<string, string>();
              for (const row of rowsForRefId(d, 'simNodeRole')) {
                const key = row.labels.cluster;
                if (key && !simRole.has(key)) {
                  simRole.set(key, row.labels.role ?? '');
                }
              }

              const simulatedClusters = simNodesTotalRows.map((row) => {
                const key = row.labels.cluster;
                const nodesTotalC = row.value ?? 0;
                const nodesReadyC = simNodesReady.get(key) ?? 0;
                const pTotal = simPodsTotal.get(key) ?? 0;
                const pRunning = simPodsRunning.get(key) ?? 0;
                return {
                  key,
                  clusterName: key,
                  environment: row.labels.environment ?? 'unknown',
                  clusterGroup: row.labels.cluster_group ?? 'unknown',
                  nodesReady: nodesReadyC,
                  nodesTotal: nodesTotalC,
                  podsRunning: pRunning,
                  podsTotal: pTotal,
                  podsPending: Math.max(0, pTotal - pRunning),
                  // No simulated ALERTS series — derive severity from
                  // whether the cluster has any not-ready node instead
                  // (same "nodesReady < nodesTotal ⇒ critical" rule
                  // FleetBody already applies to the real cluster).
                  criticalAlerts: nodesReadyC < nodesTotalC ? 1 : 0,
                  warningAlerts: 0,
                  cpuUsedCores: simCpuUsed.get(key) ?? 0,
                  cpuTotalCores: simCpuTotal.get(key) ?? 0,
                  memUsedBytes: simMemUsed.get(key) ?? 0,
                  memTotalBytes: simMemTotal.get(key) ?? 0,
                  diskUsedBytes: simDiskUsed.get(key) ?? 0,
                  diskTotalBytes: simDiskTotal.get(key) ?? 0,
                  k8sVersion: simK8sVersion.get(key) ?? '—',
                  tags: [simRole.get(key), simOsImage.get(key)].filter((t): t is string => Boolean(t)),
                  deployment: simDeployment.get(key) ?? 'Bare metal',
                  isReal: false as const,
                };
              });

              const clusters = [realCluster, ...simulatedClusters];
              const fleetNodesReady = clusters.reduce((sum, c) => sum + c.nodesReady, 0);
              const fleetNodesTotal = clusters.reduce((sum, c) => sum + c.nodesTotal, 0);
              const fleetPodsRunning = clusters.reduce((sum, c) => sum + c.podsRunning, 0);
              const fleetPodsTotal = clusters.reduce((sum, c) => sum + c.podsTotal, 0);

              const alerts = rowsForRefId(d, 'alerts').map((row) => ({
                alertname: row.labels.alertname ?? 'unknown',
                severity: (row.labels.severity as 'critical' | 'warning') ?? 'warning',
              }));

              return React.createElement(FleetBody, {
                clusters,
                alerts,
                fleetNodesReady,
                fleetNodesTotal,
                fleetPodsRunning,
                fleetPodsTotal,
                // Alerts stay real-only — there's no simulated ALERTS series
                // (that would mean fabricating Prometheus alerting rule
                // evaluations, not just metrics), so this honestly reflects
                // only the real cluster's firing alerts.
                realCriticalAlerts: realCluster.criticalAlerts,
                realWarningAlerts: realCluster.warningAlerts,
                loading: d?.state === 'Loading' || d === undefined,
                // Not data.runQueries() directly — that would just re-run
                // the query against the SAME frozen "to: now" timestamp
                // resolved at page load, deterministically returning
                // identical values forever. timeRange.onRefresh() (the
                // exact pattern SceneRefreshPicker itself uses) re-resolves
                // "now" to the actual current time first; the query
                // runner is already subscribed to time-range changes and
                // re-queries automatically once it does.
                onRefresh: () => sceneGraph.getTimeRange(data).onRefresh(),
              });
            },
          }),
        }),
      ],
    }),
  });
}
