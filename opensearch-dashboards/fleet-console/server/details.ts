// One object in depth: its current copy, how it relates to other objects, the policy results about
// it, its history and its copies in other clusters.
import type { OpenSearchClient } from '../../../src/core/server';
import { KIND_BY_RESOURCE, ObjectRef, Tone, refKey } from '../common';
import { Change, DiffRow, changes, compareObjects, maskValue } from '../common/diff';
import type { FleetConfig } from '.';
import { KIND_BY_KIND, events, redact, refOf } from './objects';
import { fluxStatus, podStatus, rendererFor } from './render';
import { CLUSTER, Obj, RESOURCE, currentObject, currentObjects, objectVersions, parse, reportedKinds, search } from './store';

// ── Relations ──────────────────────────────────────────────────────────────────────────────

export interface RelNode {
  id: string;
  kind: string;
  name: string;
  namespace: string;
  cluster: string;
  // Set when the object is collected (it can be opened).
  ref?: ObjectRef;
  tone?: Tone;
  status?: string;
  // Referenced but not found (deleted, or a kind that isn't collected, like Secrets).
  missing?: boolean;
  note?: string;
  // Set on a summary box (every Pod in a namespace, say): the list page it opens.
  link?: { path: string; params: Record<string, string> };
}

export interface RelEdge {
  from: string;
  to: string;
  label: string;
}

class Graph {
  nodes = new Map<string, RelNode>();
  edges: RelEdge[] = [];
  addObj(o: Obj): string {
    const id = refKey(refOf(o));
    if (!this.nodes.has(id)) {
      const r = rendererFor(o.resource, o.obj.apiVersion).render(o.obj, { attributes: o.attributes });
      const status = o.resource === 'pods' ? podStatus(o.obj).text : o.obj.kind?.startsWith('Helm') || o.resource.endsWith('repositories') ? fluxStatus(o.obj).text : undefined;
      this.nodes.set(id, { id, kind: o.obj.kind ?? o.resource, name: o.obj.metadata.name, namespace: o.obj.metadata.namespace ?? '', cluster: o.cluster, ref: refOf(o), tone: r.tone, status });
    }
    return id;
  }
  addMissing(cluster: string, kind: string, namespace: string, name: string, note?: string): string {
    const id = `missing:${cluster}/${kind}/${namespace}/${name}`;
    if (!this.nodes.has(id)) this.nodes.set(id, { id, kind, name, namespace, cluster, missing: true, note });
    return id;
  }
  edge(from: string, to: string, label: string) {
    if (from !== to && !this.edges.some((e) => e.from === from && e.to === to && e.label === label)) this.edges.push({ from, to, label });
  }
}

const matches = (selector: Record<string, string> | undefined, labels: Record<string, string> | undefined) =>
  !!selector && Object.keys(selector).length > 0 && Object.entries(selector).every(([k, v]) => labels?.[k] === v);

const matchLabelSelector = (sel: any, labels: Record<string, string> | undefined) => {
  if (!sel) return false;
  const ml = sel.matchLabels ?? {};
  const okLabels = Object.entries(ml).every(([k, v]) => labels?.[k] === v);
  const okExpr = (sel.matchExpressions ?? []).every((e: any) => {
    const v = labels?.[e.key];
    switch (e.operator) {
      case 'In':
        return v !== undefined && e.values.includes(v);
      case 'NotIn':
        return v === undefined || !e.values.includes(v);
      case 'Exists':
        return v !== undefined;
      case 'DoesNotExist':
        return v === undefined;
      default:
        return false;
    }
  });
  return okLabels && okExpr;
};

