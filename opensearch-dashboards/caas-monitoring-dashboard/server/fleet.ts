// The fleet as the pages see it — clusters, nodes, pods, DaemonSets and firing alerts. The inventory
// is the Kubernetes objects themselves; metrics are joined on top for what objects do not hold:
//
//   k8sobjects receiver (otel-cluster collector, pulled every minute, ss4o_logs-*): the Node, Pod,
//     DaemonSet and Job objects — what exists, node conditions/allocatable/versions/roles/cordon,
//     pod phase/node/owner/requests, DaemonSet desired/ready.
//   kubeletstats receiver (otel-agent collector): node and pod CPU, memory and filesystem usage.
//   k8s_cluster receiver (otel-cluster collector): container restarts in the last 15 minutes (a Pod
//     object only holds the lifetime count).
//   OpenSearch Alerting: the alerts of the monitors in alerts.ts.
//
// Every query runs in parallel; the joins happen here, keyed by cluster + node name or pod UID.
import type { OpenSearchClient } from '../../../src/core/server';
import type { CaasConfig } from '.';
import { CLUSTER, CONTAINER, NODE, POD_UID, Row, attr, documents, increase, latest, search } from './opensearch';
import { ActiveAlert, activeAlerts } from './alerts';

export type Severity = 'critical' | 'warning' | 'healthy';

export interface ClusterMeta {
  name: string;
  environment: string;
  clusterGroup: string;
  deployment: string;
}

export interface NodeRec {
  cluster: string;
  name: string;
  ready: boolean | undefined;
  pressureConditions: string[];
  unschedulable: boolean;
  role: string;
  kubeletVersion: string;
  osImage: string;
  runtimeVersion: string;
  cpuUsed: number;
  cpuAllocatable: number;
  cpuRequested: number;
  memUsed: number;
  memAllocatable: number;
  memRequested: number;
  diskUsed: number;
  diskCapacity: number;
  diskRequested: number;
  status: Severity;
}

export interface PodRec {
  cluster: string;
  uid: string;
  name: string;
  namespace: string;
  node: string;
  // k8s.pod.phase: Pending=1, Running=2, Succeeded=3, Failed=4, Unknown=5.
  phase: number | undefined;
  workloadType: string;
  cpuUsed: number;
  memUsed: number;
  restarts: number;
  cpuRequested: number | undefined;
  memRequested: number | undefined;
  // Its node is busy (NODE_BUSY_SHARE): only then can a pod be a noisy neighbor.
  nodeBusy: boolean;
}

export interface DaemonSetRec {
  cluster: string;
  namespace: string;
  name: string;
  desired: number;
  ready: number;
}

export interface Fleet {
  clusters: ClusterMeta[];
  nodes: NodeRec[];
  pods: PodRec[];
  daemonsets: DaemonSetRec[];
  alerts: ActiveAlert[];
}

// A node using at least this share of its allocatable CPU or memory is busy — the only time a pod
// taking a large share of the node is worth flagging as a noisy neighbor (on an idle node, the biggest
// pod always has a large share of almost nothing).
const NODE_BUSY_SHARE = 0.6;

// How long a node that stopped reporting is still listed (as down) — see KubeNodeDown in alerts.ts.
const NODE_MEMORY_MINUTES = 30;

// Objects are pulled every minute: a cluster whose newest pull is older than this has stopped
// reporting, and an object missing from its cluster's newest pull (by more than PULL_SPREAD) is gone.
const STALE_SECONDS = 180;
const PULL_SPREAD_SECONDS = 50;

export const PHASE_NAMES: Record<number, string> = { 1: 'Pending', 2: 'Running', 3: 'Succeeded', 4: 'Failed', 5: 'Unknown' };
const PHASE_NUMBERS: Record<string, number> = { Pending: 1, Running: 2, Succeeded: 3, Failed: 4, Unknown: 5 };

const PRESSURE_CONDITIONS = ['MemoryPressure', 'DiskPressure', 'PIDPressure'];

const nodeKey = (l: Record<string, string>) => `${l['k8s.cluster.name']}/${l['k8s.node.name']}`;
const podKey = (l: Record<string, string>) => `${l['k8s.cluster.name']}/${l['k8s.pod.uid']}`;

function byKey(rows: Row[], key: (l: Record<string, string>) => string): Map<string, Row> {
  return new Map(rows.map((r) => [key(r.labels), r]));
}

function sumBy(rows: Row[], key: (l: Record<string, string>) => string) {
  const map = new Map<string, number>();
  for (const r of rows) {
    const k = key(r.labels);
    map.set(k, (map.get(k) ?? 0) + (r.value ?? 0));
  }
  return map;
}

