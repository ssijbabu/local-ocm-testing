// Fleet-wide views: usage charts, the metrics explorer, Helm (Flux) releases, OCM, Attention, and the
// command palette's object search.
import type { OpenSearchClient } from '../../../src/core/server';
import { KIND_BY_RESOURCE, ObjectRef, Row, Tone, refKey } from '../common';
import type { FleetConfig } from '.';
import { FLUX_RESOURCES } from '../common/flux';
import { OCM_NAMESPACES } from '../common/ocm';
import { OTEL_NAMESPACES } from '../common/otel';
import { KIND_BY_KIND, events, refOf, table } from './objects';
import { fluxStatus, parseQuantity } from './render';
import { CLUSTER, Obj, RESOURCE, currentObject, currentObjects, parse, reportedKinds, search } from './store';

const res = (a: string) => `resource.${a}.keyword`;

// ── Usage ──────────────────────────────────────────────────────────────────────────────────

export interface Series {
  name: string;
  points: Array<[number, number]>;
}

const intervalFor = (minutes: number) => Math.max(30, Math.round((minutes * 60) / 120 / 30) * 30);

// One metric over time: per bucket, the average of each series (group), summed over the series.
async function seriesOf(client: OpenSearchClient, config: FleetConfig, metric: string, filter: object[], group: string, minutes: number, splitBy?: string): Promise<Series[]> {
  const interval = intervalFor(minutes);
  const perBucket = {
    t: {
      date_histogram: { field: '@timestamp', fixed_interval: `${interval}s`, min_doc_count: 0, extended_bounds: { min: `now-${minutes}m`, max: 'now' } },
      aggs: { g: { terms: { field: group, size: 1000 }, aggs: { v: { avg: { field: 'value@double' } }, vi: { avg: { field: 'value@int' } } } }, sum: { sum_bucket: { buckets_path: 'g>v' } }, sumi: { sum_bucket: { buckets_path: 'g>vi' } } },
    },
  };
  const result = await search(client, config.metricsIndex, {
    size: 0,
    query: { bool: { filter: [{ term: { 'name.keyword': metric } }, { range: { '@timestamp': { gte: `now-${minutes}m` } } }, ...filter] } },
    aggs: splitBy ? { s: { terms: { field: splitBy, size: 20 }, aggs: perBucket } } : perBucket,
  });
  const toPoints = (buckets: any[]): Array<[number, number]> =>
    buckets.filter((b) => b.g.buckets.length > 0).map((b) => [b.key, (b.sum.value || 0) + (b.sumi.value || 0)]);
  if (splitBy) return (result.aggregations?.s?.buckets ?? []).map((s: any) => ({ name: String(s.key), points: toPoints(s.t.buckets) }));
  return [{ name: metric, points: toPoints(result.aggregations?.t?.buckets ?? []) }];
}

const WORKLOAD: Record<string, string> = {
  deployments: 'k8s.deployment.name',
  statefulsets: 'k8s.statefulset.name',
  daemonsets: 'k8s.daemonset.name',
  replicasets: 'k8s.replicaset.name',
  jobs: 'k8s.job.name',
};

function requests(spec: any, what: 'requests' | 'limits', name: 'cpu' | 'memory') {
  let total: number | undefined;
  for (const c of spec?.containers ?? []) {
    const q = parseQuantity(c.resources?.[what]?.[name]);
    if (q !== undefined) total = (total ?? 0) + q;
  }
  return total;
}

// CPU and memory of a pod (per container), a workload (sum of its pods) or a node, with what it
// requests and is limited to.
export async function usage(client: OpenSearchClient, config: FleetConfig, ref: ObjectRef, minutes: number) {
  const o = await currentObject(client, config.logsIndex, ref);
  const cluster = { term: { [res('k8s.cluster.name')]: ref.cluster } };
  if (ref.resource === 'pods') {
    const f = [cluster, { term: { [res('k8s.pod.uid')]: o?.obj.metadata.uid ?? '' } }];
    const [cpu, mem, net] = await Promise.all([
      seriesOf(client, config, 'container.cpu.usage', f, res('k8s.container.name'), minutes, res('k8s.container.name')),
      seriesOf(client, config, 'container.memory.working_set', f, res('k8s.container.name'), minutes, res('k8s.container.name')),
      seriesOf(client, config, 'k8s.pod.network.io', f, 'attributes.direction.keyword', minutes, 'attributes.direction.keyword'),
    ]);
    return {
      kind: 'pod',
      cpu,
      memory: mem,
      network: net,
      cpuRequest: requests(o?.obj.spec, 'requests', 'cpu'),
      cpuLimit: requests(o?.obj.spec, 'limits', 'cpu'),
      memRequest: requests(o?.obj.spec, 'requests', 'memory'),
      memLimit: requests(o?.obj.spec, 'limits', 'memory'),
    };
  }
  if (ref.resource === 'nodes') {
    const f = [cluster, { term: { [res('k8s.node.name')]: ref.name } }];
    const [cpu, mem, fs, byNs] = await Promise.all([
      seriesOf(client, config, 'k8s.node.cpu.usage', f, res('k8s.node.name'), minutes),
      seriesOf(client, config, 'k8s.node.memory.working_set', f, res('k8s.node.name'), minutes),
      seriesOf(client, config, 'k8s.node.filesystem.usage', f, res('k8s.node.name'), minutes),
      seriesOf(client, config, 'k8s.pod.cpu.usage', f, res('k8s.pod.uid'), minutes, res('k8s.namespace.name')),
    ]);
    return {
      kind: 'node',
      cpu,
      memory: mem,
      filesystem: fs,
      cpuByNamespace: byNs,
      cpuAllocatable: parseQuantity(o?.obj.status?.allocatable?.cpu),
      memAllocatable: parseQuantity(o?.obj.status?.allocatable?.memory),
    };
  }
  const attr = WORKLOAD[ref.resource];
  if (!attr) return { kind: 'none' };
  const f = [cluster, { term: { [res('k8s.namespace.name')]: ref.namespace } }, { term: { [res(attr)]: ref.name } }];
  const [cpu, mem, cpuPods, memPods] = await Promise.all([
    seriesOf(client, config, 'k8s.pod.cpu.usage', f, res('k8s.pod.uid'), minutes),
    seriesOf(client, config, 'k8s.pod.memory.working_set', f, res('k8s.pod.uid'), minutes),
    seriesOf(client, config, 'k8s.pod.cpu.usage', f, res('k8s.pod.uid'), minutes, res('k8s.pod.name')),
    seriesOf(client, config, 'k8s.pod.memory.working_set', f, res('k8s.pod.uid'), minutes, res('k8s.pod.name')),
  ]);
  const replicas = o?.obj.spec?.replicas ?? 1;
  const tmpl = o?.obj.spec?.template?.spec;
  const per = (v?: number) => (v === undefined ? undefined : v * replicas);
  return {
    kind: 'workload',
    cpu,
    memory: mem,
    cpuByPod: cpuPods,
    memoryByPod: memPods,
    cpuRequest: per(requests(tmpl, 'requests', 'cpu')),
    cpuLimit: per(requests(tmpl, 'limits', 'cpu')),
    memRequest: per(requests(tmpl, 'requests', 'memory')),
    memLimit: per(requests(tmpl, 'limits', 'memory')),
  };
}

