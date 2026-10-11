// Everything on the map, from OpenSearch: clusters and their nodes (k8sobjects + kubeletstats), the hub
// and its members (ManagedClusters), policy flags (Gatekeeper constraint status, Kyverno reports),
// telemetry links (each collector's own exporter counters), lifecycle (version skew across the fleet)
// and changes (diffs between the collector's pulls of an object, plus Kubernetes events).
import type { OpenSearchClient } from '../../../src/core/server';
import type { AtlasCluster, AtlasNode, Attention, Change, FleetResponse, Tone } from '../common';
import { changes as diffChanges } from '../common/diff';
import type { AtlasConfig } from '.';
import { CLUSTER, NAMESPACE, Obj, RESOURCE, currentObjects, latestMetric, parse, reportedKinds, search } from './store';

const res = (a: string) => `resource.${a}.keyword`;

// ── Small helpers ──────────────────────────────────────────────────────────────────────────

export function parseQuantity(q: unknown): number | undefined {
  if (typeof q === 'number') return q;
  if (typeof q !== 'string') return undefined;
  const m = q.trim().match(/^([0-9.]+)([a-zA-Z]*)$/);
  if (!m) return undefined;
  const f: Record<string, number> = { '': 1, m: 1e-3, k: 1e3, M: 1e6, G: 1e9, Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4 };
  return f[m[2]] === undefined ? undefined : parseFloat(m[1]) * f[m[2]];
}

