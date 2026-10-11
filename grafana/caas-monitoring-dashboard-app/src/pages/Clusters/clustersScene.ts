import React from 'react';
import { EmbeddedScene, SceneFlexItem, SceneFlexLayout, SceneQueryRunner, SceneTimeRange, sceneGraph } from '@grafana/scenes';
import { PROMETHEUS_DATASOURCE_REF } from '../../constants';
import { DataConsumer, valueForRefId, labelsForRefId, rowsForRefId } from '../../utils/utils.sceneData';
import type { Severity } from '../../components/kubefleetStyle';
import { ClustersBody } from './ClustersBody';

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

export function clustersScene() {
  const data = new SceneQueryRunner({
    datasource: PROMETHEUS_DATASOURCE_REF,
    queries: [
      { refId: 'nodesReady', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'sum(k8s_node_condition_ready)', instant: true },
      { refId: 'nodesTotal', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'count(k8s_node_condition_ready)', instant: true },
      { refId: 'podsRunning', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'count(k8s_pod_phase == 2)', instant: true },
      { refId: 'podsTotal', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'count(k8s_pod_phase)', instant: true },
      // Real, live-firing alerts — same query the Nodes/Workloads pages
      // read, no hardcoded alertname list. There's exactly one real
      // cluster here, so every firing alert is attributed to it, same
      // simplification the hero band's own criticalAlerts/warningAlerts
      // queries below already make.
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

      // ── Per-node detail, for the side panel's "Problematic nodes" table ──
      // Real: same queries/logic as nodesScene.ts's own realNodes build —
      // unaggregated, one row per real node (just the one, on this cluster).
      { refId: 'nodePressure', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'kube_node_status_condition{condition=~"DiskPressure|MemoryPressure|PIDPressure",status="true"} == 1', instant: true },
      { refId: 'nodeUnschedulable', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'kube_node_spec_unschedulable', instant: true },
      { refId: 'nodeCpuUsedRaw', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'k8s_node_cpu_usage', instant: true },
      { refId: 'nodeCpuTotalRaw', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'kube_node_status_allocatable{resource="cpu"}', instant: true },
      { refId: 'nodeMemUsedRaw', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'k8s_node_memory_usage_bytes', instant: true },
      { refId: 'nodeMemTotalRaw', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'kube_node_status_allocatable{resource="memory"}', instant: true },
      // Simulated: unaggregated per-node rows (distinct from the simCpuUsed/
      // simCpuTotal/... refIds above, which are already summed per cluster)
      // — this cluster page's own node table needs the individual nodes,
      // the same raw metrics nodesScene.ts reads for its fleet-wide table.
      { refId: 'simNodeStatus', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_kube_node_status', instant: true },
      { refId: 'simNodeUnschedulable', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_kube_node_unschedulable', instant: true },
      { refId: 'simNodeCpuUsedRaw', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_k8s_node_cpu_usage', instant: true },
      { refId: 'simNodeCpuTotalRaw', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_kube_node_status_allocatable{resource="cpu"}', instant: true },
      { refId: 'simNodeMemUsedRaw', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_k8s_node_memory_usage_bytes', instant: true },
      { refId: 'simNodeMemTotalRaw', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_kube_node_status_allocatable{resource="memory"}', instant: true },

      // ── Per-pod detail, for the side panel's "Problematic pods" table ──
      // Real: same queries as nodesScene.ts's own pod table.
      { refId: 'podInfo', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'kube_pod_info', instant: true },
      { refId: 'podCpu', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'sum by (pod, namespace) (rate(container_cpu_usage_seconds_total{pod!=""}[5m]))', instant: true },
      { refId: 'podMem', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'sum by (pod, namespace) (container_memory_working_set_bytes{pod!=""})', instant: true },
      {
        refId: 'podRestarts',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (pod, namespace) (increase(kube_pod_container_status_restarts_total[15m]))',
        instant: true,
      },
      // Simulated: the same fabricated per-node pods the Nodes/Workloads
      // pages already read (see K8s/simulated-fleet/generate.js) — attributed
      // to a cluster below via each pod's own node -> simNodeStatus's cluster
      // label, the same join workloadsScene.ts already uses.
      { refId: 'simPodCpu', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_pod_cpu_usage_cores', instant: true },
      { refId: 'simPodMem', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_pod_memory_usage_bytes', instant: true },
      { refId: 'simPodRestarts', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_pod_restarts_total', instant: true },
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
              const realKey = labelsForRefId(d, 'nodeIdentity').k8s_node_name ?? 'cluster';

              const realCluster = {
                key: realKey,
                clusterName: realKey,
                // This is a real, single-node local dev cluster —
                // "Development" environment / "local" cluster group is an
                // honest description of what it actually is, not a
                // fabricated label, same convention the Nodes/Workloads
                // pages already use for this cluster's own rows.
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
                  // ClustersBody already applies to the real cluster).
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

              const alerts = rowsForRefId(d, 'alerts').map((row) => ({
                cluster: realKey,
                alertname: row.labels.alertname ?? 'unknown',
                severity: (row.labels.severity as 'critical' | 'warning') ?? 'warning',
              }));

              // ── Per-node detail — real node(s) ──────────────────────
              const nodeUnschedulable = new Map<string, boolean>();
              for (const row of rowsForRefId(d, 'nodeUnschedulable')) {
                nodeUnschedulable.set(row.labels.node ?? row.labels.k8s_node_name ?? '', (row.value ?? 0) === 1);
              }
              const nodePressureByNode = new Map<string, boolean>();
              for (const row of rowsForRefId(d, 'nodePressure')) {
                const key = row.labels.node ?? row.labels.k8s_node_name ?? '';
                nodePressureByNode.set(key, true);
              }
              const nodeCpuUsedRaw = new Map<string, number>();
              for (const row of rowsForRefId(d, 'nodeCpuUsedRaw')) {
                nodeCpuUsedRaw.set(row.labels.k8s_node_name ?? '', row.value ?? 0);
              }
              const nodeCpuTotalRaw = new Map<string, number>();
              for (const row of rowsForRefId(d, 'nodeCpuTotalRaw')) {
                nodeCpuTotalRaw.set(row.labels.node ?? '', row.value ?? 0);
              }
              const nodeMemUsedRaw = new Map<string, number>();
              for (const row of rowsForRefId(d, 'nodeMemUsedRaw')) {
                nodeMemUsedRaw.set(row.labels.k8s_node_name ?? '', row.value ?? 0);
              }
              const nodeMemTotalRaw = new Map<string, number>();
              for (const row of rowsForRefId(d, 'nodeMemTotalRaw')) {
                nodeMemTotalRaw.set(row.labels.node ?? '', row.value ?? 0);
              }

              const realNodeItems = rowsForRefId(d, 'nodeIdentity').map((row) => {
                const key = row.labels.k8s_node_name ?? 'unknown';
                const ready = (row.value ?? 0) === 1;
                const isUnschedulable = nodeUnschedulable.get(key) ?? false;
                const hasPressure = nodePressureByNode.get(key) ?? false;
                const status: Severity = !ready ? 'critical' : isUnschedulable || hasPressure ? 'warning' : 'healthy';
                return {
                  key,
                  cluster: realKey, // single-node cluster convention — see realCluster above
                  status,
                  cpuUsed: nodeCpuUsedRaw.get(key) ?? 0,
                  cpuTotal: nodeCpuTotalRaw.get(key) ?? 0,
                  memUsed: nodeMemUsedRaw.get(key) ?? 0,
                  memTotal: nodeMemTotalRaw.get(key) ?? 0,
                  unschedulable: isUnschedulable,
                };
              });

              // ── Per-node detail — simulated fleet ───────────────────
              const simNodeUnschedulable = new Map<string, boolean>();
              for (const row of rowsForRefId(d, 'simNodeUnschedulable')) {
                simNodeUnschedulable.set(row.labels.node ?? '', (row.value ?? 0) === 1);
              }
              const simNodeCpuUsedRaw = new Map<string, number>();
              for (const row of rowsForRefId(d, 'simNodeCpuUsedRaw')) {
                simNodeCpuUsedRaw.set(row.labels.node ?? row.labels.k8s_node_name ?? '', row.value ?? 0);
              }
              const simNodeCpuTotalRaw = new Map<string, number>();
              for (const row of rowsForRefId(d, 'simNodeCpuTotalRaw')) {
                simNodeCpuTotalRaw.set(row.labels.node ?? '', row.value ?? 0);
              }
              const simNodeMemUsedRaw = new Map<string, number>();
              for (const row of rowsForRefId(d, 'simNodeMemUsedRaw')) {
                simNodeMemUsedRaw.set(row.labels.node ?? row.labels.k8s_node_name ?? '', row.value ?? 0);
              }
              const simNodeMemTotalRaw = new Map<string, number>();
              for (const row of rowsForRefId(d, 'simNodeMemTotalRaw')) {
                simNodeMemTotalRaw.set(row.labels.node ?? '', row.value ?? 0);
              }

              const simNodeStatusRows = rowsForRefId(d, 'simNodeStatus');
              const simNodeItems = simNodeStatusRows.map((row) => {
                const key = row.labels.node ?? 'unknown';
                const isUnschedulable = simNodeUnschedulable.get(key) ?? false;
                const rawStatus = (row.labels.status as Severity) ?? 'healthy';
                // Cordoned bumps an otherwise-healthy node to warning — same
                // rule nodesScene.ts's own simulatedNodes mapping applies.
                const status: Severity = rawStatus === 'healthy' && isUnschedulable ? 'warning' : rawStatus;
                return {
                  key,
                  cluster: row.labels.cluster ?? 'unknown',
                  status,
                  cpuUsed: simNodeCpuUsedRaw.get(key) ?? 0,
                  cpuTotal: simNodeCpuTotalRaw.get(key) ?? 0,
                  memUsed: simNodeMemUsedRaw.get(key) ?? 0,
                  memTotal: simNodeMemTotalRaw.get(key) ?? 0,
                  unschedulable: isUnschedulable,
                };
              });

              const nodes = [...realNodeItems, ...simNodeItems];

              // A pod's own node doesn't carry its cluster directly (the
              // simulated pod metrics deliberately don't — see the
              // simPodCpu query comment) — join through the node's own
              // cluster label instead, the same pattern workloadsScene.ts
              // uses for its own simulated-pod-to-cluster attribution.
              const nodeCluster = new Map<string, string>();
              for (const n of nodes) {
                nodeCluster.set(n.key, n.cluster);
              }

              // ── Per-pod detail — real pods ───────────────────────────
              const podCpu = new Map<string, number>();
              for (const row of rowsForRefId(d, 'podCpu')) {
                podCpu.set(`${row.labels.namespace}/${row.labels.pod}`, row.value ?? 0);
              }
              const podMem = new Map<string, number>();
              for (const row of rowsForRefId(d, 'podMem')) {
                podMem.set(`${row.labels.namespace}/${row.labels.pod}`, row.value ?? 0);
              }
              const podRestarts = new Map<string, number>();
              for (const row of rowsForRefId(d, 'podRestarts')) {
                podRestarts.set(`${row.labels.namespace}/${row.labels.pod}`, row.value ?? 0);
              }
              const realPodItems = rowsForRefId(d, 'podInfo').map((row) => {
                const key = `${row.labels.namespace}/${row.labels.pod}`;
                return {
                  node: realKey,
                  cluster: realKey,
                  name: row.labels.pod ?? 'unknown',
                  namespace: row.labels.namespace ?? 'unknown',
                  cpuUsed: podCpu.get(key) ?? 0,
                  memUsedBytes: podMem.get(key) ?? 0,
                  restarts: podRestarts.get(key) ?? 0,
                };
              });

              // ── Per-pod detail — simulated fleet ─────────────────────
              const simPodMem = new Map<string, number>();
              for (const row of rowsForRefId(d, 'simPodMem')) {
                simPodMem.set(`${row.labels.node}/${row.labels.namespace}/${row.labels.pod}`, row.value ?? 0);
              }
              const simPodRestarts = new Map<string, number>();
              for (const row of rowsForRefId(d, 'simPodRestarts')) {
                simPodRestarts.set(`${row.labels.node}/${row.labels.namespace}/${row.labels.pod}`, row.value ?? 0);
              }
              const simPodItems = rowsForRefId(d, 'simPodCpu').map((row) => {
                const node = row.labels.node ?? 'unknown';
                const namespace = row.labels.namespace ?? 'unknown';
                const name = row.labels.pod ?? 'unknown';
                const key = `${node}/${namespace}/${name}`;
                return {
                  node,
                  cluster: nodeCluster.get(node) ?? 'unknown',
                  name,
                  namespace,
                  cpuUsed: row.value ?? 0,
                  memUsedBytes: simPodMem.get(key) ?? 0,
                  restarts: simPodRestarts.get(key) ?? 0,
                };
              });

              const pods = [...realPodItems, ...simPodItems];

              return React.createElement(ClustersBody, {
                clusters,
                alerts,
                nodes,
                pods,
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