// ── Metrics explorer ───────────────────────────────────────────────────────────────────────

export async function metricNames(client: OpenSearchClient, config: FleetConfig) {
  const result = await search(client, config.metricsIndex, {
    size: 0,
    query: { range: { '@timestamp': { gte: 'now-15m' } } },
    aggs: { n: { terms: { field: 'name.keyword', size: 2000 }, aggs: { u: { terms: { field: 'unit.keyword', size: 1 } }, c: { cardinality: { field: res('k8s.cluster.name') } } } } },
  });
  return (result.aggregations?.n?.buckets ?? [])
    .map((b: any) => ({ name: b.key as string, unit: b.u?.buckets?.[0]?.key ?? '', points: b.doc_count, clusters: b.c.value }))
    .sort((a: any, b: any) => a.name.localeCompare(b.name));
}

// The labels a metric's data points have (to group by).
export async function metricLabels(client: OpenSearchClient, config: FleetConfig, metric: string) {
  const result = await search(client, config.metricsIndex, {
    size: 20,
    query: { bool: { filter: [{ term: { 'name.keyword': metric } }, { range: { '@timestamp': { gte: 'now-15m' } } }] } },
    _source: ['resource', 'attributes', 'unit', 'description', 'kind'],
  });
  const labels = new Set<string>();
  let unit = '';
  let description = '';
  for (const h of result.hits?.hits ?? []) {
    const s = h._source;
    unit ||= s.unit ?? '';
    description ||= s.description ?? '';
    for (const [k, v] of Object.entries(s.resource ?? {})) if (typeof v !== 'object') labels.add(`resource.${k}`);
    for (const [k, v] of Object.entries(s.attributes ?? {})) if (typeof v !== 'object') labels.add(`attributes.${k}`);
  }
  return { metric, unit, description, labels: Array.from(labels).sort() };
}

const LABEL = /^(resource|attributes)\.[\w.\-/]+$/;

// Top `top` series of a metric by the label `by`, as averages per interval.
export async function metricSeries(client: OpenSearchClient, config: FleetConfig, metric: string, by: string, minutes: number, clusters: string[], top: number, agg: 'avg' | 'max' | 'sum') {
  if (by && !LABEL.test(by)) throw Object.assign(new Error(`Can't group by ${by}`), { meta: { statusCode: 400 } });
  const interval = intervalFor(minutes);
  const filter: object[] = [{ term: { 'name.keyword': metric } }, { range: { '@timestamp': { gte: `now-${minutes}m` } } }];
  if (clusters.length) filter.push({ terms: { [CLUSTER]: clusters } });
  const valueAggs = { d: { [agg]: { field: 'value@double' } }, i: { [agg]: { field: 'value@int' } } };
  const hist = { date_histogram: { field: '@timestamp', fixed_interval: `${interval}s`, min_doc_count: 1 }, aggs: valueAggs };
  const result = await search(client, config.metricsIndex, {
    size: 0,
    query: { bool: { filter } },
    aggs: by
      ? { s: { terms: { field: `${by}.keyword`, size: top, order: { rank: 'desc' } }, aggs: { rank: { max: { field: 'value@double' } }, ranki: { max: { field: 'value@int' } }, t: hist } } }
      : { t: hist },
  });
  const pts = (b: any): Array<[number, number]> => b.t.buckets.map((x: any) => [x.key, x.d.value ?? x.i.value ?? 0]);
  const series: Series[] = by ? (result.aggregations?.s?.buckets ?? []).map((b: any) => ({ name: String(b.key), points: pts(b) })) : [{ name: metric, points: pts(result.aggregations) }];
  return { metric, by, interval, series };
}

// ── Controllers: pods as one row each, by component id (the pod name without its hash) ───────

// The component a pod is: its name without the controller's suffix (Deployment pods end in
// -<hash>-<5>, DaemonSet pods in -<5>, StatefulSet pods in -<n>), or what `idOf` says.
export async function controllerPods(client: OpenSearchClient, config: FleetConfig, clusters: string[], namespaces: string[], idOf?: (pod: any) => string | undefined) {
  const pods = await currentObjects(client, config.logsIndex, 'pods', { clusters: clusters.length ? clusters : undefined, namespaces });
  return pods
    // Finished one-off jobs aren't controllers.
    .filter((p) => p.obj.status?.phase !== 'Succeeded')
    .map((p) => {
      const cs: any[] = p.obj.status?.containerStatuses ?? [];
      const ready = cs.length > 0 && cs.every((c) => c.ready);
      const owner = p.obj.metadata.ownerReferences?.[0]?.kind;
      const name = p.obj.metadata.name as string;
      const id =
        idOf?.(p.obj) ??
        (owner === 'DaemonSet' ? name.replace(/-[a-z0-9]{5}$/, '') : owner === 'StatefulSet' ? name.replace(/-\d+$/, '') : name.replace(/-[a-z0-9]{8,10}-[a-z0-9]{5}$/, ''));
      return {
        ref: refOf(p),
        cluster: p.cluster,
        name: id,
        controller: id,
        pod: p.obj.metadata.name,
        phase: p.obj.status?.phase ?? 'Unknown',
        ready,
        restarts: cs.reduce((t, c) => t + (c.restartCount ?? 0), 0),
        version: (p.obj.spec?.containers?.[0]?.image ?? '').split(':').pop() ?? '',
        tone: (ready ? 'healthy' : 'critical') as Tone,
      };
    });
}

// ── Helm (Flux HelmReleases) ───────────────────────────────────────────────────────────────

