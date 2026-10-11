// The map: the current objects of the chosen kinds, each with a status, and the edges between them —
// owners, selectors, routes, the ConfigMaps / Secrets / claims workloads use, storage bindings, RBAC
// bindings and Flux installs. Everything comes from the k8sobjects pulls in OpenSearch; Secrets are
// never collected, so a Secret shows only as a dashed box that something points at.
import type { OpenSearchClient } from '../../../src/core/server';
import { KIND_BY_KIND, KIND_BY_RESOURCE, MapEdge, MapNode, MapResponse, ScopeResponse, Tone, refKey } from '../common';
import type { MapConfig } from '.';
import { Obj, currentObjects } from './store';

// Each kind's search returns at most this many documents.
const CAP = 10000;

export async function scope(client: OpenSearchClient, config: MapConfig): Promise<ScopeResponse> {
  const ns = await currentObjects(client, config.logsIndex, 'namespaces');
  const clusters = Array.from(new Set(ns.map((n) => n.cluster))).sort((a, b) => (a === config.hubCluster ? -1 : b === config.hubCluster ? 1 : a.localeCompare(b)));
  return {
    hub: config.hubCluster,
    clusters,
    namespaces: ns.map((n) => ({ cluster: n.cluster, name: n.obj.metadata.name })).sort((a, b) => a.name.localeCompare(b.name) || a.cluster.localeCompare(b.cluster)),
  };
}

// ── Status ─────────────────────────────────────────────────────────────────────────────────

type Status = { tone: Tone; status: string };
const cond = (o: any, type: string) => (o.status?.conditions ?? []).find((c: any) => c.type === type);
const BAD_WAIT = /CrashLoopBackOff|ImagePullBackOff|ErrImagePull|CreateContainerConfigError|CreateContainerError|InvalidImageName|RunContainerError/;

function podStatus(p: any): Status {
  if (p.metadata.deletionTimestamp) return { tone: 'warning', status: 'Terminating' };
  const cs: any[] = [...(p.status?.initContainerStatuses ?? []), ...(p.status?.containerStatuses ?? [])];
  const restarts = (p.status?.containerStatuses ?? []).reduce((n: number, c: any) => n + (c.restartCount ?? 0), 0);
  const waiting = cs.map((c) => c.state?.waiting?.reason).find((r) => r && BAD_WAIT.test(r));
  if (waiting) return { tone: 'critical', status: waiting };
  const phase = p.status?.phase ?? 'Unknown';
  if (phase === 'Succeeded') return { tone: 'neutral', status: 'Completed' };
  if (phase === 'Failed') return { tone: 'critical', status: p.status?.reason ?? 'Failed' };
  if (phase === 'Pending') return { tone: 'warning', status: cs.map((c) => c.state?.waiting?.reason).find(Boolean) ?? 'Pending' };
  const main = p.status?.containerStatuses ?? [];
  const ready = main.filter((c: any) => c.ready).length;
  const r = restarts ? ` · ${restarts} restart${restarts > 1 ? 's' : ''}` : '';
  if (phase === 'Running' && ready < main.length) return { tone: 'warning', status: `Running ${ready}/${main.length}${r}` };
  return { tone: phase === 'Running' ? 'healthy' : 'warning', status: `${phase}${r}` };
}

function replicas(desired: number, ready: number, extra?: Status): Status {
  if (extra) return extra;
  if (desired === 0) return { tone: 'neutral', status: 'Scaled to 0' };
  if (ready < desired) return { tone: ready === 0 ? 'critical' : 'warning', status: `${ready}/${desired} ready` };
  return { tone: 'healthy', status: `${ready}/${desired} ready` };
}

function fluxStatus(o: any): Status {
  if (o.spec?.suspend) return { tone: 'neutral', status: 'Suspended' };
  const c = cond(o, 'Ready');
  if (!c) return { tone: 'warning', status: 'Not reconciled' };
  if (c.status === 'True') return { tone: 'healthy', status: 'Ready' };
  if (c.status === 'False') return { tone: 'critical', status: c.reason ?? 'Not ready' };
  return { tone: 'warning', status: c.reason ?? 'Reconciling' };
}

