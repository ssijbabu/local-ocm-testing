// The Network view: how traffic gets in and where it may go. Left to right — outside the cluster →
// LoadBalancer / NodePort Services and ingress controllers → Ingresses → Services → (EndpointSlices)
// → workloads; and, dashed, what each NetworkPolicy rule allows between peers (workloads, namespaces,
// IP blocks), on which ports. Pods are folded into their workload unless asked for one by one.
import type { OpenSearchClient } from '../../../src/core/server';
import { MapEdge, MapNode, MapResponse, NetworkLayers, Tone, refKey } from '../common';
import type { MapConfig } from '.';
import { Obj, currentObjects } from './store';

const WORKLOAD_RESOURCE: Record<string, string> = { Deployment: 'deployments', StatefulSet: 'statefulsets', DaemonSet: 'daemonsets', Job: 'jobs', CronJob: 'cronjobs', ReplicaSet: 'replicasets' };

// A LabelSelector: an empty one selects everything; an absent one nothing.
function selects(sel: any, labels: Record<string, string> | undefined): boolean {
  if (!sel) return false;
  const ml: Record<string, string> = sel.matchLabels ?? {};
  const exprs: any[] = sel.matchExpressions ?? [];
  return (
    Object.entries(ml).every(([k, v]) => labels?.[k] === v) &&
    exprs.every((e) => {
      const v = labels?.[e.key];
      if (e.operator === 'In') return v !== undefined && e.values.includes(v);
      if (e.operator === 'NotIn') return v === undefined || !e.values.includes(v);
      if (e.operator === 'Exists') return v !== undefined;
      if (e.operator === 'DoesNotExist') return v === undefined;
      return false;
    })
  );
}
const isEmptySel = (sel: any) => !!sel && !Object.keys(sel.matchLabels ?? {}).length && !(sel.matchExpressions ?? []).length;
const selText = (sel: any) =>
  isEmptySel(sel)
    ? 'all'
    : [...Object.entries(sel?.matchLabels ?? {}).map(([k, v]) => `${k}=${v}`), ...(sel?.matchExpressions ?? []).map((e: any) => `${e.key} ${e.operator} ${(e.values ?? []).join('|')}`)].join(', ');

const portsText = (ports: any[] | undefined) =>
  ports?.length ? ports.map((p) => `${p.port ?? 'any'}${p.endPort ? `-${p.endPort}` : ''}/${(p.protocol ?? 'TCP').toLowerCase()}`).join(', ') : 'all ports';

interface Workload {
  id: string;
  cluster: string;
  namespace: string;
  pods: Obj[];
}

