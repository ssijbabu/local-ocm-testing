import React from 'react';
import { EmbeddedScene, SceneFlexItem, SceneFlexLayout, SceneQueryRunner, SceneTimeRange } from '@grafana/scenes';
import { PROMETHEUS_DATASOURCE_REF } from '../../constants';
import { DataConsumer, rowsForRefId } from '../../utils/utils.sceneData';
import { Severity } from '../../components/kubefleetStyle';
import { NodesBody } from './NodesBody';

// OTel-sourced per-node metrics carry k8s_node_name; kube-state-metrics
// (allocatable/role/info/conditions/unschedulable) instead uses a plain
// `node` label — both resolve to the same string on this cluster, so
// normalize to one key rather than assume a single label name across
// sources. The simulated_* metrics (see K8s/simulated-fleet/) follow the
// same convention on purpose.
function nodeKey(labels: Record<string, string>): string {
  return labels.k8s_node_name ?? labels.node ?? 'unknown';
}

export function nodesScene() {
  const data = new SceneQueryRunner({
    datasource: PROMETHEUS_DATASOURCE_REF,
    queries: [
      { refId: 'ready', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'k8s_node_condition_ready', instant: true },
      { refId: 'cpuUsed', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'k8s_node_cpu_usage', instant: true },
      {
        refId: 'cpuTotal',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'kube_node_status_allocatable{resource="cpu"}',
        instant: true,
      },
      { refId: 'memUsed', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'k8s_node_memory_usage_bytes', instant: true },
      {
        refId: 'memTotal',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'kube_node_status_allocatable{resource="memory"}',
        instant: true,
      },
      { refId: 'diskUsed', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'k8s_node_filesystem_usage_bytes', instant: true },
      {
        refId: 'diskTotal',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'k8s_node_filesystem_capacity_bytes',
        instant: true,
      },
      { refId: 'role', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'kube_node_role', instant: true },
      { refId: 'info', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'kube_node_info', instant: true },
      // Sum of pod resource requests per node — "requested" is what's
      // missing from the plain used/total picture above (a node can be
      // 40% used but already 90% requested, which is the actual signal for
      // "add capacity now, before usage catches up"). ephemeral-storage
      // requests are legitimately zero on this cluster today (confirmed
      // live — no pod here sets one) — an honest empty result, not missing
      // data, same as the pressure-conditions query above.
      {
        refId: 'cpuRequested',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (node) (kube_pod_container_resource_requests{resource="cpu"})',
        instant: true,
      },
      {
        refId: 'memRequested',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (node) (kube_pod_container_resource_requests{resource="memory"})',
        instant: true,
      },
      {
        refId: 'diskRequested',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (node) (kube_pod_container_resource_requests{resource="ephemeral-storage"})',
        instant: true,
      },
      // Real per-node pressure conditions — DiskPressure/MemoryPressure/
      // PIDPressure "true" rows only, so a healthy node simply has no rows
      // here (confirmed live: this cluster's one node returns 0 matching
      // rows today, i.e. no pressure — an honest empty result, not missing
      // data).
      {
        refId: 'pressureTrue',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'kube_node_status_condition{condition=~"DiskPressure|MemoryPressure|PIDPressure",status="true"} == 1',
        instant: true,
      },
      { refId: 'unschedulable', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'kube_node_spec_unschedulable', instant: true },
      // Simulated 50-cluster fleet — a real scrape target (see
      // K8s/simulated-fleet/), not client-side mock data. Metric names are
      // prefixed `simulated_` so they never get swept into this plugin's
      // real aggregate queries elsewhere (Fleet page's
      // `sum(k8s_node_condition_ready)` etc.) — same label shape as the
      // real metrics above, deliberately non-colliding names.
      { refId: 'simCpuUsed', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_k8s_node_cpu_usage', instant: true },
      {
        refId: 'simCpuTotal',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'simulated_kube_node_status_allocatable{resource="cpu"}',
        instant: true,
      },
      {
        refId: 'simMemUsed',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'simulated_k8s_node_memory_usage_bytes',
        instant: true,
      },
      {
        refId: 'simMemTotal',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'simulated_kube_node_status_allocatable{resource="memory"}',
        instant: true,
      },
      {
        refId: 'simDiskUsed',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'simulated_k8s_node_filesystem_usage_bytes',
        instant: true,
      },
      {
        refId: 'simDiskTotal',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'simulated_k8s_node_filesystem_capacity_bytes',
        instant: true,
      },
      { refId: 'simRole', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_kube_node_role', instant: true },
      { refId: 'simInfo', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_kube_node_info', instant: true },
      {
        refId: 'simCpuRequested',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'simulated_k8s_node_cpu_requested',
        instant: true,
      },
      {
        refId: 'simMemRequested',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'simulated_k8s_node_memory_requested_bytes',
        instant: true,
      },
      {
        refId: 'simDiskRequested',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'simulated_k8s_node_disk_requested_bytes',
        instant: true,
      },
      { refId: 'simStatus', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_kube_node_status', instant: true },
      {
        refId: 'simUnschedulable',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'simulated_kube_node_unschedulable',
        instant: true,
      },
      // Real DaemonSet coverage (node-exporter, otel-collector-agent,
      // kube-proxy — confirmed live, 3 real DaemonSets, one real node).
      // This cluster has exactly one real node, so "desired == ready" for a
      // DaemonSet already tells us whether that node has its pod — no need
      // for the fuller kube_pod_owner/kube_pod_info join a genuinely
      // multi-node real cluster would require to attribute a gap to a
      // specific node.
      {
        refId: 'dsDesired',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'kube_daemonset_status_desired_number_scheduled',
        instant: true,
      },
      {
        refId: 'dsReady',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'kube_daemonset_status_number_ready',
        instant: true,
      },
      // Simulated DaemonSet coverage for the fake 50-cluster fleet — real
      // per-node granularity (unlike the real cluster's single-node
      // shortcut above), a real scrape target, see
      // K8s/simulated-fleet/generate.js.
      {
        refId: 'simDsReady',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'simulated_daemonset_pod_ready',
        instant: true,
      },
      // Real, live-firing alerts (every rule in alerting_rules.yml, whatever
      // its name — this query has no hardcoded alertname list, so new rules
      // surface here automatically) — attributed to the single real node,
      // same simplification as the DaemonSet/pod queries: none of these
      // rules evaluate simulated_* metrics, so a firing alert can only ever
      // mean the one real node or something running on it.
      {
        refId: 'alerts',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'ALERTS{alertstate="firing"}',
        instant: true,
      },
      // Real per-pod usage — all attributed to the single real node, same
      // simplification as the DaemonSet queries above (confirmed live: 18
      // real pods, all on docker-desktop, since this is a one-node cluster).
      {
        refId: 'podInfo',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'kube_pod_info',
        instant: true,
      },
      {
        refId: 'podCpu',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (pod, namespace) (rate(container_cpu_usage_seconds_total{pod!=""}[5m]))',
        instant: true,
      },
      {
        refId: 'podMem',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (pod, namespace) (container_memory_working_set_bytes{pod!=""})',
        instant: true,
      },
      {
        // increase() over a window, not the raw counter — the raw total is
        // a lifetime count since each pod started, so a long-lived pod
        // (kube-apiserver, etcd, ...) accumulating 20+ restarts over weeks
        // of local dev uptime isn't "crash-looping right now," it's just
        // old. Mirrors the real KubePodCrashLooping alert's own
        // `increase(...[15m])` — recent activity, not lifetime total.
        refId: 'podRestarts',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (pod, namespace) (increase(kube_pod_container_status_restarts_total[15m]))',
        instant: true,
      },
      // Simulated per-node pods — fabricated (pods aren't modeled anywhere
      // else in the simulated fleet), a real scrape target, see
      // K8s/simulated-fleet/generate.js.
      {
        refId: 'simPodCpu',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'simulated_pod_cpu_usage_cores',
        instant: true,
      },
      {
        refId: 'simPodMem',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'simulated_pod_memory_usage_bytes',
        instant: true,
      },
      {
        refId: 'simPodRestarts',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'simulated_pod_restarts_total',
        instant: true,
      },
    ],
  });

  return new EmbeddedScene({
    $timeRange: new SceneTimeRange({ from: 'now-3h', to: 'now' }),
    $data: data,
    body: new SceneFlexLayout({
      direction: 'column',
      children: [
        new SceneFlexItem({
          ySizing: 'content',
          body: new DataConsumer({
            render: (d) => {
              const byKey = <T,>(refId: string, pick: (labels: Record<string, string>, value: number | undefined) => T) => {
                const map = new Map<string, T>();
                for (const row of rowsForRefId(d, refId)) {
                  map.set(nodeKey(row.labels), pick(row.labels, row.value));
                }
                return map;
              };

              const readyRows = rowsForRefId(d, 'ready');
              const cpuUsed = byKey('cpuUsed', (_l, v) => v ?? 0);
              const cpuTotal = byKey('cpuTotal', (_l, v) => v ?? 0);
              const memUsed = byKey('memUsed', (_l, v) => v ?? 0);
              const memTotal = byKey('memTotal', (_l, v) => v ?? 0);
              const diskUsed = byKey('diskUsed', (_l, v) => v ?? 0);
              const diskTotal = byKey('diskTotal', (_l, v) => v ?? 0);
              const role = byKey('role', (l) => l.role ?? '');
              const info = byKey('info', (l) => l);
              const unschedulable = byKey('unschedulable', (_l, v) => (v ?? 0) === 1);
              const cpuRequested = byKey('cpuRequested', (_l, v) => v ?? 0);
              const memRequested = byKey('memRequested', (_l, v) => v ?? 0);
              const diskRequested = byKey('diskRequested', (_l, v) => v ?? 0);

              // Multiple pressure conditions can be true for the same node —
              // group into a Set per node key instead of a single value.
              const pressureByNode = new Map<string, Set<string>>();
              for (const row of rowsForRefId(d, 'pressureTrue')) {
                const key = nodeKey(row.labels);
                const set = pressureByNode.get(key) ?? new Set<string>();
                if (row.labels.condition) {
                  set.add(row.labels.condition);
                }
                pressureByNode.set(key, set);
              }

              const realNodes = readyRows.map((row) => {
                const key = nodeKey(row.labels);
                const nodeInfo = info.get(key) ?? {};
                const ready = (row.value ?? 0) === 1;
                const isUnschedulable = unschedulable.get(key) ?? false;
                const pressureConditions = Array.from(pressureByNode.get(key) ?? []);
                const status: Severity = !ready ? 'critical' : isUnschedulable || pressureConditions.length > 0 ? 'warning' : 'healthy';
                return {
                  key,
                  name: key,
                  status,
                  role: role.get(key) || 'worker',
                  k8sVersion: nodeInfo.kubelet_version ?? '—',
                  osImage: nodeInfo.os_image ?? '—',
                  containerRuntimeVersion: nodeInfo.container_runtime_version ?? '—',
                  cpuUsed: cpuUsed.get(key) ?? 0,
                  cpuTotal: cpuTotal.get(key) ?? 0,
                  cpuRequested: cpuRequested.get(key) ?? 0,
                  memUsed: memUsed.get(key) ?? 0,
                  memTotal: memTotal.get(key) ?? 0,
                  memRequested: memRequested.get(key) ?? 0,
                  diskUsed: diskUsed.get(key) ?? 0,
                  diskTotal: diskTotal.get(key) ?? 0,
                  diskRequested: diskRequested.get(key) ?? 0,
                  unschedulable: isUnschedulable,
                  pressureConditions,
                  // This is a real, single-node local dev cluster — "Development"
                  // environment / "local" cluster group is an honest description
                  // of what it actually is, not a fabricated label.
                  environment: 'Development',
                  clusterGroup: 'local',
                  cluster: key,
                  isReal: true as const,
                };
              });

              const simCpuUsed = byKey('simCpuUsed', (_l, v) => v ?? 0);
              const simCpuTotal = byKey('simCpuTotal', (_l, v) => v ?? 0);
              const simMemUsed = byKey('simMemUsed', (_l, v) => v ?? 0);
              const simMemTotal = byKey('simMemTotal', (_l, v) => v ?? 0);
              const simDiskUsed = byKey('simDiskUsed', (_l, v) => v ?? 0);
              const simDiskTotal = byKey('simDiskTotal', (_l, v) => v ?? 0);
              const simRole = byKey('simRole', (l) => l.role ?? 'worker');
              const simInfo = byKey('simInfo', (l) => l);
              const simCpuRequested = byKey('simCpuRequested', (_l, v) => v ?? 0);
              const simMemRequested = byKey('simMemRequested', (_l, v) => v ?? 0);
              const simDiskRequested = byKey('simDiskRequested', (_l, v) => v ?? 0);
              const simUnschedulable = byKey('simUnschedulable', (_l, v) => (v ?? 0) === 1);

              // Real DaemonSet coverage — desired vs ready per DaemonSet,
              // attributed to every real node (see the comment above the
              // dsDesired/dsReady queries for why that's safe here).
              const dsReady = new Map<string, number>();
              for (const row of rowsForRefId(d, 'dsReady')) {
                dsReady.set(`${row.labels.namespace}/${row.labels.daemonset}`, row.value ?? 0);
              }
              const realDaemonsets = rowsForRefId(d, 'dsDesired').map((row) => {
                const namespace = row.labels.namespace ?? '';
                const name = row.labels.daemonset ?? '';
                const desired = row.value ?? 0;
                const ready = dsReady.get(`${namespace}/${name}`) ?? 0;
                return { namespace, name, covered: desired > 0 && ready >= desired };
              });

              // Simulated DaemonSet coverage — real per-node granularity
              // this time (unlike the real cluster's single-node shortcut),
              // since it's generated per node in the first place.
              const simDaemonsetCols = new Map<string, { namespace: string; name: string }>();
              const coverage: Record<string, boolean> = {};
              for (const row of rowsForRefId(d, 'simDsReady')) {
                const namespace = row.labels.namespace ?? '';
                const name = row.labels.daemonset ?? '';
                simDaemonsetCols.set(`${namespace}/${name}`, { namespace, name });
                coverage[`${nodeKey(row.labels)}|${namespace}/${name}`] = (row.value ?? 0) === 1;
              }
              for (const realNode of realNodes) {
                for (const ds of realDaemonsets) {
                  coverage[`${realNode.key}|${ds.namespace}/${ds.name}`] = ds.covered;
                }
              }

              const daemonsetColumns = [
                ...realDaemonsets.map((ds) => ({ namespace: ds.namespace, name: ds.name, isReal: true as const })),
                ...Array.from(simDaemonsetCols.values())
                  .sort((a, b) => (a.namespace + a.name).localeCompare(b.namespace + b.name))
                  .map((ds) => ({ ...ds, isReal: false as const })),
              ];

              const simulatedNodes = rowsForRefId(d, 'simStatus').map((row) => {
                const key = nodeKey(row.labels);
                const nodeInfo = simInfo.get(key) ?? {};
                const isUnschedulable = simUnschedulable.get(key) ?? false;
                const rawStatus = (row.labels.status as Severity) ?? 'healthy';
                // Cordoned is its own maintenance-window signal, independent
                // of the health status the generator assigned — a healthy
                // node can still be mid-drain. Mirrors the real node's
                // `isUnschedulable || pressureConditions.length > 0` bump
                // above; the simulated fleet doesn't model pressure
                // conditions, so cordon is the only thing that can raise an
                // otherwise-healthy node to 'warning' here.
                const status: Severity = rawStatus === 'healthy' && isUnschedulable ? 'warning' : rawStatus;
                return {
                  key,
                  name: key,
                  status,
                  role: simRole.get(key) ?? 'worker',
                  k8sVersion: nodeInfo.kubelet_version ?? '—',
                  osImage: nodeInfo.os_image ?? '—',
                  containerRuntimeVersion: nodeInfo.container_runtime_version ?? '—',
                  cpuUsed: simCpuUsed.get(key) ?? 0,
                  cpuTotal: simCpuTotal.get(key) ?? 0,
                  cpuRequested: simCpuRequested.get(key) ?? 0,
                  memUsed: simMemUsed.get(key) ?? 0,
                  memTotal: simMemTotal.get(key) ?? 0,
                  memRequested: simMemRequested.get(key) ?? 0,
                  diskUsed: simDiskUsed.get(key) ?? 0,
                  diskTotal: simDiskTotal.get(key) ?? 0,
                  diskRequested: simDiskRequested.get(key) ?? 0,
                  unschedulable: isUnschedulable,
                  environment: row.labels.environment ?? 'unknown',
                  clusterGroup: row.labels.cluster_group ?? 'unknown',
                  cluster: row.labels.cluster ?? 'unknown',
                  isReal: false as const,
                };
              });

              // Real per-pod usage — attributed to the single real node
              // (see the podInfo/podCpu/... query comments for why that's
              // safe on this one-node cluster).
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
              const realPods = rowsForRefId(d, 'podInfo').map((row) => {
                const key = `${row.labels.namespace}/${row.labels.pod}`;
                return {
                  node: realNodes[0]?.key ?? 'unknown',
                  name: row.labels.pod ?? 'unknown',
                  namespace: row.labels.namespace ?? 'unknown',
                  cpuUsed: podCpu.get(key) ?? 0,
                  memUsedBytes: podMem.get(key) ?? 0,
                  restarts: podRestarts.get(key) ?? 0,
                  isReal: true as const,
                };
              });

              const simPodMem = new Map<string, number>();
              for (const row of rowsForRefId(d, 'simPodMem')) {
                simPodMem.set(`${row.labels.node}/${row.labels.namespace}/${row.labels.pod}`, row.value ?? 0);
              }
              const simPodRestarts = new Map<string, number>();
              for (const row of rowsForRefId(d, 'simPodRestarts')) {
                simPodRestarts.set(`${row.labels.node}/${row.labels.namespace}/${row.labels.pod}`, row.value ?? 0);
              }
              const simPods = rowsForRefId(d, 'simPodCpu').map((row) => {
                const key = `${row.labels.node}/${row.labels.namespace}/${row.labels.pod}`;
                return {
                  node: row.labels.node ?? 'unknown',
                  name: row.labels.pod ?? 'unknown',
                  namespace: row.labels.namespace ?? 'unknown',
                  cpuUsed: row.value ?? 0,
                  memUsedBytes: simPodMem.get(key) ?? 0,
                  restarts: simPodRestarts.get(key) ?? 0,
                  isReal: false as const,
                };
              });

              const alerts = rowsForRefId(d, 'alerts').map((row) => {
                const l = row.labels;
                // Every rule added since the original 3 uses a different
                // label convention for "what this fired on" — kube-state-
                // metrics' plain `node`/`namespace`+`pod`, the kubelet
                // scrape's `instance`, or a DaemonSet's `namespace`+
                // `daemonset` — none of which the original OTel-label-only
                // (`k8s_node_name`, `k8s_pod_name`, ...) extraction covered.
                // Confirmed live that every new alert's target rendered
                // blank before this was widened.
                const target =
                  l.k8s_node_name ||
                  l.node ||
                  l.instance ||
                  (l.k8s_namespace_name && l.k8s_pod_name && `${l.k8s_namespace_name}/${l.k8s_pod_name}`) ||
                  (l.namespace && l.pod && `${l.namespace}/${l.pod}`) ||
                  (l.k8s_namespace_name && l.k8s_deployment_name && `${l.k8s_namespace_name}/${l.k8s_deployment_name}`) ||
                  (l.namespace && l.daemonset && `${l.namespace}/${l.daemonset}`) ||
                  undefined;
                return {
                  node: realNodes[0]?.key ?? 'unknown',
                  alertname: l.alertname ?? 'unknown',
                  severity: (l.severity as 'critical' | 'warning') ?? 'warning',
                  target,
                };
              });

              return React.createElement(NodesBody, {
                nodes: [...realNodes, ...simulatedNodes],
                daemonsetColumns,
                daemonsetCoverage: coverage,
                pods: [...realPods, ...simPods],
                alerts,
                loading: d?.state === 'Loading' || d === undefined,
              });
            },
          }),
        }),
      ],
    }),
  });
}