export async function helm(client: OpenSearchClient, config: FleetConfig, clusters: string[]) {
  const [releases, controllers] = await Promise.all([currentObjects(client, config.logsIndex, 'helmreleases', { clusters }), controllerPods(client, config, clusters, ['flux-system'])]);
  const groups = new Map<string, any>();
  for (const r of releases) {
    const o = r.obj;
    const h = o.status?.history?.[0];
    const s = fluxStatus(o);
    const key = `${o.metadata.namespace}/${o.metadata.name}`;
    if (!groups.has(key)) groups.set(key, { key, namespace: o.metadata.namespace, name: o.metadata.name, instances: [] });
    const ready = (o.status?.conditions ?? []).find((c: any) => c.type === 'Ready');
    groups.get(key).instances.push({
      ref: refOf(r),
      cluster: r.cluster,
      chart: h?.chartName ?? o.spec?.chart?.spec?.chart ?? '',
      version: h?.chartVersion ?? '',
      wanted: o.spec?.chart?.spec?.version ?? '',
      appVersion: h?.appVersion ?? '',
      revision: h?.version,
      status: s.text,
      tone: s.tone,
      suspended: !!o.spec?.suspend,
      message: ready?.message ?? '',
      lastAttempted: o.status?.lastAttemptedRevision ?? '',
      lastReconciled: ready?.lastTransitionTime ?? '',
      deployed: h?.lastDeployed ?? h?.firstDeployed ?? '',
      targetNamespace: o.spec?.targetNamespace ?? o.metadata.namespace,
      history: (o.status?.history ?? []).map((x: any) => ({ revision: x.version, chart: `${x.chartName}@${x.chartVersion}`, status: x.status, deployed: x.lastDeployed ?? x.firstDeployed })),
    });
  }
  const out = Array.from(groups.values()).map((g) => {
    const versions = new Set(g.instances.map((i: any) => i.version).filter(Boolean));
    const tone: Tone = g.instances.some((i: any) => i.tone === 'critical') ? 'critical' : g.instances.some((i: any) => i.tone === 'warning') ? 'warning' : 'healthy';
    return { ...g, drift: versions.size > 1, versions: Array.from(versions), tone, instances: g.instances.sort((a: any, b: any) => a.cluster.localeCompare(b.cluster)) };
  });
  return { releases: out.sort((a, b) => a.key.localeCompare(b.key)), controllers };
}

// ── Flux ───────────────────────────────────────────────────────────────────────────────────


export async function flux(client: OpenSearchClient, config: FleetConfig, clusters: string[]) {
  const scope = { clusters: clusters.length ? clusters : undefined };
  const [objs, pods] = await Promise.all([
    Promise.all(FLUX_RESOURCES.map((r) => currentObjects(client, config.logsIndex, r, scope))).then((x) => x.flat()),
    currentObjects(client, config.logsIndex, 'pods', { ...scope, namespaces: ['flux-system'] }),
  ]);
  const items = objs.map((o) => {
    const x = o.obj;
    const s = fluxStatus(x);
    const ready = (x.status?.conditions ?? []).find((c: any) => c.type === 'Ready');
    const h = x.status?.history?.[0];
    const source = x.spec?.chart?.spec?.sourceRef ?? x.spec?.chartRef ?? x.spec?.sourceRef;
    return {
      ref: refOf(o),
      cluster: o.cluster,
      resource: o.resource,
      kind: x.kind,
      namespace: x.metadata.namespace ?? '',
      name: x.metadata.name,
      status: s.text,
      tone: s.tone,
      suspended: !!x.spec?.suspend,
      message: ready?.message ?? '',
      since: ready?.lastTransitionTime ?? '',
      interval: x.spec?.interval ?? '',
      // What it points at or produced: chart@version, URL, artifact revision.
      what:
        o.resource === 'helmreleases'
          ? h
            ? `${h.chartName}@${h.chartVersion}`
            : `${x.spec?.chart?.spec?.chart ?? ''}@${x.spec?.chart?.spec?.version ?? '*'}`
          : o.resource === 'helmcharts'
          ? `${x.spec?.chart}@${x.spec?.version ?? '*'}`
          : x.spec?.url ?? x.spec?.path ?? '',
      revision: x.status?.artifact?.revision ?? x.status?.lastAppliedRevision ?? x.status?.lastAttemptedRevision ?? (h ? `v${h.version}` : ''),
      source: source ? `${source.kind}/${source.namespace ? `${source.namespace}/` : ''}${source.name}` : '',
    };
  });
  // The Flux controllers: their pods in flux-system, per cluster.
  const controllers = pods.map((p) => {
    const st = p.obj.status ?? {};
    const cs: any[] = st.containerStatuses ?? [];
    const ready = cs.length > 0 && cs.every((c) => c.ready);
    const name = (p.obj.metadata.labels?.app ?? p.obj.metadata.name).replace(/-[a-z0-9]{8,10}-[a-z0-9]{5}$/, '');
    return {
      ref: refOf(p),
      cluster: p.cluster,
      name,
      // Which Flux controller it is (Settings → Flux lists them by this id).
      controller: p.obj.metadata.labels?.['app.kubernetes.io/component'] ?? p.obj.metadata.labels?.app ?? name,
      pod: p.obj.metadata.name,
      phase: st.phase ?? 'Unknown',
      ready,
      restarts: cs.reduce((t, c) => t + (c.restartCount ?? 0), 0),
      version: (p.obj.spec?.containers?.[0]?.image ?? '').split(':').pop() ?? '',
      tone: (ready ? 'healthy' : st.phase === 'Running' ? 'warning' : 'critical') as Tone,
    };
  });
  const order: Record<string, number> = { critical: 0, warning: 1, neutral: 2, healthy: 3 };
  items.sort((a, b) => order[a.tone] - order[b.tone] || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name) || a.cluster.localeCompare(b.cluster));
  controllers.sort((a, b) => a.cluster.localeCompare(b.cluster) || a.name.localeCompare(b.name));
  return { items, controllers, kinds: Array.from(new Set(items.map((i) => i.kind))).sort() };
}

// ── Policies (Kyverno and Gatekeeper) ──────────────────────────────────────────────────────

type Engine = 'kyverno' | 'gatekeeper';

const KYVERNO_POLICIES = ['validatingpolicies', 'mutatingpolicies', 'namespacedvalidatingpolicies', 'namespacedmutatingpolicies'];
const GATEKEEPER_OTHER = ['constrainttemplates', 'assign', 'assignmetadata'];
const ENGINE_NAMESPACES: Record<Engine, string[]> = { kyverno: ['kyverno', 'policy-reporter'], gatekeeper: ['gatekeeper-system'] };