function statusOf(resource: string, o: any, attributes: Record<string, any>): Status {
  const s = o.status ?? {};
  switch (resource) {
    case 'pods':
      return podStatus(o);
    case 'deployments': {
      const stuck = cond(o, 'Progressing')?.reason === 'ProgressDeadlineExceeded';
      return replicas(o.spec?.replicas ?? 1, s.readyReplicas ?? 0, stuck ? { tone: 'critical', status: 'Rollout stuck' } : undefined);
    }
    case 'statefulsets':
    case 'replicasets':
      return replicas(o.spec?.replicas ?? 1, s.readyReplicas ?? 0);
    case 'daemonsets':
      return replicas(s.desiredNumberScheduled ?? 0, s.numberReady ?? 0);
    case 'jobs':
      if ((s.conditions ?? []).some((c: any) => c.type === 'Failed' && c.status === 'True')) return { tone: 'critical', status: 'Failed' };
      if ((s.conditions ?? []).some((c: any) => c.type === 'Complete' && c.status === 'True')) return { tone: 'healthy', status: 'Complete' };
      return { tone: 'neutral', status: s.active ? 'Running' : 'Pending' };
    case 'cronjobs':
      return o.spec?.suspend ? { tone: 'neutral', status: 'Suspended' } : { tone: 'healthy', status: o.spec?.schedule ?? 'Scheduled' };
    case 'services':
      return { tone: 'healthy', status: o.spec?.type ?? 'ClusterIP' };
    case 'ingresses':
      return { tone: 'healthy', status: (o.spec?.rules ?? []).map((r: any) => r.host).filter(Boolean).join(', ') || 'Any host' };
    case 'persistentvolumeclaims':
      return { tone: s.phase === 'Bound' ? 'healthy' : s.phase === 'Lost' ? 'critical' : 'warning', status: s.phase ?? 'Pending' };
    case 'persistentvolumes':
      return { tone: s.phase === 'Bound' || s.phase === 'Available' ? 'healthy' : s.phase === 'Failed' ? 'critical' : 'warning', status: s.phase ?? 'Unknown' };
    case 'storageclasses':
      return { tone: 'neutral', status: o.metadata.annotations?.['storageclass.kubernetes.io/is-default-class'] === 'true' ? 'Default' : o.provisioner ?? '' };
    case 'configmaps': {
      const keys = (attributes['k8s.configmap.keys'] ?? []).length + (attributes['k8s.configmap.binary_keys'] ?? []).length;
      return { tone: 'neutral', status: `${keys} key${keys === 1 ? '' : 's'}` };
    }
    case 'horizontalpodautoscalers': {
      const active = cond(o, 'ScalingActive');
      if (active?.status === 'False') return { tone: 'warning', status: active.reason ?? 'Not scaling' };
      return { tone: 'healthy', status: `${s.currentReplicas ?? '?'} → ${s.desiredReplicas ?? '?'} (${o.spec?.minReplicas ?? 1}–${o.spec?.maxReplicas ?? '?'})` };
    }
    case 'poddisruptionbudgets':
      return (s.disruptionsAllowed ?? 0) > 0 ? { tone: 'healthy', status: `${s.disruptionsAllowed} disruption${s.disruptionsAllowed > 1 ? 's' : ''} allowed` } : { tone: 'warning', status: 'No disruptions allowed' };
    case 'nodes': {
      const ready = cond(o, 'Ready');
      if (ready?.status !== 'True') return { tone: 'critical', status: 'NotReady' };
      return o.spec?.unschedulable ? { tone: 'warning', status: 'Cordoned' } : { tone: 'healthy', status: 'Ready' };
    }
    case 'helmreleases':
    case 'kustomizations':
    case 'helmcharts':
    case 'helmrepositories':
    case 'gitrepositories':
    case 'ocirepositories':
      // HelmRepositories of type oci have no Ready condition: they're only an address.
      if (resource === 'helmrepositories' && o.spec?.type === 'oci') return { tone: 'neutral', status: 'OCI' };
      return fluxStatus(o);
    case 'networkpolicies':
      return { tone: 'neutral', status: (o.spec?.policyTypes ?? ['Ingress']).join(' + ') };
    case 'rolebindings':
      return { tone: 'neutral', status: `${o.roleRef?.kind ?? ''} ${o.roleRef?.name ?? ''}`.trim() };
    default:
      return { tone: 'neutral', status: '' };
  }
}

