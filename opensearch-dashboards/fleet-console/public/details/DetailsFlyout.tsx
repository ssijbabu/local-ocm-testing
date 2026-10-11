// One object in a flyout: header (identity, status, policies, labels), read-only shortcuts, tabs.
import React, { useEffect, useState } from 'react';
import { EuiButtonEmpty, EuiButtonIcon, EuiFlexGroup, EuiFlexItem, EuiFlyout, EuiFlyoutBody, EuiFlyoutHeader, EuiTab, EuiTabs, EuiToolTip } from '@elastic/eui';
import { KIND_BY_RESOURCE, parseRefKey, refKey } from '../../common';
import { caasUrl, copy, setBreadcrumbs, useApi } from '../lib/api';
import { useCatalog } from '../lib/catalog';
import { MONO, age, theme } from '../lib/format';
import { useFleet } from '../lib/state';
import { LogViewer } from '../components/LogViewer';
import { Chips, ClusterTag, Dot, EngineBadge, ErrorBox, Loading, ToneText } from '../components/ui';
import { Details, Overview } from './Overview';
import { CompareTab, EventsTab, HistoryTab, PoliciesTab, RelationsTab, UsageTab, YamlTab } from './Tabs';

const LOGS = new Set(['pods', 'deployments', 'statefulsets', 'daemonsets', 'replicasets', 'jobs', 'nodes']);
const USAGE = new Set(['pods', 'deployments', 'statefulsets', 'daemonsets', 'replicasets', 'jobs', 'nodes']);
const WORKLOAD_KIND: Record<string, string> = { deployments: 'Deployment', statefulsets: 'StatefulSet', daemonsets: 'DaemonSet', replicasets: 'ReplicaSet', jobs: 'Job' };

// kubectl's short name for the kind, for the copied command.
const kubectlKind = (resource: string) => KIND_BY_RESOURCE.get(resource)?.aliases?.[0] ?? resource;

// Where CaaS Monitoring shows this kind.
function caasLink(resource: string, name: string): { route: string; params: Record<string, string> } | undefined {
  if (resource === 'nodes') return { route: 'nodes', params: { n_q: name } };
  if (resource === 'pods' || WORKLOAD_KIND[resource]) return { route: 'workloads', params: { w_q: name } };
  if (KIND_BY_RESOURCE.get(resource)?.category === 'Flux') return { route: 'flux', params: {} };
  if (KIND_BY_RESOURCE.get(resource)?.category === 'Policies') return { route: 'policies', params: {} };
  return undefined;
}