// A Kubernetes quantity ("250m", "512Mi", "2", "1.5Gi", "1e3") as a number: cores, bytes.
const SUFFIXES: Record<string, number> = {
  n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18,
  Ki: 2 ** 10, Mi: 2 ** 20, Gi: 2 ** 30, Ti: 2 ** 40, Pi: 2 ** 50, Ei: 2 ** 60,
};
export function quantity(q: unknown): number | undefined {
  if (typeof q === 'number') return q;
  if (typeof q !== 'string') return undefined;
  const m = q.trim().match(/^([+-]?[0-9.]+(?:[eE][+-]?[0-9]+)?)([a-zA-Z]*)$/);
  if (!m) return undefined;
  const factor = m[2] ? SUFFIXES[m[2]] : 1;
  return factor === undefined ? undefined : parseFloat(m[1]) * factor;
}

// kind sets a node's providerID to kind://docker/<cluster>/<node>; clouds use their own scheme.
function deploymentFromProviderId(providerId: string | undefined): string {
  const scheme = providerId?.split('://')[0];
  switch (scheme) {
    case 'kind':
      return 'kind';
    case 'azure':
      return 'Azure';
    case 'aws':
      return 'AWS';
    case 'gce':
      return 'GCP';
    default:
      return 'Bare metal';
  }
}

export interface ObjectDoc {
  cluster: string;
  environment?: string;
  ts: number;
  obj: any;
}

function parseDoc(doc: any): ObjectDoc | undefined {
  let obj: any;
  try {
    obj = typeof doc.body === 'string' ? JSON.parse(doc.body) : doc.body;
  } catch {
    return undefined;
  }
  const cluster = doc.resource?.['k8s.cluster.name'];
  if (!cluster || !obj?.metadata?.name) {
    return undefined;
  }
  return { cluster, environment: doc.resource?.['deployment.environment.name'], ts: Date.parse(doc['@timestamp']), obj };
}

