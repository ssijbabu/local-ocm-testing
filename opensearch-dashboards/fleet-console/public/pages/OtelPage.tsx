// OpenTelemetry: the telemetry pipeline on every cluster, laid out like Flux — an Overview (KPIs, what
// needs attention, the collector deployments), every collector with its throughput and drops, the
// pipelines' receivers / processors / exporters across the fleet, and how fresh each signal is per
// cluster. From the collectors' own metrics (otelcol_*) and the data they wrote. Settings →
// OpenTelemetry picks the collectors and KPIs.
import React, { useEffect, useMemo, useState } from 'react';
import { EuiButtonEmpty, EuiButtonGroup, EuiFieldSearch, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import type { Tone } from '../../common';
import { refKey } from '../../common';
import { OTEL_CONTROLLERS } from '../../common/otel';
import { setBreadcrumbs, useApi } from '../lib/api';
import { useCatalog } from '../lib/catalog';
import { MONO, age, bytes, cores, theme } from '../lib/format';
import { Collector, OtelResponse, SIGNALS, isStale, otelKpis, queuePct, rate, useOtelSettings } from '../lib/otel';
import { useFleet } from '../lib/state';
import { ControllerFleet } from '../components/ControllerFleet';
import { Card, ClusterTag, ErrorBox, KpiRow, Loading, MiniTable, NothingFailing, PageTabs, PageTitle, ToneText } from '../components/ui';

const TABS = ['overview', 'collectors', 'pipelines', 'signals'];
const ROLE: Record<string, string> = { 'otel-agent': 'Agent', 'otel-cluster': 'Cluster', 'otel-gateway': 'Gateway' };
const roleOf = (service: string) => ROLE[service] ?? service;

function Role({ service }: { service: string }) {
  const color = service === 'otel-gateway' ? '#0e7490' : service === 'otel-cluster' ? '#6d28d9' : '#1d4ed8';
  return <span style={{ fontSize: 11.5, fontWeight: 600, padding: '1px 8px', borderRadius: 10, color, background: `${color}14`, whiteSpace: 'nowrap' }}>{roleOf(service)}</span>;
}

const uptime = (s: number) => (s >= 86400 ? `${Math.floor(s / 86400)}d` : s >= 3600 ? `${Math.floor(s / 3600)}h` : s >= 60 ? `${Math.floor(s / 60)}m` : `${Math.round(s)}s`);
const dropsOf = (c: Collector) => c.refused + c.failed + c.sendFailed;

export function OtelPage() {
  const fleet = useFleet();
  const { clusters: catalogClusters } = useCatalog();
  const settings = useOtelSettings();
  const { data, error, loading } = useApi<OtelResponse>('otel', { clusters: fleet.clusters.join(',') }, fleet.tick);
  const tab = TABS.includes(fleet.param('tab2') ?? '') ? (fleet.param('tab2') as string) : 'overview';
  const setTab = (t: string) => fleet.setParams({ tab2: t === 'overview' ? undefined : t }, true);
  const [role, setRole] = useState('all');
  const [q, setQ] = useState('');
  useEffect(() => setBreadcrumbs('OpenTelemetry'), []);

  const enabledIds = settings.settings.controllers;
  const enabled = OTEL_CONTROLLERS.filter((c) => enabledIds.includes(c.id));
  const ctrls = (data?.controllers ?? []).filter((c) => enabledIds.includes(c.controller));
  const clusters = (fleet.clusters.length ? fleet.clusters : catalogClusters.map((c) => c.name)).slice().sort();
  const collectors = (data?.collectors ?? []).filter((c) => enabledIds.includes(c.service) || !OTEL_CONTROLLERS.some((x) => x.id === c.service));
  const kpiValues = data ? otelKpis(data, enabledIds) : {};
  const kpis = settings.settings.kpis.map((id) => kpiValues[id]).filter(Boolean);
  const podRef = (pod?: string) => data?.controllers.find((p) => p.pod === pod)?.ref;

  const shownCollectors = collectors.filter((c) => (role === 'all' || c.service === role) && (!q || `${c.cluster} ${c.pod} ${c.service}`.toLowerCase().includes(q.toLowerCase())));

  // Every receiver / processor / exporter of every collector deployment, summed across clusters.
  const pipelines = useMemo(() => {
    const m = new Map<string, any>();
    const add = (c: Collector, type: string, name: string, f: (row: any) => void) => {
      const key = `${c.service}|${type}|${name}`;
      const row = m.get(key) ?? m.set(key, { key, service: c.service, type, name, clusters: new Set<string>(), in: 0, out: 0, dropped: 0, queue: 0, capacity: 0 }).get(key);
      row.clusters.add(c.cluster);
      f(row);
    };
    for (const c of collectors) {
      c.receivers.forEach((r) => add(c, 'Receiver', r.name, (row) => ((row.in += r.accepted), (row.dropped += r.refused + r.failed))));
      c.processors.forEach((p) => add(c, 'Processor', p.name, (row) => ((row.in += p.in), (row.out += p.out))));
      c.exporters.forEach((e) => add(c, 'Exporter', e.name, (row) => ((row.out += e.sent), (row.dropped += e.failed), (row.queue += e.queue), (row.capacity += e.capacity))));
    }
    const order: Record<string, number> = { Receiver: 0, Processor: 1, Exporter: 2 };
    return Array.from(m.values()).sort((a, b) => a.service.localeCompare(b.service) || order[a.type] - order[b.type] || a.name.localeCompare(b.name));
  }, [collectors]);
  const shownPipelines = pipelines.filter((p) => (role === 'all' || p.service === role) && (!q || `${p.name} ${p.type}`.toLowerCase().includes(q.toLowerCase())));

  const toolbar = (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap style={{ marginBottom: 10 }}>
      <EuiFlexItem grow={false}>
        <EuiButtonGroup
          legend="Collector"
          buttonSize="compressed"
          idSelected={`role-${role}`}
          onChange={(id) => setRole(id.replace('role-', ''))}
          options={[
            { id: 'role-all', label: 'All' },
            { id: 'role-otel-agent', label: 'Agents' },
            { id: 'role-otel-cluster', label: 'Cluster' },
            { id: 'role-otel-gateway', label: 'Gateway' },
          ]}
        />
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiFieldSearch compressed fullWidth placeholder="Filter by cluster, pod or component" value={q} onChange={(e) => setQ(e.target.value)} isClearable />
      </EuiFlexItem>
    </EuiFlexGroup>
  );

  return (
    <>
      <PageTitle
        title="OpenTelemetry"
        subtitle="The telemetry pipeline on every cluster in view: collectors, gateway, what flows through them and how fresh the data is — from the collectors' own metrics."
        right={
          <EuiButtonEmpty size="s" iconType="gear" onClick={() => fleet.navigate('/settings', { tab2: 'otel' })} data-test-subj="otelConfigure">
            Collectors and KPIs
          </EuiButtonEmpty>
        }
      />
      <ErrorBox error={error} />
      {loading ? (
        <Loading what="Loading OpenTelemetry" />
      ) : data ? (
        <>
          <PageTabs
            testPrefix="otelTab"
            selected={tab}
            onChange={setTab}
            tabs={[
              { id: 'overview', label: 'Overview' },
              { id: 'collectors', label: 'Collectors', count: collectors.length },
              { id: 'pipelines', label: 'Pipelines', count: pipelines.length },
              { id: 'signals', label: 'Signals', count: data.signals.length },
            ]}
          />

          {tab === 'overview' && (
            <>
              {kpis.length > 0 && (
                <KpiRow
                  columns={Math.min(6, kpis.length)}
                  items={kpis.map((k) => ({
                    label: k.label,
                    value: k.collected ? k.value : '—',
                    hint: k.hint,
                    tone: k.collected ? k.tone : undefined,
                    onClick: k.id === 'reporting' || k.id === 'stale' ? () => setTab('signals') : ['dropped', 'refused', 'sendFailed', 'queue', 'recordsIn', 'recordsOut'].includes(k.id) ? () => setTab('collectors') : undefined,
                  }))}
                />
              )}
              {(() => {
                const rows: Array<{ key: string; tone: Tone; open: () => void; cells: React.ReactNode[] }> = [
                  ...ctrls
                    .filter((p) => !p.ready)
                    .map((p) => ({
                      key: refKey(p.ref),
                      tone: 'critical' as Tone,
                      open: () => fleet.openObject(refKey(p.ref)),
                      cells: ['Pod', <span key="n" style={{ fontFamily: MONO, fontSize: 12 }}>{p.pod}</span>, <ClusterTag key="c" name={p.cluster} />, <ToneText key="s" tone="critical">{p.phase}</ToneText>, `${p.restarts} restarts`],
                    })),
                  ...collectors
                    .filter((c) => dropsOf(c) > 0)
                    .map((c) => ({
                      key: `drop:${c.key}`,
                      tone: 'critical' as Tone,
                      open: () => setTab('collectors'),
                      cells: [
                        <Role key="r" service={c.service} />,
                        <span key="n" style={{ fontFamily: MONO, fontSize: 12 }}>{c.pod ?? c.instance}</span>,
                        <ClusterTag key="c" name={c.cluster} />,
                        <ToneText key="s" tone="critical">{Math.round(dropsOf(c))} dropped</ToneText>,
                        `refused ${Math.round(c.refused)} · failed ${Math.round(c.failed)} · send failures ${Math.round(c.sendFailed)} (5 min)`,
                      ],
                    })),
                  ...collectors
                    .filter((c) => queuePct(c) > 50)
                    .map((c) => ({
                      key: `queue:${c.key}`,
                      tone: (queuePct(c) > 80 ? 'critical' : 'warning') as Tone,
                      open: () => setTab('collectors'),
                      cells: [<Role key="r" service={c.service} />, <span key="n" style={{ fontFamily: MONO, fontSize: 12 }}>{c.pod ?? c.instance}</span>, <ClusterTag key="c" name={c.cluster} />, <ToneText key="s" tone="warning">queue {Math.round(queuePct(c))}%</ToneText>, `${Math.round(c.queue)} / ${c.queueCapacity}`],
                    })),
                  ...collectors
                    .filter((c) => c.stale)
                    .map((c) => ({
                      key: `stale:${c.key}`,
                      tone: 'critical' as Tone,
                      open: () => setTab('collectors'),
                      cells: [<Role key="r" service={c.service} />, <span key="n" style={{ fontFamily: MONO, fontSize: 12 }}>{c.pod ?? c.instance}</span>, <ClusterTag key="c" name={c.cluster} />, <ToneText key="s" tone="critical">silent</ToneText>, `no self-metrics for ${age(c.lastAt)}`],
                    })),
                  ...data.signals.flatMap((s) =>
                    SIGNALS.filter((sig) => sig.id !== 'events' && isStale(s[sig.id])).map((sig) => ({
                      key: `sig:${s.cluster}:${sig.id}`,
                      tone: 'critical' as Tone,
                      open: () => setTab('signals'),
                      cells: ['Signal', sig.label, <ClusterTag key="c" name={s.cluster} />, <ToneText key="s" tone="critical">stale</ToneText>, s[sig.id] ? `last ${age(s[sig.id]!.last)} ago` : 'never in the last 24 h'],
                    }))
                  ),
                ];
                return (
                  <Card title="Needs attention" hint="Collector pods that aren't ready, collectors dropping data or with full queues, collectors gone silent, and signals that stopped arriving" pad={false}>
                    {rows.length === 0 ? (
                      <div style={{ padding: 16, fontSize: 13, color: theme.euiColorSuccessText }}>✓ Every collector is running, nothing is dropped, queues are low and every signal is fresh.</div>
                    ) : (
                      <MiniTable columns={['What', 'Name', 'Cluster', 'Status', 'Detail']} rows={rows.map(({ key, tone, cells }) => ({ key, tone, cells }))} onRow={(k) => rows.find((r) => r.key === k)?.open()} />
                    )}
                  </Card>
                );
              })()}
              <Card
                title="Controllers"
                hint="The collector deployments, one row each, counted where they run (agents and cluster collectors everywhere, the gateway on the hub) — choose them in Settings → OpenTelemetry"
                pad={false}
              >
                <ControllerFleet
                  controllers={enabled.map((c) => ({ id: c.id, label: c.label, group: c.group, description: `${c.group} · ${c.description}` }))}
                  clusters={clusters}
                  pods={ctrls}
                  emptyText="No collectors enabled in Settings → OpenTelemetry."
                  // Agents and cluster collectors belong on every cluster; the gateway and the operator
                  // only where they're installed.
                  clustersOf={(def) => {
                    if (def.group === 'Collectors') return clusters;
                    const where = clusters.filter((cl) => (data.controllers ?? []).some((p) => p.cluster === cl && p.controller === def.id));
                    return where.length ? where : def.id === 'otel-gateway' ? clusters.filter((c) => c === data.hub) : clusters;
                  }}
                  scopeText={(def, n) => (def.group === 'Collectors' ? undefined : `of ${n} cluster${n === 1 ? '' : 's'} running it`)}
                />
              </Card>
            </>
          )}

          {tab === 'collectors' && (
            <>
              {toolbar}
              <Card pad={false}>
                <MiniTable
                  columns={['Collector', 'Cluster', 'Pod', 'Version', 'In', 'Out', 'Dropped (5 min)', 'Queue', 'CPU', 'Memory', 'Uptime']}
                  rows={shownCollectors.map((c) => {
                    const drops = dropsOf(c);
                    const qp = queuePct(c);
                    return {
                      key: c.key,
                      tone: c.stale || drops ? 'critical' : qp > 50 ? 'warning' : 'healthy',
                      cells: [
                        <Role key="r" service={c.service} />,
                        <ClusterTag key="c" name={c.cluster} />,
                        <span key="p" style={{ fontFamily: MONO, fontSize: 12 }}>{c.pod ?? c.instance.slice(0, 8)}</span>,
                        <span key="v" style={{ fontFamily: MONO, fontSize: 12 }}>{c.version ?? '—'}</span>,
                        rate(c.in),
                        rate(c.out),
                        drops ? <ToneText key="d" tone="critical">{Math.round(drops)}</ToneText> : '0',
                        c.queueCapacity ? <ToneText key="q" tone={qp > 80 ? 'critical' : qp > 50 ? 'warning' : undefined}>{`${Math.round(qp)}% (${Math.round(c.queue)}/${c.queueCapacity})`}</ToneText> : '—',
                        cores(c.cpu),
                        bytes(c.memory),
                        c.stale ? <ToneText key="u" tone="critical">silent {age(c.lastAt)}</ToneText> : uptime(c.uptime),
                      ],
                    };
                  })}
                  onRow={(k) => {
                    const ref = podRef(shownCollectors.find((c) => c.key === k)?.pod);
                    if (ref) fleet.openObject(refKey(ref));
                  }}
                  empty="No collectors report self-metrics"
                />
              </Card>
              <div style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>In / out: records per second over the last 5 minutes (log records + metric points + spans). Click a row for the collector's pod.</div>
            </>
          )}

          {tab === 'pipelines' && (
            <>
              {toolbar}
              <Card pad={false}>
                <MiniTable
                  columns={['Collector', 'Type', 'Component', 'Clusters', 'In', 'Out', 'Dropped (5 min)', 'Queue']}
                  rows={shownPipelines.map((p) => ({
                    key: p.key,
                    tone: p.dropped ? 'critical' : p.capacity && p.queue / p.capacity > 0.5 ? 'warning' : 'healthy',
                    cells: [
                      <Role key="r" service={p.service} />,
                      p.type,
                      <span key="n" style={{ fontFamily: MONO, fontSize: 12 }}>{p.name}</span>,
                      p.clusters.size,
                      p.type === 'Exporter' ? '—' : rate(p.in),
                      p.type === 'Receiver' ? '—' : rate(p.out),
                      p.dropped ? <ToneText key="d" tone="critical">{Math.round(p.dropped)}</ToneText> : '0',
                      p.type === 'Exporter' && p.capacity ? `${Math.round((p.queue / p.capacity) * 100)}% (${Math.round(p.queue)}/${p.capacity})` : '—',
                    ],
                  }))}
                  empty="No pipeline components report"
                />
              </Card>
              <div style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>Summed over every cluster running that collector. Receivers: records accepted; exporters: records sent; processors: items in and out.</div>
            </>
          )}

          {tab === 'signals' &&
            (data.signals.length === 0 ? (
              <NothingFailing what="No data in the last 24 hours" />
            ) : (
              <Card pad={false} title="Signals by cluster" hint="When each kind of data last reached OpenSearch, and how much arrived in the last 5 minutes. Events arrive only when something happens.">
                <MiniTable
                  columns={['Cluster', ...SIGNALS.map((s) => s.label)]}
                  rows={data.signals.map((s) => ({
                    key: s.cluster,
                    tone: SIGNALS.some((sig) => sig.id !== 'events' && isStale(s[sig.id])) ? 'critical' : 'healthy',
                    cells: [
                      <ClusterTag key="c" name={s.cluster} />,
                      ...SIGNALS.map((sig) => {
                        const v = s[sig.id];
                        const stale = isStale(v) && sig.id !== 'events';
                        return (
                          <span key={sig.id}>
                            <ToneText tone={stale ? 'critical' : undefined}>{v ? `${age(v.last)} ago` : 'never'}</ToneText>
                            <span style={{ color: theme.euiTextSubduedColor, marginLeft: 8, fontFamily: MONO, fontSize: 12 }}>{v ? rate(v.perSec) : ''}</span>
                          </span>
                        );
                      }),
                    ],
                  }))}
                />
              </Card>
            ))}
        </>
      ) : null}
    </>
  );
}