// Everything a pod spec refers to by name.
function podSpecRefs(spec: any) {
  const cms = new Set<string>();
  const secrets = new Set<string>();
  const pvcs = new Set<string>();
  const containers = [...(spec?.containers ?? []), ...(spec?.initContainers ?? [])];
  for (const v of spec?.volumes ?? []) {
    if (v.configMap?.name) cms.add(v.configMap.name);
    if (v.secret?.secretName) secrets.add(v.secret.secretName);
    if (v.persistentVolumeClaim?.claimName) pvcs.add(v.persistentVolumeClaim.claimName);
    for (const s of v.projected?.sources ?? []) {
      if (s.configMap?.name) cms.add(s.configMap.name);
      if (s.secret?.name) secrets.add(s.secret.name);
    }
  }
  for (const c of containers) {
    for (const f of c.envFrom ?? []) {
      if (f.configMapRef?.name) cms.add(f.configMapRef.name);
      if (f.secretRef?.name) secrets.add(f.secretRef.name);
    }
    for (const e of c.env ?? []) {
      if (e.valueFrom?.configMapKeyRef?.name) cms.add(e.valueFrom.configMapKeyRef.name);
      if (e.valueFrom?.secretKeyRef?.name) secrets.add(e.valueFrom.secretKeyRef.name);
    }
  }
  for (const s of spec?.imagePullSecrets ?? []) if (s.name) secrets.add(s.name);
  return { cms, secrets, pvcs, serviceAccount: spec?.serviceAccountName ?? 'default', node: spec?.nodeName };
}

// Objects of this cluster that mention a uid in their body (children by ownerReferences, endpoint
// targets, policy reports), newest copy of each, within the last few pulls.
async function mentioning(client: OpenSearchClient, index: string, cluster: string, uid: string): Promise<Obj[]> {
  const result = await search(client, index, {
    size: 2000,
    query: {
      bool: {
        filter: [{ term: { [CLUSTER]: cluster } }, { match_phrase: { body: uid } }, { range: { '@timestamp': { gte: 'now-5m' } } }],
        must_not: [{ term: { [RESOURCE]: 'events' } }],
      },
    },
    sort: [{ '@timestamp': { order: 'desc' } }],
  });
  const seen = new Set<string>();
  const out: Obj[] = [];
  for (const h of result.hits?.hits ?? []) {
    const d = parse(h._source);
    if (!d) continue;
    const k = refKey(refOf(d));
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(d);
  }
  return out;
}

const resourceOfKind = (kind: string) => KIND_BY_KIND.get(kind)?.resource;

async function find(client: OpenSearchClient, index: string, cluster: string, kind: string, namespace: string, name: string) {
  const resource = resourceOfKind(kind);
  if (!resource) return undefined;
  const info = KIND_BY_RESOURCE.get(resource)!;
  return currentObject(client, index, { cluster, resource, namespace: info.namespaced ? namespace : '', name });
}