// The objects of each cluster's newest pull of `resource`: one per object (the latest copy), and
// none of those its cluster no longer reports (deleted) or whose cluster stopped reporting.
export async function currentObjects(client: OpenSearchClient, index: string, resource: string): Promise<ObjectDoc[]> {
  const docs = await documents(
    client,
    index,
    {
      bool: {
        filter: [{ term: { 'attributes.k8s.resource.name.keyword': resource } }, { range: { '@timestamp': { gte: `now-${STALE_SECONDS}s` } } }],
      },
    },
    10000
  );
  const newest = new Map<string, number>();
  const seen = new Set<string>();
  const out: ObjectDoc[] = [];
  for (const raw of docs) {
    const d = parseDoc(raw);
    if (!d) continue;
    if (!newest.has(d.cluster)) newest.set(d.cluster, d.ts); // documents are newest first
    const key = `${d.cluster}/${d.obj.metadata.namespace ?? ''}/${d.obj.metadata.uid ?? d.obj.metadata.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (d.ts >= newest.get(d.cluster)! - PULL_SPREAD_SECONDS * 1000) {
      out.push(d);
    }
  }
  return out;
}

// The latest Node object per cluster/node over NODE_MEMORY_MINUTES, plus each cluster's newest pull —
// to tell a node that is gone (missing from a fresh pull: deleted) from one whose cluster stopped
// reporting (listed as down).
async function nodeObjects(client: OpenSearchClient, index: string): Promise<{ nodes: ObjectDoc[]; newest: Map<string, number> }> {
  const result = await search(client, index, {
    size: 0,
    query: {
      bool: {
        filter: [{ term: { 'attributes.k8s.resource.name.keyword': 'nodes' } }, { range: { '@timestamp': { gte: `now-${NODE_MEMORY_MINUTES}m` } } }],
      },
    },
    aggs: {
      nodes: {
        multi_terms: { terms: [{ field: CLUSTER }, { field: attr('k8s.node.name') }], size: 10000 },
        aggs: { top: { top_hits: { size: 1, sort: [{ '@timestamp': { order: 'desc' } }] } } },
      },
    },
  });
  const nodes: ObjectDoc[] = [];
  const newest = new Map<string, number>();
  for (const b of result.aggregations?.nodes?.buckets ?? []) {
    const d = parseDoc(b.top.hits.hits[0]?._source ?? {});
    if (d) {
      nodes.push(d);
      newest.set(d.cluster, Math.max(newest.get(d.cluster) ?? 0, d.ts));
    }
  }
  return { nodes, newest };
}

// A pod's workload, from its controller owner: a ReplicaSet with a pod-template-hash label is a
// Deployment's; a Job owned by a CronJob is the CronJob's.
function workloadType(pod: any, cronJobOwned: Set<string>, cluster: string): string {
  const owner = (pod.metadata.ownerReferences ?? []).find((o: any) => o.controller) ?? pod.metadata.ownerReferences?.[0];
  switch (owner?.kind) {
    case 'ReplicaSet':
      return pod.metadata.labels?.['pod-template-hash'] ? 'Deployment' : 'ReplicaSet';
    case 'Job':
      return cronJobOwned.has(`${cluster}/${pod.metadata.namespace}/${owner.name}`) ? 'CronJob' : 'Job';
    case 'DaemonSet':
    case 'StatefulSet':
      return owner.kind;
    default:
      return 'Other';
  }
}

// Sum of a resource request over a pod's containers (init containers do not hold theirs);
// undefined when none sets it.
function requestOf(pod: any, name: string): number | undefined {
  let total: number | undefined;
  for (const c of pod.spec?.containers ?? []) {
    const q = quantity(c.resources?.requests?.[name]);
    if (q !== undefined) total = (total ?? 0) + q;
  }
  return total;
}

export async function collectFleet(client: OpenSearchClient, config: CaasConfig): Promise<Fleet> {
  const m = config.metricsIndex;
  const l = config.logsIndex;
  const nodeKeys = [CLUSTER, NODE];
  const podKeys = [CLUSTER, POD_UID];
  const containerKeys = [CLUSTER, POD_UID, CONTAINER];

  const [nodeObjs, podObjs, dsObjs, jobObjs, nodeCpu, nodeMem, fsUsed, fsCap, podCpu, podMem, restarts, alerts] = await Promise.all([
    nodeObjects(client, l),
    currentObjects(client, l, 'pods'),
    currentObjects(client, l, 'daemonsets'),
    currentObjects(client, l, 'jobs'),
    latest(client, m, 'k8s.node.cpu.usage', nodeKeys),
    latest(client, m, 'k8s.node.memory.usage', nodeKeys),
    latest(client, m, 'k8s.node.filesystem.usage', nodeKeys),
    latest(client, m, 'k8s.node.filesystem.capacity', nodeKeys),
    latest(client, m, 'k8s.pod.cpu.usage', podKeys),
    latest(client, m, 'k8s.pod.memory.working_set', podKeys),
    increase(client, m, 'k8s.container.restarts', containerKeys, 15),
    activeAlerts(client),
  ]);

  // ── Pods: the Pod objects, with usage and recent restarts on top ─────────
  const cronJobOwned = new Set(
    jobObjs.filter((d) => (d.obj.metadata.ownerReferences ?? []).some((o: any) => o.kind === 'CronJob')).map((d) => `${d.cluster}/${d.obj.metadata.namespace}/${d.obj.metadata.name}`)
  );
  const cpuByPod = byKey(podCpu, podKey);
  const memByPod = byKey(podMem, podKey);
  const restartsByPod = sumBy(restarts, podKey);
  const pods: PodRec[] = podObjs.map(({ cluster, obj }) => {
    const key = `${cluster}/${obj.metadata.uid}`;
    return {
      cluster,
      uid: obj.metadata.uid,
      name: obj.metadata.name,
      namespace: obj.metadata.namespace ?? 'unknown',
      node: obj.spec?.nodeName ?? '—',
      phase: PHASE_NUMBERS[obj.status?.phase] ?? 5,
      workloadType: workloadType(obj, cronJobOwned, cluster),
      cpuUsed: cpuByPod.get(key)?.value ?? 0,
      memUsed: memByPod.get(key)?.value ?? 0,
      restarts: restartsByPod.get(key) ?? 0,
      cpuRequested: requestOf(obj, 'cpu'),
      memRequested: requestOf(obj, 'memory'),
      nodeBusy: false,
    };
  });

  // Requests only count for pods that still hold them (Pending or Running).
  const requestedByNode = new Map<string, { cpu: number; mem: number; eph: number }>();
  for (const { cluster, obj } of podObjs) {
    const phase = obj.status?.phase;
    if ((phase !== 'Pending' && phase !== 'Running') || !obj.spec?.nodeName) continue;
    const k = `${cluster}/${obj.spec.nodeName}`;
    const r = requestedByNode.get(k) ?? { cpu: 0, mem: 0, eph: 0 };
    r.cpu += requestOf(obj, 'cpu') ?? 0;
    r.mem += requestOf(obj, 'memory') ?? 0;
    r.eph += requestOf(obj, 'ephemeral-storage') ?? 0;
    requestedByNode.set(k, r);
  }

  // ── Nodes: the Node objects, with usage on top ───────────────────────────
  const val = (rows: Row[]) => {
    const map = byKey(rows, nodeKey);
    return (k: string) => map.get(k)?.value ?? 0;
  };
  const [cpuOf, memOf, fsUsedOf, fsCapOf] = [nodeCpu, nodeMem, fsUsed, fsCap].map(val);
  // Its own kubelet stats (the agent on the node) arrived in the last 3 minutes.
  const reporting = new Set(nodeCpu.map((r) => nodeKey(r.labels)));
  const now = Date.now();
  const nodes: NodeRec[] = [];
  for (const { cluster, ts, obj } of nodeObjs.nodes) {
    const clusterNewest = nodeObjs.newest.get(cluster) ?? 0;
    const clusterReporting = now - clusterNewest < STALE_SECONDS * 1000;
    // Missing from its cluster's fresh pull: the node was deleted.
    if (clusterReporting && ts < clusterNewest - PULL_SPREAD_SECONDS * 1000) continue;
    const k = `${cluster}/${obj.metadata.name}`;
    const conditions: any[] = obj.status?.conditions ?? [];
    const readyCond = conditions.find((c) => c.type === 'Ready');
    // Down: its cluster stopped reporting objects, or its kubelet stats stopped (the node, or its
    // agent, is gone). Its last known Ready state no longer counts.
    const down = !clusterReporting || !reporting.has(k);
    const isReady = down ? false : readyCond ? readyCond.status === 'True' : undefined;
    const pressureConditions = [
      ...(down ? ['NotReporting'] : []),
      ...conditions.filter((c) => PRESSURE_CONDITIONS.includes(c.type) && c.status === 'True').map((c) => c.type),
    ];
    const unschedulable = obj.spec?.unschedulable === true;
    const roles = Object.keys(obj.metadata.labels ?? {})
      .filter((x) => x.startsWith('node-role.kubernetes.io/'))
      .map((x) => x.slice('node-role.kubernetes.io/'.length));
    const alloc = obj.status?.allocatable ?? {};
    const req = requestedByNode.get(k) ?? { cpu: 0, mem: 0, eph: 0 };
    const info = obj.status?.nodeInfo ?? {};
    nodes.push({
      cluster,
      name: obj.metadata.name,
      ready: isReady,
      pressureConditions,
      unschedulable,
      role: roles.join(', ') || 'worker',
      kubeletVersion: info.kubeletVersion ?? '—',
      osImage: info.osImage ?? '—',
      runtimeVersion: info.containerRuntimeVersion ?? '—',
      cpuUsed: cpuOf(k),
      cpuAllocatable: quantity(alloc.cpu) ?? 0,
      cpuRequested: req.cpu,
      memUsed: memOf(k),
      memAllocatable: quantity(alloc.memory) ?? 0,
      memRequested: req.mem,
      diskUsed: fsUsedOf(k),
      diskCapacity: fsCapOf(k) || (quantity(alloc['ephemeral-storage']) ?? 0),
      diskRequested: req.eph,
      status: isReady === false ? 'critical' : unschedulable || pressureConditions.length > 0 ? 'warning' : 'healthy',
    });
  }

  const busyNodes = new Set(
    nodes
      .filter(
        (n) =>
          (n.cpuAllocatable > 0 && n.cpuUsed / n.cpuAllocatable >= NODE_BUSY_SHARE) ||
          (n.memAllocatable > 0 && n.memUsed / n.memAllocatable >= NODE_BUSY_SHARE)
      )
      .map((n) => `${n.cluster}/${n.name}`)
  );
  for (const p of pods) {
    p.nodeBusy = busyNodes.has(`${p.cluster}/${p.node}`);
  }

  // ── Clusters ──────────────────────────────────────────────────────────────
  const clusterNames = Array.from(new Set([...nodes.map((n) => n.cluster), ...pods.map((p) => p.cluster)])).filter(Boolean).sort();
  // Each cluster's collectors stamp deployment.environment.name on its data
  // (flux/opentelemetry/<cluster>/values.yaml).
  const environmentOf = new Map<string, string>();
  const providerOf = new Map<string, string | undefined>();
  for (const d of [...nodeObjs.nodes, ...podObjs]) {
    if (d.environment && !environmentOf.has(d.cluster)) environmentOf.set(d.cluster, d.environment);
  }
  for (const d of nodeObjs.nodes) {
    if (!providerOf.has(d.cluster)) providerOf.set(d.cluster, d.obj.spec?.providerID);
  }
  const clusters: ClusterMeta[] = clusterNames.map((name) => ({
    name,
    environment: environmentOf.get(name) ?? config.environment,
    clusterGroup: name === config.hubCluster ? 'hub' : 'member',
    deployment: deploymentFromProviderId(providerOf.get(name)),
  }));

  // ── DaemonSets: their objects' status ─────────────────────────────────────
  const daemonsets: DaemonSetRec[] = dsObjs.map(({ cluster, obj }) => ({
    cluster,
    namespace: obj.metadata.namespace,
    name: obj.metadata.name,
    desired: obj.status?.desiredNumberScheduled ?? 0,
    ready: obj.status?.numberReady ?? 0,
  }));

  return { clusters, nodes, pods, daemonsets, alerts };
}
