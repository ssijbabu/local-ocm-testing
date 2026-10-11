import React from 'react';
import { EmbeddedScene, SceneFlexItem, SceneFlexLayout, SceneQueryRunner, SceneTimeRange, sceneGraph } from '@grafana/scenes';
import { PROMETHEUS_DATASOURCE_REF } from '../../constants';
import { DataConsumer, rowsForRefId } from '../../utils/utils.sceneData';
import { WorkloadsBody } from './WorkloadsBody';

function podKey(labels: Record<string, string>): string {
  return `${labels.k8s_namespace_name ?? 'unknown'}/${labels.k8s_pod_name ?? 'unknown'}`;
}

// k8s.pod.phase's numeric encoding (Pending=1, Running=2, Succeeded=3,
// Failed=4, Unknown=5) — confirmed against the k8sclusterreceiver source
// (phaseToInt in internal/pod/pods.go), not assumed from the k8s API docs,
// since this is the OTel receiver's own mapping, not the raw API enum.
const PHASE_NAMES: Record<number, string> = { 1: 'Pending', 2: 'Running', 3: 'Succeeded', 4: 'Failed', 5: 'Unknown' };

// Resolves a real pod's owner chain to the workload type a platform team
// actually thinks in — kube_pod_owner alone reports "ReplicaSet" for any
// Deployment-managed pod (a ReplicaSet is Deployment's implementation
// detail, not what anyone means by "workload type"), and "Job" for any
// CronJob-managed pod. One extra hop through kube_replicaset_owner/
// kube_job_owner resolves both, confirmed live: kube_replicaset_owner
// correctly reports owner_kind="Deployment" for this cluster's own
// ReplicaSets. kube_job_owner returns 0 series today (no Jobs exist yet in
// this cluster) — a real, honest "can't resolve yet" rather than missing
// wiring; a Job would still show as "Job" until a CronJob actually owns it.
// Node (a static pod's owner) and an empty owner (a bare Pod object, like
// this project's own alert-test scenario pods) both fall through to
// "Other" — neither is one of the 5 workload types asked for.
function resolveWorkloadType(
  ownerKind: string | undefined,
  ownerName: string | undefined,
  namespace: string,
  replicasetOwner: Map<string, { kind: string; name: string }>,
  jobOwner: Map<string, { kind: string; name: string }>
): string {
  if (ownerKind === 'ReplicaSet' && ownerName) {
    const rsOwner = replicasetOwner.get(`${namespace}/${ownerName}`);
    return rsOwner?.kind === 'Deployment' ? 'Deployment' : 'Other';
  }
  if (ownerKind === 'DaemonSet') {
    return 'DaemonSet';
  }
  if (ownerKind === 'StatefulSet') {
    return 'StatefulSet';
  }
  if (ownerKind === 'Job' && ownerName) {
    const jobOwnerEntry = jobOwner.get(`${namespace}/${ownerName}`);
    return jobOwnerEntry?.kind === 'CronJob' ? 'CronJob' : 'Job';
  }
  return 'Other';
}

// The simulated fleet's fabricated pods (see podsForNode() in
// K8s/simulated-fleet/generate.js) have no owner metadata at all — there's
// no metric for it, since these aren't real Pod objects. Rather than add
// one (which would mean a new PRNG draw per pod and risk perturbing the
// existing deterministic sequence — see this project's CLAUDE.md on PRNG-
// stream coupling), workload type is derived here, purely in the frontend,
// from each fabricated pod's own name prefix — POD_NAME_PREFIXES is a
// fixed, already-shipped list, so this needs no generator change and no
// new randomness at all. Deliberately has no DaemonSet entry: the
// generator never fabricated a DaemonSet-flavored pod name, so that filter
// option only ever matches this cluster's real DaemonSet pods (node-
// exporter, otel-collector-agent, kube-proxy) — an honest gap, not a
// missing mapping.
const SIM_PREFIX_WORKLOAD_TYPE: ReadonlyArray<readonly [string, string]> = [
  ['checkout-api', 'Deployment'],
  ['batch-etl-worker', 'Job'],
  ['reindex-job', 'Job'],
  ['auth-service', 'Deployment'],
  ['notification-worker', 'Deployment'],
  ['analytics-pipeline', 'CronJob'],
  ['inventory-sync', 'CronJob'],
  ['user-api', 'Deployment'],
  ['session-cache', 'StatefulSet'],
  ['report-generator', 'CronJob'],
];