export async function relations(client: OpenSearchClient, config: FleetConfig, o: Obj) {
  const g = new Graph();
  const index = config.logsIndex;
  const me = g.addObj(o);
  const { cluster, obj } = o;
  const ns = obj.metadata.namespace ?? '';
  const uid = obj.metadata.uid;
  const inNs = (resource: string) => currentObjects(client, index, resource, { clusters: [cluster], namespaces: ns ? [ns] : undefined });

  // Owners, up the chain.
  let cur: Obj | undefined = o;
  let curId = me;
  for (let depth = 0; cur && depth < 5; depth++) {
    const owner: any = (cur.obj.metadata.ownerReferences ?? []).find((r: any) => r.controller) ?? cur.obj.metadata.ownerReferences?.[0];
    if (!owner) break;
    const found = await find(client, index, cluster, owner.kind, ns, owner.name);
    const id = found ? g.addObj(found) : g.addMissing(cluster, owner.kind, ns, owner.name, resourceOfKind(owner.kind) ? 'not found (deleted?)' : 'kind not collected');
    g.edge(id, curId, 'owns');
    cur = found;
    curId = id;
  }

  // Objects mentioning this one's uid: what it owns, endpoints targeting it, ...
  if (uid) {
    for (const m of await mentioning(client, index, cluster, uid)) {
      if (m.obj.metadata.uid === uid || m.resource === 'policyreports' || m.resource === 'clusterpolicyreports') continue;
      if ((m.obj.metadata.ownerReferences ?? []).some((r: any) => r.uid === uid)) g.edge(me, g.addObj(m), 'owns');
      else if (m.resource === 'endpointslices') g.edge(g.addObj(m), me, 'targets');
      else if (m.resource !== 'replicasets' || (m.obj.spec?.replicas ?? 0) > 0) g.edge(g.addObj(m), me, 'refers to');
    }
  }

  // By kind: what selects, mounts, routes to or places what.
  switch (o.resource) {
    case 'pods': {
      const r = podSpecRefs(obj.spec);
      const [cms, pvcs, sas, svcs, pdbs, nps] = await Promise.all([inNs('configmaps'), inNs('persistentvolumeclaims'), inNs('serviceaccounts'), inNs('services'), inNs('poddisruptionbudgets'), inNs('networkpolicies')]);
      for (const n of r.cms) {
        const f = cms.find((c) => c.obj.metadata.name === n);
        g.edge(me, f ? g.addObj(f) : g.addMissing(cluster, 'ConfigMap', ns, n, 'not found'), 'mounts');
      }
      for (const n of r.secrets) g.edge(me, g.addMissing(cluster, 'Secret', ns, n, 'Secrets are not collected'), 'uses');
      for (const n of r.pvcs) {
        const f = pvcs.find((c) => c.obj.metadata.name === n);
        g.edge(me, f ? g.addObj(f) : g.addMissing(cluster, 'PersistentVolumeClaim', ns, n, 'not found'), 'mounts');
      }
      const sa = sas.find((c) => c.obj.metadata.name === r.serviceAccount);
      g.edge(me, sa ? g.addObj(sa) : g.addMissing(cluster, 'ServiceAccount', ns, r.serviceAccount), 'runs as');
      if (r.node) {
        const node = await currentObject(client, index, { cluster, resource: 'nodes', namespace: '', name: r.node });
        g.edge(me, node ? g.addObj(node) : g.addMissing(cluster, 'Node', '', r.node), 'runs on');
      }
      for (const s of svcs) if (matches(s.obj.spec?.selector, obj.metadata.labels)) g.edge(g.addObj(s), me, 'selects');
      for (const p of pdbs) if (matchLabelSelector(p.obj.spec?.selector, obj.metadata.labels)) g.edge(g.addObj(p), me, 'protects');
      for (const p of nps) if (matchLabelSelector(p.obj.spec?.podSelector, obj.metadata.labels) || Object.keys(p.obj.spec?.podSelector ?? {}).length === 0) g.edge(g.addObj(p), me, 'governs');
      break;
    }
    case 'deployments':
    case 'statefulsets':
    case 'daemonsets':
    case 'replicasets':
    case 'jobs': {
      const r = podSpecRefs(obj.spec?.template?.spec);
      const [cms, hpas, svcs] = await Promise.all([inNs('configmaps'), inNs('horizontalpodautoscalers'), inNs('services')]);
      for (const n of r.cms) {
        const f = cms.find((c) => c.obj.metadata.name === n);
        g.edge(me, f ? g.addObj(f) : g.addMissing(cluster, 'ConfigMap', ns, n, 'not found'), 'mounts');
      }
      for (const n of r.secrets) g.edge(me, g.addMissing(cluster, 'Secret', ns, n, 'Secrets are not collected'), 'uses');
      for (const h of hpas) if (h.obj.spec?.scaleTargetRef?.kind === obj.kind && h.obj.spec?.scaleTargetRef?.name === obj.metadata.name) g.edge(g.addObj(h), me, 'scales');
      const podLabels = obj.spec?.template?.metadata?.labels;
      for (const s of svcs) if (matches(s.obj.spec?.selector, podLabels)) g.edge(g.addObj(s), me, 'selects pods of');
      break;
    }
    case 'services': {
      const [pods, ings] = await Promise.all([inNs('pods'), inNs('ingresses')]);
      for (const p of pods) if (matches(obj.spec?.selector, p.obj.metadata.labels)) g.edge(me, g.addObj(p), 'selects');
      for (const i of ings) {
        const backends = [i.obj.spec?.defaultBackend, ...(i.obj.spec?.rules ?? []).flatMap((r: any) => (r.http?.paths ?? []).map((p: any) => p.backend))];
        if (backends.some((b: any) => b?.service?.name === obj.metadata.name)) g.edge(g.addObj(i), me, 'routes to');
      }
      break;
    }
    case 'ingresses': {
      const svcs = await inNs('services');
      const names = new Set<string>([obj.spec?.defaultBackend?.service?.name, ...(obj.spec?.rules ?? []).flatMap((r: any) => (r.http?.paths ?? []).map((p: any) => p.backend?.service?.name))].filter(Boolean));
      for (const n of names) {
        const s = svcs.find((x) => x.obj.metadata.name === n);
        g.edge(me, s ? g.addObj(s) : g.addMissing(cluster, 'Service', ns, n, 'not found'), 'routes to');
      }
      break;
    }
    case 'configmaps':
    case 'persistentvolumeclaims':
    case 'serviceaccounts': {
      const pods = await inNs('pods');
      for (const p of pods) {
        const r = podSpecRefs(p.obj.spec);
        const name = obj.metadata.name;
        const uses = o.resource === 'configmaps' ? r.cms.has(name) : o.resource === 'persistentvolumeclaims' ? r.pvcs.has(name) : r.serviceAccount === name;
        if (uses) g.edge(g.addObj(p), me, o.resource === 'serviceaccounts' ? 'runs as' : 'mounts');
      }
      if (o.resource === 'persistentvolumeclaims' && obj.spec?.volumeName) {
        const pv = await currentObject(client, index, { cluster, resource: 'persistentvolumes', namespace: '', name: obj.spec.volumeName });
        g.edge(me, pv ? g.addObj(pv) : g.addMissing(cluster, 'PersistentVolume', '', obj.spec.volumeName), 'bound to');
      }
      break;
    }
    case 'persistentvolumes': {
      const c = obj.spec?.claimRef;
      if (c) {
        const pvc = await currentObject(client, index, { cluster, resource: 'persistentvolumeclaims', namespace: c.namespace, name: c.name });
        g.edge(pvc ? g.addObj(pvc) : g.addMissing(cluster, 'PersistentVolumeClaim', c.namespace, c.name), me, 'bound to');
      }
      if (obj.spec?.storageClassName) {
        const sc = await currentObject(client, index, { cluster, resource: 'storageclasses', namespace: '', name: obj.spec.storageClassName });
        if (sc) g.edge(me, g.addObj(sc), 'class');
      }
      break;
    }
    case 'nodes': {
      const pods = await currentObjects(client, index, 'pods', { clusters: [cluster], bodyPhrases: [`"nodeName":"${obj.metadata.name}"`] });
      for (const p of pods) if (p.obj.spec?.nodeName === obj.metadata.name) g.edge(g.addObj(p), me, 'runs on');
      break;
    }
    case 'horizontalpodautoscalers': {
      const t = obj.spec?.scaleTargetRef;
      if (t) {
        const f = await find(client, index, cluster, t.kind, ns, t.name);
        g.edge(me, f ? g.addObj(f) : g.addMissing(cluster, t.kind, ns, t.name), 'scales');
      }
      break;
    }
    case 'helmreleases': {
      const src = obj.spec?.chart?.spec?.sourceRef ?? obj.spec?.chartRef;
      if (src) {
        const f = await find(client, index, cluster, src.kind, src.namespace ?? ns, src.name);
        g.edge(me, f ? g.addObj(f) : g.addMissing(cluster, src.kind, src.namespace ?? ns, src.name), 'source');
      }
      const chart = obj.status?.helmChart as string | undefined;
      if (chart?.includes('/')) {
        const [cns, cname] = chart.split('/');
        const f = await currentObject(client, index, { cluster, resource: 'helmcharts', namespace: cns, name: cname });
        if (f) g.edge(me, g.addObj(f), 'chart');
      }
      break;
    }
    case 'manifestworkreplicasets': {
      const works = await currentObjects(client, index, 'manifestworks', { clusters: [cluster], bodyPhrases: [obj.metadata.name] });
      for (const w of works) if (w.obj.metadata.labels?.['work.open-cluster-management.io/manifestworkreplicaset'] === `${ns}.${obj.metadata.name}`) g.edge(me, g.addObj(w), 'creates');
      for (const p of obj.spec?.placementRefs ?? []) {
        const f = await currentObject(client, index, { cluster, resource: 'placements', namespace: ns, name: p.name });
        g.edge(me, f ? g.addObj(f) : g.addMissing(cluster, 'Placement', ns, p.name), 'placed by');
      }
      break;
    }
    case 'manifestworks': {
      const mc = await currentObject(client, index, { cluster, resource: 'managedclusters', namespace: '', name: ns });
      if (mc) g.edge(me, g.addObj(mc), 'deploys to');
      const mwrs = obj.metadata.labels?.['work.open-cluster-management.io/manifestworkreplicaset'];
      if (mwrs?.includes('.')) {
        const [rns, rname] = [mwrs.split('.')[0], mwrs.split('.').slice(1).join('.')];
        const f = await currentObject(client, index, { cluster, resource: 'manifestworkreplicasets', namespace: rns, name: rname });
        if (f) g.edge(g.addObj(f), me, 'creates');
      }
      break;
    }
    case 'placements': {
      const decisions = await currentObjects(client, index, 'placementdecisions', { clusters: [cluster], namespaces: [ns] });
      for (const d of decisions) {
        if (d.obj.metadata.labels?.['cluster.open-cluster-management.io/placement'] !== obj.metadata.name) continue;
        const did = g.addObj(d);
        g.edge(me, did, 'decides');
        for (const c of d.obj.status?.decisions ?? []) {
          const mc = await currentObject(client, index, { cluster, resource: 'managedclusters', namespace: '', name: c.clusterName });
          g.edge(did, mc ? g.addObj(mc) : g.addMissing(cluster, 'ManagedCluster', '', c.clusterName), 'selects');
        }
      }
      break;
    }
    case 'namespaces':
      await namespaceRelations(client, config, g, me, o);
      break;
    case 'managedclusters': {
      const [works, addons] = await Promise.all([
        currentObjects(client, index, 'manifestworks', { clusters: [cluster], namespaces: [obj.metadata.name] }),
        currentObjects(client, index, 'managedclusteraddons', { clusters: [cluster], namespaces: [obj.metadata.name] }),
      ]);
      for (const w of works) g.edge(g.addObj(w), me, 'deploys to');
      for (const a of addons) g.edge(me, g.addObj(a), 'add-on');
      break;
    }
  }
  return { center: me, nodes: Array.from(g.nodes.values()), edges: g.edges };
}