// A reference to an object a violation is about, when its kind is one Fleet Console knows.
function objectRef(cluster: string, kind?: string, namespace?: string, name?: string): ObjectRef | undefined {
  const resource = kind ? KIND_BY_KIND.get(kind)?.resource : undefined;
  if (!resource || !name) return undefined;
  return { cluster, resource, namespace: KIND_BY_RESOURCE.get(resource)?.namespaced ? namespace ?? '' : '', name };
}

export async function policyView(client: OpenSearchClient, config: FleetConfig, clusters: string[]) {
  const index = config.logsIndex;
  const scope = { clusters: clusters.length ? clusters : undefined };
  const constraintKinds = (await reportedKinds(client, index)).filter((k: any) => k.apiVersion.startsWith('constraints.gatekeeper.sh/')).map((k: any) => k.resource as string);
  const get = (rs: string[]) => Promise.all(rs.map((r) => currentObjects(client, index, r, scope))).then((x) => x.flat());
  const [kyPolicies, gkOther, constraints, reports, exceptions, kyPods, gkPods] = await Promise.all([
    get(KYVERNO_POLICIES),
    get(GATEKEEPER_OTHER),
    get(constraintKinds),
    get(['policyreports', 'clusterpolicyreports']),
    get(['policyexceptions']),
    currentObjects(client, index, 'pods', { ...scope, namespaces: ENGINE_NAMESPACES.kyverno }),
    currentObjects(client, index, 'pods', { ...scope, namespaces: ENGINE_NAMESPACES.gatekeeper }),
  ]);

  // Violations: Kyverno's failing report results, Gatekeeper's audit results on each constraint.
  const violations: any[] = [];
  const failsByPolicy = new Map<string, number>();
  for (const r of reports) {
    for (const x of r.obj.results ?? []) {
      if (x.result !== 'fail' && x.result !== 'error' && x.result !== 'warn') continue;
      const res = r.obj.scope ?? x.resources?.[0] ?? {};
      const key = `${r.cluster}/${x.policy}`;
      failsByPolicy.set(key, (failsByPolicy.get(key) ?? 0) + 1);
      violations.push({
        engine: 'kyverno' as Engine,
        cluster: r.cluster,
        policy: x.policy,
        rule: x.rule ?? '',
        result: x.result,
        action: x.result === 'warn' ? 'warn' : 'audit',
        kind: res.kind ?? '',
        namespace: res.namespace ?? '',
        name: res.name ?? '',
        object: objectRef(r.cluster, res.kind, res.namespace, res.name),
        message: x.message ?? '',
        severity: x.severity ?? '',
        tone: (x.result === 'error' ? 'critical' : 'warning') as Tone,
      });
    }
  }
  for (const c of constraints) {
    for (const v of c.obj.status?.violations ?? []) {
      violations.push({
        engine: 'gatekeeper' as Engine,
        cluster: c.cluster,
        policy: c.obj.metadata.name,
        rule: c.obj.kind,
        result: 'violation',
        action: v.enforcementAction ?? c.obj.spec?.enforcementAction ?? 'deny',
        kind: v.kind ?? '',
        namespace: v.namespace ?? '',
        name: v.name ?? '',
        object: objectRef(c.cluster, v.kind, v.namespace, v.name),
        message: v.message ?? '',
        severity: '',
        tone: ((v.enforcementAction ?? 'deny') === 'deny' ? 'critical' : 'warning') as Tone,
      });
    }
  }

  // Policies: every Kyverno policy, Gatekeeper constraint, template and mutator.
  const cond = (o: any, t: string) => (o.status?.conditions ?? []).find((c: any) => c.type === t);
  const policies = [
    ...kyPolicies.map((o) => {
      const ready = typeof o.obj.status?.conditionStatus?.ready === 'boolean' ? o.obj.status.conditionStatus.ready : cond(o.obj, 'Ready')?.status !== 'False';
      const mutating = o.obj.kind.includes('Mutating');
      const n = failsByPolicy.get(`${o.cluster}/${o.obj.metadata.name}`) ?? 0;
      return {
        ref: refOf(o),
        engine: 'kyverno' as Engine,
        cluster: o.cluster,
        kind: o.obj.kind,
        namespace: o.obj.metadata.namespace ?? '',
        name: o.obj.metadata.name,
        mode: mutating ? 'Mutate' : (o.obj.spec?.validationActions ?? ['Deny']).join(', '),
        status: ready ? 'Ready' : 'Not ready',
        violations: n,
        description: o.obj.metadata.annotations?.['policies.kyverno.io/description'] ?? o.obj.metadata.annotations?.['policies.kyverno.io/title'] ?? '',
        tone: (!ready ? 'critical' : n ? 'warning' : 'healthy') as Tone,
      };
    }),
    ...constraints.map((o) => {
      const n = o.obj.status?.totalViolations ?? 0;
      const enforced = (o.obj.status?.byPod ?? []).some((p: any) => p.enforced);
      return {
        ref: refOf(o),
        engine: 'gatekeeper' as Engine,
        cluster: o.cluster,
        kind: o.obj.kind,
        namespace: '',
        name: o.obj.metadata.name,
        mode: o.obj.spec?.enforcementAction ?? 'deny',
        status: o.obj.status?.byPod ? (enforced ? 'Enforced' : 'Not enforced') : 'Unknown',
        violations: n,
        description: o.obj.metadata.annotations?.description ?? '',
        lastAudit: o.obj.status?.auditTimestamp,
        tone: (n ? 'warning' : 'healthy') as Tone,
      };
    }),
    ...gkOther.map((o) => {
      const template = o.resource === 'constrainttemplates';
      const created = template ? !!o.obj.status?.created : true;
      return {
        ref: refOf(o),
        engine: 'gatekeeper' as Engine,
        cluster: o.cluster,
        kind: o.obj.kind,
        namespace: '',
        name: o.obj.metadata.name,
        mode: template ? `defines ${o.obj.spec?.crd?.spec?.names?.kind ?? '?'}` : `mutates ${o.obj.spec?.location ?? ''}`,
        status: template ? (created ? 'Created' : 'Not created') : 'Active',
        violations: 0,
        description: o.obj.metadata.annotations?.description ?? '',
        tone: (created ? 'healthy' : 'critical') as Tone,
      };
    }),
  ];

  const exceptionRows = exceptions.map((o) => ({
    ref: refOf(o),
    engine: 'kyverno' as Engine,
    cluster: o.cluster,
    namespace: o.obj.metadata.namespace ?? '',
    name: o.obj.metadata.name,
    policies: (o.obj.spec?.policyRefs ?? o.obj.spec?.exceptions ?? []).map((p: any) => p.name ?? p.policyName).filter(Boolean),
    conditions: (o.obj.spec?.matchConditions ?? []).map((c: any) => c.expression ?? c.name),
    description: o.obj.metadata.annotations?.['policies.kyverno.io/description'] ?? '',
  }));

  const controllers = [...kyPods.map((p) => ({ p, engine: 'kyverno' as Engine })), ...gkPods.map((p) => ({ p, engine: 'gatekeeper' as Engine }))]
    // Finished one-off jobs (Kyverno's migrate-resources) aren't controllers.
    .filter(({ p }) => p.obj.status?.phase !== 'Succeeded')
    .map(({ p, engine }) => {
      const cs: any[] = p.obj.status?.containerStatuses ?? [];
      const ready = cs.length > 0 && cs.every((c) => c.ready);
      return {
        ref: refOf(p),
        engine,
        cluster: p.cluster,
        name: p.obj.metadata.name.replace(/-[a-z0-9]{8,10}-[a-z0-9]{5}$/, ''),
        // Which engine component it is (Settings → Policies lists them by this id): the pod name
        // without its ReplicaSet hash (kyverno-admission-controller, gatekeeper-audit, …).
        controller: p.obj.metadata.name.replace(/-[a-z0-9]{8,10}-[a-z0-9]{5}$/, ''),
        pod: p.obj.metadata.name,
        phase: p.obj.status?.phase ?? 'Unknown',
        ready,
        restarts: cs.reduce((t, c) => t + (c.restartCount ?? 0), 0),
        version: (p.obj.spec?.containers?.[0]?.image ?? '').split(':').pop() ?? '',
        tone: (ready ? 'healthy' : 'critical') as Tone,
      };
    })
    .sort((a, b) => a.engine.localeCompare(b.engine) || a.name.localeCompare(b.name) || a.cluster.localeCompare(b.cluster));

  const order: Record<string, number> = { critical: 0, warning: 1, neutral: 2, healthy: 3 };
  policies.sort((a, b) => order[a.tone] - order[b.tone] || b.violations - a.violations || a.name.localeCompare(b.name));
  violations.sort((a, b) => order[a.tone] - order[b.tone] || a.policy.localeCompare(b.policy) || a.cluster.localeCompare(b.cluster));
  return { policies, violations, exceptions: exceptionRows, controllers, reports: reports.length };
}

