// Tables of current objects, and the fleet's clusters, from what the collectors wrote to OpenSearch.
import type { OpenSearchClient } from '../../../src/core/server';
import { Column, KIND_BY_RESOURCE, KINDS, KindInfo, ObjectRef, Row, Tone, discoveredKind, refKey } from '../common';
import type { FleetConfig } from '.';
import { age, parseQuantity, rendererFor } from './render';
import { CLUSTER, NAMESPACE, Obj, RESOURCE, Scope, currentObjects, latestMetric, parse, reportedKinds, search } from './store';

const res = (a: string) => `resource.${a}.keyword`;
const ev = (a: string) => `attributes.k8s.event.${a}.keyword`;

export const KIND_BY_KIND = new Map(KINDS.map((k) => [k.kind, k]));

// Env values of variables named like credentials are not shown (Secrets themselves aren't collected).
const SECRETISH = /(password|passwd|secret|token|apikey|api_key|private[_-]?key|credential)/i;
export function redact(obj: any): any {
  const walk = (v: any): any => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    const out: any = {};
    for (const [k, x] of Object.entries(v)) out[k] = walk(x);
    if (typeof out.name === 'string' && typeof out.value === 'string' && SECRETISH.test(out.name)) out.value = '•••';
    return out;
  };
  return walk(obj);
}

export const refOf = (o: Obj): ObjectRef => ({ cluster: o.cluster, resource: o.resource, namespace: o.obj.metadata.namespace ?? '', name: o.obj.metadata.name });

// ── Kinds ──────────────────────────────────────────────────────────────────────────────────

export interface CatalogKind extends KindInfo {
  // Clusters reporting this kind in the last ten minutes.
  clusters: string[];
}

export async function catalog(client: OpenSearchClient, config: FleetConfig): Promise<CatalogKind[]> {
  const reported = await reportedKinds(client, config.logsIndex);
  const byResource = new Map<string, any>(reported.map((r: any) => [r.resource, r]));
  const out: CatalogKind[] = KINDS.map((k) => ({ ...k, clusters: (byResource.get(k.resource)?.clusters ?? []).map((c: any) => c.cluster) }));
  for (const r of reported) {
    if (KIND_BY_RESOURCE.has(r.resource)) continue;
    out.push({ ...discoveredKind(r.resource, r.apiVersion, r.kind || r.resource, r.namespaced), clusters: r.clusters.map((c: any) => c.cluster) });
  }
  return out;
}

export async function kindInfo(client: OpenSearchClient, config: FleetConfig, resource: string): Promise<KindInfo> {
  return KIND_BY_RESOURCE.get(resource) ?? (await catalog(client, config)).find((k) => k.resource === resource) ?? discoveredKind(resource, '', resource, true);
}

// ── Rows ───────────────────────────────────────────────────────────────────────────────────

export interface Table {
  resource: string;
  columns: Column[];
  rows: Row[];
  // Clusters whose newest pull of this kind is overdue: their rows are what they last reported.
  stale: string[];
  // How many rows of each tone (before `problems` filtering).
  tones: Record<Tone, number>;
}

const NAME_COLS: Column[] = [
  { id: 'cluster', label: 'Cluster', width: 120 },
  { id: 'namespace', label: 'Namespace', width: 150 },
  { id: 'name', label: 'Name', width: 280 },
];

function toRow(o: Obj, cells: Record<string, any>, tone: Tone): Row {
  const ref = refOf(o);
  return {
    key: refKey(ref),
    ref,
    uid: o.obj.metadata.uid ?? '',
    created: o.obj.metadata.creationTimestamp ?? '',
    tone,
    cells: {
      cluster: { text: o.cluster },
      namespace: { text: ref.namespace || '—' },
      name: { text: ref.name },
      ...cells,
    },
    labels: o.obj.metadata.labels ?? {},
  };
}

