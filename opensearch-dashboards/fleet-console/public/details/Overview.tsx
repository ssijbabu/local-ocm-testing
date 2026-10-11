// The Overview tab: per kind, what matters about the object, in words.
import React from 'react';
import type { ObjectRef, Tone } from '../../common';
import { refKey } from '../../common';
import { Card, Chips, Dot, Empty, Facts, MiniTable, Mono, ToneText } from '../components/ui';
import { MONO, age, bytes, cores, theme } from '../lib/format';
import { useFleet } from '../lib/state';

export interface Details {
  found: true;
  ref: ObjectRef;
  seen: number;
  stale: boolean;
  environment?: string;
  tone: Tone;
  cells: Record<string, { text: string; tone?: Tone }>;
  object: any;
  configMapKeys?: { data: string[]; binary: string[] };
  relations: { center: string; nodes: RelNode[]; edges: Array<{ from: string; to: string; label: string }> };
  policies: Array<{ engine: 'kyverno' | 'gatekeeper'; policy: string; rule: string; result: string; message: string; severity?: string; action?: string; object?: { kind: string; name: string; namespace: string } }>;
  events: Array<{
    key: string;
    type: string;
    reason: string;
    message: string;
    count: number;
    first: string;
    last: string;
    source: string;
    object?: { kind: string; name: string; namespace: string; resource?: string };
  }>;
  elsewhere: string[];
}

export interface RelNode {
  id: string;
  kind: string;
  name: string;
  namespace: string;
  cluster: string;
  ref?: ObjectRef;
  tone?: Tone;
  status?: string;
  missing?: boolean;
  note?: string;
  link?: { path: string; params: Record<string, string> };
}

const condTone = (c: any, invert = false): Tone => {
  const good = invert ? c.status === 'False' : c.status === 'True';
  const bad = invert ? c.status === 'True' : c.status === 'False';
  return good ? 'healthy' : bad ? 'critical' : 'warning';
};

// Conditions whose healthy status is False.
const NEGATIVE = /Pressure|Degraded|Stalled|Failed|NetworkUnavailable|Reconciling|Progressing=False/;

export function Conditions({ conditions }: { conditions?: any[] }) {
  if (!conditions?.length) return <Empty>No conditions</Empty>;
  return (
    <MiniTable
      columns={['Type', 'Status', 'Reason', 'Message', 'Since']}
      rows={conditions.map((c) => {
        const tone = condTone(c, NEGATIVE.test(c.type));
        return {
          key: c.type,
          tone,
          cells: [
            <b key="t">{c.type}</b>,
            <ToneText key="s" tone={tone}>{c.status}</ToneText>,
            c.reason ?? '',
            <span key="m" style={{ wordBreak: 'break-word' }}>{c.message ?? ''}</span>,
            c.lastTransitionTime ? `${age(c.lastTransitionTime)} ago` : '',
          ],
        };
      })}
    />
  );
}

function probe(p: any) {
  if (!p) return undefined;
  const how = p.httpGet
    ? `HTTP GET :${p.httpGet.port}${p.httpGet.path ?? '/'}`
    : p.tcpSocket
    ? `TCP :${p.tcpSocket.port}`
    : p.grpc
    ? `gRPC :${p.grpc.port}`
    : p.exec
    ? `runs ${(p.exec.command ?? []).join(' ')}`
    : 'unknown check';
  return `${how} every ${p.periodSeconds ?? 10}s${p.initialDelaySeconds ? `, after ${p.initialDelaySeconds}s` : ''}, fails after ${p.failureThreshold ?? 3}${p.timeoutSeconds ? ` (timeout ${p.timeoutSeconds}s)` : ''}`;
}

function envSource(e: any) {
  if (e.value !== undefined) return <Mono>{e.value}</Mono>;
  const v = e.valueFrom ?? {};
  if (v.configMapKeyRef) return <span>from ConfigMap <Mono>{v.configMapKeyRef.name}</Mono> key <Mono>{v.configMapKeyRef.key}</Mono></span>;
  if (v.secretKeyRef) return <span>from Secret <Mono>{v.secretKeyRef.name}</Mono> key <Mono>{v.secretKeyRef.key}</Mono> <span style={{ color: theme.euiTextSubduedColor }}>(value not collected)</span></span>;
  if (v.fieldRef) return <span>field <Mono>{v.fieldRef.fieldPath}</Mono></span>;
  if (v.resourceFieldRef) return <span>resource <Mono>{v.resourceFieldRef.resource}</Mono>{v.resourceFieldRef.containerName ? ` of ${v.resourceFieldRef.containerName}` : ''}</span>;
  return '—';
}