// "v1.35.0" → [1, 35, 0]
const semver = (v: string) => (v.match(/(\d+)\.(\d+)\.(\d+)/) ?? []).slice(1).map(Number);
export function compareVersions(a: string, b: string) {
  const x = semver(a);
  const y = semver(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

const cond = (o: any, t: string) => (o?.status?.conditions ?? []).find((c: any) => c.type === t);

// Node pool: AKS / EKS / GKE pool labels, else control-plane vs workers.
function poolOf(n: any): string {
  const l = n.metadata?.labels ?? {};
  return (
    l['kubernetes.azure.com/agentpool'] ??
    l.agentpool ??
    l['eks.amazonaws.com/nodegroup'] ??
    l['cloud.google.com/gke-nodepool'] ??
    l['node.kubernetes.io/pool'] ??
    ('node-role.kubernetes.io/control-plane' in l ? 'control-plane' : 'workers')
  );
}

function nodeOf(o: Obj, cpu?: number, memory?: number): AtlasNode {
  const n = o.obj;
  const l = n.metadata?.labels ?? {};
  const ready = cond(n, 'Ready');
  const bad = (n.status?.conditions ?? [])
    .filter((c: any) => (c.type === 'Ready' ? c.status !== 'True' : c.status !== 'False'))
    .map((c: any) => `${c.type}=${c.status}`);
  const allocCpu = parseQuantity(n.status?.allocatable?.cpu);
  const allocMem = parseQuantity(n.status?.allocatable?.memory);
  return {
    name: n.metadata.name,
    pool: poolOf(n),
    ready: (ready?.status ?? 'Unknown') as AtlasNode['ready'],
    controlPlane: 'node-role.kubernetes.io/control-plane' in l,
    cordoned: !!n.spec?.unschedulable,
    cpu: cpu !== undefined && allocCpu ? cpu / allocCpu : undefined,
    memory: memory !== undefined && allocMem ? memory / allocMem : undefined,
    kubelet: n.status?.nodeInfo?.kubeletVersion ?? '',
    instanceType: l['node.kubernetes.io/instance-type'] ?? l['beta.kubernetes.io/instance-type'],
    zone: l['topology.kubernetes.io/zone'],
    badConditions: bad,
    readySince: ready?.lastTransitionTime,
  };
}

// Counter increase per series over a window: last − first (a reset counts from zero), summed per key.
async function increase(client: OpenSearchClient, index: string, metrics: string[], minutes: number, filter: object[] = []) {
  const result = await search(client, index, {
    size: 0,
    query: { bool: { filter: [{ terms: { 'name.keyword': metrics } }, { range: { '@timestamp': { gte: `now-${minutes}m` } } }, ...filter] } },
    aggs: {
      s: {
        multi_terms: { terms: [{ field: CLUSTER }, { field: res('service.name') }, { field: res('service.instance.id') }, { field: 'name.keyword' }, { field: 'attributes.exporter.keyword', missing: '-' }, { field: 'attributes.receiver.keyword', missing: '-' }], size: 5000 },
        aggs: {
          first: { top_hits: { size: 1, sort: [{ '@timestamp': { order: 'asc' } }], _source: ['value@int', 'value@double', '@timestamp'] } },
          last: { top_hits: { size: 1, sort: [{ '@timestamp': { order: 'desc' } }], _source: ['value@int', 'value@double', '@timestamp'] } },
        },
      },
    },
  });
  return (result.aggregations?.s?.buckets ?? []).map((b: any) => {
    const f = b.first.hits.hits[0]?._source ?? {};
    const l = b.last.hits.hits[0]?._source ?? {};
    const fv = f['value@int'] ?? f['value@double'] ?? 0;
    const lv = l['value@int'] ?? l['value@double'] ?? 0;
    const secs = (Date.parse(l['@timestamp']) - Date.parse(f['@timestamp'])) / 1000;
    return { cluster: b.key[0] as string, service: b.key[1] as string, name: b.key[3] as string, increase: lv >= fv ? lv - fv : lv, seconds: secs };
  });
}

// ── Policy ─────────────────────────────────────────────────────────────────────────────────

export interface PolicyRow {
  cluster: string;
  engine: 'gatekeeper' | 'kyverno';
  policy: string;
  kind: string;
  violations: number;
  enforcement: string;
  lastAudit?: string;
  samples: Array<{ kind: string; namespace?: string; name: string; message: string }>;
}

export async function policies(client: OpenSearchClient, config: AtlasConfig, clusters?: string[]): Promise<PolicyRow[]> {
  const index = config.logsIndex;
  const kinds = (await reportedKinds(client, index)).filter((k: any) => k.apiVersion.startsWith('constraints.gatekeeper.sh/'));
  const [constraints, reports, creports] = await Promise.all([
    Promise.all(kinds.map((k: any) => currentObjects(client, index, k.resource, { clusters }))).then((x) => x.flat()),
    currentObjects(client, index, 'policyreports', { clusters }),
    currentObjects(client, index, 'clusterpolicyreports', { clusters }),
  ]);
  const out: PolicyRow[] = constraints.map((c) => ({
    cluster: c.cluster,
    engine: 'gatekeeper',
    policy: c.obj.metadata.name,
    kind: c.obj.kind,
    violations: c.obj.status?.totalViolations ?? 0,
    enforcement: c.obj.spec?.enforcementAction ?? 'deny',
    lastAudit: c.obj.status?.auditTimestamp,
    samples: (c.obj.status?.violations ?? []).slice(0, 20).map((v: any) => ({ kind: v.kind, namespace: v.namespace, name: v.name, message: v.message })),
  }));
  // Kyverno: one row per (cluster, policy), from the reports' failing results.
  const ky = new Map<string, PolicyRow>();
  for (const r of [...reports, ...creports]) {
    for (const x of r.obj.results ?? []) {
      if (x.result !== 'fail' && x.result !== 'error') continue;
      const key = `${r.cluster}/${x.policy}`;
      const row: PolicyRow = ky.get(key) ?? { cluster: r.cluster, engine: 'kyverno', policy: x.policy, kind: 'ValidatingPolicy', violations: 0, enforcement: 'audit', samples: [] };
      row.violations++;
      const s = r.obj.scope ?? x.resources?.[0];
      if (s && row.samples.length < 20) row.samples.push({ kind: s.kind, namespace: s.namespace, name: s.name, message: x.message ?? '' });
      ky.set(key, row);
    }
  }
  return [...out, ...ky.values()].sort((a, b) => b.violations - a.violations);
}

// ── Fleet ──────────────────────────────────────────────────────────────────────────────────

export async function fleet(client: OpenSearchClient, config: AtlasConfig, withChanges = false): Promise<FleetResponse> {
  const index = config.logsIndex;
  const nodeKeys = [res('k8s.cluster.name'), res('k8s.node.name')];
  const [seen, nodeObjs, cpu, mem, mcs, pols, sent, gateway, queue] = await Promise.all([
    search(client, index, {
      size: 0,
      query: { range: { '@timestamp': { gte: 'now-24h' } } },
      aggs: { c: { terms: { field: CLUSTER, size: 500 }, aggs: { last: { max: { field: '@timestamp' } }, env: { terms: { field: res('deployment.environment.name'), size: 1 } } } } },
    }),
    currentObjects(client, index, 'nodes'),
    latestMetric(client, config.metricsIndex, 'k8s.node.cpu.usage', nodeKeys),
    latestMetric(client, config.metricsIndex, 'k8s.node.memory.working_set', nodeKeys),
    currentObjects(client, index, 'managedclusters', { clusters: [config.hubCluster] }),
    policies(client, config),
    // Records each cluster's collectors sent on (to the hub gateway, or for the hub, to OpenSearch).
    increase(client, config.metricsIndex, ['otelcol_exporter_sent_log_records', 'otelcol_exporter_sent_metric_points', 'otelcol_exporter_sent_spans'], 5, [{ terms: { [res('service.name')]: ['otel-cluster', 'otel-agent'] } }]),
    // What the gateway dropped: refused or failed by its receivers, failed by its exporters.
    increase(client, config.metricsIndex, ['otelcol_receiver_refused_log_records', 'otelcol_receiver_refused_metric_points', 'otelcol_receiver_failed_log_records', 'otelcol_receiver_failed_metric_points', 'otelcol_exporter_send_failed_log_records', 'otelcol_exporter_send_failed_metric_points'], 5),
    Promise.all([
      latestMetric(client, config.metricsIndex, 'otelcol_exporter_queue_size', [res('service.instance.id'), 'attributes.exporter.keyword'], [{ term: { [res('service.name')]: 'otel-gateway' } }]),
      latestMetric(client, config.metricsIndex, 'otelcol_exporter_queue_capacity', [res('service.instance.id'), 'attributes.exporter.keyword'], [{ term: { [res('service.name')]: 'otel-gateway' } }]),
    ]),
  ]);
  const cpuBy = new Map<string, number>(cpu.map((r: any) => [r.key.join('/'), r.value]));
  const memBy = new Map<string, number>(mem.map((r: any) => [r.key.join('/'), r.value]));
  const newest = nodeObjs.map((n) => n.obj.status?.nodeInfo?.kubeletVersion ?? '').filter(Boolean).sort(compareVersions).pop() ?? '';

  const clusters: AtlasCluster[] = (seen.aggregations?.c?.buckets ?? []).map((b: any): AtlasCluster => {
    const name = b.key as string;
    const nodes = nodeObjs
      .filter((n) => n.cluster === name)
      .map((n) => nodeOf(n, cpuBy.get(`${name}/${n.obj.metadata.name}`), memBy.get(`${name}/${n.obj.metadata.name}`)))
      .sort((a, b) => a.pool.localeCompare(b.pool) || a.name.localeCompare(b.name));
    const pools = Array.from(new Set(nodes.map((n) => n.pool))).map((p) => {
      const ns = nodes.filter((n) => n.pool === p);
      return { name: p, nodes: ns.length, ready: ns.filter((n) => n.ready === 'True').length, instanceType: ns[0]?.instanceType };
    });
    const versions = Array.from(new Set(nodes.map((n) => n.kubelet).filter(Boolean))).sort(compareVersions);
    const kubernetes = versions[0] ?? '';
    const mc = mcs.find((m) => m.obj.metadata.name === name)?.obj;
    const myPols = pols.filter((p) => p.cluster === name);
    const gk = myPols.filter((p) => p.engine === 'gatekeeper');
    const mySent = sent.filter((s: any) => s.cluster === name);
    const perSec = (names: string[]) => mySent.filter((s: any) => names.includes(s.name)).reduce((t: number, s: any) => t + (s.seconds > 0 ? s.increase / s.seconds : 0), 0);
    const logs = perSec(['otelcol_exporter_sent_log_records']);
    const metrics = perSec(['otelcol_exporter_sent_metric_points']);
    const anyNode = nodeObjs.find((n) => n.cluster === name)?.obj;
    return {
      name,
      role: name === config.hubCluster ? 'hub' : 'member',
      environment: b.env.buckets[0]?.key ?? '',
      region: anyNode?.metadata?.labels?.['topology.kubernetes.io/region'],
      kubernetes,
      lastSeen: b.last.value,
      reporting: Date.now() - b.last.value < 5 * 60_000,
      nodes,
      pools,
      ocm: mc
        ? {
            accepted: !!mc.spec?.hubAcceptsClient,
            joined: cond(mc, 'ManagedClusterJoined')?.status ?? 'Unknown',
            available: cond(mc, 'ManagedClusterConditionAvailable')?.status ?? 'Unknown',
          }
        : undefined,
      policy: {
        gatekeeper: gk.reduce((t, p) => t + p.violations, 0),
        kyverno: myPols.filter((p) => p.engine === 'kyverno').reduce((t, p) => t + p.violations, 0),
        dryrunOnly: gk.length > 0 && gk.every((p) => p.enforcement === 'dryrun' || p.enforcement === 'warn'),
      },
      telemetry: { recordsPerSec: logs + metrics, logsPerSec: logs, metricsPerSec: metrics },
      lifecycle: { behind: !!kubernetes && !!newest && compareVersions(kubernetes, newest) < 0, newest, skew: versions.length > 1 ? versions : [] },
    };
  });
  clusters.sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === 'hub' ? -1 : 1));

  if (withChanges) {
    const ch = await changes(client, config, { minutes: 30 });
    for (const c of clusters) c.changes = ch.filter((x) => x.cluster === c.name).length;
  }

  // Needs attention: what is wrong, most serious first.
  const attention: Attention[] = [];
  for (const c of clusters) {
    if (!c.reporting) attention.push({ cluster: c.name, kind: 'telemetry', tone: 'critical', title: 'not reporting', detail: `No data from its collectors since ${new Date(c.lastSeen).toISOString().slice(11, 16)} UTC` });
    for (const n of c.nodes.filter((n) => n.ready !== 'True'))
      attention.push({ cluster: c.name, kind: 'node', tone: 'critical', node: n.name, title: 'node not ready', detail: `${n.pool} pool, ${n.name} · Ready=${n.ready}`, since: n.readySince });
    for (const n of c.nodes.filter((n) => n.ready === 'True' && n.badConditions.length))
      attention.push({ cluster: c.name, kind: 'node', tone: 'warning', node: n.name, title: 'node under pressure', detail: `${n.name} · ${n.badConditions.join(', ')}` });
    if (c.ocm && c.ocm.available !== 'True') attention.push({ cluster: c.name, kind: 'ocm', tone: 'critical', title: 'managed cluster not available', detail: `Joined=${c.ocm.joined} · Available=${c.ocm.available}` });
    const v = c.policy.gatekeeper + c.policy.kyverno;
    if (v) {
      const top = pols.filter((p) => p.cluster === c.name && p.violations).slice(0, 2).map((p) => p.policy).join(', ');
      attention.push({ cluster: c.name, kind: 'policy', tone: 'warning', title: `${v} policy violations`, detail: `${c.policy.gatekeeper ? `Gatekeeper audit${c.policy.dryrunOnly ? ' (dryrun)' : ''}` : 'Kyverno reports'} · ${top}` });
    }
    if (c.lifecycle.behind) attention.push({ cluster: c.name, kind: 'lifecycle', tone: 'neutral', title: 'behind the fleet', detail: `${c.kubernetes} → ${c.lifecycle.newest} (newest in the fleet)` });
    if (c.lifecycle.skew.length) attention.push({ cluster: c.name, kind: 'lifecycle', tone: 'neutral', title: 'version skew', detail: `nodes run ${c.lifecycle.skew.join(', ')}` });
  }
  const order: Record<Tone, number> = { critical: 0, warning: 1, neutral: 2, healthy: 3 };
  attention.sort((a, b) => order[a.tone] - order[b.tone]);

  const [qs, qc] = queue;
  const exportPerSec = sent.reduce((t: number, s: any) => t + (s.seconds > 0 ? s.increase / s.seconds : 0), 0);
  return {
    hub: config.hubCluster,
    generatedAt: Date.now(),
    clusters,
    attention,
    pipeline: {
      recordsPerSec: exportPerSec,
      dropped: gateway.reduce((t: number, s: any) => t + s.increase, 0),
      queue: qs.reduce((t: number, r: any) => t + (r.value ?? 0), 0),
      queueCapacity: qc.reduce((t: number, r: any) => t + (r.value ?? 0), 0),
      exporterSentPerSec: exportPerSec,
    },
  };
}