// ── Details ────────────────────────────────────────────────────────────────────────────────

const images = (spec: any) => Array.from(new Set([...(spec?.initContainers ?? []), ...(spec?.containers ?? [])].map((c: any) => c.image))).join(', ');

function infoOf(resource: string, o: any, attributes: Record<string, any>): Array<[string, string]> {
  const s = o.status ?? {};
  const sp = o.spec ?? {};
  const rows: Array<[string, string | undefined]> = [];
  switch (resource) {
    case 'pods':
      rows.push(['Node', sp.nodeName], ['Pod IP', s.podIP], ['Phase', s.phase], ['QoS', s.qosClass]);
      rows.push(['Restarts', String((s.containerStatuses ?? []).reduce((n: number, c: any) => n + (c.restartCount ?? 0), 0))], ['Images', images(sp)]);
      break;
    case 'deployments':
    case 'statefulsets':
    case 'replicasets':
      rows.push(['Replicas', `${s.readyReplicas ?? 0} ready / ${sp.replicas ?? 1} desired`], ['Strategy', sp.strategy?.type ?? sp.updateStrategy?.type], ['Images', images(sp.template?.spec)]);
      break;
    case 'daemonsets':
      rows.push(['Pods', `${s.numberReady ?? 0} ready / ${s.desiredNumberScheduled ?? 0} scheduled`], ['Images', images(sp.template?.spec)]);
      break;
    case 'jobs':
      rows.push(['Succeeded', String(s.succeeded ?? 0)], ['Failed', String(s.failed ?? 0)], ['Completions', String(sp.completions ?? 1)], ['Images', images(sp.template?.spec)]);
      break;
    case 'cronjobs':
      rows.push(['Schedule', sp.schedule], ['Last run', s.lastScheduleTime], ['Images', images(sp.jobTemplate?.spec?.template?.spec)]);
      break;
    case 'services':
      rows.push(['Type', sp.type], ['Cluster IP', sp.clusterIP], ['Ports', (sp.ports ?? []).map((p: any) => `${p.port}${p.targetPort && p.targetPort !== p.port ? `→${p.targetPort}` : ''}/${p.protocol ?? 'TCP'}`).join(', ')]);
      rows.push(['Selector', Object.entries(sp.selector ?? {}).map(([k, v]) => `${k}=${v}`).join(', ') || 'none']);
      break;
    case 'ingresses':
      rows.push(['Class', sp.ingressClassName], ['Hosts', (sp.rules ?? []).map((r: any) => r.host).filter(Boolean).join(', ')], ['TLS', (sp.tls ?? []).length ? 'yes' : 'no']);
      break;
    case 'persistentvolumeclaims':
      rows.push(['Status', s.phase], ['Capacity', s.capacity?.storage ?? sp.resources?.requests?.storage], ['Access', (sp.accessModes ?? []).join(', ')], ['StorageClass', sp.storageClassName], ['Volume', sp.volumeName]);
      break;
    case 'persistentvolumes':
      rows.push(['Status', s.phase], ['Capacity', sp.capacity?.storage], ['Reclaim', sp.persistentVolumeReclaimPolicy], ['StorageClass', sp.storageClassName]);
      break;
    case 'storageclasses':
      rows.push(['Provisioner', o.provisioner], ['Reclaim', o.reclaimPolicy], ['Binding', o.volumeBindingMode]);
      break;
    case 'configmaps':
      // Values are never collected, only key names.
      rows.push(['Keys', [...(attributes['k8s.configmap.keys'] ?? []), ...(attributes['k8s.configmap.binary_keys'] ?? [])].join(', ') || 'none']);
      break;
    case 'horizontalpodautoscalers':
      rows.push(['Target', `${sp.scaleTargetRef?.kind} ${sp.scaleTargetRef?.name}`], ['Replicas', `${s.currentReplicas ?? '?'} now, ${sp.minReplicas ?? 1}–${sp.maxReplicas} allowed`]);
      break;
    case 'poddisruptionbudgets':
      rows.push(['Min available', sp.minAvailable !== undefined ? String(sp.minAvailable) : undefined], ['Max unavailable', sp.maxUnavailable !== undefined ? String(sp.maxUnavailable) : undefined], ['Healthy', `${s.currentHealthy ?? 0} / ${s.desiredHealthy ?? 0}`]);
      break;
    case 'nodes':
      rows.push(['Kubelet', s.nodeInfo?.kubeletVersion], ['OS', s.nodeInfo?.osImage], ['Runtime', s.nodeInfo?.containerRuntimeVersion], ['Internal IP', (s.addresses ?? []).find((a: any) => a.type === 'InternalIP')?.address]);
      break;
    case 'helmreleases':
      rows.push(['Chart', sp.chart?.spec?.chart ?? sp.chartRef?.name], ['Version', s.history?.[0]?.chartVersion ?? sp.chart?.spec?.version], ['Target namespace', sp.targetNamespace], ['Message', cond(o, 'Ready')?.message]);
      break;
    case 'kustomizations':
      rows.push(['Path', sp.path], ['Revision', s.lastAppliedRevision], ['Message', cond(o, 'Ready')?.message]);
      break;
    case 'helmcharts':
    case 'helmrepositories':
    case 'gitrepositories':
    case 'ocirepositories':
      rows.push(['URL', sp.url ?? sp.chart], ['Revision', s.artifact?.revision], ['Message', cond(o, 'Ready')?.message]);
      break;
    case 'serviceaccounts':
      rows.push(['Image pull secrets', (o.imagePullSecrets ?? []).map((x: any) => x.name).join(', ') || 'none']);
      break;
    case 'roles':
      rows.push(['Rules', String((o.rules ?? []).length)]);
      break;
    case 'rolebindings':
      rows.push(['Role', `${o.roleRef?.kind} ${o.roleRef?.name}`], ['Subjects', (o.subjects ?? []).map((x: any) => `${x.kind} ${x.name}`).join(', ')]);
      break;
    case 'networkpolicies':
      rows.push(['Pods', Object.keys(sp.podSelector?.matchLabels ?? {}).length || (sp.podSelector?.matchExpressions ?? []).length ? 'selected by labels' : 'every pod in the namespace'], ['Types', (sp.policyTypes ?? []).join(', ')]);
      break;
  }
  return rows.filter((r): r is [string, string] => !!r[1]);
}