// What a namespace holds: one box per kind (with how many are unhealthy) that opens the kind's list
// in the namespace, the objects that govern it one by one, and what reaches into it from outside.
const NS_SKIP = new Set(['events', 'replicasets', 'endpoints', 'endpointslices', 'controllerrevisions', 'leases', 'policyreports', 'ephemeralreports', 'clusterephemeralreports']);
const NS_GOVERN = new Set(['networkpolicies', 'resourcequotas', 'limitranges']);
const TONE_RANK: Record<string, number> = { critical: 3, warning: 2, healthy: 1, neutral: 0 };

async function namespaceRelations(client: OpenSearchClient, config: FleetConfig, g: Graph, me: string, o: Obj) {
  const index = config.logsIndex;
  const { cluster } = o;
  const name = o.obj.metadata.name;
  const kinds = (await reportedKinds(client, index)).filter(
    (k: any) => k.namespaced && !NS_SKIP.has(k.resource) && k.clusters.some((c: any) => c.cluster === cluster)
  );
  const [lists, hub, installs] = await Promise.all([
    Promise.all(kinds.map(async (k: any) => ({ k, objs: (await currentObjects(client, index, k.resource, { clusters: [cluster], namespaces: [name] })) as Obj[] }))),
    // On the hub, a namespace named after a managed cluster is that cluster's.
    currentObject(client, index, { cluster, resource: 'managedclusters', namespace: '', name }),
    currentObjects(client, index, 'helmreleases', { clusters: [cluster], bodyPhrases: [`"targetNamespace":"${name}"`] }),
  ]);
  for (const { k, objs } of lists) {
    if (!objs.length) continue;
    if (NS_GOVERN.has(k.resource) || objs.length === 1) {
      for (const x of objs) g.edge(me, g.addObj(x), NS_GOVERN.has(k.resource) ? 'governs' : 'contains');
      continue;
    }
    const tones: Tone[] = objs.map((x: Obj) => rendererFor(x.resource, x.obj.apiVersion).render(x.obj, { attributes: x.attributes }).tone ?? 'neutral');
    const worst = tones.reduce((a: Tone, b: Tone) => (TONE_RANK[b] > TONE_RANK[a] ? b : a), 'neutral' as Tone);
    const bad = tones.filter((t: Tone) => t === 'critical' || t === 'warning').length;
    const info = KIND_BY_RESOURCE.get(k.resource);
    const id = `group:${cluster}/${k.resource}/${name}`;
    g.nodes.set(id, {
      id,
      kind: info?.kind ?? k.kind ?? k.resource,
      name: `${objs.length} ${info?.label ?? k.resource}`,
      namespace: name,
      cluster,
      tone: worst,
      status: bad ? `${bad} need attention` : undefined,
      link: { path: `/r/${k.resource}`, params: { ns: name, clusters: cluster } },
    });
    g.edge(me, id, 'contains');
  }
  if (hub) g.edge(me, g.addObj(hub), 'cluster');
  for (const h of installs) if ((h.obj.metadata.namespace ?? '') !== name) g.edge(g.addObj(h), me, 'installs into');
}