// ── OpenTelemetry ──────────────────────────────────────────────────────────────────────────

// Counter increase and gauge value per collector component over a window, from the collectors' own
// metrics (otelcol_*): one row per (cluster, service, instance, metric, receiver / exporter / processor).
async function otelSelfMetrics(client: OpenSearchClient, config: FleetConfig, clusters: string[], minutes: number) {
  const filter: object[] = [{ prefix: { 'name.keyword': 'otelcol_' } }, { range: { '@timestamp': { gte: `now-${minutes}m` } } }];
  if (clusters.length) filter.push({ terms: { [CLUSTER]: clusters } });
  const result = await search(client, config.metricsIndex, {
    size: 0,
    query: { bool: { filter } },
    aggs: {
      s: {
        multi_terms: {
          terms: [
            { field: res('k8s.cluster.name') },
            { field: res('service.name') },
            { field: res('service.instance.id') },
            { field: 'name.keyword' },
            { field: 'attributes.receiver.keyword', missing: '' },
            { field: 'attributes.exporter.keyword', missing: '' },
            { field: 'attributes.processor.keyword', missing: '' },
            { field: 'attributes.data_type.keyword', missing: '' },
          ],
          size: 10000,
        },
        aggs: {
          pod: { terms: { field: res('k8s.pod.name'), size: 1 } },
          version: { terms: { field: res('service.version'), size: 1 } },
          first: { top_hits: { size: 1, sort: [{ '@timestamp': { order: 'asc' } }], _source: ['value@int', 'value@double', '@timestamp'] } },
          last: { top_hits: { size: 1, sort: [{ '@timestamp': { order: 'desc' } }], _source: ['value@int', 'value@double', '@timestamp'] } },
        },
      },
    },
  });
  return (result.aggregations?.s?.buckets ?? []).map((b: any) => {
    const f = b.first.hits.hits[0]?._source ?? {};
    const l = b.last.hits.hits[0]?._source ?? {};
    const fv = f['value@double'] ?? f['value@int'] ?? 0;
    const lv = l['value@double'] ?? l['value@int'] ?? 0;
    const seconds = (Date.parse(l['@timestamp']) - Date.parse(f['@timestamp'])) / 1000;
    const increase = lv >= fv ? lv - fv : lv;
    return {
      cluster: b.key[0] as string,
      service: b.key[1] as string,
      instance: b.key[2] as string,
      metric: b.key[3] as string,
      component: (b.key[4] || b.key[5] || b.key[6]) as string,
      dataType: b.key[7] as string,
      pod: b.pod.buckets[0]?.key as string | undefined,
      version: b.version.buckets[0]?.key as string | undefined,
      last: lv as number,
      lastAt: l['@timestamp'] as string,
      increase,
      rate: seconds > 0 ? increase / seconds : 0,
    };
  });
}

// When each signal last arrived per cluster, and how much in the last 5 minutes.
async function otelSignals(client: OpenSearchClient, config: FleetConfig, clusters: string[]) {
  const scope: object[] = clusters.length ? [{ terms: { [CLUSTER]: clusters } }] : [];
  const byCluster = (index: string, extra: object[] = []) =>
    search(client, index, {
      size: 0,
      query: { bool: { filter: [{ range: { '@timestamp': { gte: 'now-24h' } } }, ...scope, ...extra] } },
      aggs: { c: { terms: { field: CLUSTER, size: 1000 }, aggs: { last: { max: { field: '@timestamp' } }, recent: { filter: { range: { '@timestamp': { gte: 'now-5m' } } } } } } },
    }).then((r) => new Map<string, { last: number; perSec: number }>((r.aggregations?.c?.buckets ?? []).map((b: any) => [b.key, { last: b.last.value, perSec: b.recent.doc_count / 300 }])));
  const [objects, events, logs, metrics] = await Promise.all([
    byCluster(config.logsIndex, [{ exists: { field: RESOURCE } }, { bool: { must_not: [{ term: { [RESOURCE]: 'events' } }] } }]),
    byCluster(config.logsIndex, [{ term: { [RESOURCE]: 'events' } }]),
    byCluster(config.containerLogsIndex),
    byCluster(config.metricsIndex),
  ]);
  const names = Array.from(new Set([...objects.keys(), ...events.keys(), ...logs.keys(), ...metrics.keys()])).sort();
  return names.map((cluster) => ({ cluster, objects: objects.get(cluster), events: events.get(cluster), containerLogs: logs.get(cluster), metrics: metrics.get(cluster) }));
}