export async function network(client: OpenSearchClient, config: MapConfig, q: { clusters?: string[]; namespaces?: string[]; layers: NetworkLayers }): Promise<MapResponse> {
  const L = q.layers;
  const idx = config.logsIndex;
  const scope = { clusters: q.clusters, namespaces: q.namespaces };
  // The ingress controller usually lives in its own namespace: its Services are looked for everywhere.
  const [services, allServices, slices, ingresses, policies, pods, replicasets, jobs, namespaces] = await Promise.all([
    currentObjects(client, idx, 'services', scope),
    L.entry && q.namespaces?.length ? currentObjects(client, idx, 'services', { clusters: q.clusters }) : Promise.resolve(undefined),
    currentObjects(client, idx, 'endpointslices', scope),
    currentObjects(client, idx, 'ingresses', scope),
    L.policies ? currentObjects(client, idx, 'networkpolicies', scope) : Promise.resolve([] as Obj[]),
    currentObjects(client, idx, 'pods', scope),
    currentObjects(client, idx, 'replicasets', scope),
    currentObjects(client, idx, 'jobs', scope),
    currentObjects(client, idx, 'namespaces', { clusters: q.clusters }),
  ]);

  const nodes = new Map<string, MapNode>();
  const edges = new Map<string, MapEdge>();
  const linked = new Set<string>();
  const edge = (source: string | undefined, target: string | undefined, label: string, type: MapEdge['type'], detail?: string) => {
    if (!source || !target || source === target || !nodes.has(source) || !nodes.has(target)) return;
    const id = `${source}->${target}:${type}:${label}`;
    const e = edges.get(id);
    if (e) {
      if (detail && !e.detail?.split(', ').includes(detail)) e.detail = `${e.detail}, ${detail}`;
      return;
    }
    edges.set(id, { id, source, target, label, type, detail });
    linked.add(source);
    linked.add(target);
  };
  const add = (n: Omit<MapNode, 'labels' | 'info'> & Partial<Pick<MapNode, 'labels' | 'info'>>) => {
    if (!nodes.has(n.id)) nodes.set(n.id, { labels: {}, info: [], ...n });
    return n.id;
  };
  const base = (o: Obj, resource: string) => ({
    id: refKey(o.cluster, resource, o.obj.metadata.namespace ?? '', o.obj.metadata.name),
    cluster: o.cluster,
    resource,
    kind: o.obj.kind,
    namespace: o.obj.metadata.namespace ?? '',
    name: o.obj.metadata.name,
    created: o.obj.metadata.creationTimestamp,
    labels: o.obj.metadata.labels ?? {},
    instance: o.obj.metadata.labels?.['app.kubernetes.io/instance'],
  });
  const external = (cluster: string) =>
    add({ id: refKey(cluster, 'external', '', 'outside'), cluster, resource: 'external', kind: 'External', namespace: '', name: 'Outside the cluster', tone: 'neutral', status: 'clients, the internet', virtual: true });

  // ── Workloads: pods folded into their top owner (ReplicaSet → Deployment, Job → CronJob).
  const ownerOf = new Map<string, { kind: string; name: string }>();
  for (const o of [...replicasets, ...jobs]) {
    const r = (o.obj.metadata.ownerReferences ?? []).find((x: any) => x.controller);
    if (r) ownerOf.set(`${o.cluster}/${o.obj.metadata.namespace}/${o.obj.kind}/${o.obj.metadata.name}`, { kind: r.kind, name: r.name });
  }
  const workloads = new Map<string, Workload>();
  const unitOf = new Map<string, string>(); // pod key → box id
  const podLabels = new Map<string, Record<string, string>>(); // box id → a pod's labels (for selectors)
  for (const p of pods) {
    if (p.obj.status?.phase === 'Succeeded' || p.obj.status?.phase === 'Failed') continue;
    const ns = p.obj.metadata.namespace;
    const podKey = `${p.cluster}/${ns}/${p.obj.metadata.name}`;
    let id: string;
    if (L.pods) {
      id = refKey(p.cluster, 'pods', ns, p.obj.metadata.name);
    } else {
      let owner = (p.obj.metadata.ownerReferences ?? []).find((x: any) => x.controller) as { kind: string; name: string } | undefined;
      for (let i = 0; owner && i < 3; i++) {
        const up = ownerOf.get(`${p.cluster}/${ns}/${owner.kind}/${owner.name}`);
        if (!up) break;
        owner = up;
      }
      id = owner && WORKLOAD_RESOURCE[owner.kind] ? refKey(p.cluster, WORKLOAD_RESOURCE[owner.kind], ns, owner.name) : refKey(p.cluster, 'pods', ns, p.obj.metadata.name);
      if (!workloads.has(id)) workloads.set(id, { id, cluster: p.cluster, namespace: ns, pods: [] });
      workloads.get(id)!.pods.push(p);
    }
    unitOf.set(podKey, id);
    if (!podLabels.has(id)) podLabels.set(id, p.obj.metadata.labels ?? {});
    if (L.pods) {
      const ready = (p.obj.status?.containerStatuses ?? []).every((c: any) => c.ready);
      add({ ...base(p, 'pods'), tone: ready ? 'healthy' : 'warning', status: `${p.obj.status?.podIP ?? 'no IP'}${ready ? '' : ' · not ready'}`, node: p.obj.spec?.nodeName, info: [['Pod IP', p.obj.status?.podIP ?? '—'], ['Node', p.obj.spec?.nodeName ?? '—']] });
    }
  }
  for (const w of workloads.values()) {
    const [, resource, ns, name] = [w.cluster, ...w.id.slice(w.cluster.length + 1).split('/')];
    const ready = w.pods.filter((p) => (p.obj.status?.containerStatuses ?? []).length && p.obj.status.containerStatuses.every((c: any) => c.ready)).length;
    const tone: Tone = ready === w.pods.length ? 'healthy' : ready === 0 ? 'critical' : 'warning';
    const first = w.pods[0].obj;
    add({
      id: w.id,
      cluster: w.cluster,
      resource,
      kind: resource === 'pods' ? 'Pod' : first.metadata.ownerReferences ? Object.keys(WORKLOAD_RESOURCE).find((k) => WORKLOAD_RESOURCE[k] === resource)! : 'Pod',
      namespace: ns,
      name,
      tone,
      status: `${ready}/${w.pods.length} pod${w.pods.length > 1 ? 's' : ''} ready`,
      labels: first.metadata.labels ?? {},
      instance: first.metadata.labels?.['app.kubernetes.io/instance'],
      info: [
        ['Pods', w.pods.map((p) => p.obj.metadata.name).join(', ')],
        ['Pod IPs', w.pods.map((p) => p.obj.status?.podIP).filter(Boolean).join(', ') || '—'],
        ['Container ports', Array.from(new Set(w.pods.flatMap((p) => (p.obj.spec?.containers ?? []).flatMap((c: any) => (c.ports ?? []).map((x: any) => `${x.containerPort}${x.name ? ` (${x.name})` : ''}`))))).join(', ') || '—'],
        ...(first.spec?.hostNetwork ? ([['Host network', 'yes']] as Array<[string, string]>) : []),
      ],
    });
  }
  const boxesIn = (cluster: string, ns: string) => Array.from(podLabels.keys()).filter((id) => nodes.get(id)?.cluster === cluster && nodes.get(id)?.namespace === ns);

  // ── Services, and where they lead (EndpointSlices name their pods).
  const svcId = (cluster: string, ns: string, name: string) => refKey(cluster, 'services', ns, name);
  const slicesOf = new Map<string, Obj[]>();
  for (const s of slices) {
    const svc = s.obj.metadata.labels?.['kubernetes.io/service-name'];
    if (svc) slicesOf.set(svcId(s.cluster, s.obj.metadata.namespace, svc), [...(slicesOf.get(svcId(s.cluster, s.obj.metadata.namespace, svc)) ?? []), s]);
  }
  const svcPorts = (o: any) => (o.spec?.ports ?? []).map((p: any) => `${p.port}${p.targetPort !== undefined && String(p.targetPort) !== String(p.port) ? `→${p.targetPort}` : ''}`).join(', ');
  for (const s of services) {
    const sp = s.obj.spec ?? {};
    const id = svcId(s.cluster, s.obj.metadata.namespace, s.obj.metadata.name);
    const mine = slicesOf.get(id) ?? [];
    const eps = mine.flatMap((x) => x.obj.endpoints ?? []);
    const ready = eps.filter((e: any) => e.conditions?.ready !== false).length;
    const headless = sp.clusterIP === 'None';
    let tone: Tone = 'healthy';
    let status = `${sp.type ?? 'ClusterIP'}${headless ? ' (headless)' : ''} · ${svcPorts(s.obj) || 'no ports'}`;
    if (sp.type === 'ExternalName') tone = 'neutral';
    else if (sp.selector && Object.keys(sp.selector).length && !ready) {
      tone = eps.length ? 'critical' : 'warning';
      status = eps.length ? 'No ready endpoints' : 'No endpoints';
    }
    add({
      ...base(s, 'services'),
      tone,
      status,
      info: [
        ['Type', sp.type ?? 'ClusterIP'],
        ['Cluster IP', sp.clusterIP ?? '—'],
        ['Ports', (sp.ports ?? []).map((p: any) => `${p.name ? `${p.name} ` : ''}${p.port}${p.targetPort !== undefined ? `→${p.targetPort}` : ''}/${p.protocol ?? 'TCP'}${p.nodePort ? ` (node ${p.nodePort})` : ''}`).join(', ') || '—'],
        ['Selector', selText({ matchLabels: sp.selector }) === 'all' ? 'none' : selText({ matchLabels: sp.selector })],
        ['Endpoints', `${ready} ready of ${eps.length}`],
        ...(sp.externalName ? ([['External name', sp.externalName]] as Array<[string, string]>) : []),
        ...((s.obj.status?.loadBalancer?.ingress ?? []).length ? ([['Load balancer', s.obj.status.loadBalancer.ingress.map((x: any) => x.ip ?? x.hostname).join(', ')]] as Array<[string, string]>) : []),
      ],
    });
    // Where it sends traffic: the pods its EndpointSlices name, folded into workloads.
    const reached = new Map<string, number>();
    for (const sl of mine) {
      let slId: string | undefined;
      if (L.endpointslices) {
        const sEps: any[] = sl.obj.endpoints ?? [];
        const sReady = sEps.filter((e) => e.conditions?.ready !== false).length;
        slId = add({ ...base(sl, 'endpointslices'), tone: sReady || !sEps.length ? 'healthy' : 'critical', status: `${sReady}/${sEps.length} ready · ${sl.obj.addressType ?? ''}`, info: [['Addresses', sEps.flatMap((e) => e.addresses ?? []).join(', ') || '—'], ['Ports', (sl.obj.ports ?? []).map((p: any) => `${p.name ? `${p.name} ` : ''}${p.port}`).join(', ') || '—']] });
        edge(id, slId, 'endpoints', 'endpoint');
      }
      for (const e of sl.obj.endpoints ?? []) {
        if (e.targetRef?.kind !== 'Pod') continue;
        const unit = unitOf.get(`${s.cluster}/${e.targetRef.namespace ?? s.obj.metadata.namespace}/${e.targetRef.name}`);
        if (!unit) continue;
        if (slId) edge(slId, unit, 'targets', 'endpoint');
        else reached.set(unit, (reached.get(unit) ?? 0) + 1);
      }
    }
    // No EndpointSlices collected for it: fall back to the selector.
    if (!mine.length && sp.selector && Object.keys(sp.selector).length) {
      for (const b of boxesIn(s.cluster, s.obj.metadata.namespace)) if (selects({ matchLabels: sp.selector }, podLabels.get(b))) reached.set(b, 1);
    }
    reached.forEach((_n, unit) => edge(id, unit, svcPorts(s.obj) || 'traffic', 'traffic'));
    if (L.entry && (sp.type === 'LoadBalancer' || sp.type === 'NodePort')) {
      const ports = (sp.ports ?? []).map((p: any) => (sp.type === 'NodePort' ? `node ${p.nodePort}→${p.port}` : `${p.port}`)).join(', ');
      edge(external(s.cluster), id, `${sp.type} ${ports}`, 'traffic');
    }
    if (sp.type === 'ExternalName' && sp.externalName) {
      const t = add({ id: refKey(s.cluster, 'external', '', `dns:${sp.externalName}`), cluster: s.cluster, resource: 'external', kind: 'External name', namespace: '', name: sp.externalName, tone: 'neutral', status: 'DNS (CNAME)', virtual: true });
      edge(id, t, 'resolves to', 'traffic');
    }
  }

  // ── Ingresses: the controller serving their class, and the Services behind each host / path.
  const controllers = (allServices ?? services).filter((s) => !s.obj.spec?.selector || Object.keys(s.obj.spec.selector).length);
  const controllerFor = (cluster: string, cls: string | undefined) => {
    if (!cls) return undefined;
    const c = cls.toLowerCase();
    const hits = controllers.filter((s) => {
      if (s.cluster !== cluster) return false;
      const l = s.obj.metadata.labels ?? {};
      return [s.obj.metadata.name, l['app.kubernetes.io/name'], l['app.kubernetes.io/instance'], l.app].some((v) => typeof v === 'string' && v.toLowerCase().includes(c));
    });
    // The one clients reach (LoadBalancer / NodePort) if there is one.
    return hits.sort((a, b) => Number(!!b.obj.spec?.type?.match(/LoadBalancer|NodePort/)) - Number(!!a.obj.spec?.type?.match(/LoadBalancer|NodePort/)))[0];
  };
  for (const ing of ingresses) {
    const sp = ing.obj.spec ?? {};
    const ns = ing.obj.metadata.namespace;
    const cls = sp.ingressClassName ?? ing.obj.metadata.annotations?.['kubernetes.io/ingress.class'];
    const tls = new Set((sp.tls ?? []).flatMap((t: any) => t.hosts ?? []));
    const hosts = (sp.rules ?? []).map((r: any) => r.host).filter(Boolean);
    let missing = 0;
    const id = add({
      ...base(ing, 'ingresses'),
      tone: 'healthy',
      status: hosts.join(', ') || 'any host',
      info: [
        ['Class', cls ?? '—'],
        ['Hosts', hosts.map((h: string) => `${tls.has(h) ? 'https' : 'http'}://${h}`).join(', ') || 'any'],
        ['Rules', (sp.rules ?? []).flatMap((r: any) => (r.http?.paths ?? []).map((p: any) => `${r.host ?? '*'}${p.path ?? '/'} → ${p.backend?.service?.name ?? '?'}:${p.backend?.service?.port?.number ?? p.backend?.service?.port?.name ?? ''}`)).join('\n') || '—'],
        ['Address', (ing.obj.status?.loadBalancer?.ingress ?? []).map((x: any) => x.ip ?? x.hostname).join(', ') || '—'],
      ],
    });
    const backends: Array<{ b: any; label: string }> = [];
    if (sp.defaultBackend) backends.push({ b: sp.defaultBackend, label: 'default' });
    for (const r of sp.rules ?? []) for (const p of r.http?.paths ?? []) backends.push({ b: p.backend, label: `${r.host ?? '*'}${p.path ?? '/'}` });
    for (const { b, label } of backends) {
      const name = b?.service?.name;
      if (!name) continue;
      const port = b.service.port?.number ?? b.service.port?.name;
      let t: string | undefined = svcId(ing.cluster, ns, name);
      if (!nodes.has(t)) {
        missing++;
        t = add({ id: t, cluster: ing.cluster, resource: 'services', kind: 'Service', namespace: ns, name, tone: 'critical', status: 'not found', missing: true, info: [['Note', 'The Ingress points at a Service that does not exist.']] });
      }
      edge(id, t, `${label}${port ? ` → :${port}` : ''}`, 'traffic');
    }
    if (missing) Object.assign(nodes.get(id)!, { tone: 'warning', status: `${missing} backend${missing > 1 ? 's' : ''} missing` });
    if (L.entry) {
      const c = controllerFor(ing.cluster, cls);
      if (c) {
        const cid = svcId(c.cluster, c.obj.metadata.namespace, c.obj.metadata.name);
        // The controller's Service may be outside the namespaces asked for: it's drawn anyway.
        if (!nodes.has(cid)) {
          add({ ...base(c, 'services'), tone: 'healthy', status: `${c.obj.spec?.type ?? 'ClusterIP'} · ${svcPorts(c.obj)}`, info: [['Note', 'The ingress controller for this view (outside the chosen namespaces)']] });
          if (c.obj.spec?.type === 'NodePort' || c.obj.spec?.type === 'LoadBalancer')
            edge(external(c.cluster), cid, `${c.obj.spec.type} ${(c.obj.spec.ports ?? []).map((p: any) => (c.obj.spec.type === 'NodePort' ? `node ${p.nodePort}→${p.port}` : p.port)).join(', ')}`, 'traffic');
        }
        edge(cid, id, `class ${cls}`, 'traffic');
      } else edge(external(ing.cluster), id, hosts.join(', ') || 'any host', 'traffic');
    }
  }

  // ── NetworkPolicies: who may reach whom. A peer is a workload, a whole namespace, an IP block or anyone.
  const nsLabels = new Map(namespaces.map((n) => [`${n.cluster}/${n.obj.metadata.name}`, n.obj.metadata.labels ?? {}]));
  const isolation = new Map<string, { ingress: string[]; egress: string[]; allowIn: boolean; allowOut: boolean }>();
  // "Every pod in namespace X", as one box.
  const nsBox = (cluster: string, n: string, why: string) =>
    add({ id: refKey(cluster, 'namespaces', '', n), cluster, resource: 'namespaces', kind: 'Namespace', namespace: n, name: n, tone: 'neutral', status: why, labels: nsLabels.get(`${cluster}/${n}`) ?? {} });
  for (const pol of policies) {
    const sp = pol.obj.spec ?? {};
    const ns = pol.obj.metadata.namespace;
    const name = pol.obj.metadata.name;
    const types: string[] = sp.policyTypes ?? (sp.egress ? ['Ingress', 'Egress'] : ['Ingress']);
    const selected = boxesIn(pol.cluster, ns).filter((b) => selects(sp.podSelector ?? {}, podLabels.get(b)));
    // A policy on every pod is drawn from the namespace, not from each workload.
    const targets = isEmptySel(sp.podSelector ?? {}) ? [nsBox(pol.cluster, ns, 'every pod')] : selected;
    for (const t of selected) {
      const iso = isolation.get(t) ?? { ingress: [], egress: [], allowIn: false, allowOut: false };
      if (types.includes('Ingress')) iso.ingress.push(name);
      if (types.includes('Egress')) iso.egress.push(name);
      // Policies add up: traffic is denied only when none of them allows any.
      if (types.includes('Ingress') && (sp.ingress ?? []).length) iso.allowIn = true;
      if (types.includes('Egress') && (sp.egress ?? []).length) iso.allowOut = true;
      isolation.set(t, iso);
    }
    // Peers outside the namespaces (anyone, IP blocks, every namespace) get one box as a source and
    // another as a destination, so policy edges always run left to right.
    const peersOf = (list: any[] | undefined, dir: 'in' | 'out'): string[] => {
      const side = dir === 'in' ? 'from' : 'to';
      // A rule with no peers allows anyone.
      if (!list?.length)
        return [
          add({ id: refKey(pol.cluster, 'anypeer', side, 'any'), cluster: pol.cluster, resource: 'anypeer', kind: dir === 'in' ? 'Any source' : 'Any destination', namespace: '', name: 'Anyone', tone: 'neutral', status: 'any pod, any address', virtual: true }),
        ];
      const out: string[] = [];
      for (const p of list) {
        if (p.ipBlock) {
          out.push(
            add({
              id: refKey(pol.cluster, 'ipblocks', side, p.ipBlock.cidr),
              cluster: pol.cluster,
              resource: 'ipblocks',
              kind: dir === 'in' ? 'IP block (source)' : 'IP block (destination)',
              namespace: '',
              name: p.ipBlock.cidr,
              tone: 'neutral',
              status: p.ipBlock.except?.length ? `except ${p.ipBlock.except.join(', ')}` : p.ipBlock.cidr === '0.0.0.0/0' ? 'any address' : 'addresses',
              virtual: true,
            })
          );
          continue;
        }
        const inNs = p.namespaceSelector
          ? namespaces.filter((n) => n.cluster === pol.cluster && selects(p.namespaceSelector, nsLabels.get(`${n.cluster}/${n.obj.metadata.name}`))).map((n) => n.obj.metadata.name)
          : [ns];
        if (p.namespaceSelector && (!p.podSelector || isEmptySel(p.podSelector))) {
          // Whole namespaces: one box each (or one for "every namespace").
          if (isEmptySel(p.namespaceSelector)) {
            out.push(add({ id: refKey(pol.cluster, 'anypeer', side, 'every-namespace'), cluster: pol.cluster, resource: 'anypeer', kind: 'Namespaces', namespace: '', name: 'Every namespace', tone: 'neutral', status: 'any pod in the cluster', virtual: true }));
          } else {
            for (const n of inNs) out.push(nsBox(pol.cluster, n, 'every pod'));
          }
          continue;
        }
        if (!p.namespaceSelector && isEmptySel(p.podSelector)) {
          out.push(nsBox(pol.cluster, ns, 'every pod'));
          continue;
        }
        for (const n of inNs) out.push(...boxesIn(pol.cluster, n).filter((b) => selects(p.podSelector ?? {}, podLabels.get(b))));
      }
      return out;
    };
    if (types.includes('Ingress'))
      for (const r of sp.ingress ?? []) {
        const label = `allows ${portsText(r.ports)}`;
        for (const peer of peersOf(r.from, 'in')) for (const t of targets) edge(peer, t, label, 'policy', name);
      }
    if (types.includes('Egress'))
      for (const r of sp.egress ?? []) {
        const label = `egress ${portsText(r.ports)}`;
        for (const peer of peersOf(r.to, 'out')) for (const t of targets) edge(t, peer, label, 'policy', name);
      }
  }
  for (const [id, iso] of isolation) {
    const n = nodes.get(id);
    if (!n) continue;
    n.info.push(['Ingress policies', iso.ingress.join(', ') || 'none (open)'], ['Egress policies', iso.egress.join(', ') || 'none (open)']);
    const flags = [
      iso.ingress.length ? (iso.allowIn ? 'ingress restricted' : 'ingress denied') : '',
      iso.egress.length ? (iso.allowOut ? 'egress restricted' : 'egress denied') : '',
    ].filter(Boolean);
    if (flags.length) n.status = `${n.status} · ${flags.join(', ')}`;
  }

  // Workloads and Services that nothing routes to and no policy mentions are noise here.
  if (L.connectedOnly) for (const n of Array.from(nodes.values())) if (!linked.has(n.id)) nodes.delete(n.id);

  return { generatedAt: Date.now(), nodes: Array.from(nodes.values()), edges: Array.from(edges.values()).filter((e) => nodes.has(e.source) && nodes.has(e.target)), truncated: [] };
}

