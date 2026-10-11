// Policies: Kyverno (hub) and Gatekeeper (members) in one place under Tools, laid out like Flux —
// an Overview (KPIs, what needs attention, the engines' controllers) and tabs for every violation,
// every policy / constraint / template / mutator, and exceptions. Settings → Policies picks the
// controllers and KPIs.
import React, { useEffect, useMemo, useState } from 'react';
import { EuiButtonEmpty, EuiButtonGroup, EuiFieldSearch, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import type { Tone } from '../../common';
import { refKey } from '../../common';
import { POLICY_CONTROLLERS } from '../../common/policies';
import { setBreadcrumbs, useApi } from '../lib/api';
import { useCatalog } from '../lib/catalog';
import { MONO, age, theme } from '../lib/format';
import { Engine, PoliciesResponse, policyKpis, usePolicySettings } from '../lib/policies';
import { useFleet } from '../lib/state';
import { ControllerFleet } from '../components/ControllerFleet';
import { Card, ClusterTag, Dot, Empty, EngineBadge, ErrorBox, KpiRow, Loading, MiniTable, NothingFailing, PageTabs, PageTitle, ToneText } from '../components/ui';

const clip = (max: number): React.CSSProperties => ({ display: 'inline-block', maxWidth: max, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', verticalAlign: 'top' });
const TABS = ['overview', 'violations', 'policies', 'exceptions'];

export function PoliciesPage() {
  const fleet = useFleet();
  const { clusters: catalogClusters } = useCatalog();
  const settings = usePolicySettings();
  const { data, error, loading } = useApi<PoliciesResponse>('policies', { clusters: fleet.clusters.join(',') }, fleet.tick);
  // ?tab2=…; the old ?view=… links still open their tab.
  const asked = fleet.param('tab2') ?? fleet.param('view') ?? 'overview';
  const tab = TABS.includes(asked) ? asked : 'overview';
  const setTab = (t: string) => fleet.setParams({ tab2: t === 'overview' ? undefined : t, view: undefined }, true);
  const [engine, setEngine] = useState(fleet.param('engine') ?? 'all');
  const [q, setQ] = useState('');
  useEffect(() => setBreadcrumbs('Policies'), []);

  const ns = (n: string) => !fleet.namespaces.length || !n || fleet.namespaces.includes(n);
  const eng = (e: Engine) => engine === 'all' || engine === e;
  const text = (s: string) => !q || s.toLowerCase().includes(q.toLowerCase());

  // In scope: clusters and namespaces from the top bar.
  const scoped = useMemo<PoliciesResponse | undefined>(
    () =>
      data && {
        ...data,
        violations: data.violations.filter((v) => ns(v.namespace)),
        policies: data.policies.filter((p) => ns(p.namespace)),
        exceptions: data.exceptions.filter((x) => ns(x.namespace)),
      },
    [data, fleet.namespaces]
  );
  const violations = useMemo(() => (scoped?.violations ?? []).filter((v) => eng(v.engine) && text(`${v.policy} ${v.rule} ${v.kind} ${v.namespace}/${v.name} ${v.message}`)), [scoped, engine, q]);
  const policies = useMemo(
    () => (scoped?.policies ?? []).filter((p) => eng(p.engine) && (fleet.showAll || p.tone !== 'healthy') && text(`${p.kind} ${p.name} ${p.mode} ${p.description}`)),
    [scoped, engine, q, fleet.showAll]
  );
  const exceptions = (scoped?.exceptions ?? []).filter((x) => eng(x.engine) && text(`${x.name} ${x.policies.join(' ')} ${x.description}`));

  const enabled = POLICY_CONTROLLERS.filter((c) => settings.settings.controllers.includes(c.id));
  const ctrls = (data?.controllers ?? []).filter((c) => settings.settings.controllers.includes(c.controller));
  const clusters = (fleet.clusters.length ? fleet.clusters : catalogClusters.map((c) => c.name)).slice().sort();
  const kpiValues = scoped ? policyKpis(scoped, settings.settings.controllers, data?.reports ?? 0) : {};
  const kpis = settings.settings.kpis.map((id) => kpiValues[id]).filter(Boolean);

  // Most violated policies, for Needs attention.
  const top = useMemo(() => {
    const m = new Map<string, { engine: Engine; policy: string; clusters: Set<string>; n: number; enforced: number }>();
    for (const v of scoped?.violations ?? []) {
      const k = `${v.engine}|${v.policy}`;
      const e = m.get(k) ?? { engine: v.engine, policy: v.policy, clusters: new Set<string>(), n: 0, enforced: 0 };
      e.n++;
      e.clusters.add(v.cluster);
      if (v.tone === 'critical') e.enforced++;
      m.set(k, e);
    }
    return Array.from(m.values()).sort((a, b) => b.enforced - a.enforced || b.n - a.n);
  }, [scoped]);

  const toolbar = (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap style={{ marginBottom: 10 }}>
      <EuiFlexItem grow={false}>
        <EuiButtonGroup
          legend="Engine"
          buttonSize="compressed"
          idSelected={`engine-${engine}`}
          onChange={(id) => {
            const e = id.replace('engine-', '');
            setEngine(e);
            fleet.setParams({ engine: e === 'all' ? undefined : e }, true);
          }}
          options={[
            { id: 'engine-all', label: 'All engines' },
            { id: 'engine-kyverno', label: 'Kyverno' },
            { id: 'engine-gatekeeper', label: 'Gatekeeper' },
          ]}
        />
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiFieldSearch compressed fullWidth placeholder="Filter by policy, object or message" value={q} onChange={(e) => setQ(e.target.value)} isClearable />
      </EuiFlexItem>
    </EuiFlexGroup>
  );

  return (
    <>
      <PageTitle
        title="Policies"
        subtitle="Kyverno and OPA Gatekeeper on every cluster in view: their controllers, what violates them, the policies themselves and their exceptions."
        right={
          <EuiButtonEmpty size="s" iconType="gear" onClick={() => fleet.navigate('/settings', { tab2: 'policies' })} data-test-subj="policiesConfigure">
            Controllers and KPIs
          </EuiButtonEmpty>
        }
      />
      <ErrorBox error={error} />
      {loading ? (
        <Loading what="Loading policies" />
      ) : scoped ? (
        <>
          <PageTabs
            testPrefix="policiesTab"
            selected={tab}
            onChange={setTab}
            tabs={[
              { id: 'overview', label: 'Overview' },
              { id: 'violations', label: 'Violations', count: scoped.violations.length },
              { id: 'policies', label: 'Policies', count: scoped.policies.length },
              { id: 'exceptions', label: 'Exceptions', count: scoped.exceptions.length },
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
                    onClick: k.id === 'violations' || k.id === 'enforced' ? () => setTab('violations') : k.id === 'exceptions' ? () => setTab('exceptions') : k.id === 'policies' ? () => setTab('policies') : undefined,
                  }))}
                />
              )}
              {(() => {
                const badCtrls = ctrls.filter((c) => !c.ready);
                const badPolicies = scoped.policies.filter((p) => p.tone === 'critical');
                const rows = [
                  ...badCtrls.map((c) => ({
                    key: refKey(c.ref),
                    tone: 'critical' as Tone,
                    open: () => fleet.openObject(refKey(c.ref)),
                    cells: [
                      'Controller',
                      <EngineBadge key="e" engine={c.engine} />,
                      <span key="o" style={{ fontFamily: MONO, fontSize: 12 }}>{c.pod}</span>,
                      <ClusterTag key="c" name={c.cluster} />,
                      <ToneText key="s" tone="critical">{c.phase}</ToneText>,
                      `${c.restarts} restarts`,
                    ],
                  })),
                  ...badPolicies.map((p) => ({
                    key: refKey(p.ref),
                    tone: 'critical' as Tone,
                    open: () => fleet.openObject(refKey(p.ref)),
                    cells: [p.kind, <EngineBadge key="e" engine={p.engine} />, <span key="o" style={{ fontFamily: MONO, fontSize: 12 }}>{p.name}</span>, <ClusterTag key="c" name={p.cluster} />, <ToneText key="s" tone="critical">{p.status}</ToneText>, p.description],
                  })),
                  ...top.slice(0, 8).map((t) => ({
                    key: `${t.engine}|${t.policy}`,
                    tone: (t.enforced ? 'critical' : 'warning') as Tone,
                    open: () => {
                      setEngine(t.engine);
                      setQ(t.policy);
                      setTab('violations');
                    },
                    cells: [
                      'Violations',
                      <EngineBadge key="e" engine={t.engine} />,
                      <span key="o" style={{ fontFamily: MONO, fontSize: 12, ...clip(320) }} title={t.policy}>
                        {t.policy}
                      </span>,
                      <span key="c" style={{ fontSize: 12 }}>
                        {t.clusters.size === 1 ? <ClusterTag name={Array.from(t.clusters)[0]} /> : `${t.clusters.size} clusters`}
                      </span>,
                      <ToneText key="s" tone={t.enforced ? 'critical' : 'warning'}>
                        {t.n} violation{t.n === 1 ? '' : 's'}
                      </ToneText>,
                      t.enforced ? `${t.enforced} enforced (deny)` : 'audit / dryrun / warn',
                    ],
                  })),
                ];
                return (
                  <Card
                    title="Needs attention"
                    hint="Controllers that aren't ready, policies that aren't ready, and the most violated policies (enforced first)"
                    right={
                      top.length > 0 && (
                        <EuiButtonEmpty size="xs" onClick={() => setTab('violations')}>
                          All in Violations →
                        </EuiButtonEmpty>
                      )
                    }
                    pad={false}
                  >
                    {rows.length === 0 ? (
                      <div style={{ padding: 16, fontSize: 13, color: theme.euiColorSuccessText }}>✓ Every engine controller is running, every policy is ready, and nothing violates them.</div>
                    ) : (
                      <MiniTable columns={['What', 'Engine', 'Name', 'Cluster', 'Status', 'Detail']} rows={rows.map(({ key, tone, cells }) => ({ key, tone, cells }))} onRow={(k) => rows.find((r) => r.key === k)?.open()} />
                    )}
                  </Card>
                );
              })()}
              <Card
                title="Controllers"
                hint="One row per engine controller, counted on the clusters running its engine — click a row for the clusters to look at · choose controllers in Settings → Policies"
                pad={false}
              >
                <ControllerFleet
                  controllers={enabled.map((c) => ({ id: c.id, label: c.label, group: c.group, description: `${c.group} · ${c.description}` }))}
                  clusters={clusters}
                  pods={ctrls}
                  emptyText="No controllers enabled in Settings → Policies."
                  // An engine runs where it's wanted (Kyverno on the hub, Gatekeeper on members): a component
                  // counts against the clusters running any part of its engine, not every cluster.
                  clustersOf={(def) => {
                    const withEngine = clusters.filter((cl) => (data?.controllers ?? []).some((p) => p.cluster === cl && POLICY_CONTROLLERS.find((x) => x.id === p.controller)?.group === def.group));
                    return withEngine.length ? withEngine : clusters;
                  }}
                  scopeText={(def, n) => `of ${n} cluster${n === 1 ? '' : 's'} running ${def.group}`}
                />
              </Card>
            </>
          )}

          {tab === 'violations' && (
            <>
              {toolbar}
              {violations.length === 0 ? (
                <NothingFailing what="No violations" />
              ) : (
                <Card pad={false}>
                  <MiniTable
                    columns={['Engine', 'Policy', 'Type', 'Object', 'Cluster', 'Action', 'Message']}
                    rows={violations.slice(0, 2000).map((v, i) => ({
                      key: `${i}`,
                      tone: v.tone,
                      cells: [
                        <EngineBadge key="e" engine={v.engine} />,
                        <span key="p" title={`${v.policy}${v.rule ? ` · ${v.rule}` : ''}`} style={{ fontFamily: MONO, fontSize: 12, ...clip(240) }}>
                          {v.policy}
                        </span>,
                        <span key="t" style={{ whiteSpace: 'nowrap' }}>{v.kind || '—'}</span>,
                        v.object ? (
                          <a key="o" onClick={(e) => (e.stopPropagation(), fleet.openObject(v.object!))} style={{ fontFamily: MONO, fontSize: 12, cursor: 'pointer', ...clip(300) }} title={`${v.namespace ? `${v.namespace}/` : ''}${v.name}`}>
                            {v.namespace ? `${v.namespace}/` : ''}
                            {v.name}
                          </a>
                        ) : (
                          <span key="o" style={{ fontFamily: MONO, fontSize: 12, ...clip(300) }}>
                            {v.namespace ? `${v.namespace}/` : ''}
                            {v.name}
                          </span>
                        ),
                        <ClusterTag key="c" name={v.cluster} />,
                        <ToneText key="a" tone={v.tone}>
                          {v.action}
                        </ToneText>,
                        <span key="m" style={{ fontSize: 12, color: theme.euiTextSubduedColor, minWidth: 260, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' as any, overflow: 'hidden' }} title={v.message}>
                          {v.message}
                        </span>,
                      ],
                    }))}
                    onRow={(k) => {
                      const v = violations[Number(k)];
                      if (v?.object) fleet.openObject(v.object, 'policies');
                    }}
                  />
                  {violations.length > 2000 && <div style={{ padding: 10, fontSize: 12, color: theme.euiTextSubduedColor }}>Showing the first 2,000 — filter to narrow down.</div>}
                </Card>
              )}
            </>
          )}

          {tab === 'policies' && (
            <>
              {toolbar}
              {policies.length === 0 ? (
                fleet.showAll ? (
                  <Empty>No policies match.</Empty>
                ) : (
                  <NothingFailing what="Every policy is ready and passing" onShowAll={() => fleet.setShowAll(true)} />
                )
              ) : (
                <Card pad={false}>
                  <MiniTable
                    columns={['Engine', 'Kind', 'Policy', 'Cluster', 'Mode', 'Status', 'Violations', 'Last audit', 'Description']}
                    rows={policies.map((p) => ({
                      key: refKey(p.ref),
                      tone: p.tone,
                      cells: [
                        <EngineBadge key="e" engine={p.engine} />,
                        p.kind,
                        <span key="n" style={{ fontFamily: MONO, fontSize: 12, ...clip(260) }} title={p.name}>
                          {p.namespace ? `${p.namespace}/` : ''}
                          {p.name}
                        </span>,
                        <ClusterTag key="c" name={p.cluster} />,
                        <span key="m" style={{ ...clip(200) }} title={p.mode}>
                          {p.mode}
                        </span>,
                        <span key="s" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <Dot tone={p.tone === 'critical' ? 'critical' : 'healthy'} size={7} />
                          {p.status}
                        </span>,
                        p.violations ? (
                          <b key="v" style={{ color: theme.euiColorWarningText }}>
                            {p.violations}
                          </b>
                        ) : (
                          '0'
                        ),
                        p.lastAudit ? `${age(p.lastAudit)} ago` : '',
                        <span key="d" style={{ fontSize: 12, color: theme.euiTextSubduedColor, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' as any, overflow: 'hidden', minWidth: 200 }} title={p.description}>
                          {p.description}
                        </span>,
                      ],
                    }))}
                    onRow={(k) => fleet.openObject(k)}
                  />
                </Card>
              )}
            </>
          )}

          {tab === 'exceptions' && (
            <>
              {toolbar}
              <Card pad={false}>
                <MiniTable
                  columns={['Engine', 'Exception', 'Cluster', 'Exempts from', 'When', 'Description']}
                  rows={exceptions.map((x) => ({
                    key: refKey(x.ref),
                    cells: [
                      <EngineBadge key="e" engine={x.engine} />,
                      <span key="n" style={{ fontFamily: MONO, fontSize: 12 }}>
                        {x.namespace}/{x.name}
                      </span>,
                      <ClusterTag key="c" name={x.cluster} />,
                      <span key="p" style={{ fontFamily: MONO, fontSize: 12 }}>
                        {x.policies.join(', ') || '—'}
                      </span>,
                      <span key="w" style={{ fontFamily: MONO, fontSize: 11.5, color: theme.euiTextSubduedColor, ...clip(360) }} title={x.conditions.join('\n')}>
                        {x.conditions.join(' · ') || '—'}
                      </span>,
                      <span key="d" style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>
                        {x.description}
                      </span>,
                    ],
                  }))}
                  onRow={(k) => fleet.openObject(k)}
                  empty="No policy exceptions"
                />
              </Card>
            </>
          )}
        </>
      ) : null}
    </>
  );
}
