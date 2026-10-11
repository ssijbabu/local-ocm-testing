// Table rows per kind: kubectl's columns (and those of the CRDs Fleet Console knows), rendered on the
// server so the browser gets cells, not objects; plus a tone (healthy / warning / critical) per row,
// kubectl's idea of a problem — what "Show all" hides when it is off.
import type { Cell, Column, Tone } from '../common';

export interface Rendered {
  cells: Record<string, Cell>;
  tone: Tone;
}

type Renderer = { columns: Column[]; render: (o: any, extra: Extra) => Rendered };

// What a row may show beyond the object itself.
export interface Extra {
  // Metrics, when the kind has them (pods, nodes): CPU in cores, memory in bytes.
  cpu?: number;
  memory?: number;
  // Collector attributes (a ConfigMap's key names).
  attributes?: Record<string, any>;
}

const AGE: Column = { id: 'age', label: 'Age', width: 70 };
const t = (text: string | number | undefined, sort?: number | string, tone?: Tone): Cell => ({ text: text === undefined || text === '' ? '—' : String(text), sort, tone });

export function age(iso?: string): string {
  const ms = iso ? Date.now() - Date.parse(iso) : NaN;
  if (!isFinite(ms)) return '—';
  const s = Math.max(0, ms / 1000);
  if (s < 60) return `${Math.floor(s)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60) ? `${Math.floor((s % 3600) / 60)}m` : ''}`;
  return `${Math.floor(s / 86400)}d${Math.floor((s % 86400) / 3600) ? `${Math.floor((s % 86400) / 3600)}h` : ''}`;
}
const ageCell = (o: any): Cell => t(age(o.metadata?.creationTimestamp), Date.parse(o.metadata?.creationTimestamp ?? '') || 0);

const cond = (o: any, type: string) => (o.status?.conditions ?? []).find((c: any) => c.type === type);
const worst = (...tones: Tone[]): Tone => (tones.includes('critical') ? 'critical' : tones.includes('warning') ? 'warning' : tones.includes('healthy') ? 'healthy' : 'neutral');