export function DetailsFlyout() {
  const fleet = useFleet();
  const { open, tab, setTab, closeObject, openObject, tick, pin, unpin, pins, navigate } = fleet;
  const { kind } = useCatalog();
  const ref = open ? parseRefKey(open) : undefined;
  const { data, error, loading } = useApi<Details | { found: false }>(ref ? 'object' : undefined, { key: open }, tick);
  const [full, setFull] = useState(false);
  const info = ref ? kind(ref.resource) : undefined;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'f') setFull((f) => !f);
      if (e.key === 'l' && ref && LOGS.has(ref.resource)) setTab('logs');
      if (e.key === 'y') setTab('yaml');
      if (e.key === '+' && ref) (pins.some((p) => refKey(p) === refKey(ref)) ? unpin(ref) : pin(ref));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    if (ref) setBreadcrumbs(info?.label ?? ref.resource, `${ref.namespace ? `${ref.namespace}/` : ''}${ref.name}`);
  }, [open]);

  if (!ref) return null;
  const d = data && (data as any).found ? (data as Details) : undefined;
  const notFound = data && !(data as any).found;
  const o = d?.object;

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'yaml', label: 'YAML' },
    { id: 'events', label: `Events${d?.events.length ? ` (${d.events.length})` : ''}` },
    { id: 'relations', label: 'Relations' },
    ...(LOGS.has(ref.resource) ? [{ id: 'logs', label: 'Logs' }] : []),
    ...(USAGE.has(ref.resource) ? [{ id: 'usage', label: 'Usage' }] : []),
    { id: 'policies', label: `Policies${d?.policies.length ? ` (${d.policies.length})` : ''}` },
    { id: 'compare', label: `Compare${d?.elsewhere.length ? ` (${d.elsewhere.length + 1})` : ''}` },
    { id: 'history', label: 'History' },
  ];
  const current = notFound ? 'history' : tabs.some((t) => t.id === tab) ? tab! : 'overview';
  const kyverno = d?.policies.filter((p) => p.engine === 'kyverno') ?? [];
  const gk = d?.policies.filter((p) => p.engine === 'gatekeeper') ?? [];
  const failing = (ps: Details['policies']) => ps.filter((p) => p.result === 'fail' || p.result === 'error' || p.result === 'deny').length;
  const owners: any[] = o?.metadata?.ownerReferences ?? [];
  const helmRelease = o?.metadata?.labels?.['helm.toolkit.fluxcd.io/name'] ?? o?.metadata?.annotations?.['meta.helm.sh/release-name'];
  const ownerRel = d?.relations.nodes.find((n) => n.ref && owners.some((ow) => ow.name === n.name && ow.kind === n.kind));
  const caas = caasLink(ref.resource, ref.name);
  const pinned = pins.some((p) => refKey(p) === refKey(ref));
  const statusCells = d ? Object.entries(d.cells).filter(([k, c]) => !['cluster', 'namespace', 'name', 'age'].includes(k) && c.text !== '—').slice(0, 5) : [];

  return (
    <EuiFlyout onClose={closeObject} size={full ? 'l' : 'm'} ownFocus={false} outsideClickCloses={false} style={full ? { width: '96vw', maxWidth: '96vw' } : { width: '52vw', minWidth: 640 }} data-test-subj="fleetDetails">
      <EuiFlyoutHeader hasBorder>
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>{d && <Dot tone={d.tone} size={10} />}</EuiFlexItem>
          <EuiFlexItem grow={false}>
            <span style={{ fontSize: 12, fontWeight: 600, color: theme.euiTextSubduedColor }}>{o?.kind ?? info?.kind ?? ref.resource}</span>
          </EuiFlexItem>
          <EuiFlexItem style={{ minWidth: 0 }}>
            <span
              onClick={() => copy(ref.name)}
              title="Copy the name"
              style={{ fontFamily: MONO, fontSize: 16, fontWeight: 600, cursor: 'copy', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            >
              {ref.namespace ? `${ref.namespace}/` : ''}
              {ref.name}
            </span>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonIcon iconType={full ? 'fullScreenExit' : 'fullScreen'} aria-label="Full screen (f)" onClick={() => setFull(!full)} />
          </EuiFlexItem>
        </EuiFlexGroup>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 12, color: theme.euiTextSubduedColor, marginTop: 6 }}>
          <ClusterTag name={ref.cluster} onClick={() => fleet.setScope({ clusters: [ref.cluster] })} />
          {o?.metadata?.uid && <span title={o.metadata.uid} style={{ fontFamily: MONO }}>uid {o.metadata.uid.slice(0, 8)}…</span>}
          {o?.metadata?.creationTimestamp && <span>created {age(o.metadata.creationTimestamp)} ago</span>}
          {owners.length > 0 && (
            <span>
              owned by{' '}
              {ownerRel?.ref ? (
                <a onClick={() => openObject(refKey(ownerRel.ref!))} style={{ cursor: 'pointer' }}>
                  {owners[0].kind}/{owners[0].name}
                </a>
              ) : (
                `${owners[0].kind}/${owners[0].name}`
              )}
            </span>
          )}
          {helmRelease && <span>Helm: {helmRelease}</span>}
          {d && <span>collected {age(d.seen)} ago{d.stale ? ' (stale)' : ''}</span>}
        </div>
        {d && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 8 }}>
            {statusCells.map(([k, c]) => (
              <span key={k} style={{ fontSize: 12, padding: '1px 8px', borderRadius: 4, border: `1px solid ${theme.euiBorderColor}`, maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.text}>
                <span style={{ color: theme.euiTextSubduedColor }}>{k} </span>
                <ToneText tone={c.tone}>{c.text}</ToneText>
              </span>
            ))}
            {kyverno.length > 0 && (
              <span style={{ cursor: 'pointer' }} onClick={() => setTab('policies')}>
                <EngineBadge engine="kyverno" /> <ToneText tone={failing(kyverno) ? 'critical' : 'healthy'}>{failing(kyverno) ? `✕ ${failing(kyverno)}` : '✓'}</ToneText>
              </span>
            )}
            {gk.length > 0 && (
              <span style={{ cursor: 'pointer' }} onClick={() => setTab('policies')}>
                <EngineBadge engine="gatekeeper" /> <ToneText tone="warning">✕ {gk.length}</ToneText>
              </span>
            )}
          </div>
        )}
        {o?.metadata?.labels && (
          <div style={{ marginTop: 6 }}>
            <Chips items={o.metadata.labels} max={6} />
          </div>
        )}
        <EuiFlexGroup gutterSize="xs" responsive={false} wrap style={{ marginTop: 6 }}>
          {LOGS.has(ref.resource) && (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty size="xs" iconType="logsApp" onClick={() => setTab('logs')}>
                Logs
              </EuiButtonEmpty>
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="xs" iconType="aggregate" onClick={() => navigate('/compare', { resource: ref.resource, namespace: ref.namespace, name: ref.name, open: refKey(ref) })}>
              Compare across clusters
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="xs" iconType={pinned ? 'pinFilled' : 'pin'} onClick={() => (pinned ? unpin(ref) : pin(ref))} data-test-subj="fleetPinToggle">
              {pinned ? 'Unpin' : 'Pin'}
            </EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiToolTip content="Fleet Console is read-only: copy the command to run it yourself">
              <EuiButtonEmpty size="xs" iconType="console" onClick={() => copy(`kubectl --context ${ref.cluster} get ${kubectlKind(ref.resource)} ${ref.namespace ? `-n ${ref.namespace} ` : ''}${ref.name} -o yaml`, 'Copied the kubectl command')}>
                Copy kubectl
              </EuiButtonEmpty>
            </EuiToolTip>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="xs" iconType="link" onClick={() => copy(window.location.href, 'Copied the link')}>
              Copy link
            </EuiButtonEmpty>
          </EuiFlexItem>
          {caas && (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty size="xs" iconType="popout" href={caasUrl(caas.route, caas.params)}>
                CaaS Monitoring
              </EuiButtonEmpty>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        <EuiTabs size="s" style={{ marginTop: 4, marginBottom: -17 }}>
          {tabs.map((t) => (
            <EuiTab key={t.id} isSelected={current === t.id} onClick={() => setTab(t.id)} disabled={notFound && t.id !== 'history'} data-test-subj={`fleetTab-${t.id}`}>
              {t.label}
            </EuiTab>
          ))}
        </EuiTabs>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <ErrorBox error={error} />
        {loading && <Loading what="Loading the object" />}
        {notFound && (
          <div style={{ marginBottom: 12, fontSize: 13, color: theme.euiColorWarningText }}>
            Not in the newest pull of {ref.cluster}: deleted, or no longer reported. Its history is below.
          </div>
        )}
        {notFound && <HistoryTab d={{ ref } as any} />}
        {d && current === 'overview' && <Overview d={d} />}
        {d && current === 'yaml' && <YamlTab d={d} />}
        {d && current === 'events' && <EventsTab d={d} />}
        {d && current === 'relations' && <RelationsTab d={d} />}
        {d && current === 'logs' && (
          <LogViewer
            compact
            height={window.innerHeight - 330}
            scope={
              ref.resource === 'pods'
                ? { clusters: ref.cluster, podUid: o.metadata.uid }
                : ref.resource === 'nodes'
                ? { clusters: ref.cluster, node: ref.name }
                : { clusters: ref.cluster, namespaces: ref.namespace, workloadKind: WORKLOAD_KIND[ref.resource], workloadName: ref.name }
            }
          />
        )}
        {d && current === 'usage' && <UsageTab d={d} />}
        {d && current === 'policies' && <PoliciesTab d={d} />}
        {d && current === 'compare' && <CompareTab d={d} />}
        {d && current === 'history' && <HistoryTab d={d} />}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
}