export async function otelView(client: OpenSearchClient, config: FleetConfig, clusters: string[]) {
  const [self, pods, signals] = await Promise.all([
    otelSelfMetrics(client, config, clusters, 5),
    // Collector pods are named by their Helm release (app.kubernetes.io/instance: otel-agent, …).
    controllerPods(client, config, clusters, OTEL_NAMESPACES, (p) =>
      p.metadata?.labels?.['app.kubernetes.io/name'] === 'opentelemetry-collector' ? p.metadata.labels['app.kubernetes.io/instance'] : p.metadata?.labels?.['app.kubernetes.io/name']
    ),
    otelSignals(client, config, clusters),
  ]);
  // One row per running collector instance.
  const byInstance = new Map<string, any>();
  for (const m of self) {
    const key = `${m.cluster}|${m.instance}`;
    const c =
      byInstance.get(key) ??
      byInstance
        .set(key, {
          key,
          cluster: m.cluster,
          service: m.service,
          instance: m.instance,
          pod: m.pod,
          version: m.version,
          lastAt: m.lastAt,
          in: 0,
          out: 0,
          refused: 0,
          failed: 0,
          sendFailed: 0,
          queue: 0,
          queueCapacity: 0,
          cpu: 0,
          memory: 0,
          uptime: 0,
          receivers: new Map<string, any>(),
          exporters: new Map<string, any>(),
          processors: new Map<string, any>(),
        })
        .get(key);
    if (m.pod) c.pod = m.pod;
    if (m.version) c.version = m.version;
    if (m.lastAt > c.lastAt) c.lastAt = m.lastAt;
    const comp = (map: Map<string, any>, init: object) => map.get(m.component) ?? map.set(m.component, { name: m.component, ...init }).get(m.component);
    if (/^otelcol_receiver_accepted_/.test(m.metric)) {
      c.in += m.rate;
      comp(c.receivers, { accepted: 0, refused: 0, failed: 0 }).accepted += m.rate;
    } else if (/^otelcol_receiver_refused_/.test(m.metric)) {
      c.refused += m.increase;
      comp(c.receivers, { accepted: 0, refused: 0, failed: 0 }).refused += m.increase;
    } else if (/^otelcol_receiver_failed_/.test(m.metric)) {
      c.failed += m.increase;
      comp(c.receivers, { accepted: 0, refused: 0, failed: 0 }).failed += m.increase;
    } else if (/^otelcol_exporter_sent_/.test(m.metric)) {
      c.out += m.rate;
      comp(c.exporters, { sent: 0, failed: 0, queue: 0, capacity: 0 }).sent += m.rate;
    } else if (/^otelcol_exporter_send_failed_/.test(m.metric)) {
      c.sendFailed += m.increase;
      comp(c.exporters, { sent: 0, failed: 0, queue: 0, capacity: 0 }).failed += m.increase;
    } else if (m.metric === 'otelcol_exporter_queue_size') {
      c.queue += m.last;
      comp(c.exporters, { sent: 0, failed: 0, queue: 0, capacity: 0 }).queue += m.last;
    } else if (m.metric === 'otelcol_exporter_queue_capacity') {
      c.queueCapacity += m.last;
      comp(c.exporters, { sent: 0, failed: 0, queue: 0, capacity: 0 }).capacity += m.last;
    } else if (m.metric === 'otelcol_processor_incoming_items') {
      comp(c.processors, { in: 0, out: 0 }).in += m.rate;
    } else if (m.metric === 'otelcol_processor_outgoing_items') {
      comp(c.processors, { in: 0, out: 0 }).out += m.rate;
    } else if (m.metric === 'otelcol_process_cpu_seconds') c.cpu = m.rate;
    else if (m.metric === 'otelcol_process_memory_rss') c.memory = m.last;
    else if (m.metric === 'otelcol_process_uptime') c.uptime = m.last;
  }
  const collectors = Array.from(byInstance.values()).map((c) => ({
    ...c,
    receivers: Array.from(c.receivers.values()),
    exporters: Array.from(c.exporters.values()),
    processors: Array.from(c.processors.values()),
    stale: Date.now() - Date.parse(c.lastAt) > 5 * 60_000,
  }));
  collectors.sort((a, b) => a.service.localeCompare(b.service) || a.cluster.localeCompare(b.cluster) || String(a.pod).localeCompare(String(b.pod)));
  return { collectors, controllers: pods, signals, hub: config.hubCluster };
}

// ── Cluster groups from OCM ────────────────────────────────────────────────────────────────

// Whether labels match a Kubernetes label selector (matchLabels and matchExpressions; empty = all).
function selects(sel: any, labels: Record<string, string>) {
  if (!sel) return true;
  const okLabels = Object.entries(sel.matchLabels ?? {}).every(([k, v]) => labels[k] === v);
  const okExpr = (sel.matchExpressions ?? []).every((e: any) => {
    const v = labels[e.key];
    if (e.operator === 'In') return v !== undefined && e.values.includes(v);
    if (e.operator === 'NotIn') return v === undefined || !e.values.includes(v);
    if (e.operator === 'Exists') return v !== undefined;
    if (e.operator === 'DoesNotExist') return v === undefined;
    return false;
  });
  return okLabels && okExpr;
}

// Labels OCM sets itself, not useful as groups.
const OCM_INTERNAL = /^(cluster\.open-cluster-management\.io\/|feature\.open-cluster-management\.io\/|open-cluster-management\.io\/|name$)/;