// Per-object usage from the kubeletstats metrics: CPU cores and working-set bytes.
async function usage(client: OpenSearchClient, config: FleetConfig, resource: string, scope: Scope) {
  const filter: object[] = [];
  if (scope.clusters?.length) filter.push({ terms: { [res('k8s.cluster.name')]: scope.clusters } });
  if (resource === 'pods') {
    if (scope.namespaces?.length) filter.push({ terms: { [res('k8s.namespace.name')]: scope.namespaces } });
    const keys = [res('k8s.cluster.name'), res('k8s.pod.uid')];
    const [cpu, mem] = await Promise.all([
      latestMetric(client, config.metricsIndex, 'k8s.pod.cpu.usage', keys, filter),
      latestMetric(client, config.metricsIndex, 'k8s.pod.memory.working_set', keys, filter),
    ]);
    return { cpu: new Map<string, number | undefined>(cpu.map((r: any) => [r.key.join('/'), r.value])), memory: new Map<string, number | undefined>(mem.map((r: any) => [r.key.join('/'), r.value])) };
  }
  const keys = [res('k8s.cluster.name'), res('k8s.node.name')];
  const [cpu, mem] = await Promise.all([
    latestMetric(client, config.metricsIndex, 'k8s.node.cpu.usage', keys, filter),
    latestMetric(client, config.metricsIndex, 'k8s.node.memory.working_set', keys, filter),
  ]);
  return { cpu: new Map<string, number | undefined>(cpu.map((r: any) => [r.key.join('/'), r.value])), memory: new Map<string, number | undefined>(mem.map((r: any) => [r.key.join('/'), r.value])) };
}

export async function table(client: OpenSearchClient, config: FleetConfig, resource: string, scope: Scope, problems = false): Promise<Table> {
  if (resource === 'events') return eventTable(client, config, scope, 60, problems);
  const info = await kindInfo(client, config, resource);
  const [objs, use] = await Promise.all([
    currentObjects(client, config.logsIndex, resource, info.namespaced ? scope : { clusters: scope.clusters }),
    resource === 'pods' || resource === 'nodes' ? usage(client, config, resource, scope) : Promise.resolve(undefined),
  ]);
  const sample = objs[0]?.obj;
  const r = rendererFor(resource, sample?.apiVersion);
  const tones: Record<Tone, number> = { healthy: 0, warning: 0, critical: 0, neutral: 0 };
  const stale = new Set<string>();
  const rows: Row[] = [];
  for (const o of objs) {
    if (o.stale) stale.add(o.cluster);
    const k = resource === 'pods' ? `${o.cluster}/${o.obj.metadata.uid}` : `${o.cluster}/${o.obj.metadata.name}`;
    const out = r.render(o.obj, { cpu: use?.cpu.get(k), memory: use?.memory.get(k), attributes: o.attributes });
    tones[out.tone]++;
    if (problems && out.tone !== 'warning' && out.tone !== 'critical') continue;
    rows.push(toRow(o, out.cells, out.tone));
  }
  rows.sort((a, b) => a.key.localeCompare(b.key));
  const columns = info.namespaced ? NAME_COLS : NAME_COLS.filter((c) => c.id !== 'namespace');
  return { resource, columns: [...columns, ...r.columns], rows, stale: Array.from(stale), tones };
}

// ── Events ─────────────────────────────────────────────────────────────────────────────────

export interface EventRec {
  key: string;
  cluster: string;
  namespace: string;
  type: string;
  reason: string;
  message: string;
  count: number;
  first: string;
  last: string;
  source: string;
  // What it is about.
  object: { kind: string; name: string; namespace: string; resource?: string; uid?: string };
}

function eventOf(doc: any): EventRec | undefined {
  const d = parse(doc);
  if (!d) return undefined;
  const e = d.obj;
  const reg = e.regarding ?? e.involvedObject ?? {};
  const kind = KIND_BY_KIND.get(reg.kind);
  return {
    key: `${d.cluster}/${e.metadata?.uid ?? e.metadata?.name}`,
    cluster: d.cluster,
    namespace: e.metadata?.namespace ?? '',
    type: e.type ?? 'Normal',
    reason: e.reason ?? '',
    message: e.note ?? e.message ?? '',
    count: e.deprecatedCount ?? e.count ?? e.series?.count ?? 1,
    first: e.deprecatedFirstTimestamp ?? e.firstTimestamp ?? e.eventTime ?? e.metadata?.creationTimestamp ?? doc['@timestamp'],
    last: e.series?.lastObservedTime ?? e.deprecatedLastTimestamp ?? e.lastTimestamp ?? e.eventTime ?? doc['@timestamp'],
    source: e.reportingController ?? e.deprecatedSource?.component ?? e.source?.component ?? '',
    object: { kind: reg.kind ?? '', name: reg.name ?? '', namespace: reg.namespace ?? '', resource: kind?.resource, uid: reg.uid },
  };
}

