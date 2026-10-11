// Needs attention: everything with a problem, everywhere; the same problem in several clusters is one
// row, with where it is ("only in ocm-member1" vs "all 2 clusters").
import React, { useEffect, useMemo, useState } from 'react';
import { EuiButtonGroup } from '@elastic/eui';
import type { Column, Row, Tone } from '../../common';
import { refKey } from '../../common';
import { setBreadcrumbs, useApi } from '../lib/api';
import { useCatalog } from '../lib/catalog';
import { MONO, age, theme } from '../lib/format';
import { useFleet, useScopeQuery } from '../lib/state';
import { Card, ClusterTag, Dot, ErrorBox, KpiRow, Loading, MiniTable, NothingFailing, PageTitle, StaleStrip, ToneText } from '../components/ui';

export interface AttentionGroup {
  resource: string;
  label: string;
  kind: string;
  columns: Column[];
  rows: Array<Row & { warnings: number }>;
  critical: number;
  warning: number;
  stale: string[];
}

export interface AttentionResponse {
  groups: AttentionGroup[];
  stale: string[];
  critical: number;
  warning: number;
  warningEvents: number;
  eventGroups: Array<{ cluster: string; kind: string; namespace: string; name: string; count: number; reasons: string[]; last: string }>;
}

// The cell that says what's wrong, per kind.
const PROBLEM_CELL: Record<string, string[]> = {
  pods: ['status', 'restarts'],
  deployments: ['ready'],
  statefulsets: ['ready'],
  daemonsets: ['ready'],
  jobs: ['status'],
  nodes: ['status'],
  persistentvolumeclaims: ['status'],
  persistentvolumes: ['status'],
  services: ['external'],
  horizontalpodautoscalers: ['replicas'],
  managedclusters: ['available'],
  manifestworks: ['applied', 'available'],
  managedclusteraddons: ['available'],
  placements: ['satisfied'],
  helmreleases: ['status', 'message'],
  helmrepositories: ['status', 'message'],
  gitrepositories: ['status', 'message'],
  ocirepositories: ['status', 'message'],
  policyreports: ['fail', 'resource'],
  clusterpolicyreports: ['fail'],
  constrainttemplates: ['created'],
};

const LABEL: Record<string, (r: Row) => string> = {
  pods: (r) => {
    const status = r.cells.status?.text ?? '';
    const restarts = r.cells.restarts?.text ?? '0';
    if (status === 'Running') return `Not ready (${r.cells.ready?.text} containers)${restarts !== '0' ? ` · ${restarts} restarts` : ''}`;
    return `${status}${restarts !== '0' ? ` · ${restarts} restarts` : ''}`;
  },
  deployments: (r) => `Rollout ${r.cells.ready?.text} ready`,
  statefulsets: (r) => `${r.cells.ready?.text} ready`,
  daemonsets: (r) => `${r.cells.ready?.text} of ${r.cells.desired?.text} ready`,
  horizontalpodautoscalers: (r) => `At max (${r.cells.replicas?.text}/${r.cells.max?.text})`,
  services: () => 'Load balancer pending',
  policyreports: (r) => `${r.cells.fail?.text} policy failures`,
  clusterpolicyreports: (r) => `${r.cells.fail?.text} policy failures`,
  managedclusters: (r) => `Available ${r.cells.available?.text}`,
  manifestworks: (r) => `Applied ${r.cells.applied?.text} · Available ${r.cells.available?.text}`,
  constrainttemplates: () => 'Template not created',
};

export function problemText(resource: string, r: Row) {
  if (LABEL[resource]) return LABEL[resource](r);
  return (PROBLEM_CELL[resource] ?? ['status'])
    .map((c) => r.cells[c]?.text)
    .filter((t) => t && t !== '—')
    .join(' · ')
    .slice(0, 140);
}

// Which tab tells the most about the problem.
const TAB: Record<string, string> = { pods: 'logs', jobs: 'logs', persistentvolumeclaims: 'events', helmreleases: 'overview', policyreports: 'overview' };

interface Merged {
  key: string;
  resource: string;
  kind: string;
  tone: Tone;
  problem: string;
  namespace: string;
  name: string;
  rows: Row[];
  clusters: string[];
  since: string;
  warnings: number;
}