function res(r: any) {
  if (!r) return '—';
  const parts = [];
  if (r.requests) parts.push(`requests ${Object.entries(r.requests).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  if (r.limits) parts.push(`limits ${Object.entries(r.limits).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  return parts.join(' · ') || '—';
}

function Containers({ spec, status }: { spec: any; status?: any }) {
  const all = [...(spec?.initContainers ?? []).map((c: any) => ({ ...c, init: true })), ...(spec?.containers ?? [])];
  const st = new Map<string, any>([...(status?.initContainerStatuses ?? []), ...(status?.containerStatuses ?? [])].map((s: any) => [s.name, s]));
  return (
    <>
      {all.map((c: any) => {
        const s = st.get(c.name);
        const state = s?.state ? Object.keys(s.state)[0] : undefined;
        const detail = s?.state?.[state ?? '']?.reason;
        const tone: Tone | undefined = s ? (s.ready || (c.init && s.state?.terminated?.exitCode === 0) ? 'healthy' : /CrashLoop|Error|ImagePull|OOM/.test(detail ?? '') ? 'critical' : 'warning') : undefined;
        const last = s?.lastState?.terminated;
        return (
          <Card
            key={c.name}
            title={
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {tone && <Dot tone={tone} />}
                <Mono style={{ fontSize: 13 }}>{c.name}</Mono>
                {c.init && <span style={{ fontSize: 11, color: theme.euiTextSubduedColor }}>init</span>}
              </span>
            }
            hint={<Mono>{c.image}</Mono>}
          >
            <Facts
              rows={[
                s && ['State', <ToneText key="s" tone={tone}>{state}{detail ? ` (${detail})` : ''}{s.state?.running?.startedAt ? ` since ${age(s.state.running.startedAt)} ago` : ''}</ToneText>],
                s && ['Restarts', `${s.restartCount ?? 0}`],
                last && ['Last termination', `${last.reason ?? 'Terminated'} · exit code ${last.exitCode}${last.finishedAt ? ` · ${age(last.finishedAt)} ago` : ''}`],
                c.ports?.length && ['Ports', c.ports.map((p: any) => `${p.name ? `${p.name} ` : ''}${p.containerPort}/${p.protocol ?? 'TCP'}`).join(', ')],
                ['Resources', res(c.resources)],
                c.readinessProbe && ['Readiness', probe(c.readinessProbe)],
                c.livenessProbe && ['Liveness', probe(c.livenessProbe)],
                c.startupProbe && ['Startup', probe(c.startupProbe)],
                c.command && ['Command', <Mono key="c">{[...(c.command ?? []), ...(c.args ?? [])].join(' ')}</Mono>],
                !c.command && c.args && ['Args', <Mono key="a">{c.args.join(' ')}</Mono>],
                c.envFrom?.length && ['Env from', c.envFrom.map((f: any) => (f.configMapRef ? `ConfigMap ${f.configMapRef.name}` : f.secretRef ? `Secret ${f.secretRef.name}` : '')).join(', ')],
                c.volumeMounts?.length && ['Mounts', <span key="m">{c.volumeMounts.map((m: any) => <div key={m.mountPath}><Mono>{m.mountPath}</Mono> ← {m.name}{m.readOnly ? ' (ro)' : ''}{m.subPath ? ` [${m.subPath}]` : ''}</div>)}</span>],
                c.securityContext && ['Security', securitySummary(c.securityContext)],
              ]}
            />
            {c.env?.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Environment</div>
                <MiniTable columns={['Name', 'Value / source']} rows={c.env.map((e: any) => ({ key: e.name, cells: [<Mono key="n">{e.name}</Mono>, envSource(e)] }))} />
              </div>
            )}
          </Card>
        );
      })}
    </>
  );
}

function securitySummary(s: any) {
  const parts: string[] = [];
  if (s.runAsNonRoot) parts.push('non-root');
  if (s.runAsUser !== undefined) parts.push(`uid ${s.runAsUser}`);
  if (s.readOnlyRootFilesystem) parts.push('read-only root FS');
  if (s.allowPrivilegeEscalation === false) parts.push('no privilege escalation');
  if (s.privileged) parts.push('PRIVILEGED');
  if (s.capabilities?.drop?.length) parts.push(`drops ${s.capabilities.drop.join(',')}`);
  if (s.capabilities?.add?.length) parts.push(`adds ${s.capabilities.add.join(',')}`);
  if (s.seccompProfile?.type) parts.push(`seccomp ${s.seccompProfile.type}`);
  return parts.join(' · ') || '—';
}

function Scheduling({ spec, status }: { spec: any; status?: any }) {
  return (
    <Facts
      rows={[
        spec.nodeName && ['Node', <Mono key="n">{spec.nodeName}</Mono>],
        status?.qosClass && ['QoS class', status.qosClass],
        spec.priorityClassName && ['Priority class', spec.priorityClassName],
        spec.nodeSelector && ['Node selector', <Chips key="s" items={spec.nodeSelector} />],
        spec.tolerations?.length && ['Tolerations', spec.tolerations.map((t: any) => `${t.key ?? '*'}${t.operator === 'Exists' ? '' : `=${t.value ?? ''}`}:${t.effect ?? 'any'}`).join(', ')],
        spec.affinity && ['Affinity', Object.keys(spec.affinity).join(', ')],
        spec.topologySpreadConstraints?.length && ['Topology spread', spec.topologySpreadConstraints.map((t: any) => `${t.topologyKey} (max skew ${t.maxSkew})`).join(', ')],
        ['Service account', <Mono key="sa">{spec.serviceAccountName ?? 'default'}</Mono>],
        spec.securityContext && Object.keys(spec.securityContext).length > 0 && ['Pod security', securitySummary(spec.securityContext)],
        spec.hostNetwork && ['Host network', 'yes'],
      ]}
    />
  );
}

function Volumes({ volumes }: { volumes?: any[] }) {
  if (!volumes?.length) return null;
  return (
    <Card title="Volumes">
      <MiniTable
        columns={['Name', 'Type', 'Source']}
        rows={volumes.map((v) => {
          const type = Object.keys(v).find((k) => k !== 'name') ?? '';
          const src = v[type] ?? {};
          return { key: v.name, cells: [<Mono key="n">{v.name}</Mono>, type, <Mono key="s">{src.name ?? src.secretName ?? src.claimName ?? src.path ?? (type === 'projected' ? (src.sources ?? []).map((s: any) => Object.keys(s)[0]).join(', ') : '')}</Mono>] };
        })}
      />
    </Card>
  );
}

function Pods({ d }: { d: Details }) {
  const { openObject } = useFleet();
  const pods = d.relations.nodes.filter((n) => n.kind === 'Pod' && n.id !== d.relations.center);
  if (!pods.length) return null;
  return (
    <Card title={`Pods (${pods.length})`}>
      <MiniTable
        columns={['Pod', 'Status']}
        rows={pods.map((p) => ({ key: p.id, tone: p.tone, cells: [<Mono key="n">{p.name}</Mono>, <ToneText key="s" tone={p.tone}>{p.status ?? ''}</ToneText>] }))}
        onRow={(k) => {
          const p = pods.find((x) => x.id === k);
          if (p?.ref) openObject(refKey(p.ref));
        }}
      />
    </Card>
  );
}

function Related({ d, kinds, title }: { d: Details; kinds: string[]; title: string }) {
  const { openObject } = useFleet();
  const nodes = d.relations.nodes.filter((n) => kinds.includes(n.kind) && n.id !== d.relations.center);
  if (!nodes.length) return null;
  return (
    <Card title={title}>
      <MiniTable
        columns={['Kind', 'Name', 'Status']}
        rows={nodes.map((n) => ({ key: n.id, tone: n.missing ? 'warning' : n.tone, cells: [n.kind, <Mono key="n">{n.namespace ? `${n.namespace}/` : ''}{n.name}</Mono>, n.missing ? <span key="m" style={{ color: theme.euiColorWarningText }}>{n.note ?? 'missing'}</span> : n.status ?? ''] }))}
        onRow={(k) => {
          const n = nodes.find((x) => x.id === k);
          if (n?.ref) openObject(refKey(n.ref));
        }}
      />
    </Card>
  );
}

function rollout(o: any) {
  const s = o.status ?? {};
  return (
    <Facts
      rows={[
        ['Replicas', `${s.readyReplicas ?? s.numberReady ?? 0} ready of ${o.spec?.replicas ?? s.desiredNumberScheduled ?? 1} desired · ${s.updatedReplicas ?? s.updatedNumberScheduled ?? 0} updated · ${s.availableReplicas ?? s.numberAvailable ?? 0} available`],
        o.spec?.strategy && ['Strategy', `${o.spec.strategy.type}${o.spec.strategy.rollingUpdate ? ` (max surge ${o.spec.strategy.rollingUpdate.maxSurge ?? '25%'}, max unavailable ${o.spec.strategy.rollingUpdate.maxUnavailable ?? '25%'})` : ''}`],
        o.spec?.updateStrategy && ['Update strategy', o.spec.updateStrategy.type],
        o.spec?.selector && ['Selector', <Chips key="s" items={o.spec.selector.matchLabels ?? {}} />],
        o.metadata?.annotations?.['deployment.kubernetes.io/revision'] && ['Revision', o.metadata.annotations['deployment.kubernetes.io/revision']],
        o.spec?.paused && ['Paused', 'yes'],
      ]}
    />
  );
}

function rulesInWords(rules: any[] | undefined, dir: 'from' | 'to') {
  if (!rules) return 'none (all denied)';
  if (!rules.length) return 'none (all denied)';
  return rules
    .map((r) => {
      const peers = (r[dir] ?? []).map((p: any) =>
        p.podSelector ? `pods ${Object.entries(p.podSelector.matchLabels ?? {}).map(([k, v]) => `${k}=${v}`).join(',') || '(all)'}${p.namespaceSelector ? ' in matching namespaces' : ''}` : p.namespaceSelector ? `namespaces ${Object.entries(p.namespaceSelector.matchLabels ?? {}).map(([k, v]) => `${k}=${v}`).join(',') || '(all)'}` : p.ipBlock ? `${p.ipBlock.cidr}${p.ipBlock.except ? ` except ${p.ipBlock.except.join(',')}` : ''}` : '?'
      );
      const ports = (r.ports ?? []).map((p: any) => `${p.port ?? '*'}/${p.protocol ?? 'TCP'}`);
      return `${peers.length ? peers.join(' or ') : 'anywhere'}${ports.length ? ` on ${ports.join(', ')}` : ''}`;
    })
    .join('; ');
}

export function Overview({ d }: { d: Details }) {
  const o = d.object;
  const r = d.ref.resource;
  const meta = (
    <Card title="Metadata">
      <Facts
        rows={[
          ['Created', `${o.metadata?.creationTimestamp ? `${new Date(o.metadata.creationTimestamp).toLocaleString()} (${age(o.metadata.creationTimestamp)} ago)` : '—'}`],
          ['Labels', <Chips key="l" items={o.metadata?.labels ?? {}} />],
          ['Annotations', <Chips key="a" items={Object.fromEntries(Object.entries(o.metadata?.annotations ?? {}).filter(([k]) => k !== 'kubectl.kubernetes.io/last-applied-configuration').map(([k, v]) => [k, String(v).slice(0, 120)]))} max={8} />],
          o.metadata?.ownerReferences?.length && ['Owners', o.metadata.ownerReferences.map((x: any) => `${x.kind}/${x.name}`).join(', ')],
          o.metadata?.finalizers?.length && ['Finalizers', o.metadata.finalizers.join(', ')],
          ['Collected', `${age(d.seen)} ago${d.stale ? ' — the cluster has stopped reporting this kind' : ''}`],
        ]}
      />
    </Card>
  );

  switch (r) {
    case 'pods':
      return (
        <>
          <Card title="Status">
            <Facts rows={[['Phase', o.status?.phase], ['Pod IP', <Mono key="ip">{o.status?.podIP ?? '—'}</Mono>], ['Host IP', <Mono key="h">{o.status?.hostIP ?? '—'}</Mono>], o.status?.message && ['Message', o.status.message], o.status?.reason && ['Reason', o.status.reason]]} />
            <div style={{ marginTop: 8 }}>
              <Conditions conditions={o.status?.conditions} />
            </div>
          </Card>
          <Containers spec={o.spec} status={o.status} />
          <Card title="Scheduling">
            <Scheduling spec={o.spec ?? {}} status={o.status} />
          </Card>
          <Volumes volumes={o.spec?.volumes} />
          <Related d={d} kinds={['Service', 'PodDisruptionBudget', 'NetworkPolicy', 'ConfigMap', 'Secret', 'PersistentVolumeClaim']} title="Related" />
          {meta}
        </>
      );
    case 'deployments':
    case 'statefulsets':
    case 'daemonsets':
    case 'replicasets':
      return (
        <>
          <Card title="Rollout">
            {rollout(o)}
            <div style={{ marginTop: 8 }}>
              <Conditions conditions={o.status?.conditions} />
            </div>
          </Card>
          <Pods d={d} />
          <Related d={d} kinds={['ReplicaSet']} title="ReplicaSets" />
          <Related d={d} kinds={['HorizontalPodAutoscaler', 'Service', 'ConfigMap', 'Secret']} title="Related" />
          <div style={{ fontSize: 13, fontWeight: 600, margin: '4px 0 8px' }}>Pod template</div>
          <Containers spec={o.spec?.template?.spec} />
          <Card title="Scheduling">
            <Scheduling spec={o.spec?.template?.spec ?? {}} />
          </Card>
          <Volumes volumes={o.spec?.template?.spec?.volumes} />
          {meta}
        </>
      );
    case 'jobs':
    case 'cronjobs': {
      const isCron = r === 'cronjobs';
      return (
        <>
          <Card title={isCron ? 'Schedule' : 'Job'}>
            <Facts
              rows={
                isCron
                  ? [
                      ['Schedule', <Mono key="s">{o.spec?.schedule}</Mono>],
                      o.spec?.timeZone && ['Time zone', o.spec.timeZone],
                      ['Suspended', o.spec?.suspend ? 'yes' : 'no'],
                      ['Concurrency', o.spec?.concurrencyPolicy ?? 'Allow'],
                      ['Last scheduled', o.status?.lastScheduleTime ? `${age(o.status.lastScheduleTime)} ago` : 'never'],
                      ['Last success', o.status?.lastSuccessfulTime ? `${age(o.status.lastSuccessfulTime)} ago` : 'never'],
                      ['Active', `${(o.status?.active ?? []).length}`],
                      ['History kept', `${o.spec?.successfulJobsHistoryLimit ?? 3} successful, ${o.spec?.failedJobsHistoryLimit ?? 1} failed`],
                    ]
                  : [
                      ['Completions', `${o.status?.succeeded ?? 0} of ${o.spec?.completions ?? 1} (parallelism ${o.spec?.parallelism ?? 1})`],
                      ['Failed pods', `${o.status?.failed ?? 0} (back-off limit ${o.spec?.backoffLimit ?? 6})`],
                      ['Started', o.status?.startTime ? `${age(o.status.startTime)} ago` : '—'],
                      ['Completed', o.status?.completionTime ? `${age(o.status.completionTime)} ago` : '—'],
                      o.spec?.activeDeadlineSeconds && ['Deadline', `${o.spec.activeDeadlineSeconds}s`],
                    ]
              }
            />
            {!isCron && (
              <div style={{ marginTop: 8 }}>
                <Conditions conditions={o.status?.conditions} />
              </div>
            )}
          </Card>
          {isCron ? <Related d={d} kinds={['Job']} title="Jobs" /> : <Pods d={d} />}
          <Containers spec={isCron ? o.spec?.jobTemplate?.spec?.template?.spec : o.spec?.template?.spec} />
          {meta}
        </>
      );
    }
    case 'services':
      return (
        <>
          <Card title="Service">
            <Facts
              rows={[
                ['Type', o.spec?.type],
                ['Cluster IP', <Mono key="c">{(o.spec?.clusterIPs ?? [o.spec?.clusterIP]).join(', ')}</Mono>],
                o.status?.loadBalancer?.ingress && ['Load balancer', (o.status.loadBalancer.ingress ?? []).map((i: any) => i.ip || i.hostname).join(', ')],
                o.spec?.externalName && ['External name', o.spec.externalName],
                ['Selector', <Chips key="s" items={o.spec?.selector ?? {}} />],
                o.spec?.sessionAffinity && o.spec.sessionAffinity !== 'None' && ['Session affinity', o.spec.sessionAffinity],
              ]}
            />
            <div style={{ marginTop: 8 }}>
              <MiniTable
                columns={['Name', 'Port', 'Target', 'Node port', 'Protocol']}
                rows={(o.spec?.ports ?? []).map((p: any) => ({ key: `${p.port}/${p.protocol}`, cells: [p.name ?? '', p.port, p.targetPort ?? p.port, p.nodePort ?? '', p.protocol ?? 'TCP'] }))}
              />
            </div>
          </Card>
          {!o.spec?.selector && o.spec?.type !== 'ExternalName' && <Card title="Endpoints"><Empty>No selector: endpoints are managed by hand or by a controller.</Empty></Card>}
          {o.spec?.selector && !d.relations.nodes.some((n) => n.kind === 'Pod') && (
            <Card title="Endpoints">
              <div style={{ color: theme.euiColorWarningText, fontSize: 13 }}>⚠ The selector matches no pods in this namespace.</div>
            </Card>
          )}
          <Pods d={d} />
          <Related d={d} kinds={['EndpointSlice', 'Ingress']} title="Endpoints and routes" />
          {meta}
        </>
      );
    case 'endpointslices':
      return (
        <>
          <Card title="Endpoints">
            <MiniTable
              columns={['Addresses', 'Ready', 'Serving', 'Terminating', 'Target', 'Node']}
              rows={(o.endpoints ?? []).map((e: any, i: number) => ({
                key: String(i),
                tone: e.conditions?.ready === false ? 'warning' : 'healthy',
                cells: [<Mono key="a">{(e.addresses ?? []).join(', ')}</Mono>, String(e.conditions?.ready ?? true), String(e.conditions?.serving ?? true), String(e.conditions?.terminating ?? false), e.targetRef ? `${e.targetRef.kind}/${e.targetRef.name}` : '', e.nodeName ?? ''],
              }))}
            />
            <div style={{ marginTop: 8, fontSize: 12 }}>Ports: {(o.ports ?? []).map((p: any) => `${p.name ? `${p.name} ` : ''}${p.port}/${p.protocol ?? 'TCP'}`).join(', ') || '—'}</div>
          </Card>
          {meta}
        </>
      );
    case 'ingresses':
      return (
        <>
          <Card title="Rules">
            <MiniTable
              columns={['Host', 'Path', 'Backend']}
              rows={(o.spec?.rules ?? []).flatMap((rule: any, i: number) =>
                (rule.http?.paths ?? []).map((p: any, j: number) => ({
                  key: `${i}-${j}`,
                  cells: [rule.host ?? '*', <Mono key="p">{p.path ?? '/'} ({p.pathType ?? 'Prefix'})</Mono>, <Mono key="b">{p.backend?.service ? `${p.backend.service.name}:${p.backend.service.port?.number ?? p.backend.service.port?.name}` : p.backend?.resource?.name ?? ''}</Mono>],
                }))
              )}
            />
            <Facts rows={[['Class', o.spec?.ingressClassName ?? '—'], o.spec?.tls?.length && ['TLS', o.spec.tls.map((t: any) => `${(t.hosts ?? []).join(',')} ← Secret ${t.secretName}`).join('; ')], ['Address', (o.status?.loadBalancer?.ingress ?? []).map((x: any) => x.ip || x.hostname).join(', ') || '—']]} />
          </Card>
          <Related d={d} kinds={['Service']} title="Backends" />
          {meta}
        </>
      );
    case 'configmaps': {
      const keys = d.configMapKeys ?? { data: [], binary: [] };
      return (
        <>
          <Card title={`Keys (${keys.data.length + keys.binary.length})`} hint="Values are not collected — only the key names.">
            {keys.data.length + keys.binary.length === 0 ? <Empty>No keys</Empty> : <MiniTable columns={['Key', 'Type']} rows={[...keys.data.map((k) => ({ key: k, cells: [<Mono key="k">{k}</Mono>, 'text'] })), ...keys.binary.map((k) => ({ key: `b-${k}`, cells: [<Mono key="k">{k}</Mono>, 'binary'] }))]} />}
          </Card>
          <Related d={d} kinds={['Pod']} title="Used by" />
          {meta}
        </>
      );
    }
    case 'persistentvolumeclaims':
    case 'persistentvolumes':
    case 'storageclasses':
      return (
        <>
          <Card title="Storage">
            <Facts
              rows={[
                o.status?.phase && ['Phase', o.status.phase],
                (o.status?.capacity?.storage || o.spec?.capacity?.storage) && ['Capacity', o.status?.capacity?.storage ?? o.spec?.capacity?.storage],
                o.spec?.resources?.requests?.storage && ['Requested', o.spec.resources.requests.storage],
                o.spec?.accessModes && ['Access modes', o.spec.accessModes.join(', ')],
                o.spec?.storageClassName && ['Storage class', o.spec.storageClassName],
                o.spec?.volumeName && ['Volume', <Mono key="v">{o.spec.volumeName}</Mono>],
                o.spec?.claimRef && ['Claim', <Mono key="c">{o.spec.claimRef.namespace}/{o.spec.claimRef.name}</Mono>],
                o.spec?.persistentVolumeReclaimPolicy && ['Reclaim policy', o.spec.persistentVolumeReclaimPolicy],
                o.spec?.hostPath && ['Host path', <Mono key="h">{o.spec.hostPath.path}</Mono>],
                o.spec?.local && ['Local path', <Mono key="l">{o.spec.local.path}</Mono>],
                o.spec?.csi && ['CSI driver', o.spec.csi.driver],
                o.provisioner && ['Provisioner', o.provisioner],
                o.reclaimPolicy && ['Reclaim policy', o.reclaimPolicy],
                o.volumeBindingMode && ['Binding mode', o.volumeBindingMode],
                o.allowVolumeExpansion !== undefined && ['Expansion', o.allowVolumeExpansion ? 'allowed' : 'not allowed'],
                o.parameters && ['Parameters', <Chips key="p" items={o.parameters} />],
              ]}
            />
          </Card>
          <Related d={d} kinds={['Pod', 'PersistentVolume', 'PersistentVolumeClaim', 'StorageClass']} title="Related" />
          {meta}
        </>
      );
    case 'nodes': {
      const info = o.status?.nodeInfo ?? {};
      return (
        <>
          <Card title="Conditions">
            <Conditions conditions={o.status?.conditions} />
          </Card>
          <Card title="Capacity">
            <MiniTable
              columns={['Resource', 'Capacity', 'Allocatable']}
              rows={Object.keys(o.status?.capacity ?? {}).map((k) => ({ key: k, cells: [k, o.status.capacity[k], o.status?.allocatable?.[k] ?? ''] }))}
            />
          </Card>
          <Card title="System">
            <Facts
              rows={[
                ['Kubelet', info.kubeletVersion],
                ['Container runtime', info.containerRuntimeVersion],
                ['OS', `${info.osImage} (${info.operatingSystem}/${info.architecture})`],
                ['Kernel', info.kernelVersion],
                ['Addresses', (o.status?.addresses ?? []).map((a: any) => `${a.type} ${a.address}`).join(' · ')],
                ['Pod CIDR', o.spec?.podCIDR ?? '—'],
                ['Schedulable', o.spec?.unschedulable ? 'no (cordoned)' : 'yes'],
                ['Taints', o.spec?.taints?.length ? o.spec.taints.map((t: any) => `${t.key}${t.value ? `=${t.value}` : ''}:${t.effect}`).join(', ') : 'none'],
              ]}
            />
          </Card>
          <Pods d={d} />
          {meta}
        </>
      );
    }
    case 'namespaces':
      return (
        <>
          <Card title="Namespace">
            <Facts rows={[['Phase', o.status?.phase ?? 'Active'], ['Pod security', <Chips key="p" items={Object.fromEntries(Object.entries(o.metadata?.labels ?? {}).filter(([k]) => k.startsWith('pod-security.kubernetes.io/'))) as any} />]]} />
          </Card>
          {meta}
        </>
      );
    case 'horizontalpodautoscalers':
      return (
        <>
          <Card title="Autoscaling">
            <Facts
              rows={[
                ['Target', `${o.spec?.scaleTargetRef?.kind}/${o.spec?.scaleTargetRef?.name}`],
                ['Replicas', `${o.status?.currentReplicas ?? 0} current · ${o.status?.desiredReplicas ?? 0} desired · min ${o.spec?.minReplicas ?? 1} · max ${o.spec?.maxReplicas}`],
                (o.status?.currentReplicas ?? 0) >= (o.spec?.maxReplicas ?? Infinity) && ['At limit', <ToneText key="w" tone="warning">at its maximum — it can't scale further</ToneText>],
                o.status?.lastScaleTime && ['Last scaled', `${age(o.status.lastScaleTime)} ago`],
              ]}
            />
            <div style={{ marginTop: 8 }}>
              <MiniTable
                columns={['Metric', 'Current', 'Target']}
                rows={(o.spec?.metrics ?? []).map((m: any, i: number) => {
                  const cur = (o.status?.currentMetrics ?? [])[i];
                  const name = m.resource?.name ?? m.pods?.metric?.name ?? m.object?.metric?.name ?? m.external?.metric?.name ?? m.type;
                  const tgt = m.resource?.target ?? m.pods?.target ?? m.object?.target ?? m.external?.target ?? {};
                  const c = cur?.resource?.current ?? cur?.pods?.current ?? cur?.object?.current ?? cur?.external?.current ?? {};
                  return { key: String(i), cells: [name, c.averageUtilization !== undefined ? `${c.averageUtilization}%` : c.averageValue ?? c.value ?? '—', tgt.averageUtilization !== undefined ? `${tgt.averageUtilization}%` : tgt.averageValue ?? tgt.value ?? '—'] };
                })}
              />
            </div>
            <div style={{ marginTop: 8 }}>
              <Conditions conditions={o.status?.conditions} />
            </div>
          </Card>
          {meta}
        </>
      );
    case 'poddisruptionbudgets':
      return (
        <>
          <Card title="Disruption budget">
            <Facts
              rows={[
                ['Min available', o.spec?.minAvailable ?? '—'],
                ['Max unavailable', o.spec?.maxUnavailable ?? '—'],
                ['Pods', `${o.status?.currentHealthy ?? 0} healthy of ${o.status?.expectedPods ?? 0} (need ${o.status?.desiredHealthy ?? 0})`],
                ['Disruptions allowed', <ToneText key="d" tone={(o.status?.disruptionsAllowed ?? 0) === 0 ? 'warning' : undefined}>{o.status?.disruptionsAllowed ?? 0}{(o.status?.disruptionsAllowed ?? 0) === 0 ? ' — node drains will block' : ''}</ToneText>],
                ['Selector', <Chips key="s" items={o.spec?.selector?.matchLabels ?? {}} />],
              ]}
            />
          </Card>
          <Pods d={d} />
          {meta}
        </>
      );
    case 'networkpolicies':
      return (
        <>
          <Card title="Policy">
            <Facts
              rows={[
                ['Applies to', Object.keys(o.spec?.podSelector?.matchLabels ?? {}).length ? <Chips key="s" items={o.spec.podSelector.matchLabels} /> : 'every pod in the namespace'],
                ['Types', (o.spec?.policyTypes ?? ['Ingress']).join(', ')],
                (o.spec?.policyTypes ?? ['Ingress']).includes('Ingress') && ['Ingress allowed from', rulesInWords(o.spec?.ingress, 'from')],
                (o.spec?.policyTypes ?? []).includes('Egress') && ['Egress allowed to', rulesInWords(o.spec?.egress, 'to')],
              ]}
            />
          </Card>
          <Pods d={d} />
          {meta}
        </>
      );
    case 'resourcequotas':
      return (
        <>
          <Card title="Quota">
            <MiniTable
              columns={['Resource', 'Used', 'Hard']}
              rows={Object.keys(o.status?.hard ?? o.spec?.hard ?? {}).map((k) => ({ key: k, cells: [k, o.status?.used?.[k] ?? '0', (o.status?.hard ?? o.spec?.hard)[k]] }))}
            />
          </Card>
          {meta}
        </>
      );
    case 'serviceaccounts':
      return (
        <>
          <Card title="Service account">
            <Facts rows={[['Automount token', o.automountServiceAccountToken === false ? 'no' : 'yes (default)'], o.imagePullSecrets?.length && ['Image pull secrets', o.imagePullSecrets.map((s: any) => s.name).join(', ')]]} />
          </Card>
          <Related d={d} kinds={['Pod']} title="Pods running as it" />
          {meta}
        </>
      );
    case 'managedclusters':
      return (
        <>
          <Card title="Managed cluster">
            <Facts
              rows={[
                ['Hub accepts', o.spec?.hubAcceptsClient ? 'yes' : 'no'],
                ['Kubernetes', o.status?.version?.kubernetes ?? '—'],
                ['Lease', o.spec?.leaseDurationSeconds ? `${o.spec.leaseDurationSeconds}s` : '—'],
                ['Cluster set', o.metadata?.labels?.['cluster.open-cluster-management.io/clusterset'] ?? '—'],
                o.spec?.managedClusterClientConfigs?.length && ['API server', o.spec.managedClusterClientConfigs.map((c: any) => c.url).join(', ')],
                ['Capacity', Object.entries(o.status?.capacity ?? {}).map(([k, v]) => `${k} ${v}`).join(' · ') || '—'],
              ]}
            />
            <div style={{ marginTop: 8 }}>
              <Conditions conditions={o.status?.conditions} />
            </div>
          </Card>
          {o.status?.clusterClaims?.length > 0 && (
            <Card title="Claims">
              <MiniTable columns={['Claim', 'Value']} rows={o.status.clusterClaims.map((c: any) => ({ key: c.name, cells: [<Mono key="n">{c.name}</Mono>, c.value] }))} />
            </Card>
          )}
          <Related d={d} kinds={['ManagedClusterAddOn']} title="Add-ons" />
          <Related d={d} kinds={['ManifestWork']} title="ManifestWorks" />
          {meta}
        </>
      );
    case 'manifestworks':
      return (
        <>
          <Card title="Work">
            <Conditions conditions={o.status?.conditions} />
          </Card>
          <Card title={`Manifests (${(o.spec?.workload?.manifests ?? []).length})`} hint={`Deployed to cluster ${o.metadata?.namespace}`}>
            <MiniTable
              columns={['Kind', 'Name', 'Applied', 'Available', 'Feedback']}
              rows={(o.status?.resourceStatus?.manifests ?? (o.spec?.workload?.manifests ?? []).map((m: any) => ({ resourceMeta: { kind: m.kind, name: m.metadata?.name, namespace: m.metadata?.namespace } }))).map((m: any, i: number) => {
                const c = (t: string) => (m.conditions ?? []).find((x: any) => x.type === t)?.status ?? '—';
                const tone: Tone = c('Applied') === 'False' || c('Available') === 'False' ? 'critical' : c('Available') === 'True' ? 'healthy' : 'neutral';
                return {
                  key: String(i),
                  tone,
                  cells: [m.resourceMeta?.kind, <Mono key="n">{m.resourceMeta?.namespace ? `${m.resourceMeta.namespace}/` : ''}{m.resourceMeta?.name}</Mono>, c('Applied'), c('Available'), (m.statusFeedback?.values ?? []).map((v: any) => `${v.name}=${v.fieldValue?.integer ?? v.fieldValue?.string ?? v.fieldValue?.boolean ?? ''}`).join(', ')],
                };
              })}
            />
          </Card>
          <Card title="Delivery">
            <Facts rows={[['Delete option', o.spec?.deleteOption?.propagationPolicy ?? 'Foreground'], o.spec?.executor && ['Executor', `${o.spec.executor.subject?.type}: ${o.spec.executor.subject?.serviceAccount?.namespace}/${o.spec.executor.subject?.serviceAccount?.name}`], o.spec?.manifestConfigs?.length && ['Manifest configs', `${o.spec.manifestConfigs.length} (update strategies, feedback rules)`]]} />
          </Card>
          {meta}
        </>
      );
    case 'manifestworkreplicasets':
    case 'placements':
    case 'placementdecisions':
    case 'managedclusteraddons':
    case 'clustermanagementaddons':
    case 'managedclustersets':
    case 'managedclustersetbindings':
      return (
        <>
          <Card title="Status">
            <Facts
              rows={[
                o.status?.summary && ['Summary', Object.entries(o.status.summary).map(([k, v]) => `${k} ${v}`).join(' · ')],
                o.status?.numberOfSelectedClusters !== undefined && ['Selected clusters', o.status.numberOfSelectedClusters],
                o.status?.decisions && ['Decisions', o.status.decisions.map((x: any) => x.clusterName).join(', ') || 'none'],
                o.spec?.placementRefs && ['Placements', o.spec.placementRefs.map((p: any) => p.name).join(', ')],
                o.spec?.clusterSets && ['Cluster sets', o.spec.clusterSets.join(', ')],
                o.spec?.numberOfClusters !== undefined && ['Number of clusters', o.spec.numberOfClusters],
                o.spec?.predicates && ['Predicates', <Mono key="p">{JSON.stringify(o.spec.predicates)}</Mono>],
                o.spec?.clusterSet && ['Cluster set', o.spec.clusterSet],
              ]}
            />
            <div style={{ marginTop: 8 }}>
              <Conditions conditions={o.status?.conditions} />
            </div>
          </Card>
          <Related d={d} kinds={['ManifestWork', 'Placement', 'PlacementDecision', 'ManagedCluster', 'ManifestWorkReplicaSet']} title="Related" />
          {meta}
        </>
      );
    case 'helmreleases':
    case 'helmrepositories':
    case 'helmcharts':
    case 'gitrepositories':
    case 'ocirepositories': {
      const h = o.status?.history ?? [];
      return (
        <>
          <Card title="Reconciliation">
            <Facts
              rows={[
                ['Suspended', o.spec?.suspend ? <ToneText key="s" tone="warning">yes — Flux won't reconcile it</ToneText> : 'no'],
                ['Interval', o.spec?.interval ?? '—'],
                o.spec?.chart?.spec && ['Chart', `${o.spec.chart.spec.chart} ${o.spec.chart.spec.version ?? '(latest)'} from ${o.spec.chart.spec.sourceRef?.kind}/${o.spec.chart.spec.sourceRef?.name}`],
                o.spec?.url && ['URL', <Mono key="u">{o.spec.url}</Mono>],
                o.spec?.ref && ['Ref', <Mono key="r">{JSON.stringify(o.spec.ref)}</Mono>],
                o.status?.artifact?.revision && ['Artifact', <Mono key="a">{o.status.artifact.revision}</Mono>],
                o.status?.lastAttemptedRevision && ['Last attempted', o.status.lastAttemptedRevision],
                o.status?.lastAppliedRevision && ['Last applied', o.status.lastAppliedRevision],
                o.spec?.targetNamespace && ['Target namespace', o.spec.targetNamespace],
                o.status?.failures && ['Failures', o.status.failures],
                o.status?.installFailures && ['Install failures', o.status.installFailures],
                o.status?.upgradeFailures && ['Upgrade failures', o.status.upgradeFailures],
              ]}
            />
            <div style={{ marginTop: 8 }}>
              <Conditions conditions={o.status?.conditions} />
            </div>
          </Card>
          {h.length > 0 && (
            <Card title="Release history">
              <MiniTable
                columns={['Revision', 'Chart', 'App version', 'Status', 'Deployed']}
                rows={h.map((x: any) => ({ key: String(x.version), tone: x.status === 'deployed' ? 'healthy' : x.status === 'failed' ? 'critical' : undefined, cells: [x.version, `${x.chartName}@${x.chartVersion}`, x.appVersion ?? '', x.status, x.lastDeployed ? `${age(x.lastDeployed)} ago` : ''] }))}
              />
            </Card>
          )}
          {o.spec?.values && (
            <Card title="Values (from the HelmRelease)">
              <pre style={{ fontFamily: MONO, fontSize: 12, margin: 0, whiteSpace: 'pre-wrap' }}>{JSON.stringify(o.spec.values, null, 2)}</pre>
            </Card>
          )}
          <Related d={d} kinds={['HelmRepository', 'HelmChart', 'GitRepository', 'OCIRepository']} title="Source chain" />
          {meta}
        </>
      );
    }
    case 'policyreports':
    case 'clusterpolicyreports': {
      const results: any[] = o.results ?? [];
      return (
        <>
          <Card title="Report" hint={o.scope ? `About ${o.scope.kind}/${o.scope.name}` : undefined}>
            <Facts rows={[['Summary', Object.entries(o.summary ?? {}).map(([k, v]) => `${k} ${v}`).join(' · ')]]} />
          </Card>
          <Card title={`Results (${results.length})`}>
            <MiniTable
              columns={['Policy', 'Rule', 'Result', 'Message']}
              rows={results.map((x, i) => ({ key: String(i), tone: x.result === 'fail' || x.result === 'error' ? 'critical' : x.result === 'warn' ? 'warning' : 'healthy', cells: [x.policy, x.rule, x.result, <span key="m" style={{ wordBreak: 'break-word' }}>{x.message}</span>] }))}
            />
          </Card>
          {meta}
        </>
      );
    }
    default:
      if (o.apiVersion?.startsWith('constraints.gatekeeper.sh/')) {
        return (
          <>
            <Card title="Constraint">
              <Facts
                rows={[
                  ['Enforcement', o.spec?.enforcementAction ?? 'deny'],
                  ['Match', <Mono key="m">{JSON.stringify(o.spec?.match ?? {})}</Mono>],
                  o.spec?.parameters && ['Parameters', <Mono key="p">{JSON.stringify(o.spec.parameters)}</Mono>],
                  ['Violations', `${o.status?.totalViolations ?? 0}`],
                  o.status?.auditTimestamp && ['Last audit', `${age(o.status.auditTimestamp)} ago`],
                ]}
              />
            </Card>
            <Card title="Violations">
              <MiniTable
                columns={['Kind', 'Object', 'Action', 'Message']}
                rows={(o.status?.violations ?? []).map((v: any, i: number) => ({ key: String(i), tone: 'warning', cells: [v.kind, <Mono key="o">{v.namespace ? `${v.namespace}/` : ''}{v.name}</Mono>, v.enforcementAction, <span key="m" style={{ wordBreak: 'break-word' }}>{v.message}</span>] }))}
                empty="No violations at the last audit"
              />
            </Card>
            {meta}
          </>
        );
      }
      if (o.kind === 'ConstraintTemplate' || o.kind?.endsWith('Policy') || o.kind?.startsWith('Assign')) {
        return (
          <>
            <Card title="Policy">
              <Facts
                rows={[
                  o.spec?.validationActions && ['Actions', o.spec.validationActions.join(', ')],
                  o.spec?.crd?.spec?.names?.kind && ['Constraint kind', o.spec.crd.spec.names.kind],
                  o.status?.created !== undefined && ['Created', String(o.status.created)],
                  o.spec?.matchConstraints && ['Matches', <Mono key="m">{JSON.stringify(o.spec.matchConstraints).slice(0, 400)}</Mono>],
                  o.spec?.match && ['Matches', <Mono key="m2">{JSON.stringify(o.spec.match).slice(0, 400)}</Mono>],
                  o.spec?.location && ['Location', <Mono key="l">{o.spec.location}</Mono>],
                  o.spec?.validations && ['Validations', o.spec.validations.map((v: any) => v.message ?? v.expression).join(' · ')],
                ]}
              />
              <div style={{ marginTop: 8 }}>
                <Conditions conditions={o.status?.conditions} />
              </div>
            </Card>
            {meta}
          </>
        );
      }
      return (
        <>
          {o.status?.conditions && (
            <Card title="Conditions">
              <Conditions conditions={o.status.conditions} />
            </Card>
          )}
          <Card title="Summary">
            <Facts rows={Object.entries(d.cells).filter(([k]) => !['cluster', 'namespace', 'name'].includes(k)).map(([k, v]) => [k, <ToneText key={k} tone={v.tone}>{v.text}</ToneText>])} />
          </Card>
          {meta}
        </>
      );
  }
}

export { cores, bytes };