// ── Relations ──────────────────────────────────────────────────────────────────────────────

const matchSelector = (sel: any, labels: Record<string, string> | undefined) => {
  if (!sel) return false;
  const ml: Record<string, string> = sel.matchLabels ?? (sel.matchExpressions ? {} : sel);
  const exprs: any[] = sel.matchExpressions ?? [];
  if (!Object.keys(ml).length && !exprs.length) return false;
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
};

// The pod spec an object stamps pods from.
const podSpecOf = (resource: string, o: any) =>
  resource === 'pods' ? o.spec : resource === 'cronjobs' ? o.spec?.jobTemplate?.spec?.template?.spec : o.spec?.template?.spec;

// The ConfigMaps, Secrets, claims and service account a pod spec uses. kube-root-ca.crt is in every
// pod (the projected service-account token); it would only add an edge from everything.
function podRefs(spec: any) {
  const cm = new Set<string>();
  const secret = new Set<string>();
  const pvc = new Set<string>();
  for (const v of spec?.volumes ?? []) {
    if (v.configMap?.name) cm.add(v.configMap.name);
    if (v.secret?.secretName) secret.add(v.secret.secretName);
    if (v.persistentVolumeClaim?.claimName) pvc.add(v.persistentVolumeClaim.claimName);
    for (const s of v.projected?.sources ?? []) {
      if (s.configMap?.name) cm.add(s.configMap.name);
      if (s.secret?.name) secret.add(s.secret.name);
    }
  }
  for (const c of [...(spec?.initContainers ?? []), ...(spec?.containers ?? [])]) {
    for (const e of c.env ?? []) {
      if (e.valueFrom?.configMapKeyRef?.name) cm.add(e.valueFrom.configMapKeyRef.name);
      if (e.valueFrom?.secretKeyRef?.name) secret.add(e.valueFrom.secretKeyRef.name);
    }
    for (const e of c.envFrom ?? []) {
      if (e.configMapRef?.name) cm.add(e.configMapRef.name);
      if (e.secretRef?.name) secret.add(e.secretRef.name);
    }
  }
  for (const s of spec?.imagePullSecrets ?? []) if (s.name) secret.add(s.name);
  cm.delete('kube-root-ca.crt');
  return { cm, secret, pvc, sa: spec?.serviceAccountName as string | undefined };
}