// ── Policies ───────────────────────────────────────────────────────────────────────────────

export interface PolicyResult {
  engine: 'kyverno' | 'gatekeeper';
  policy: string;
  rule: string;
  result: string;
  message: string;
  severity?: string;
  action?: string;
  // The object the result is about; set when the tab covers more than one (a namespace).
  object?: { kind: string; name: string; namespace: string };
}

export async function policies(client: OpenSearchClient, config: FleetConfig, o: Obj): Promise<PolicyResult[]> {
  const index = config.logsIndex;
  const { cluster, obj } = o;
  const out: PolicyResult[] = [];
  const uid = obj.metadata.uid;
  const ns = obj.metadata.namespace ?? '';
  if (o.resource === 'namespaces') return namespacePolicies(client, config, o);
  // Kyverno: reports whose scope (or a result's resources) is this object.
  const reports = await Promise.all([
    currentObjects(client, index, 'policyreports', { clusters: [cluster], namespaces: ns ? [ns] : undefined, bodyPhrases: uid ? [uid] : [] }),
    ns ? Promise.resolve([] as Obj[]) : currentObjects(client, index, 'clusterpolicyreports', { clusters: [cluster], bodyPhrases: uid ? [uid] : [] }),
  ]);
  for (const r of reports.flat()) {
    const scoped = r.obj.scope?.uid === uid;
    for (const res of r.obj.results ?? []) {
      if (!scoped && !(res.resources ?? []).some((x: any) => x.uid === uid)) continue;
      out.push({ engine: 'kyverno', policy: res.policy, rule: res.rule ?? '', result: res.result, message: res.message ?? '', severity: res.severity });
    }
  }
  // Gatekeeper: constraints (one kind per template) listing this object among their violations.
  const kinds = (await reportedKinds(client, index)).filter((k: any) => k.apiVersion.startsWith('constraints.gatekeeper.sh/') && k.clusters.some((c: any) => c.cluster === cluster));
  const constraints = (await Promise.all(kinds.map((k: any) => currentObjects(client, index, k.resource, { clusters: [cluster] })))).flat();
  for (const c of constraints) {
    for (const v of c.obj.status?.violations ?? []) {
      if (v.kind !== obj.kind || v.name !== obj.metadata.name || (v.namespace ?? '') !== ns) continue;
      out.push({ engine: 'gatekeeper', policy: `${c.obj.kind}/${c.obj.metadata.name}`, rule: '', result: v.enforcementAction === 'deny' ? 'fail' : v.enforcementAction ?? 'fail', message: v.message ?? '', action: v.enforcementAction });
    }
  }
  return out;
}