export interface EventScope extends Scope {
  type?: string;
  object?: { kind: string; name: string; namespace?: string; cluster: string };
  text?: string;
}

// Kubernetes events (watched: every change of an Event is a document), newest copy per event.
export async function events(client: OpenSearchClient, config: FleetConfig, scope: EventScope, minutes: number, size = 2000): Promise<EventRec[]> {
  const filter: object[] = [{ term: { [RESOURCE]: 'events' } }, { range: { '@timestamp': { gte: `now-${minutes}m` } } }];
  if (scope.clusters?.length) filter.push({ terms: { [CLUSTER]: scope.clusters } });
  if (scope.namespaces?.length) filter.push({ terms: { [NAMESPACE]: scope.namespaces } });
  if (scope.type) filter.push({ term: { [ev('type')]: scope.type } });
  if (scope.object) {
    filter.push({ term: { [CLUSTER]: scope.object.cluster } }, { term: { [ev('object.name')]: scope.object.name } }, { term: { [ev('object.kind')]: scope.object.kind } });
    if (scope.object.namespace) filter.push({ term: { [ev('object.namespace')]: scope.object.namespace } });
  }
  if (scope.text) filter.push({ match_phrase: { body: scope.text } });
  const result = await search(client, config.logsIndex, { size, query: { bool: { filter } }, sort: [{ '@timestamp': { order: 'desc' } }] });
  const seen = new Set<string>();
  const out: EventRec[] = [];
  for (const h of result.hits?.hits ?? []) {
    const e = eventOf(h._source);
    if (!e || seen.has(e.key)) continue;
    seen.add(e.key);
    // Deleted (expired) events are reported once more on deletion: still history, keep them.
    out.push(e);
  }
  return out.sort((a, b) => Date.parse(b.last) - Date.parse(a.last));
}

const EVENT_COLUMNS: Column[] = [
  { id: 'cluster', label: 'Cluster', width: 120 },
  { id: 'namespace', label: 'Namespace', width: 140 },
  { id: 'last', label: 'Last seen', width: 90 },
  { id: 'type', label: 'Type', width: 80 },
  { id: 'reason', label: 'Reason', width: 140 },
  { id: 'object', label: 'Object', width: 260 },
  { id: 'message', label: 'Message', width: 480 },
  { id: 'count', label: 'Count', width: 70, numeric: true },
];

export function eventRow(e: EventRec): Row {
  const tone: Tone = e.type === 'Warning' ? 'warning' : 'neutral';
  const ref = { cluster: e.cluster, resource: e.object.resource ?? '', namespace: e.object.namespace, name: e.object.name };
  return {
    key: e.key,
    ref,
    uid: e.key,
    created: e.first,
    tone,
    cells: {
      cluster: { text: e.cluster },
      namespace: { text: e.namespace || '—' },
      last: { text: age(e.last), sort: Date.parse(e.last) || 0 },
      type: { text: e.type, tone: e.type === 'Warning' ? 'warning' : undefined },
      reason: { text: e.reason },
      object: { text: `${e.object.kind}/${e.object.name}` },
      message: { text: e.message },
      count: { text: String(e.count), sort: e.count },
    },
    labels: {},
  };
}

async function eventTable(client: OpenSearchClient, config: FleetConfig, scope: Scope, minutes: number, problems: boolean): Promise<Table> {
  const all = await events(client, config, scope, minutes);
  const rows = all.map(eventRow);
  const tones: Record<Tone, number> = { healthy: 0, warning: 0, critical: 0, neutral: 0 };
  rows.forEach((r) => tones[r.tone]++);
  return { resource: 'events', columns: EVENT_COLUMNS, rows: problems ? rows.filter((r) => r.tone === 'warning') : rows, stale: [], tones };
}