export function AttentionPage() {
  const fleet = useFleet();
  const { clusters: all } = useCatalog();
  const scope = useScopeQuery();
  const { data, error, loading } = useApi<AttentionResponse>('attention', scope, fleet.tick);
  const [cat, setCat] = useState('all');
  useEffect(() => setBreadcrumbs('Needs attention'), []);
  const inView = fleet.clusters.length ? fleet.clusters.length : all.length;

  // One row per (kind, namespace, name, problem) across clusters.
  const merged = useMemo(() => {
    const out = new Map<string, Merged>();
    for (const g of data?.groups ?? []) {
      for (const r of g.rows) {
        // Pods differ by their hash suffix between clusters; policy reports are named by uid — use what they're about.
        const name =
          g.resource === 'pods'
            ? r.ref.name.replace(/-[a-z0-9]{8,10}-[a-z0-9]{5}$|-[a-z0-9]{5}$/, '-…')
            : g.resource === 'policyreports' && r.cells.resource?.text && r.cells.resource.text !== '—'
            ? r.cells.resource.text
            : r.ref.name;
        const problem = problemText(g.resource, r);
        const key = `${g.resource}/${r.ref.namespace}/${name}/${problem.replace(/\d+/g, '#')}`;
        const m = out.get(key) ?? { key, resource: g.resource, kind: g.kind, tone: r.tone, problem, namespace: r.ref.namespace, name, rows: [], clusters: [], since: r.created, warnings: 0 };
        m.rows.push(r);
        if (!m.clusters.includes(r.ref.cluster)) m.clusters.push(r.ref.cluster);
        if (r.tone === 'critical') m.tone = 'critical';
        if (r.created && (!m.since || r.created < m.since)) m.since = r.created;
        m.warnings += r.warnings;
        out.set(key, m);
      }
    }
    return Array.from(out.values()).sort((a, b) => (a.tone === b.tone ? b.rows.length - a.rows.length : a.tone === 'critical' ? -1 : 1));
  }, [data]);

  const categories = useMemo(() => {
    const m = new Map<string, number>();
    merged.forEach((x) => m.set(x.kind, (m.get(x.kind) ?? 0) + 1));
    return Array.from(m.entries());
  }, [merged]);
  const shown = merged.filter((m) => cat === 'all' || m.kind === cat);
  const affected = new Set(merged.flatMap((m) => m.clusters));
  const onlyOne = merged.filter((m) => m.clusters.length === 1 && inView > 1).length;

  return (
    <>
      <PageTitle title="Needs attention" subtitle="Everything with a problem, in every cluster in view — from the objects' state, as kubectl would show it." />
      <ErrorBox error={error} />
      {data && <StaleStrip clusters={data.stale} />}
      {loading ? (
        <Loading what="Looking for problems" />
      ) : data ? (
        <>
          <KpiRow
            items={[
              { label: 'Problems', value: merged.length, hint: `${data.critical} critical · ${data.warning} warning objects`, tone: data.critical ? 'critical' : merged.length ? 'warning' : undefined },
              { label: 'Clusters affected', value: `${affected.size}/${inView}` },
              { label: 'Only in one cluster', value: onlyOne, hint: 'something about that cluster' },
              { label: 'Warning events (30m)', value: data.warningEvents, onClick: () => fleet.navigate('/events') },
            ]}
          />
          {categories.length > 1 && (
            <EuiButtonGroup
              legend="Category"
              buttonSize="compressed"
              idSelected={cat}
              onChange={setCat}
              options={[{ id: 'all', label: `All (${merged.length})` }, ...categories.map(([k, n]) => ({ id: k, label: `${k} (${n})` }))]}
              style={{ marginBottom: 12 }}
            />
          )}
          {shown.length === 0 ? (
            <NothingFailing />
          ) : (
            <Card pad={false}>
              <MiniTable
                columns={['', 'Kind', 'Problem', 'Object', 'Where', 'Since', 'Warnings (30m)']}
                rows={shown.map((m) => ({
                  key: m.key,
                  tone: m.tone,
                  cells: [
                    <Dot key="d" tone={m.tone} />,
                    m.kind,
                    <ToneText key="p" tone={m.tone}>{m.problem}</ToneText>,
                    <span key="o" style={{ fontFamily: MONO, fontSize: 12 }}>
                      {m.namespace ? `${m.namespace}/` : ''}
                      {m.name}
                      {m.rows.length > m.clusters.length ? ` (${m.rows.length})` : ''}
                    </span>,
                    <span key="w" style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                      {m.clusters.length === inView && inView > 1 ? <b style={{ fontSize: 12 }}>all {inView} clusters</b> : m.clusters.length === 1 && inView > 1 ? <span style={{ fontSize: 12 }}>only in</span> : null}
                      {m.clusters.map((c) => (
                        <ClusterTag key={c} name={c} />
                      ))}
                    </span>,
                    m.since ? `${age(m.since)}` : '—',
                    m.warnings || '',
                  ],
                }))}
                onRow={(k) => {
                  const m = shown.find((x) => x.key === k);
                  if (m) fleet.openObject(refKey(m.rows[0].ref), TAB[m.resource]);
                }}
              />
            </Card>
          )}
          {data.eventGroups.length > 0 && (
            <Card title="Most warning events (30 min)" hint="Objects with the most Warning events — some recover between pulls (a restart), so they may not be listed above.">
              <MiniTable
                columns={['Object', 'Cluster', 'Reasons', 'Count', 'Last']}
                rows={data.eventGroups.slice(0, 15).map((e) => ({
                  key: `${e.cluster}/${e.kind}/${e.namespace}/${e.name}`,
                  tone: 'warning',
                  cells: [<span key="o" style={{ fontFamily: MONO, fontSize: 12 }}>{e.kind}/{e.namespace ? `${e.namespace}/` : ''}{e.name}</span>, <ClusterTag key="c" name={e.cluster} />, e.reasons.join(', '), e.count, `${age(e.last)} ago`],
                }))}
                onRow={(k) => fleet.navigate('/events', { text: k.split('/').slice(-1)[0] })}
              />
            </Card>
          )}
          <div style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>Checked: nodes, pods, workloads, jobs, volumes, services, autoscalers, OCM clusters, works, add-ons and placements, Flux releases and sources, policy reports and Gatekeeper templates.</div>
        </>
      ) : null}
    </>
  );
}