const instanceOf = (labels: Record<string, string>) =>
  labels['app.kubernetes.io/instance'] ?? labels['helm.toolkit.fluxcd.io/name'] ?? labels['app.kubernetes.io/name'] ?? labels.app ?? labels['k8s-app'];

export async function map(client: OpenSearchClient, config: MapConfig, q: { clusters?: string[]; namespaces?: string[]; kinds: string[] }): Promise<MapResponse> {
  const wanted = q.kinds.filter((r) => KIND_BY_RESOURCE.has(r));
  const showSecrets = wanted.includes('secrets');
  const loaded = await Promise.all(
    wanted
      .filter((r) => r !== 'secrets')
      .map(async (resource) => {
        const namespaced = KIND_BY_RESOURCE.get(resource)!.namespaced;
        const objs = await currentObjects(client, config.logsIndex, resource, { clusters: q.clusters, namespaces: namespaced ? q.namespaces : undefined });
        return { resource, objs };
      })
  );
  const truncated = loaded.filter((l) => l.objs.length >= CAP).map((l) => l.resource);

  const nodes = new Map<string, MapNode>();
  const objOf = new Map<string, Obj>();
  const byUid = new Map<string, string>();
  for (const { resource, objs } of loaded) {
    for (const o of objs) {
      const m = o.obj.metadata;
      // ReplicaSets left behind by earlier rollouts (scaled to 0, nothing running): history, not structure.
      if (resource === 'replicasets' && !(o.obj.spec?.replicas ?? 0) && !(o.obj.status?.replicas ?? 0)) continue;
      const id = refKey(o.cluster, resource, m.namespace ?? '', m.name);
      const st = statusOf(resource, o.obj, o.attributes);
      const labels: Record<string, string> = m.labels ?? {};
      nodes.set(id, {
        id,
        cluster: o.cluster,
        resource,
        kind: o.obj.kind ?? KIND_BY_RESOURCE.get(resource)!.kind,
        namespace: m.namespace ?? '',
        name: m.name,
        tone: st.tone,
        status: st.status,
        node: resource === 'pods' ? o.obj.spec?.nodeName : resource === 'nodes' ? m.name : undefined,
        instance: instanceOf(labels),
        created: m.creationTimestamp,
        labels,
        info: infoOf(resource, o.obj, o.attributes),
      });
      objOf.set(id, o);
      if (m.uid) byUid.set(`${o.cluster}/${m.uid}`, id);
    }
  }

  const edges = new Map<string, MapEdge>();
  const edge = (source: string | undefined, target: string | undefined, label: string) => {
    if (!source || !target || source === target || !nodes.has(source) || !nodes.has(target)) return;
    const id = `${source}->${target}:${label}`;
    if (!edges.has(id)) edges.set(id, { id, source, target, label });
  };
  const has = (cluster: string, resource: string, ns: string, name: string) => {
    const id = refKey(cluster, resource, ns, name);
    return nodes.has(id) ? id : undefined;
  };
  // A Secret is never collected: draw the reference to it as a dashed box.
  const secret = (cluster: string, ns: string, name: string) => {
    if (!showSecrets) return undefined;
    const id = refKey(cluster, 'secrets', ns, name);
    if (!nodes.has(id)) {
      nodes.set(id, { id, cluster, resource: 'secrets', kind: 'Secret', namespace: ns, name, tone: 'neutral', status: 'not collected', labels: {}, info: [['Note', 'Secrets are never collected; this one is referenced.']], missing: true });
    }
    return id;
  };

  const pods = Array.from(nodes.values()).filter((n) => n.resource === 'pods');
  const podsIn = new Map<string, MapNode[]>();
  for (const p of pods) podsIn.set(`${p.cluster}/${p.namespace}`, [...(podsIn.get(`${p.cluster}/${p.namespace}`) ?? []), p]);
  const controllerIn = (id: string) => {
    const o = objOf.get(id)!;
    const ref = (o.obj.metadata.ownerReferences ?? []).find((r: any) => r.controller);
    return ref ? byUid.get(`${o.cluster}/${ref.uid}`) : undefined;
  };

  for (const n of Array.from(nodes.values())) {
    const o = objOf.get(n.id);
    if (!o) continue;
    const { cluster, namespace: ns } = n;
    const obj = o.obj;
    // Owners.
    for (const r of obj.metadata.ownerReferences ?? []) edge(byUid.get(`${cluster}/${r.uid}`), n.id, 'owns');
    // What the pod template uses — drawn from the top of the chain (the Deployment, not each Pod).
    const spec = podSpecOf(n.resource, obj);
    if (spec && !controllerIn(n.id)) {
      const r = podRefs(spec);
      r.cm.forEach((name) => edge(n.id, has(cluster, 'configmaps', ns, name), 'uses'));
      r.secret.forEach((name) => edge(n.id, secret(cluster, ns, name), 'uses'));
      r.pvc.forEach((name) => edge(n.id, has(cluster, 'persistentvolumeclaims', ns, name), 'mounts'));
      if (r.sa) edge(n.id, has(cluster, 'serviceaccounts', ns, r.sa), 'runs as');
    }
    switch (n.resource) {
      case 'pods':
        if (obj.spec?.nodeName) edge(n.id, has(cluster, 'nodes', '', obj.spec.nodeName), 'runs on');
        break;
      case 'services': {
        const sel = obj.spec?.selector;
        if (sel && Object.keys(sel).length) {
          const hit = (podsIn.get(`${cluster}/${ns}`) ?? []).filter((p) => matchSelector(sel, p.labels));
          hit.forEach((p) => edge(n.id, p.id, 'selects'));
          if (!hit.length && wanted.includes('pods') && obj.spec?.type !== 'ExternalName') Object.assign(n, { tone: 'warning', status: 'No matching pods' });
        }
        break;
      }
      case 'ingresses': {
        const backs = [obj.spec?.defaultBackend, ...(obj.spec?.rules ?? []).flatMap((r: any) => (r.http?.paths ?? []).map((p: any) => p.backend))];
        let missing = 0;
        for (const b of backs) {
          if (!b?.service?.name) continue;
          const t = has(cluster, 'services', ns, b.service.name);
          if (t) edge(n.id, t, 'routes to');
          else missing++;
        }
        if (missing && wanted.includes('services')) Object.assign(n, { tone: 'warning', status: 'Backend missing' });
        break;
      }
      case 'horizontalpodautoscalers': {
        const t = obj.spec?.scaleTargetRef;
        const def = t && KIND_BY_KIND.get(t.kind);
        if (def) edge(n.id, has(cluster, def.resource, ns, t.name), 'scales');
        break;
      }
      case 'poddisruptionbudgets':
        (podsIn.get(`${cluster}/${ns}`) ?? []).filter((p) => matchSelector(obj.spec?.selector, p.labels)).forEach((p) => edge(n.id, p.id, 'protects'));
        break;
      case 'networkpolicies':
        // An empty selector means every pod in the namespace: an edge to each would only be noise.
        (podsIn.get(`${cluster}/${ns}`) ?? []).filter((p) => matchSelector(obj.spec?.podSelector, p.labels)).forEach((p) => edge(n.id, p.id, 'applies to'));
        break;
      case 'persistentvolumeclaims':
        if (obj.spec?.volumeName) edge(n.id, has(cluster, 'persistentvolumes', '', obj.spec.volumeName), 'bound to');
        else if (obj.spec?.storageClassName) edge(n.id, has(cluster, 'storageclasses', '', obj.spec.storageClassName), 'class');
        break;
      case 'persistentvolumes':
        if (obj.spec?.storageClassName) edge(n.id, has(cluster, 'storageclasses', '', obj.spec.storageClassName), 'class');
        break;
      case 'rolebindings':
        if (obj.roleRef?.kind === 'Role') edge(n.id, has(cluster, 'roles', ns, obj.roleRef.name), 'grants');
        for (const s of obj.subjects ?? []) if (s.kind === 'ServiceAccount') edge(n.id, has(cluster, 'serviceaccounts', s.namespace ?? ns, s.name), 'binds');
        break;
      case 'serviceaccounts':
        for (const s of obj.imagePullSecrets ?? []) edge(n.id, secret(cluster, ns, s.name), 'pulls with');
        break;
      case 'helmreleases': {
        const src = obj.spec?.chart?.spec?.sourceRef ?? obj.spec?.chartRef;
        const def = src && KIND_BY_KIND.get(src.kind);
        if (def) edge(n.id, has(cluster, def.resource, src.namespace ?? ns, src.name), 'source');
        const chart = obj.status?.helmChart as string | undefined;
        if (chart?.includes('/')) edge(n.id, has(cluster, 'helmcharts', chart.split('/')[0], chart.split('/')[1]), 'chart');
        break;
      }
      case 'helmcharts':
      case 'kustomizations': {
        const src = obj.spec?.sourceRef;
        const def = src && KIND_BY_KIND.get(src.kind);
        if (def) edge(n.id, has(cluster, def.resource, src.namespace ?? ns, src.name), 'source');
        break;
      }
    }
    // What Flux installed: the top of each chain, by the labels the controllers stamp.
    if (!controllerIn(n.id)) {
      const l = n.labels;
      if (l['helm.toolkit.fluxcd.io/name']) edge(has(cluster, 'helmreleases', l['helm.toolkit.fluxcd.io/namespace'] ?? ns, l['helm.toolkit.fluxcd.io/name']), n.id, 'installs');
      if (l['kustomize.toolkit.fluxcd.io/name']) edge(has(cluster, 'kustomizations', l['kustomize.toolkit.fluxcd.io/namespace'] ?? ns, l['kustomize.toolkit.fluxcd.io/name']), n.id, 'applies');
    }
  }

  // Cluster-scoped objects (Nodes, PersistentVolumes, StorageClasses) belong to no namespace: with a
  // namespace chosen, keep only those something in it points at.
  if (q.namespaces?.length) {
    const linked = new Set<string>();
    edges.forEach((e) => (linked.add(e.source), linked.add(e.target)));
    for (const n of Array.from(nodes.values())) if (!n.namespace && !linked.has(n.id)) nodes.delete(n.id);
  }

  return { generatedAt: Date.now(), nodes: Array.from(nodes.values()), edges: Array.from(edges.values()), truncated };
}