// ── Changes ────────────────────────────────────────────────────────────────────────────────

const CHANGE_KINDS = ['deployments', 'daemonsets', 'statefulsets', 'nodes', 'helmreleases', 'managedclusters', 'manifestworks', 'services', 'namespaces'];
const KIND_NAME: Record<string, string> = {
  deployments: 'Deployment',
  daemonsets: 'DaemonSet',
  statefulsets: 'StatefulSet',
  nodes: 'Node',
  helmreleases: 'HelmRelease',
  managedclusters: 'ManagedCluster',
  manifestworks: 'ManifestWork',
  services: 'Service',
  namespaces: 'Namespace',
};

// Status fields worth telling about (everything else under status changes all the time).
const STATUS_KEPT = /^status\.conditions\[(Ready|Available|ManagedClusterConditionAvailable|Applied|Stalled)\]\.status$/;

function titleOf(kind: string, fields: Array<{ path: string; before?: string; after?: string }>): { title: string; tone: Tone } {
  const f = (re: RegExp) => fields.find((x) => re.test(x.path));
  const ready = f(STATUS_KEPT);
  if (ready) {
    const what = ready.path.match(/\[(\w+)\]/)?.[1] ?? 'Ready';
    return { title: `${kind === 'Node' && what === 'Ready' ? 'Node ' : ''}${what === 'ManagedClusterConditionAvailable' ? 'Available' : what} ${ready.before} → ${ready.after}`, tone: ready.after === 'True' ? 'healthy' : 'critical' };
  }
  const unsched = f(/^spec\.unschedulable$/);
  if (unsched) return { title: unsched.after === 'true' ? 'Node cordoned' : 'Node uncordoned', tone: unsched.after === 'true' ? 'warning' : 'healthy' };
  const replicas = f(/^spec\.replicas$/);
  if (replicas) return { title: `Scaled ${replicas.before ?? 0} → ${replicas.after ?? 0}`, tone: 'neutral' };
  const image = f(/\.image$/);
  if (image) return { title: `Image → ${String(image.after ?? '').split('/').pop()}`, tone: 'neutral' };
  const suspend = f(/^spec\.suspend$/);
  if (suspend) return { title: suspend.after === 'true' ? 'Suspended' : 'Resumed', tone: suspend.after === 'true' ? 'warning' : 'neutral' };
  const version = f(/^spec\.chart\.spec\.version$/);
  if (version) return { title: `Chart ${version.before} → ${version.after}`, tone: 'neutral' };
  const taint = f(/^spec\.taints/);
  if (taint) return { title: 'Taints changed', tone: 'warning' };
  const label = f(/^metadata\.labels\./);
  if (label && fields.length <= 2) return { title: `${label.before === undefined ? 'Label added' : label.after === undefined ? 'Label removed' : 'Label changed'}: ${label.path.replace('metadata.labels.', '')}`, tone: 'neutral' };
  return { title: `${fields.length} field${fields.length === 1 ? '' : 's'} changed`, tone: 'neutral' };
}