function workloadTypeForSimName(name: string): string {
  for (const [prefix, type] of SIM_PREFIX_WORKLOAD_TYPE) {
    if (name.startsWith(`${prefix}-`)) {
      return type;
    }
  }
  return 'Other';
}

export function workloadsScene() {
  const data = new SceneQueryRunner({
    datasource: PROMETHEUS_DATASOURCE_REF,
    queries: [
      { refId: 'phase', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'k8s_pod_phase', instant: true },
      { refId: 'cpu', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'k8s_pod_cpu_usage', instant: true },
      { refId: 'mem', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'k8s_pod_memory_usage_bytes', instant: true },
      {
        // increase() over a window, not the raw counter — the raw total is
        // a lifetime count since each pod started, so a long-lived pod
        // (kube-apiserver, etcd, ...) accumulating 20+ restarts over weeks
        // of local dev uptime isn't "crash-looping right now," it's just
        // old. Same fix already applied on the Nodes page's pod table and
        // mirrors the real KubePodCrashLooping alert's own
        // `increase(...[15m])`. kube_pod_container_status_restarts_total
        // uses plain namespace/pod labels (kube-state-metrics convention),
        // not k8s_namespace_name/k8s_pod_name — joined below by the pod's
        // name+namespace string, which is identical either way.
        refId: 'restarts',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (namespace, pod) (increase(kube_pod_container_status_restarts_total[15m]))',
        instant: true,
      },
      // Per-pod requests — what "CPU usage looks fine" is missing (a pod
      // using less than it requested is still worth flagging the other
      // direction: usage exceeding what was requested). Real pod-level
      // requests only; the simulated fleet doesn't model per-pod requests
      // (only a per-node aggregate, see nodesScene.ts's cpuRequested), so
      // simulated pods render usage without a requested comparison.
      {
        refId: 'cpuRequested',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (namespace, pod) (kube_pod_container_resource_requests{resource="cpu"})',
        instant: true,
      },
      {
        refId: 'memRequested',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (namespace, pod) (kube_pod_container_resource_requests{resource="memory"})',
        instant: true,
      },
      // Owner chain for the workload-type filter — see resolveWorkloadType
      // above for why this needs 3 queries (pod -> ReplicaSet/DaemonSet/
      // StatefulSet/Job/Node, then ReplicaSet -> Deployment and Job ->
      // CronJob) rather than just kube_pod_owner alone.
      { refId: 'podOwner', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'kube_pod_owner', instant: true },
      { refId: 'replicasetOwner', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'kube_replicaset_owner', instant: true },
      { refId: 'jobOwner', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'kube_job_owner', instant: true },
      // Real, live-firing alerts — same query the Nodes page reads, no
      // hardcoded alertname list, so any rule in alerting_rules.yml
      // surfaces automatically. Attribution to a specific pod happens
      // below by matching labels, not by assuming which rules exist.
      {
        refId: 'alerts',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'ALERTS{alertstate="firing"}',
        instant: true,
      },
      // Simulated 50-cluster fleet's per-node fabricated pods — a real
      // scrape target (see K8s/simulated-fleet/generate.js), not client-
      // side mock data. Deliberately doesn't carry environment/cluster_group/
      // cluster labels (a documented size tradeoff in the generator, at
      // ~850 pods this would have blown the ConfigMap's 1MiB limit) — joined
      // below via each pod's `node` label against the simulated node
      // metadata query.
      { refId: 'simPodCpu', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_pod_cpu_usage_cores', instant: true },
      { refId: 'simPodMem', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_pod_memory_usage_bytes', instant: true },
      { refId: 'simPodRestarts', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_pod_restarts_total', instant: true },
      // Only what's needed to join a simulated pod back to its node's
      // environment/cluster_group/cluster — same metric the Nodes page
      // already reads for simulated node status.
      { refId: 'simNodeMeta', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'simulated_kube_node_status', instant: true },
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
              const byKey = <T,>(refId: string, pick: (labels: Record<string, string>, value: number | undefined) => T) => {
                const map = new Map<string, T>();
                for (const row of rowsForRefId(d, refId)) {
                  map.set(podKey(row.labels), pick(row.labels, row.value));
                }
                return map;
              };

              const phaseRows = rowsForRefId(d, 'phase');
              const cpu = byKey('cpu', (_l, v) => v ?? 0);
              const mem = byKey('mem', (_l, v) => v ?? 0);

              // restarts/cpuRequested/memRequested use plain namespace/pod
              // labels (kube-state-metrics), not k8s_namespace_name/
              // k8s_pod_name (OTel) — join by the same `namespace/pod`
              // string value rather than reusing podKey(), which reads the
              // OTel-named labels that these rows don't carry.
              const restarts = new Map<string, number>();
              for (const row of rowsForRefId(d, 'restarts')) {
                restarts.set(`${row.labels.namespace}/${row.labels.pod}`, row.value ?? 0);
              }
              const cpuRequested = new Map<string, number>();
              for (const row of rowsForRefId(d, 'cpuRequested')) {
                cpuRequested.set(`${row.labels.namespace}/${row.labels.pod}`, row.value ?? 0);
              }
              const memRequested = new Map<string, number>();
              for (const row of rowsForRefId(d, 'memRequested')) {
                memRequested.set(`${row.labels.namespace}/${row.labels.pod}`, row.value ?? 0);
              }

              const podOwner = new Map<string, { kind: string; name: string }>();
              for (const row of rowsForRefId(d, 'podOwner')) {
                podOwner.set(`${row.labels.namespace}/${row.labels.pod}`, { kind: row.labels.owner_kind ?? '', name: row.labels.owner_name ?? '' });
              }
              const replicasetOwner = new Map<string, { kind: string; name: string }>();
              for (const row of rowsForRefId(d, 'replicasetOwner')) {
                replicasetOwner.set(`${row.labels.namespace}/${row.labels.replicaset}`, { kind: row.labels.owner_kind ?? '', name: row.labels.owner_name ?? '' });
              }
              const jobOwner = new Map<string, { kind: string; name: string }>();
              for (const row of rowsForRefId(d, 'jobOwner')) {
                jobOwner.set(`${row.labels.namespace}/${row.labels.job_name}`, { kind: row.labels.owner_kind ?? '', name: row.labels.owner_name ?? '' });
              }

              const realPods = phaseRows.map((row) => {
                const key = podKey(row.labels);
                const phaseNum = row.value ?? 5;
                const name = row.labels.k8s_pod_name ?? 'unknown';
                const namespace = row.labels.k8s_namespace_name ?? 'unknown';
                const plainKey = `${namespace}/${name}`;
                const owner = podOwner.get(plainKey);
                return {
                  key,
                  name,
                  namespace,
                  node: row.labels.k8s_node_name ?? '—',
                  // This is a real, single-node local dev cluster —
                  // "Development" environment / "local" cluster group is
                  // an honest description of what it actually is, not a
                  // fabricated label, same as the Nodes page's realNodes.
                  environment: 'Development',
                  clusterGroup: 'local',
                  cluster: row.labels.k8s_node_name ?? 'docker-desktop',
                  phase: PHASE_NAMES[phaseNum] ?? 'Unknown',
                  workloadType: resolveWorkloadType(owner?.kind, owner?.name, namespace, replicasetOwner, jobOwner),
                  cpuUsed: cpu.get(key) ?? 0,
                  memUsedBytes: mem.get(key) ?? 0,
                  restarts: restarts.get(plainKey) ?? 0,
                  cpuRequested: cpuRequested.get(plainKey),
                  memRequested: memRequested.get(plainKey),
                  isReal: true as const,
                };
              });

              // Simulated node metadata — just enough to join a simulated
              // pod's `node` label back to which environment/cluster_group/
              // cluster it lives in (see the simPodCpu/simNodeMeta query
              // comments above for why the pod metrics themselves can't
              // carry this directly).
              const simNodeMeta = new Map<string, { environment: string; clusterGroup: string; cluster: string }>();
              for (const row of rowsForRefId(d, 'simNodeMeta')) {
                const node = row.labels.node ?? row.labels.k8s_node_name ?? 'unknown';
                simNodeMeta.set(node, {
                  environment: row.labels.environment ?? 'unknown',
                  clusterGroup: row.labels.cluster_group ?? 'unknown',
                  cluster: row.labels.cluster ?? 'unknown',
                });
              }
              const simPodMem = new Map<string, number>();
              for (const row of rowsForRefId(d, 'simPodMem')) {
                simPodMem.set(`${row.labels.node}/${row.labels.namespace}/${row.labels.pod}`, row.value ?? 0);
              }
              const simPodRestarts = new Map<string, number>();
              for (const row of rowsForRefId(d, 'simPodRestarts')) {
                simPodRestarts.set(`${row.labels.node}/${row.labels.namespace}/${row.labels.pod}`, row.value ?? 0);
              }
              const simPods = rowsForRefId(d, 'simPodCpu').map((row) => {
                const node = row.labels.node ?? 'unknown';
                const namespace = row.labels.namespace ?? 'unknown';
                const name = row.labels.pod ?? 'unknown';
                const key = `${node}/${namespace}/${name}`;
                const meta = simNodeMeta.get(node);
                return {
                  key,
                  name,
                  namespace,
                  node,
                  environment: meta?.environment ?? 'unknown',
                  clusterGroup: meta?.clusterGroup ?? 'unknown',
                  cluster: meta?.cluster ?? 'unknown',
                  // The simulated fleet doesn't model pod phase (every
                  // fabricated pod is implicitly "running" — see
                  // podsForNode() in generate.js) — undefined here renders
                  // as an honest "—" rather than a fabricated "Running".
                  phase: undefined,
                  workloadType: workloadTypeForSimName(name),
                  cpuUsed: row.value ?? 0,
                  memUsedBytes: simPodMem.get(key) ?? 0,
                  restarts: simPodRestarts.get(key) ?? 0,
                  cpuRequested: undefined,
                  memRequested: undefined,
                  isReal: false as const,
                };
              });

              // Pod-scoped real alerts only — matched by namespace+pod
              // across whichever label convention the rule uses
              // (KubePodCrashLooping: k8s_namespace_name/k8s_pod_name;
              // KubePodNotRunning/KubePodResourceHog: plain namespace/pod).
              // Node- and deployment-scoped alerts (KubeNodeNotReady,
              // KubeDeploymentReplicasMismatch, ...) don't resolve to a
              // pod key and are correctly excluded here — they belong to
              // the Nodes page's own alert list, not this one.
              const alerts = rowsForRefId(d, 'alerts')
                .map((row) => {
                  const l = row.labels;
                  const key =
                    (l.namespace && l.pod && `${l.namespace}/${l.pod}`) ||
                    (l.k8s_namespace_name && l.k8s_pod_name && `${l.k8s_namespace_name}/${l.k8s_pod_name}`) ||
                    undefined;
                  return {
                    podKey: key,
                    alertname: l.alertname ?? 'unknown',
                    severity: (l.severity as 'critical' | 'warning') ?? 'warning',
                  };
                })
                .filter((a): a is { podKey: string; alertname: string; severity: 'critical' | 'warning' } => a.podKey !== undefined);

              return React.createElement(WorkloadsBody, {
                pods: [...realPods, ...simPods],
                alerts,
                loading: d?.state === 'Loading' || d === undefined,
                onRefresh: () => sceneGraph.getTimeRange(data).onRefresh(),
              });
            },
          }),
        }),
      ],
    }),
  });
}