// A namespace: the results about every object in it, and about the Namespace itself.
async function namespacePolicies(client: OpenSearchClient, config: FleetConfig, o: Obj): Promise<PolicyResult[]> {
  const index = config.logsIndex;
  const { cluster, obj } = o;
  const name = obj.metadata.name;
  const uid = obj.metadata.uid;
  const out: PolicyResult[] = [];
  const [inNs, cluster_] = await Promise.all([
    currentObjects(client, index, 'policyreports', { clusters: [cluster], namespaces: [name] }),
    uid ? currentObjects(client, index, 'clusterpolicyreports', { clusters: [cluster], bodyPhrases: [uid] }) : Promise.resolve([] as Obj[]),
  ]);
  for (const r of [...inNs, ...cluster_]) {
    const own = r.resource === 'clusterpolicyreports';
    for (const res of r.obj.results ?? []) {
      const about: any = r.obj.scope ?? res.resources?.[0];
      if (own && r.obj.scope?.uid !== uid && !(res.resources ?? []).some((x: any) => x.uid === uid)) continue;
      out.push({
        engine: 'kyverno',
        policy: res.policy,
        rule: res.rule ?? '',
        result: res.result,
        message: res.message ?? '',
        severity: res.severity,
        object: about ? { kind: about.kind ?? '', name: about.name ?? '', namespace: about.namespace ?? '' } : undefined,
      });
    }
  }
  const kinds = (await reportedKinds(client, index)).filter((k: any) => k.apiVersion.startsWith('constraints.gatekeeper.sh/') && k.clusters.some((c: any) => c.cluster === cluster));
  const constraints = (await Promise.all(kinds.map((k: any) => currentObjects(client, index, k.resource, { clusters: [cluster] })))).flat();
  for (const c of constraints) {
    for (const v of c.obj.status?.violations ?? []) {
      if ((v.namespace ?? '') !== name && !(v.kind === 'Namespace' && v.name === name)) continue;
      out.push({
        engine: 'gatekeeper',
        policy: `${c.obj.kind}/${c.obj.metadata.name}`,
        rule: '',
        result: v.enforcementAction === 'deny' ? 'fail' : v.enforcementAction ?? 'fail',
        message: v.message ?? '',
        action: v.enforcementAction,
        object: { kind: v.kind ?? '', name: v.name ?? '', namespace: v.namespace ?? '' },
      });
    }
  }
  return out;
}