export interface ChangeScope {
  minutes: number;
  clusters?: string[];
}

// What changed in the window: per object, the differences between consecutive pulls (spec and
// metadata; status only for the conditions above), objects created and deleted; plus events.
export async function changes(client: OpenSearchClient, config: AtlasConfig, scope: ChangeScope): Promise<Change[]> {
  const index = config.logsIndex;
  const minutes = Math.min(24 * 60, Math.max(5, scope.minutes));
  const since = Date.now() - minutes * 60_000;
  const filter: object[] = [{ terms: { [RESOURCE]: CHANGE_KINDS } }, { range: { '@timestamp': { gte: `now-${minutes + 2}m` } } }];
  if (scope.clusters?.length) filter.push({ terms: { [CLUSTER]: scope.clusters } });
  const [docs, evs] = await Promise.all([
    search(client, index, { size: 10000, query: { bool: { filter } }, sort: [{ '@timestamp': { order: 'asc' } }], _source: ['body', '@timestamp', 'resource.k8s.cluster.name', 'attributes.k8s.resource.name'] }),
    events(client, config, scope.clusters, minutes),
  ]);
  const byObj = new Map<string, Obj[]>();
  const newestPull = new Map<string, number>();
  for (const h of docs.hits?.hits ?? []) {
    const d = parse(h._source);
    if (!d) continue;
    const k = `${d.cluster}|${d.resource}|${d.obj.metadata.namespace ?? ''}|${d.obj.metadata.name}`;
    if (!byObj.has(k)) byObj.set(k, []);
    byObj.get(k)!.push(d);
    const pk = `${d.cluster}|${d.resource}`;
    newestPull.set(pk, Math.max(newestPull.get(pk) ?? 0, d.seen));
  }
  const out: Change[] = [];
  for (const [k, copies] of byObj) {
    const [cluster, resource, namespace, name] = k.split('|');
    const kind = KIND_NAME[resource] ?? resource;
    const base = { cluster, kind, namespace, name, type: 'change' as const };
    const created = Date.parse(copies[0].obj.metadata.creationTimestamp ?? '');
    if (created >= since) out.push({ ...base, time: copies[0].obj.metadata.creationTimestamp, tone: 'neutral', title: `${kind} created`, detail: `${namespace ? `${namespace}/` : ''}${name}` });
    for (let i = 1; i < copies.length; i++) {
      const a = copies[i - 1].obj;
      const b = copies[i].obj;
      if (a.metadata.resourceVersion === b.metadata.resourceVersion || copies[i].seen < since) continue;
      const fields = diffChanges(a, b).filter((c) => !c.path.startsWith('status') || STATUS_KEPT.test(c.path));
      if (!fields.length) continue;
      const t = titleOf(kind, fields);
      out.push({ ...base, time: new Date(copies[i].seen).toISOString(), tone: t.tone, title: t.title, detail: `${kind} ${namespace ? `${namespace}/` : ''}${name}`, fields: fields.slice(0, 20) });
    }
    // Missing from the cluster's newest pull of the kind: deleted.
    const last = copies[copies.length - 1];
    if (last.seen < (newestPull.get(`${cluster}|${resource}`) ?? 0) - 90_000 && last.seen >= since)
      out.push({ ...base, time: new Date(last.seen).toISOString(), tone: 'warning', title: `${kind} deleted`, detail: `${namespace ? `${namespace}/` : ''}${name} (last seen)` });
  }
  out.push(...evs.filter((e) => Date.parse(e.time) >= since));
  return out.sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
}