export function cores(v?: number) {
  if (v === undefined) return '—';
  return v < 1 ? `${Math.round(v * 1000)}m` : `${v.toFixed(2)}`;
}
export function bytes(v?: number) {
  if (v === undefined) return '—';
  const u = ['B', 'Ki', 'Mi', 'Gi', 'Ti'];
  let i = 0;
  let n = v;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)}${u[i]}`;
}

// ── Pods: kubectl's STATUS logic ─────────────────────────────────────────────────────────────
export function podStatus(p: any): { text: string; tone: Tone; restarts: number; ready: string } {
  const statuses: any[] = p.status?.containerStatuses ?? [];
  const inits: any[] = p.status?.initContainerStatuses ?? [];
  const containers = p.spec?.containers?.length ?? statuses.length;
  const ready = statuses.filter((s) => s.ready).length;
  const restarts = [...statuses, ...inits].reduce((n, s) => n + (s.restartCount ?? 0), 0);
  let reason: string = p.status?.reason || p.status?.phase || 'Unknown';
  for (const s of inits) {
    if (s.state?.terminated && s.state.terminated.exitCode !== 0) reason = `Init:${s.state.terminated.reason || 'Error'}`;
    else if (s.state?.waiting?.reason && s.state.waiting.reason !== 'PodInitializing') reason = `Init:${s.state.waiting.reason}`;
    else if (!s.ready && !s.state?.terminated) reason = `Init:${inits.indexOf(s)}/${inits.length}`;
    else continue;
    break;
  }
  if (!reason.startsWith('Init:')) {
    for (const s of statuses) {
      if (s.state?.waiting?.reason) reason = s.state.waiting.reason;
      else if (s.state?.terminated?.reason) reason = s.state.terminated.reason;
    }
  }
  if (p.metadata?.deletionTimestamp) reason = 'Terminating';
  const bad = /CrashLoopBackOff|Error|ImagePull|ErrImage|CreateContainer|OOMKilled|Failed|Evicted|InvalidImageName|Init:(?!\d)/;
  const tone: Tone = bad.test(reason) ? 'critical' : reason === 'Running' && ready === containers ? 'healthy' : reason === 'Succeeded' || reason === 'Completed' ? 'healthy' : 'warning';
  return { text: reason, tone, restarts, ready: `${ready}/${containers}` };
}

const pods: Renderer = {
  columns: [
    { id: 'ready', label: 'Ready', width: 64 },
    { id: 'status', label: 'Status', width: 150 },
    { id: 'restarts', label: 'Restarts', width: 80, numeric: true },
    { id: 'cpu', label: 'CPU', width: 70, numeric: true },
    { id: 'memory', label: 'Memory', width: 80, numeric: true },
    { id: 'node', label: 'Node', width: 190 },
    { id: 'ip', label: 'IP', width: 110 },
    AGE,
  ],
  render(p, x) {
    const s = podStatus(p);
    const lastRestart = [...(p.status?.containerStatuses ?? []), ...(p.status?.initContainerStatuses ?? [])].map((c: any) => c.lastState?.terminated?.finishedAt).filter(Boolean).sort().pop();
    return {
      tone: s.tone,
      cells: {
        ready: t(s.ready, s.ready),
        status: t(s.text, s.text, s.tone),
        restarts: t(s.restarts ? `${s.restarts}${lastRestart ? ` (${age(lastRestart)} ago)` : ''}` : '0', s.restarts, s.restarts > 5 ? 'warning' : undefined),
        cpu: t(cores(x.cpu), x.cpu ?? -1),
        memory: t(bytes(x.memory), x.memory ?? -1),
        node: t(p.spec?.nodeName),
        ip: t(p.status?.podIP),
        age: ageCell(p),
      },
    };
  },
};

// ── Workloads ───────────────────────────────────────────────────────────────────────────────
const deployments: Renderer = {
  columns: [
    { id: 'ready', label: 'Ready', width: 70 },
    { id: 'uptodate', label: 'Up-to-date', width: 90, numeric: true },
    { id: 'available', label: 'Available', width: 90, numeric: true },
    { id: 'images', label: 'Images', width: 260 },
    AGE,
  ],
  render(d) {
    const want = d.spec?.replicas ?? 1;
    const ready = d.status?.readyReplicas ?? 0;
    const progressing = cond(d, 'Progressing');
    const stalled = progressing?.status === 'False' || progressing?.reason === 'ProgressDeadlineExceeded';
    const tone: Tone = stalled ? 'critical' : ready < want ? 'warning' : 'healthy';
    return {
      tone,
      cells: {
        ready: t(`${ready}/${want}`, ready - want, tone === 'healthy' ? undefined : tone),
        uptodate: t(d.status?.updatedReplicas ?? 0, d.status?.updatedReplicas ?? 0),
        available: t(d.status?.availableReplicas ?? 0, d.status?.availableReplicas ?? 0),
        images: t((d.spec?.template?.spec?.containers ?? []).map((c: any) => c.image).join(', ')),
        age: ageCell(d),
      },
    };
  },
};

const statefulsets: Renderer = {
  columns: [{ id: 'ready', label: 'Ready', width: 70 }, { id: 'images', label: 'Images', width: 300 }, AGE],
  render(s) {
    const want = s.spec?.replicas ?? 1;
    const ready = s.status?.readyReplicas ?? 0;
    const tone: Tone = ready < want ? 'warning' : 'healthy';
    return { tone, cells: { ready: t(`${ready}/${want}`, ready - want, tone === 'healthy' ? undefined : tone), images: t((s.spec?.template?.spec?.containers ?? []).map((c: any) => c.image).join(', ')), age: ageCell(s) } };
  },
};

const daemonsets: Renderer = {
  columns: [
    { id: 'desired', label: 'Desired', width: 70, numeric: true },
    { id: 'current', label: 'Current', width: 70, numeric: true },
    { id: 'ready', label: 'Ready', width: 70, numeric: true },
    { id: 'uptodate', label: 'Up-to-date', width: 90, numeric: true },
    { id: 'available', label: 'Available', width: 80, numeric: true },
    { id: 'selector', label: 'Node selector', width: 180 },
    AGE,
  ],
  render(d) {
    const st = d.status ?? {};
    const tone: Tone = (st.numberReady ?? 0) < (st.desiredNumberScheduled ?? 0) ? 'warning' : 'healthy';
    const sel = Object.entries(d.spec?.template?.spec?.nodeSelector ?? {}).map(([k, v]) => `${k}=${v}`).join(',');
    return {
      tone,
      cells: {
        desired: t(st.desiredNumberScheduled ?? 0, st.desiredNumberScheduled ?? 0),
        current: t(st.currentNumberScheduled ?? 0, st.currentNumberScheduled ?? 0),
        ready: t(st.numberReady ?? 0, st.numberReady ?? 0, tone === 'healthy' ? undefined : tone),
        uptodate: t(st.updatedNumberScheduled ?? 0, st.updatedNumberScheduled ?? 0),
        available: t(st.numberAvailable ?? 0, st.numberAvailable ?? 0),
        selector: t(sel || '<none>'),
        age: ageCell(d),
      },
    };
  },
};

const replicasets: Renderer = {
  columns: [
    { id: 'desired', label: 'Desired', width: 70, numeric: true },
    { id: 'current', label: 'Current', width: 70, numeric: true },
    { id: 'ready', label: 'Ready', width: 70, numeric: true },
    { id: 'owner', label: 'Owner', width: 200 },
    AGE,
  ],
  render(r) {
    const want = r.spec?.replicas ?? 0;
    const ready = r.status?.readyReplicas ?? 0;
    const tone: Tone = ready < want ? 'warning' : want === 0 ? 'neutral' : 'healthy';
    const owner = r.metadata?.ownerReferences?.[0];
    return { tone, cells: { desired: t(want, want), current: t(r.status?.replicas ?? 0, r.status?.replicas ?? 0), ready: t(ready, ready), owner: t(owner ? `${owner.kind}/${owner.name}` : ''), age: ageCell(r) } };
  },
};

const jobs: Renderer = {
  columns: [
    { id: 'status', label: 'Status', width: 100 },
    { id: 'completions', label: 'Completions', width: 100 },
    { id: 'duration', label: 'Duration', width: 90 },
    AGE,
  ],
  render(j) {
    const failed = cond(j, 'Failed')?.status === 'True';
    const complete = cond(j, 'Complete')?.status === 'True';
    const tone: Tone = failed ? 'critical' : complete ? 'healthy' : 'warning';
    const start = Date.parse(j.status?.startTime ?? '');
    const end = Date.parse(j.status?.completionTime ?? '') || Date.now();
    const dur = isFinite(start) ? age(new Date(Date.now() - (end - start)).toISOString()) : '—';
    return {
      tone,
      cells: {
        status: t(failed ? 'Failed' : complete ? 'Complete' : j.spec?.suspend ? 'Suspended' : 'Running', undefined, tone),
        completions: t(`${j.status?.succeeded ?? 0}/${j.spec?.completions ?? 1}`),
        duration: t(dur),
        age: ageCell(j),
      },
    };
  },
};

const cronjobs: Renderer = {
  columns: [
    { id: 'schedule', label: 'Schedule', width: 120 },
    { id: 'suspend', label: 'Suspend', width: 80 },
    { id: 'active', label: 'Active', width: 70, numeric: true },
    { id: 'last', label: 'Last schedule', width: 110 },
    AGE,
  ],
  render(c) {
    return {
      tone: c.spec?.suspend ? 'neutral' : 'healthy',
      cells: {
        schedule: t(c.spec?.schedule),
        suspend: t(c.spec?.suspend ? 'True' : 'False'),
        active: t((c.status?.active ?? []).length, (c.status?.active ?? []).length),
        last: t(c.status?.lastScheduleTime ? `${age(c.status.lastScheduleTime)} ago` : '<none>', Date.parse(c.status?.lastScheduleTime ?? '') || 0),
        age: ageCell(c),
      },
    };
  },
};

const hpas: Renderer = {
  columns: [
    { id: 'ref', label: 'Reference', width: 200 },
    { id: 'targets', label: 'Targets', width: 160 },
    { id: 'min', label: 'Min', width: 50, numeric: true },
    { id: 'max', label: 'Max', width: 50, numeric: true },
    { id: 'replicas', label: 'Replicas', width: 80, numeric: true },
    AGE,
  ],
  render(h) {
    const cur = h.status?.currentReplicas ?? 0;
    const max = h.spec?.maxReplicas ?? 0;
    const tone: Tone = cur >= max && max > 0 ? 'warning' : 'healthy';
    const targets = (h.spec?.metrics ?? [])
      .map((m: any) => {
        const cm = (h.status?.currentMetrics ?? []).find((x: any) => x.resource?.name === m.resource?.name);
        const want = m.resource?.target?.averageUtilization;
        const now = cm?.resource?.current?.averageUtilization;
        return m.resource ? `${m.resource.name}: ${now ?? '?'}%/${want ?? '?'}%` : m.type;
      })
      .join(', ');
    return {
      tone,
      cells: {
        ref: t(`${h.spec?.scaleTargetRef?.kind}/${h.spec?.scaleTargetRef?.name}`),
        targets: t(targets),
        min: t(h.spec?.minReplicas ?? 1, h.spec?.minReplicas ?? 1),
        max: t(max, max),
        replicas: t(cur, cur, tone === 'warning' ? 'warning' : undefined),
        age: ageCell(h),
      },
    };
  },
};

const pdbs: Renderer = {
  columns: [
    { id: 'min', label: 'Min available', width: 110 },
    { id: 'max', label: 'Max unavailable', width: 120 },
    { id: 'allowed', label: 'Allowed disruptions', width: 140, numeric: true },
    AGE,
  ],
  render(p) {
    const allowed = p.status?.disruptionsAllowed ?? 0;
    return { tone: allowed === 0 ? 'warning' : 'healthy', cells: { min: t(p.spec?.minAvailable ?? 'N/A'), max: t(p.spec?.maxUnavailable ?? 'N/A'), allowed: t(allowed, allowed), age: ageCell(p) } };
  },
};

// ── Network ─────────────────────────────────────────────────────────────────────────────────
const services: Renderer = {
  columns: [
    { id: 'type', label: 'Type', width: 100 },
    { id: 'clusterip', label: 'Cluster-IP', width: 120 },
    { id: 'external', label: 'External-IP', width: 130 },
    { id: 'ports', label: 'Ports', width: 200 },
    { id: 'selector', label: 'Selector', width: 200 },
    AGE,
  ],
  render(s) {
    const ports = (s.spec?.ports ?? []).map((p: any) => `${p.port}${p.nodePort ? `:${p.nodePort}` : ''}/${p.protocol ?? 'TCP'}`).join(',');
    const ext = (s.status?.loadBalancer?.ingress ?? []).map((i: any) => i.ip || i.hostname).join(',') || (s.spec?.externalIPs ?? []).join(',');
    const pending = s.spec?.type === 'LoadBalancer' && !ext;
    return {
      tone: pending ? 'warning' : 'healthy',
      cells: {
        type: t(s.spec?.type),
        clusterip: t(s.spec?.clusterIP),
        external: t(ext || (pending ? '<pending>' : '<none>')),
        ports: t(ports),
        selector: t(Object.entries(s.spec?.selector ?? {}).map(([k, v]) => `${k}=${v}`).join(',') || '<none>'),
        age: ageCell(s),
      },
    };
  },
};

const endpointslices: Renderer = {
  columns: [
    { id: 'service', label: 'Service', width: 180 },
    { id: 'ports', label: 'Ports', width: 120 },
    { id: 'endpoints', label: 'Endpoints', width: 260 },
    { id: 'ready', label: 'Ready', width: 70 },
    AGE,
  ],
  render(e) {
    const eps: any[] = e.endpoints ?? [];
    const ready = eps.filter((x) => x.conditions?.ready !== false).length;
    return {
      tone: eps.length > 0 && ready === 0 ? 'warning' : 'healthy',
      cells: {
        service: t(e.metadata?.labels?.['kubernetes.io/service-name']),
        ports: t((e.ports ?? []).map((p: any) => p.port).join(',')),
        endpoints: t(eps.flatMap((x) => x.addresses ?? []).slice(0, 4).join(',') + (eps.length > 4 ? ` + ${eps.length - 4} more` : '')),
        ready: t(`${ready}/${eps.length}`),
        age: ageCell(e),
      },
    };
  },
};

const ingresses: Renderer = {
  columns: [
    { id: 'class', label: 'Class', width: 90 },
    { id: 'hosts', label: 'Hosts', width: 240 },
    { id: 'address', label: 'Address', width: 140 },
    { id: 'ports', label: 'Ports', width: 70 },
    AGE,
  ],
  render(i) {
    const hosts = (i.spec?.rules ?? []).map((r: any) => r.host || '*').join(',');
    const addr = (i.status?.loadBalancer?.ingress ?? []).map((x: any) => x.ip || x.hostname).join(',');
    return { tone: 'healthy', cells: { class: t(i.spec?.ingressClassName), hosts: t(hosts), address: t(addr), ports: t(i.spec?.tls?.length ? '80, 443' : '80'), age: ageCell(i) } };
  },
};

const networkpolicies: Renderer = {
  columns: [{ id: 'selector', label: 'Pod selector', width: 260 }, { id: 'types', label: 'Policy types', width: 140 }, AGE],
  render(n) {
    const sel = Object.entries(n.spec?.podSelector?.matchLabels ?? {}).map(([k, v]) => `${k}=${v}`).join(',');
    return { tone: 'healthy', cells: { selector: t(sel || '<all pods>'), types: t((n.spec?.policyTypes ?? []).join(', ')), age: ageCell(n) } };
  },
};

// ── Config and storage ──────────────────────────────────────────────────────────────────────
const configmaps: Renderer = {
  columns: [{ id: 'data', label: 'Data', width: 70, numeric: true }, { id: 'keys', label: 'Keys', width: 360 }, AGE],
  render(c, x) {
    const keys: string[] = [...(x.attributes?.['k8s.configmap.keys'] ?? []), ...(x.attributes?.['k8s.configmap.binary_keys'] ?? [])];
    return { tone: 'healthy', cells: { data: t(keys.length, keys.length), keys: t(keys.join(', ')), age: ageCell(c) } };
  },
};

const serviceaccounts: Renderer = {
  columns: [{ id: 'automount', label: 'Automount token', width: 130 }, AGE],
  render(s) {
    return { tone: 'healthy', cells: { automount: t(s.automountServiceAccountToken === false ? 'false' : 'true (default)'), age: ageCell(s) } };
  },
};

const resourcequotas: Renderer = {
  columns: [{ id: 'usage', label: 'Used / hard', width: 420 }, AGE],
  render(q) {
    const hard = q.status?.hard ?? q.spec?.hard ?? {};
    const used = q.status?.used ?? {};
    return { tone: 'healthy', cells: { usage: t(Object.keys(hard).map((k) => `${k}: ${used[k] ?? 0}/${hard[k]}`).join(', ')), age: ageCell(q) } };
  },
};

const pvcs: Renderer = {
  columns: [
    { id: 'status', label: 'Status', width: 80 },
    { id: 'volume', label: 'Volume', width: 240 },
    { id: 'capacity', label: 'Capacity', width: 80 },
    { id: 'access', label: 'Access modes', width: 100 },
    { id: 'class', label: 'Storage class', width: 110 },
    AGE,
  ],
  render(p) {
    const phase = p.status?.phase ?? 'Unknown';
    const tone: Tone = phase === 'Bound' ? 'healthy' : phase === 'Lost' ? 'critical' : 'warning';
    return {
      tone,
      cells: {
        status: t(phase, phase, tone),
        volume: t(p.spec?.volumeName),
        capacity: t(p.status?.capacity?.storage),
        access: t((p.spec?.accessModes ?? []).map((m: string) => m.replace('ReadWriteOnce', 'RWO').replace('ReadOnlyMany', 'ROX').replace('ReadWriteMany', 'RWX')).join(',')),
        class: t(p.spec?.storageClassName),
        age: ageCell(p),
      },
    };
  },
};

const pvs: Renderer = {
  columns: [
    { id: 'capacity', label: 'Capacity', width: 80 },
    { id: 'reclaim', label: 'Reclaim', width: 80 },
    { id: 'status', label: 'Status', width: 80 },
    { id: 'claim', label: 'Claim', width: 260 },
    { id: 'class', label: 'Storage class', width: 110 },
    AGE,
  ],
  render(p) {
    const phase = p.status?.phase ?? 'Unknown';
    const tone: Tone = phase === 'Bound' || phase === 'Available' ? 'healthy' : phase === 'Failed' ? 'critical' : 'warning';
    return {
      tone,
      cells: {
        capacity: t(p.spec?.capacity?.storage),
        reclaim: t(p.spec?.persistentVolumeReclaimPolicy),
        status: t(phase, phase, tone),
        claim: t(p.spec?.claimRef ? `${p.spec.claimRef.namespace}/${p.spec.claimRef.name}` : ''),
        class: t(p.spec?.storageClassName),
        age: ageCell(p),
      },
    };
  },
};

const storageclasses: Renderer = {
  columns: [
    { id: 'provisioner', label: 'Provisioner', width: 200 },
    { id: 'reclaim', label: 'Reclaim', width: 80 },
    { id: 'binding', label: 'Binding mode', width: 150 },
    { id: 'default', label: 'Default', width: 70 },
    AGE,
  ],
  render(s) {
    return {
      tone: 'healthy',
      cells: {
        provisioner: t(s.provisioner),
        reclaim: t(s.reclaimPolicy ?? 'Delete'),
        binding: t(s.volumeBindingMode ?? 'Immediate'),
        default: t(s.metadata?.annotations?.['storageclass.kubernetes.io/is-default-class'] === 'true' ? 'yes' : ''),
        age: ageCell(s),
      },
    };
  },
};

// ── Cluster ─────────────────────────────────────────────────────────────────────────────────
const nodes: Renderer = {
  columns: [
    { id: 'status', label: 'Status', width: 150 },
    { id: 'roles', label: 'Roles', width: 110 },
    { id: 'version', label: 'Version', width: 90 },
    { id: 'cpu', label: 'CPU', width: 110, numeric: true },
    { id: 'memory', label: 'Memory', width: 120, numeric: true },
    { id: 'ip', label: 'Internal IP', width: 110 },
    { id: 'os', label: 'OS image', width: 170 },
    AGE,
  ],
  render(n, x) {
    const ready = cond(n, 'Ready');
    const pressure = (n.status?.conditions ?? []).filter((c: any) => c.type !== 'Ready' && c.status === 'True').map((c: any) => c.type);
    const status = [ready?.status === 'True' ? 'Ready' : 'NotReady', n.spec?.unschedulable ? 'SchedulingDisabled' : '', ...pressure].filter(Boolean).join(',');
    const tone: Tone = ready?.status !== 'True' ? 'critical' : n.spec?.unschedulable || pressure.length ? 'warning' : 'healthy';
    const roles = Object.keys(n.metadata?.labels ?? {}).filter((k) => k.startsWith('node-role.kubernetes.io/')).map((k) => k.split('/')[1]).join(',') || '<none>';
    const allocCpu = parseQuantity(n.status?.allocatable?.cpu);
    const allocMem = parseQuantity(n.status?.allocatable?.memory);
    const pct = (a?: number, b?: number) => (a !== undefined && b ? ` (${Math.round((a / b) * 100)}%)` : '');
    return {
      tone,
      cells: {
        status: t(status, status, tone),
        roles: t(roles),
        version: t(n.status?.nodeInfo?.kubeletVersion),
        cpu: t(`${cores(x.cpu)}${pct(x.cpu, allocCpu)}`, x.cpu ?? -1),
        memory: t(`${bytes(x.memory)}${pct(x.memory, allocMem)}`, x.memory ?? -1),
        ip: t((n.status?.addresses ?? []).find((a: any) => a.type === 'InternalIP')?.address),
        os: t(n.status?.nodeInfo?.osImage),
        age: ageCell(n),
      },
    };
  },
};

const namespaces: Renderer = {
  columns: [{ id: 'status', label: 'Status', width: 90 }, { id: 'labels', label: 'Labels', width: 380 }, AGE],
  render(n) {
    const phase = n.status?.phase ?? 'Active';
    return {
      tone: phase === 'Active' ? 'healthy' : 'warning',
      cells: {
        status: t(phase),
        labels: t(Object.entries(n.metadata?.labels ?? {}).filter(([k]) => k !== 'kubernetes.io/metadata.name').map(([k, v]) => `${k}=${v}`).join(', ')),
        age: ageCell(n),
      },
    };
  },
};

// ── OCM ────────────────────────────────────────────────────────────────────────────────────
const statusOf = (o: any, type: string): Cell => {
  const c = cond(o, type);
  return t(c?.status ?? 'Unknown', c?.status, c?.status === 'True' ? 'healthy' : c?.status === 'False' ? 'critical' : 'warning');
};

const managedclusters: Renderer = {
  columns: [
    { id: 'accepted', label: 'Hub accepted', width: 110 },
    { id: 'joined', label: 'Joined', width: 80 },
    { id: 'available', label: 'Available', width: 90 },
    { id: 'version', label: 'Kubernetes', width: 100 },
    { id: 'sets', label: 'Cluster set', width: 130 },
    AGE,
  ],
  render(m) {
    const available = cond(m, 'ManagedClusterConditionAvailable')?.status;
    return {
      tone: available === 'True' ? 'healthy' : available === 'False' ? 'critical' : 'warning',
      cells: {
        accepted: t(m.spec?.hubAcceptsClient ? 'true' : 'false'),
        joined: statusOf(m, 'ManagedClusterJoined'),
        available: statusOf(m, 'ManagedClusterConditionAvailable'),
        version: t(m.status?.version?.kubernetes),
        sets: t(m.metadata?.labels?.['cluster.open-cluster-management.io/clusterset']),
        age: ageCell(m),
      },
    };
  },
};

const manifestworks: Renderer = {
  columns: [
    { id: 'applied', label: 'Applied', width: 80 },
    { id: 'available', label: 'Available', width: 90 },
    { id: 'manifests', label: 'Manifests', width: 90, numeric: true },
    { id: 'owner', label: 'From', width: 200 },
    AGE,
  ],
  render(w) {
    const applied = cond(w, 'Applied')?.status;
    const available = cond(w, 'Available')?.status;
    return {
      tone: applied === 'False' || available === 'False' ? 'critical' : applied === 'True' && available === 'True' ? 'healthy' : 'warning',
      cells: {
        applied: statusOf(w, 'Applied'),
        available: statusOf(w, 'Available'),
        manifests: t((w.spec?.workload?.manifests ?? []).length, (w.spec?.workload?.manifests ?? []).length),
        owner: t(w.metadata?.labels?.['work.open-cluster-management.io/manifestworkreplicaset'] ? `ManifestWorkReplicaSet/${w.metadata.labels['work.open-cluster-management.io/manifestworkreplicaset']}` : ''),
        age: ageCell(w),
      },
    };
  },
};

const placements: Renderer = {
  columns: [{ id: 'selected', label: 'Selected clusters', width: 130, numeric: true }, { id: 'satisfied', label: 'Satisfied', width: 90 }, AGE],
  render(p) {
    const sat = cond(p, 'PlacementSatisfied');
    return {
      tone: sat?.status === 'False' ? 'warning' : 'healthy',
      cells: { selected: t(p.status?.numberOfSelectedClusters ?? 0, p.status?.numberOfSelectedClusters ?? 0), satisfied: statusOf(p, 'PlacementSatisfied'), age: ageCell(p) },
    };
  },
};

const placementdecisions: Renderer = {
  columns: [{ id: 'clusters', label: 'Decisions', width: 360 }, AGE],
  render(p) {
    return { tone: 'healthy', cells: { clusters: t((p.status?.decisions ?? []).map((d: any) => d.clusterName).join(', ') || '<none>'), age: ageCell(p) } };
  },
};

const mwrs: Renderer = {
  columns: [
    { id: 'placement', label: 'Placements', width: 180 },
    { id: 'summary', label: 'Applied / available / total', width: 200 },
    AGE,
  ],
  render(r) {
    const s = r.status?.summary ?? {};
    return {
      tone: (s.available ?? 0) < (s.total ?? 0) ? 'warning' : 'healthy',
      cells: { placement: t((r.spec?.placementRefs ?? []).map((p: any) => p.name).join(', ')), summary: t(`${s.applied ?? 0} / ${s.available ?? 0} / ${s.total ?? 0}`), age: ageCell(r) },
    };
  },
};

const addons: Renderer = {
  columns: [{ id: 'available', label: 'Available', width: 90 }, { id: 'degraded', label: 'Degraded', width: 90 }, AGE],
  render(a) {
    const av = cond(a, 'Available')?.status;
    return { tone: av === 'True' ? 'healthy' : av === 'False' ? 'critical' : 'neutral', cells: { available: statusOf(a, 'Available'), degraded: statusOf(a, 'Degraded'), age: ageCell(a) } };
  },
};

// ── Flux ───────────────────────────────────────────────────────────────────────────────────
export function fluxStatus(o: any): { text: string; tone: Tone } {
  if (o.spec?.suspend) return { text: 'Suspended', tone: 'warning' };
  if (cond(o, 'Stalled')?.status === 'True') return { text: 'Stalled', tone: 'critical' };
  const r = cond(o, 'Ready');
  if (!r) return { text: 'Unknown', tone: 'warning' };
  return r.status === 'True' ? { text: 'Ready', tone: 'healthy' } : r.status === 'False' ? { text: 'Failed', tone: 'critical' } : { text: 'Reconciling', tone: 'warning' };
}

const flux = (extraCol: Column, extra: (o: any) => string): Renderer => ({
  columns: [{ id: 'status', label: 'Status', width: 100 }, extraCol, { id: 'message', label: 'Message', width: 360 }, AGE],
  render(o) {
    const s = fluxStatus(o);
    return { tone: s.tone, cells: { status: t(s.text, s.text, s.tone), [extraCol.id]: t(extra(o)), message: t(cond(o, 'Ready')?.message), age: ageCell(o) } };
  },
});

// ── Policies ───────────────────────────────────────────────────────────────────────────────
const kyvernoPolicy: Renderer = {
  columns: [{ id: 'mode', label: 'Mode', width: 90 }, { id: 'ready', label: 'Ready', width: 70 }, { id: 'background', label: 'Background', width: 100 }, AGE],
  render(p) {
    const ready = typeof p.status?.conditionStatus?.ready === 'boolean' ? p.status.conditionStatus.ready : cond(p, 'Ready')?.status === 'True';
    return {
      tone: ready ? 'healthy' : 'critical',
      cells: {
        mode: t((p.spec?.validationActions ?? (p.kind?.includes('Mutating') ? ['Mutate'] : ['Deny'])).join(',')),
        ready: t(ready ? 'True' : 'False', undefined, ready ? 'healthy' : 'critical'),
        background: t(p.spec?.evaluation?.background?.enabled === false ? 'false' : 'true'),
        age: ageCell(p),
      },
    };
  },
};

const policyreports: Renderer = {
  columns: [
    { id: 'resource', label: 'Resource', width: 240 },
    { id: 'pass', label: 'Pass', width: 60, numeric: true },
    { id: 'fail', label: 'Fail', width: 60, numeric: true },
    { id: 'warn', label: 'Warn', width: 60, numeric: true },
    AGE,
  ],
  render(r) {
    const s = r.summary ?? {};
    return {
      // Failing policies are findings to fix, not a broken object: warning; an engine error is critical.
      tone: (s.error ?? 0) > 0 ? 'critical' : (s.fail ?? 0) + (s.warn ?? 0) > 0 ? 'warning' : 'healthy',
      cells: {
        resource: t(r.scope ? `${r.scope.kind}/${r.scope.name}` : ''),
        pass: t(s.pass ?? 0, s.pass ?? 0),
        fail: t(s.fail ?? 0, s.fail ?? 0, (s.fail ?? 0) > 0 ? 'warning' : undefined),
        warn: t(s.warn ?? 0, s.warn ?? 0),
        age: ageCell(r),
      },
    };
  },
};

const constrainttemplates: Renderer = {
  columns: [{ id: 'kind', label: 'Constraint kind', width: 220 }, { id: 'created', label: 'Created', width: 80 }, AGE],
  render(c) {
    return { tone: c.status?.created ? 'healthy' : 'critical', cells: { kind: t(c.spec?.crd?.spec?.names?.kind), created: t(c.status?.created ? 'true' : 'false'), age: ageCell(c) } };
  },
};

const mutator: Renderer = {
  columns: [{ id: 'location', label: 'Location', width: 280 }, { id: 'value', label: 'Value', width: 160 }, AGE],
  render(m) {
    return { tone: 'healthy', cells: { location: t(m.spec?.location), value: t(JSON.stringify(m.spec?.parameters?.assign?.value ?? m.spec?.parameters?.assign?.fromMetadata ?? '')), age: ageCell(m) } };
  },
};

// Gatekeeper constraints (one kind per template) and any other kind: conditions, or just age.
const constraint: Renderer = {
  columns: [{ id: 'enforcement', label: 'Enforcement', width: 110 }, { id: 'violations', label: 'Violations', width: 90, numeric: true }, AGE],
  render(c) {
    const n = c.status?.totalViolations ?? 0;
    return { tone: n > 0 ? 'warning' : 'healthy', cells: { enforcement: t(c.spec?.enforcementAction ?? 'deny'), violations: t(n, n, n > 0 ? 'warning' : undefined), age: ageCell(c) } };
  },
};

const generic: Renderer = {
  columns: [{ id: 'ready', label: 'Ready', width: 80 }, { id: 'message', label: 'Message', width: 420 }, AGE],
  render(o) {
    const r = cond(o, 'Ready') ?? cond(o, 'Available');
    return {
      tone: !r ? 'neutral' : r.status === 'True' ? 'healthy' : r.status === 'False' ? 'critical' : 'warning',
      cells: { ready: t(r?.status ?? '—', r?.status, r ? (r.status === 'True' ? 'healthy' : 'critical') : undefined), message: t(r?.message), age: ageCell(o) },
    };
  },
};

const RENDERERS: Record<string, Renderer> = {
  pods,
  deployments,
  statefulsets,
  daemonsets,
  replicasets,
  jobs,
  cronjobs,
  horizontalpodautoscalers: hpas,
  poddisruptionbudgets: pdbs,
  services,
  endpointslices,
  ingresses,
  networkpolicies,
  configmaps,
  serviceaccounts,
  resourcequotas,
  persistentvolumeclaims: pvcs,
  persistentvolumes: pvs,
  storageclasses,
  nodes,
  namespaces,
  managedclusters,
  manifestworks,
  placements,
  placementdecisions,
  manifestworkreplicasets: mwrs,
  managedclusteraddons: addons,
  helmreleases: flux({ id: 'chart', label: 'Chart', width: 200 }, (o) => {
    const h = o.status?.history?.[0];
    return h ? `${h.chartName}@${h.chartVersion}` : o.spec?.chart?.spec ? `${o.spec.chart.spec.chart}@${o.spec.chart.spec.version ?? '*'}` : '';
  }),
  helmrepositories: flux({ id: 'url', label: 'URL', width: 260 }, (o) => o.spec?.url ?? ''),
  helmcharts: flux({ id: 'chart', label: 'Chart', width: 200 }, (o) => `${o.spec?.chart}@${o.spec?.version ?? '*'}`),
  gitrepositories: flux({ id: 'url', label: 'URL', width: 260 }, (o) => o.spec?.url ?? ''),
  ocirepositories: flux({ id: 'url', label: 'URL', width: 260 }, (o) => o.spec?.url ?? ''),
  validatingpolicies: kyvernoPolicy,
  mutatingpolicies: kyvernoPolicy,
  namespacedvalidatingpolicies: kyvernoPolicy,
  namespacedmutatingpolicies: kyvernoPolicy,
  policyreports,
  clusterpolicyreports: policyreports,
  constrainttemplates,
  assign: mutator,
  assignmetadata: mutator,
};

export function rendererFor(resource: string, apiVersion?: string): Renderer {
  if (RENDERERS[resource]) return RENDERERS[resource];
  if (apiVersion?.startsWith('constraints.gatekeeper.sh/')) return constraint;
  return generic;
}

// "250m", "2", "1.5Gi", "512Mi" as numbers: cores, bytes.
const SUFFIXES: Record<string, number> = { n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12, Ki: 2 ** 10, Mi: 2 ** 20, Gi: 2 ** 30, Ti: 2 ** 40 };
export function parseQuantity(q: unknown): number | undefined {
  if (typeof q === 'number') return q;
  if (typeof q !== 'string') return undefined;
  const m = q.trim().match(/^([+-]?[0-9.]+(?:[eE][+-]?[0-9]+)?)([a-zA-Z]*)$/);
  if (!m) return undefined;
  const f = m[2] ? SUFFIXES[m[2]] : 1;
  return f === undefined ? undefined : parseFloat(m[1]) * f;
}

export { worst };