// ── The object ─────────────────────────────────────────────────────────────────────────────

// A namespace's events are everything that happened in it, plus those about the Namespace itself.
async function objectEvents(client: OpenSearchClient, config: FleetConfig, o: Obj) {
  const own = events(client, config, { object: { cluster: o.cluster, kind: o.obj.kind, name: o.obj.metadata.name, namespace: o.obj.metadata.namespace } }, 24 * 60, 500);
  if (o.resource !== 'namespaces') return own;
  const all = [...(await own), ...(await events(client, config, { clusters: [o.cluster], namespaces: [o.obj.metadata.name] }, 24 * 60, 500))];
  const seen = new Set<string>();
  return all.filter((e) => !seen.has(e.key) && !!seen.add(e.key)).sort((a, b) => b.last.localeCompare(a.last));
}

export async function details(client: OpenSearchClient, config: FleetConfig, ref: ObjectRef) {
  const o = await currentObject(client, config.logsIndex, ref);
  if (!o) return { found: false as const, ref };
  const [rel, pol, evs, copies] = await Promise.all([
    relations(client, config, o),
    policies(client, config, o),
    objectEvents(client, config, o),
    // The same object (namespace and name) in other clusters, for the Compare tab.
    currentObjects(client, config.logsIndex, ref.resource, { namespaces: ref.namespace ? [ref.namespace] : undefined, bodyPhrases: [`"name":"${ref.name}"`] }),
  ]);
  const r = rendererFor(ref.resource, o.obj.apiVersion).render(o.obj, { attributes: o.attributes });
  return {
    found: true as const,
    ref,
    seen: o.seen,
    stale: o.stale,
    environment: o.environment,
    tone: r.tone,
    cells: r.cells,
    object: redact(o.obj),
    configMapKeys: o.resource === 'configmaps' ? { data: o.attributes['k8s.configmap.keys'] ?? [], binary: o.attributes['k8s.configmap.binary_keys'] ?? [] } : undefined,
    relations: rel,
    policies: pol,
    events: evs,
    elsewhere: copies.filter((c) => c.obj.metadata.name === ref.name && c.cluster !== ref.cluster).map((c) => c.cluster),
  };
}