// ── Clusters ───────────────────────────────────────────────────────────────────────────────

export interface ClusterRec {
  name: string;
  group: 'hub' | 'member';
  environment: string;
  // When its collector last reported anything.
  lastSeen: number;
  reporting: boolean;
  kubernetes: string;
  nodes: number;
  nodesReady: number;
  pods: number;
  podsProblem: number;
  cpuUsed: number;
  cpuAllocatable: number;
  memUsed: number;
  memAllocatable: number;
  warningsLastHour: number;
  ocm?: { available: string; joined: string };
}

export async function clusters(client: OpenSearchClient, config: FleetConfig): Promise<ClusterRec[]> {
  const [seen, nodes, pods, use, mcs, warnings] = await Promise.all([
    search(client, config.logsIndex, {
      size: 0,
      query: { range: { '@timestamp': { gte: 'now-24h' } } },
      aggs: { c: { terms: { field: CLUSTER, size: 500 }, aggs: { last: { max: { field: '@timestamp' } }, env: { terms: { field: res('deployment.environment.name'), size: 1 } } } } },
    }),
    table(client, config, 'nodes', {}),
    table(client, config, 'pods', {}),
    usage(client, config, 'nodes', {}),
    currentObjects(client, config.logsIndex, 'managedclusters', { clusters: [config.hubCluster] }),
    search(client, config.logsIndex, {
      size: 0,
      query: { bool: { filter: [{ term: { [RESOURCE]: 'events' } }, { term: { [ev('type')]: 'Warning' } }, { range: { '@timestamp': { gte: 'now-1h' } } }] } },
      aggs: { c: { terms: { field: CLUSTER, size: 500 } } },
    }),
  ]);
  const warn = new Map<string, number>((warnings.aggregations?.c?.buckets ?? []).map((b: any) => [b.key, b.doc_count]));
  const nodeObjs = await currentObjects(client, config.logsIndex, 'nodes', {});
  return (seen.aggregations?.c?.buckets ?? [])
    .map((b: any): ClusterRec => {
      const name = b.key as string;
      const ns = nodes.rows.filter((r) => r.ref.cluster === name);
      const ps = pods.rows.filter((r) => r.ref.cluster === name);
      const nos = nodeObjs.filter((o) => o.cluster === name);
      const mc = mcs.find((m) => m.obj.metadata.name === name)?.obj;
      const cond = (t: string) => (mc?.status?.conditions ?? []).find((c: any) => c.type === t)?.status ?? 'Unknown';
      return {
        name,
        group: name === config.hubCluster ? 'hub' : 'member',
        environment: b.env.buckets[0]?.key ?? '',
        lastSeen: b.last.value,
        reporting: Date.now() - b.last.value < 5 * 60_000,
        kubernetes: nos[0]?.obj.status?.nodeInfo?.kubeletVersion ?? '',
        nodes: ns.length,
        nodesReady: ns.filter((r) => r.tone !== 'critical').length,
        pods: ps.length,
        podsProblem: ps.filter((r) => r.tone === 'critical' || r.tone === 'warning').length,
        cpuUsed: nos.reduce((s, o) => s + (use.cpu.get(`${name}/${o.obj.metadata.name}`) ?? 0), 0),
        cpuAllocatable: nos.reduce((s, o) => s + (parseQuantity(o.obj.status?.allocatable?.cpu) ?? 0), 0),
        memUsed: nos.reduce((s, o) => s + (use.memory.get(`${name}/${o.obj.metadata.name}`) ?? 0), 0),
        memAllocatable: nos.reduce((s, o) => s + (parseQuantity(o.obj.status?.allocatable?.memory) ?? 0), 0),
        warningsLastHour: warn.get(name) ?? 0,
        ocm: mc ? { available: cond('ManagedClusterConditionAvailable'), joined: cond('ManagedClusterJoined') } : undefined,
      };
    })
    .sort((a: ClusterRec, b: ClusterRec) => (a.group === b.group ? a.name.localeCompare(b.name) : a.group === 'hub' ? -1 : 1));
}