// Warning events, and every event about a node.
async function events(client: OpenSearchClient, config: AtlasConfig, clusters: string[] | undefined, minutes: number): Promise<Change[]> {
  const filter: object[] = [
    { term: { [RESOURCE]: 'events' } },
    { range: { '@timestamp': { gte: `now-${minutes}m` } } },
    { bool: { should: [{ term: { 'attributes.k8s.event.type.keyword': 'Warning' } }, { term: { 'attributes.k8s.event.object.kind.keyword': 'Node' } }], minimum_should_match: 1 } },
  ];
  if (clusters?.length) filter.push({ terms: { [CLUSTER]: clusters } });
  const result = await search(client, config.logsIndex, { size: 3000, query: { bool: { filter } }, sort: [{ '@timestamp': { order: 'desc' } }] });
  const seen = new Set<string>();
  const out: Change[] = [];
  for (const h of result.hits?.hits ?? []) {
    const d = parse(h._source);
    if (!d) continue;
    const e = d.obj;
    const key = `${d.cluster}/${e.metadata?.uid}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const reg = e.regarding ?? e.involvedObject ?? {};
    const count = e.deprecatedCount ?? e.count ?? 1;
    out.push({
      time: e.deprecatedLastTimestamp ?? e.lastTimestamp ?? e.eventTime ?? h._source['@timestamp'],
      cluster: d.cluster,
      kind: reg.kind ?? '',
      namespace: reg.namespace ?? '',
      name: reg.name ?? '',
      type: 'event',
      tone: e.type === 'Warning' ? 'warning' : 'neutral',
      title: `${e.reason}${count > 1 ? ` ×${count}` : ''}`,
      detail: `${reg.kind}/${reg.name}: ${e.note ?? e.message ?? ''}`.slice(0, 300),
    });
  }
  return out;
}

// ── One cluster ────────────────────────────────────────────────────────────────────────────

export async function cluster(client: OpenSearchClient, config: AtlasConfig, name: string) {
  const [f, pods, pols, ch] = await Promise.all([
    fleet(client, config),
    currentObjects(client, config.logsIndex, 'pods', { clusters: [name] }),
    policies(client, config, [name]),
    changes(client, config, { minutes: 30, clusters: [name] }),
  ]);
  const c = f.clusters.find((x) => x.name === name);
  if (!c) return { found: false as const, name };
  const podsOn = new Map<string, { total: number; running: number; pending: number; failed: number }>();
  for (const p of pods) {
    const n = p.obj.spec?.nodeName ?? '(unscheduled)';
    const cur = podsOn.get(n) ?? { total: 0, running: 0, pending: 0, failed: 0 };
    cur.total++;
    const phase = p.obj.status?.phase;
    if (phase === 'Running') cur.running++;
    else if (phase === 'Pending') cur.pending++;
    else if (phase === 'Failed') cur.failed++;
    podsOn.set(n, cur);
  }
  return {
    found: true as const,
    cluster: c,
    fleetNewest: c.lifecycle.newest,
    hub: f.hub,
    pods: Object.fromEntries(podsOn),
    pendingPods: podsOn.get('(unscheduled)')?.total ?? 0,
    policies: pols,
    changes: ch,
    attention: f.attention.filter((a) => a.cluster === name),
  };
}

// ── Search (clusters, nodes, workloads) ────────────────────────────────────────────────────

export async function searchWorkloads(client: OpenSearchClient, config: AtlasConfig, q: string) {
  const term = q.trim().toLowerCase();
  if (term.length < 2) return [];
  const result = await search(client, config.logsIndex, {
    size: 500,
    query: {
      bool: {
        filter: [
          { terms: { [RESOURCE]: ['deployments', 'daemonsets', 'statefulsets', 'pods', 'nodes'] } },
          { range: { '@timestamp': { gte: 'now-5m' } } },
          { match_phrase_prefix: { body: { query: `name ${term}`, max_expansions: 200 } } },
        ],
      },
    },
    sort: [{ '@timestamp': { order: 'desc' } }],
    _source: ['body', '@timestamp', 'resource.k8s.cluster.name', 'attributes.k8s.resource.name'],
  });
  const seen = new Set<string>();
  const out: Array<{ cluster: string; kind: string; namespace: string; name: string; node?: string }> = [];
  for (const h of result.hits?.hits ?? []) {
    const d = parse(h._source);
    if (!d || !String(d.obj.metadata.name).toLowerCase().includes(term)) continue;
    const k = `${d.cluster}/${d.resource}/${d.obj.metadata.namespace}/${d.obj.metadata.name}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ cluster: d.cluster, kind: d.obj.kind, namespace: d.obj.metadata.namespace ?? '', name: d.obj.metadata.name, node: d.resource === 'nodes' ? d.obj.metadata.name : d.obj.spec?.nodeName });
  }
  return out.slice(0, 40);
}

export { NAMESPACE };