// ── History ────────────────────────────────────────────────────────────────────────────────

export interface Version {
  // When the collector first saw this version, and last saw it.
  from: number;
  to: number;
  resourceVersion: string;
  generation?: number;
  changes: Change[];
}

export async function history(client: OpenSearchClient, config: FleetConfig, ref: ObjectRef, hours: number) {
  const copies = await objectVersions(client, config.logsIndex, ref, hours);
  const versions: Version[] = [];
  let prev: any;
  for (const c of copies) {
    const rv = c.obj.metadata.resourceVersion ?? '';
    const last = versions[versions.length - 1];
    if (last && last.resourceVersion === rv) {
      last.to = c.seen;
      continue;
    }
    // Diffed unmasked (a changed password is still a change), shown masked.
    const obj = c.obj;
    const ch = prev ? changes(prev, obj).map((x) => ({ path: x.path, before: maskValue(x.path, x.before), after: maskValue(x.path, x.after) })) : [];
    // A new resourceVersion with only noisy changes (status heartbeats) extends the previous version.
    if (last && ch.length === 0) {
      last.to = c.seen;
      last.resourceVersion = rv;
      prev = obj;
      continue;
    }
    versions.push({ from: c.seen, to: c.seen, resourceVersion: rv, generation: obj.metadata.generation, changes: ch });
    prev = obj;
  }
  return {
    ref,
    hours,
    copies: copies.length,
    firstSeen: copies[0]?.seen,
    // Deleted when the newest copy is older than the kind's window.
    current: prev ? redact(prev) : prev,
    versions: versions.reverse(),
  };
}

// ── Compare ────────────────────────────────────────────────────────────────────────────────

export async function compare(client: OpenSearchClient, config: FleetConfig, refs: ObjectRef[], all: boolean) {
  const found = await Promise.all(refs.map((r) => currentObject(client, config.logsIndex, r)));
  // ConfigMaps' values aren't collected; their key names are, so compare those.
  const withKeys = (o?: Obj) =>
    o && o.resource === 'configmaps'
      ? { ...o.obj, data: Object.fromEntries([...(o.attributes['k8s.configmap.keys'] ?? []), ...(o.attributes['k8s.configmap.binary_keys'] ?? [])].map((k: string) => [k, '(key present; value not collected)'])) }
      : o?.obj;
  const present = refs.map((ref, i) => ({ ref, obj: withKeys(found[i]), seen: found[i]?.seen }));
  const objs = present.filter((p) => p.obj);
  // Compared unmasked, so differing credentials still show as differing; their values are masked.
  const rows: DiffRow[] = (objs.length ? compareObjects(objs.map((p) => p.obj), { all }) : []).map((r) => ({ ...r, values: r.values.map((v) => maskValue(r.path, v)) }));
  return { objects: present.map((p) => ({ ref: p.ref, found: !!p.obj, seen: p.seen })), columns: objs.map((p) => p.ref), rows };
}

// The copies of one object (resource, namespace, name) across clusters.
export async function copiesOf(client: OpenSearchClient, config: FleetConfig, resource: string, namespace: string, name: string, clusters?: string[]): Promise<ObjectRef[]> {
  const objs = await currentObjects(client, config.logsIndex, resource, { clusters, namespaces: namespace ? [namespace] : undefined, bodyPhrases: [`"name":"${name}"`] });
  return objs.filter((o) => o.obj.metadata.name === name && (o.obj.metadata.namespace ?? '') === namespace).map(refOf).sort((a, b) => a.cluster.localeCompare(b.cluster));
}