export async function clusterGroups(client: OpenSearchClient, config: FleetConfig) {
  const hub = [config.hubCluster];
  const [mcs, sets, placements, decisions] = await Promise.all(
    ['managedclusters', 'managedclustersets', 'placements', 'placementdecisions'].map((r) => currentObjects(client, config.logsIndex, r, { clusters: hub }))
  );
  const clusters = mcs.map((m) => ({ name: m.obj.metadata.name as string, labels: (m.obj.metadata.labels ?? {}) as Record<string, string> }));
  const SET_LABEL = 'cluster.open-cluster-management.io/clusterset';
  const setRows = sets.map((s) => {
    const type = s.obj.spec?.clusterSelector?.selectorType ?? 'ExclusiveClusterSetLabel';
    const members =
      type === 'LabelSelector'
        ? clusters.filter((c) => selects(s.obj.spec?.clusterSelector?.labelSelector, c.labels))
        : clusters.filter((c) => c.labels[SET_LABEL] === s.obj.metadata.name);
    return { name: s.obj.metadata.name as string, selectorType: type as string, clusters: members.map((c) => c.name).sort() };
  });
  const placementRows = placements.map((p) => {
    const ds = decisions.filter((d) => d.obj.metadata.namespace === p.obj.metadata.namespace && d.obj.metadata.labels?.['cluster.open-cluster-management.io/placement'] === p.obj.metadata.name);
    return {
      namespace: p.obj.metadata.namespace as string,
      name: p.obj.metadata.name as string,
      clusterSets: (p.obj.spec?.clusterSets ?? []) as string[],
      clusters: Array.from(new Set(ds.flatMap((d) => (d.obj.status?.decisions ?? []).map((x: any) => x.clusterName as string)))).sort(),
    };
  });
  const labels: Record<string, Array<{ value: string; clusters: string[] }>> = {};
  for (const c of clusters) {
    for (const [k, v] of Object.entries(c.labels)) {
      if (OCM_INTERNAL.test(k)) continue;
      const vals = (labels[k] = labels[k] ?? []);
      const row = vals.find((x) => x.value === v) ?? (vals.push({ value: v, clusters: [] }), vals[vals.length - 1]);
      row.clusters.push(c.name);
    }
  }
  return { hub: config.hubCluster, sets: setRows.sort((a, b) => a.name.localeCompare(b.name)), placements: placementRows, labels };
}

// ── OCM ────────────────────────────────────────────────────────────────────────────────────

const cond = (o: any, t: string) => (o?.status?.conditions ?? []).find((c: any) => c.type === t);
const condTone = (s?: string): Tone => (s === 'True' ? 'healthy' : s === 'False' ? 'critical' : 'warning');

export async function ocm(client: OpenSearchClient, config: FleetConfig, scopeClusters: string[] = []) {
  const hub = [config.hubCluster];
  const [[mcs, works, mwrs, placements, decisions, addons, sets], controllers] = await Promise.all([
    Promise.all(
      ['managedclusters', 'manifestworks', 'manifestworkreplicasets', 'placements', 'placementdecisions', 'managedclusteraddons', 'managedclustersets'].map((r) => currentObjects(client, config.logsIndex, r, { clusters: hub }))
    ),
    // OCM's components on every cluster in view: the cluster manager on the hub, klusterlets on members.
    controllerPods(client, config, scopeClusters, OCM_NAMESPACES),
  ]);
  const clusters = mcs.map((m) => {
    const o = m.obj;
    return {
      ref: refOf(m),
      name: o.metadata.name,
      accepted: !!o.spec?.hubAcceptsClient,
      joined: cond(o, 'ManagedClusterJoined')?.status ?? 'Unknown',
      available: cond(o, 'ManagedClusterConditionAvailable')?.status ?? 'Unknown',
      tone: condTone(cond(o, 'ManagedClusterConditionAvailable')?.status),
      kubernetes: o.status?.version?.kubernetes ?? '',
      set: o.metadata.labels?.['cluster.open-cluster-management.io/clusterset'] ?? '',
      labels: o.metadata.labels ?? {},
      claims: Object.fromEntries((o.status?.clusterClaims ?? []).map((c: any) => [c.name, c.value])),
      capacity: o.status?.capacity ?? {},
      addons: addons
        .filter((a) => a.obj.metadata.namespace === o.metadata.name)
        .map((a) => ({ ref: refOf(a), name: a.obj.metadata.name, available: cond(a.obj, 'Available')?.status ?? 'Unknown', tone: condTone(cond(a.obj, 'Available')?.status) })),
    };
  });
  const clusterNames = Array.from(new Set([...clusters.map((c) => c.name), ...works.map((w) => w.obj.metadata.namespace)])).sort();
  // The work grid: one row per ManifestWork name (or the ManifestWorkReplicaSet that created it).
  const grid = new Map<string, any>();
  for (const w of works) {
    const o = w.obj;
    const from = o.metadata.labels?.['work.open-cluster-management.io/manifestworkreplicaset'] as string | undefined;
    const key = from ? `mwrs:${from}` : `mw:${o.metadata.name}`;
    if (!grid.has(key)) grid.set(key, { key, name: from ? from.split('.').slice(1).join('.') || from : o.metadata.name, from: from ? 'ManifestWorkReplicaSet' : 'ManifestWork', fromNamespace: from?.split('.')[0], cells: {} });
    const applied = cond(o, 'Applied')?.status;
    const available = cond(o, 'Available')?.status;
    const degraded = cond(o, 'Degraded')?.status;
    const manifests = (o.status?.resourceStatus?.manifests ?? []).map((m: any) => ({
      kind: m.resourceMeta?.kind,
      namespace: m.resourceMeta?.namespace,
      name: m.resourceMeta?.name,
      applied: (m.conditions ?? []).find((c: any) => c.type === 'Applied')?.status ?? 'Unknown',
      available: (m.conditions ?? []).find((c: any) => c.type === 'Available')?.status ?? 'Unknown',
      feedback: (m.statusFeedback?.values ?? []).map((v: any) => `${v.name}=${v.fieldValue?.integer ?? v.fieldValue?.string ?? v.fieldValue?.boolean ?? v.fieldValue?.jsonRaw ?? ''}`).join(', '),
    }));
    grid.get(key).cells[o.metadata.namespace] = {
      ref: refOf(w),
      work: o.metadata.name,
      applied: applied ?? 'Unknown',
      available: available ?? 'Unknown',
      degraded: degraded ?? 'Unknown',
      tone: applied === 'False' || available === 'False' || degraded === 'True' ? 'critical' : applied === 'True' && available === 'True' ? 'healthy' : 'warning',
      manifests,
      message: (cond(o, 'Available') ?? cond(o, 'Applied'))?.message ?? '',
    };
  }
  const placementRows = placements.map((p) => {
    const o = p.obj;
    const ds = decisions.filter((d) => d.obj.metadata.namespace === o.metadata.namespace && d.obj.metadata.labels?.['cluster.open-cluster-management.io/placement'] === o.metadata.name);
    const sat = cond(o, 'PlacementSatisfied');
    return {
      ref: refOf(p),
      namespace: o.metadata.namespace,
      name: o.metadata.name,
      selected: o.status?.numberOfSelectedClusters ?? 0,
      decisions: ds.flatMap((d) => (d.obj.status?.decisions ?? []).map((x: any) => x.clusterName)),
      satisfied: sat?.status ?? 'Unknown',
      message: sat?.message ?? '',
      tone: sat?.status === 'False' ? 'warning' : 'healthy',
      clusterSets: o.spec?.clusterSets ?? [],
      predicates: o.spec?.predicates ?? [],
      numberOfClusters: o.spec?.numberOfClusters,
    };
  });
  return {
    hub: config.hubCluster,
    clusters,
    clusterNames,
    sets: sets.map((s) => ({ ref: refOf(s), name: s.obj.metadata.name, selector: s.obj.spec?.clusterSelector?.selectorType ?? 'ExclusiveClusterSetLabel' })),
    works: Array.from(grid.values()).sort((a, b) => a.name.localeCompare(b.name)),
    replicaSets: mwrs.map((r) => ({ ref: refOf(r), namespace: r.obj.metadata.namespace, name: r.obj.metadata.name, placements: (r.obj.spec?.placementRefs ?? []).map((p: any) => p.name), summary: r.obj.status?.summary ?? {} })),
    placements: placementRows,
    controllers,
  };
}

// ── Attention ──────────────────────────────────────────────────────────────────────────────

// The kinds whose problems are worth a look, in the order Attention lists them.
const ATTENTION_KINDS = [
  'nodes',
  'pods',
  'deployments',
  'statefulsets',
  'daemonsets',
  'jobs',
  'persistentvolumeclaims',
  'persistentvolumes',
  'services',
  'horizontalpodautoscalers',
  'managedclusters',
  'manifestworks',
  'managedclusteraddons',
  'placements',
  'helmreleases',
  'helmrepositories',
  'gitrepositories',
  'ocirepositories',
  'policyreports',
  'clusterpolicyreports',
  'constrainttemplates',
];

export async function attention(client: OpenSearchClient, config: FleetConfig, clusters: string[], namespaces: string[]) {
  const tables = await Promise.all(ATTENTION_KINDS.map((r) => table(client, config, r, { clusters, namespaces }, true)));
  const warnings = await events(client, config, { clusters, namespaces, type: 'Warning' }, 30, 3000);
  // Warning events per object, to show next to the objects (and on their own when the object isn't
  // in a problem state, e.g. a pod that restarted and recovered).
  const byObject = new Map<string, { count: number; reasons: Set<string>; last: string }>();
  for (const e of warnings) {
    const k = `${e.cluster}/${e.object.kind}/${e.object.namespace}/${e.object.name}`;
    const cur = byObject.get(k) ?? { count: 0, reasons: new Set<string>(), last: e.last };
    cur.count += e.count;
    cur.reasons.add(e.reason);
    if (e.last > cur.last) cur.last = e.last;
    byObject.set(k, cur);
  }
  const groups = tables
    .filter((t) => t.rows.length > 0)
    .map((t) => ({
      resource: t.resource,
      label: KIND_BY_RESOURCE.get(t.resource)?.label ?? t.resource,
      kind: KIND_BY_RESOURCE.get(t.resource)?.kind ?? t.resource,
      columns: t.columns,
      rows: t.rows.map((r) => ({ ...r, warnings: byObject.get(`${r.ref.cluster}/${KIND_BY_RESOURCE.get(t.resource)?.kind}/${r.ref.namespace}/${r.ref.name}`)?.count ?? 0 })),
      critical: t.rows.filter((r) => r.tone === 'critical').length,
      warning: t.rows.filter((r) => r.tone === 'warning').length,
      stale: t.stale,
    }));
  const stale = Array.from(new Set(tables.flatMap((t) => t.stale)));
  const eventGroups = Array.from(byObject.entries())
    .map(([k, v]) => {
      const [cluster, kind, namespace, ...name] = k.split('/');
      return { cluster, kind, namespace, name: name.join('/'), count: v.count, reasons: Array.from(v.reasons), last: v.last };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 50);
  return {
    groups,
    stale,
    critical: groups.reduce((s, g) => s + g.critical, 0),
    warning: groups.reduce((s, g) => s + g.warning, 0),
    warningEvents: warnings.length,
    eventGroups,
  };
}

// ── Search (command palette) ───────────────────────────────────────────────────────────────

export async function searchObjects(client: OpenSearchClient, config: FleetConfig, q: string, clusters: string[], limit = 50) {
  const term = q.trim().toLowerCase();
  if (term.length < 2) return { results: [] };
  const filter: object[] = [{ range: { '@timestamp': { gte: 'now-5m' } } }, { match_phrase_prefix: { body: { query: `name ${term}`, max_expansions: 200 } } }];
  if (clusters.length) filter.push({ terms: { [CLUSTER]: clusters } });
  const result = await search(client, config.logsIndex, {
    size: 1000,
    query: { bool: { filter, must_not: [{ term: { [RESOURCE]: 'events' } }] } },
    sort: [{ '@timestamp': { order: 'desc' } }],
  });
  const seen = new Set<string>();
  const out: Array<{ ref: ObjectRef; kind: string; key: string }> = [];
  for (const h of result.hits?.hits ?? []) {
    const d: Obj | undefined = parse(h._source);
    if (!d || !String(d.obj.metadata.name).toLowerCase().includes(term)) continue;
    const ref = refOf(d);
    const key = refKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ref, kind: d.obj.kind ?? d.resource, key });
  }
  // Exact and prefix matches first.
  const rank = (n: string) => (n.toLowerCase() === term ? 0 : n.toLowerCase().startsWith(term) ? 1 : 2);
  out.sort((a, b) => rank(a.ref.name) - rank(b.ref.name) || a.ref.name.length - b.ref.name.length);
  return { results: out.slice(0, limit) };
}

export type { Row };
