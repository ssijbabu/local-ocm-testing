// OCM: managed clusters, placements and their decisions, and the ManifestWork grid (cluster × work).
import React, { useEffect, useState } from 'react';
import type { Tone } from '../../common';
import { refKey } from '../../common';
import { setBreadcrumbs, useApi } from '../lib/api';
import { MONO, TONE_COLOR, theme } from '../lib/format';
import { useFleet } from '../lib/state';
import { useCatalog } from '../lib/catalog';
import { OCM_CONTROLLERS } from '../../common/ocm';
import { OcmResponse, ocmKpis, useOcmSettings } from '../lib/ocm';
import { ControllerFleet } from '../components/ControllerFleet';
import { EuiButtonEmpty } from '@elastic/eui';
import { Card, Chips, ClusterTag, Dot, Empty, ErrorBox, KpiRow, Loading, MiniTable, PageTabs, PageTitle, ToneText } from '../components/ui';

// A condition's status, coloured: True healthy, False critical, anything else warning.
const cond = (s: string) => <ToneText tone={s === 'True' ? 'healthy' : s === 'False' ? 'critical' : 'warning'}>{s}</ToneText>;

function WorkGrid({ data }: { data: OcmResponse }) {
  const { openObject } = useFleet();
  const [open, setOpen] = useState<string>();
  const members = data.clusterNames;
  if (!data.works.length) return <Empty>No ManifestWorks on the hub.</Empty>;
  const th: React.CSSProperties = {
    textAlign: 'left',
    padding: '6px 10px',
    fontSize: 11,
    textTransform: 'uppercase',
    color: theme.euiTextSubduedColor,
    borderBottom: `1px solid ${theme.euiBorderColor}`,
    whiteSpace: 'nowrap',
  };
  return (
    <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 12.5 }}>
      <thead>
        <tr>
          <th style={th}>Work</th>
          {members.map((m) => (
            <th key={m} style={th}>
              <ClusterTag name={m} />
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {data.works.map((w) => {
          const expanded = open === w.key;
          // Manifests across clusters (by kind/ns/name), for the expanded view.
          const manifestKeys = Array.from(new Set(Object.values(w.cells).flatMap((c) => c.manifests.map((m) => `${m.kind}|${m.namespace ?? ''}|${m.name}`))));
          return (
            <React.Fragment key={w.key}>
              <tr style={{ borderBottom: `1px solid ${theme.euiBorderColor}`, cursor: 'pointer' }} onClick={() => setOpen(expanded ? undefined : w.key)}>
                <td style={{ padding: '6px 10px', fontFamily: MONO }}>
                  {expanded ? '▾' : '▸'} {w.name}
                  <div style={{ fontSize: 11, color: theme.euiTextSubduedColor, fontFamily: 'inherit' }}>
                    {w.from}
                    {w.fromNamespace ? ` in ${w.fromNamespace}` : ''}
                  </div>
                </td>
                {members.map((m) => {
                  const c = w.cells[m];
                  return (
                    <td
                      key={m}
                      style={{ padding: '6px 10px', background: c ? `${TONE_COLOR[c.tone]}14` : undefined }}
                      onClick={(e) => {
                        if (c) {
                          e.stopPropagation();
                          openObject(refKey(c.ref));
                        }
                      }}
                      title={c?.message}
                    >
                      {c ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <Dot tone={c.tone} />
                          {c.applied === 'True' ? 'Applied' : `Applied ${c.applied}`}
                          {c.available === 'True' ? ' · Available' : ` · Available ${c.available}`}
                        </span>
                      ) : (
                        <span style={{ color: theme.euiTextSubduedColor }}>—</span>
                      )}
                    </td>
                  );
                })}
              </tr>
              {expanded &&
                manifestKeys.map((k) => {
                  const [kind, ns, name] = k.split('|');
                  return (
                    <tr key={k} style={{ borderBottom: `1px solid ${theme.euiBorderColor}`, background: theme.euiColorLightestShade }}>
                      <td style={{ padding: '4px 10px 4px 28px', fontSize: 12 }}>
                        <span style={{ display: 'inline-block', minWidth: 110, color: theme.euiTextSubduedColor }}>{kind}</span>
                        <span style={{ fontFamily: MONO }}>
                          {ns ? `${ns}/` : ''}
                          {name}
                        </span>
                      </td>
                      {members.map((m) => {
                        const man = w.cells[m]?.manifests.find((x) => x.kind === kind && (x.namespace ?? '') === ns && x.name === name);
                        const tone: Tone = !man
                          ? 'neutral'
                          : man.applied === 'False' || man.available === 'False'
                          ? 'critical'
                          : man.available === 'True'
                          ? 'healthy'
                          : 'warning';
                        return (
                          <td key={m} style={{ padding: '4px 10px', fontSize: 12 }}>
                            {man ? (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                <Dot tone={tone} size={6} />
                                {man.available === 'True' ? 'Available' : man.applied === 'True' ? 'Applied' : `Applied ${man.applied}`}
                                {man.feedback && <span style={{ color: theme.euiTextSubduedColor }}>· {man.feedback}</span>}
                              </span>
                            ) : (
                              <span style={{ color: theme.euiTextSubduedColor }}>—</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
            </React.Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

export function OcmPage() {
  const fleet = useFleet();
  const { clusters: catalogClusters } = useCatalog();
  const settings = useOcmSettings();
  const { data, error, loading } = useApi<OcmResponse>('ocm', { clusters: fleet.clusters.join(',') }, fleet.tick);
  const TABS = ['overview', 'clusters', 'works', 'placements'];
  const tab = TABS.includes(fleet.param('tab2') ?? '') ? (fleet.param('tab2') as string) : 'overview';
  const setTab = (t: string) => fleet.setParams({ tab2: t === 'overview' ? undefined : t }, true);
  const enabled = OCM_CONTROLLERS.filter((c) => settings.settings.controllers.includes(c.id));
  const ctrls = (data?.controllers ?? []).filter((c) => settings.settings.controllers.includes(c.controller));
  const clusters = (fleet.clusters.length ? fleet.clusters : catalogClusters.map((c) => c.name)).slice().sort();
  const kpiValues = data ? ocmKpis(data, settings.settings.controllers) : {};
  const kpis = settings.settings.kpis.map((id) => kpiValues[id]).filter(Boolean);
  useEffect(() => setBreadcrumbs('OCM'), []);
  const workCells = data ? data.works.flatMap((w) => Object.values(w.cells)) : [];
  return (
    <>
      <PageTitle
        title="Open Cluster Management"
        subtitle={data ? `As the hub (${data.hub}) reports it: managed clusters, placements and ManifestWorks` : undefined}
        right={
          <EuiButtonEmpty size="s" iconType="gear" onClick={() => fleet.navigate('/settings', { tab2: 'ocm' })} data-test-subj="ocmConfigure">
            Controllers and KPIs
          </EuiButtonEmpty>
        }
      />
      <ErrorBox error={error} />
      {loading ? (
        <Loading what="Loading OCM" />
      ) : data ? (
        <>
          <PageTabs
            selected={tab}
            onChange={setTab}
            testPrefix="ocmTab"
            tabs={[
              { id: 'overview', label: 'Overview' },
              { id: 'clusters', label: 'Managed clusters', count: data.clusters.length },
              { id: 'works', label: 'ManifestWorks', count: workCells.length },
              { id: 'placements', label: 'Placements', count: data.placements.length },
            ]}
          />
          {tab === 'overview' && (
            <>
              {kpis.length > 0 && (
                <KpiRow
                  columns={Math.min(6, kpis.length)}
                  items={kpis.map((k) => ({
                    label: k.label,
                    value: k.value,
                    hint: k.hint,
                    tone: k.tone,
                    onClick:
                      k.id === 'available' || k.id === 'joined' || k.id === 'accepted' || k.id === 'addons'
                        ? () => setTab('clusters')
                        : k.id === 'works' || k.id === 'worksFailing' || k.id === 'manifests' || k.id === 'replicaSets'
                        ? () => setTab('works')
                        : k.id === 'placements' || k.id === 'unsatisfied' || k.id === 'decisions'
                        ? () => setTab('placements')
                        : undefined,
                  }))}
                />
              )}
              {(() => {
                const rows: Array<{ key: string; tone: Tone; open: () => void; cells: React.ReactNode[] }> = [
                  ...ctrls
                    .filter((c) => !c.ready)
                    .map((c) => ({
                      key: refKey(c.ref),
                      tone: 'critical' as Tone,
                      open: () => fleet.openObject(refKey(c.ref)),
                      cells: [
                        'Component',
                        <span key="o" style={{ fontFamily: MONO, fontSize: 12 }}>
                          {c.pod}
                        </span>,
                        <ClusterTag key="c" name={c.cluster} />,
                        <ToneText key="s" tone="critical">
                          {c.phase}
                        </ToneText>,
                        `${c.restarts} restarts`,
                      ],
                    })),
                  ...data.clusters
                    .filter((c) => c.available !== 'True' || c.joined !== 'True' || !c.accepted)
                    .map((c) => ({
                      key: refKey(c.ref),
                      tone: 'critical' as Tone,
                      open: () => fleet.openObject(refKey(c.ref)),
                      cells: [
                        'Managed cluster',
                        <ClusterTag key="o" name={c.name} />,
                        data.hub,
                        <ToneText key="s" tone="critical">
                          {!c.accepted ? 'Not accepted' : c.joined !== 'True' ? `Joined ${c.joined}` : `Available ${c.available}`}
                        </ToneText>,
                        c.kubernetes,
                      ],
                    })),
                  ...data.clusters.flatMap((c) =>
                    c.addons
                      .filter((a) => a.available !== 'True')
                      .map((a) => ({
                        key: refKey(a.ref),
                        tone: 'warning' as Tone,
                        open: () => fleet.openObject(refKey(a.ref)),
                        cells: [
                          'Add-on',
                          <span key="o" style={{ fontFamily: MONO, fontSize: 12 }}>
                            {a.name}
                          </span>,
                          <ClusterTag key="c" name={c.name} />,
                          <ToneText key="s" tone="warning">
                            Available {a.available}
                          </ToneText>,
                          '',
                        ],
                      }))
                  ),
                  ...data.works.flatMap((w) =>
                    Object.entries(w.cells)
                      .filter(([, c]) => c.tone !== 'healthy')
                      .map(([cluster, c]) => ({
                        key: refKey(c.ref),
                        tone: c.tone,
                        open: () => fleet.openObject(refKey(c.ref)),
                        cells: [
                          'ManifestWork',
                          <span key="o" style={{ fontFamily: MONO, fontSize: 12 }}>
                            {c.work}
                          </span>,
                          <ClusterTag key="c" name={cluster} />,
                          <ToneText key="s" tone={c.tone}>
                            {c.degraded === 'True' ? 'Degraded' : `Applied ${c.applied} · Available ${c.available}`}
                          </ToneText>,
                          c.message,
                        ],
                      }))
                  ),
                  ...data.placements
                    .filter((p) => p.satisfied === 'False')
                    .map((p) => ({
                      key: refKey(p.ref),
                      tone: 'warning' as Tone,
                      open: () => fleet.openObject(refKey(p.ref)),
                      cells: [
                        'Placement',
                        <span key="o" style={{ fontFamily: MONO, fontSize: 12 }}>
                          {p.namespace}/{p.name}
                        </span>,
                        data.hub,
                        <ToneText key="s" tone="warning">
                          Not satisfied
                        </ToneText>,
                        p.message,
                      ],
                    })),
                ];
                return (
                  <Card
                    title="Needs attention"
                    hint="Managed clusters not available, add-ons, ManifestWorks and placements with problems, and OCM components that aren't ready"
                    pad={false}
                  >
                    {rows.length === 0 ? (
                      <div style={{ padding: 16, fontSize: 13, color: theme.euiColorSuccessText }}>
                        ✓ Every managed cluster is available, every work applied and available, every placement satisfied.
                      </div>
                    ) : (
                      <MiniTable
                        columns={['What', 'Name', 'Cluster', 'Status', 'Detail']}
                        rows={rows.map(({ key, tone, cells }) => ({ key, tone, cells }))}
                        onRow={(k) => rows.find((r) => r.key === k)?.open()}
                      />
                    )}
                  </Card>
                );
              })()}
              <Card
                title="Controllers"
                hint="OCM's components, one row each, counted where they run (hub components on the hub, agents on managed clusters) — choose them in Settings → OCM"
                pad={false}
              >
                <ControllerFleet
                  controllers={enabled.map((c) => ({ id: c.id, label: c.label, group: c.group, description: `${c.group} · ${c.description}` }))}
                  clusters={clusters}
                  pods={ctrls}
                  emptyText="No components enabled in Settings → OCM."
                  clustersOf={(def) => {
                    const where = clusters.filter((cl) =>
                      (data.controllers ?? []).some((p) => p.cluster === cl && OCM_CONTROLLERS.find((x) => x.id === p.controller)?.group === def.group)
                    );
                    return where.length ? where : clusters;
                  }}
                  scopeText={(def, n) => `of ${n} ${def.group?.startsWith('Hub') ? 'hub' : 'managed'} cluster${n === 1 ? '' : 's'}`}
                />
              </Card>
            </>
          )}
          {tab === 'clusters' && (
            <Card pad={false}>
              <MiniTable
                columns={['Cluster', 'Accepted', 'Joined', 'Available', 'Kubernetes', 'Cluster set', 'Add-ons', 'Claims']}
                rows={data.clusters.map((c) => ({
                  key: refKey(c.ref),
                  tone: c.tone,
                  cells: [
                    <ClusterTag key="n" name={c.name} />,
                    c.accepted ? 'yes' : 'no',
                    cond(c.joined),
                    cond(c.available),
                    c.kubernetes,
                    c.set,
                    <span key="a" style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                      {c.addons.map((a) => (
                        <span key={a.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                          <Dot tone={a.tone} size={6} />
                          {a.name}
                        </span>
                      ))}
                    </span>,
                    <Chips key="c" items={c.claims} max={4} />,
                  ],
                }))}
                onRow={(k) => fleet.openObject(k)}
              />
            </Card>
          )}
          {tab === 'works' && (
            <Card
              pad={false}
              title="ManifestWorks by cluster"
              hint="One row per work (or the ManifestWorkReplicaSet that made it). Click a row for its manifests, a cell to open the work."
            >
              <WorkGrid data={data} />
            </Card>
          )}
          {tab === 'placements' && (
            <>
              <Card pad={false} title="Placements">
                <MiniTable
                  columns={['Placement', 'Satisfied', 'Selected', 'Decisions', 'Cluster sets', 'Used by']}
                  rows={data.placements.map((p) => ({
                    key: refKey(p.ref),
                    tone: p.tone,
                    cells: [
                      <span key="n" style={{ fontFamily: MONO }}>
                        {p.namespace}/{p.name}
                      </span>,
                      cond(p.satisfied),
                      `${p.selected}${p.numberOfClusters !== undefined ? ` of ${p.numberOfClusters} wanted` : ''}`,
                      <span key="d" style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                        {p.decisions.map((d) => (
                          <ClusterTag key={d} name={d} />
                        ))}
                      </span>,
                      p.clusterSets.join(', ') || 'all bound sets',
                      data.replicaSets
                        .filter((r) => r.namespace === p.namespace && r.placements.includes(p.name))
                        .map((r) => r.name)
                        .join(', ') || '—',
                    ],
                  }))}
                  onRow={(k) => fleet.openObject(k)}
                />
              </Card>
              <Card pad={false} title="ManifestWorkReplicaSets">
                <MiniTable
                  columns={['Replica set', 'Placements', 'Summary']}
                  rows={data.replicaSets.map((r) => ({
                    key: refKey(r.ref),
                    tone: (r.summary.available ?? 0) < (r.summary.total ?? 0) ? 'warning' : 'healthy',
                    cells: [
                      <span key="n" style={{ fontFamily: MONO }}>
                        {r.namespace}/{r.name}
                      </span>,
                      r.placements.join(', '),
                      Object.entries(r.summary)
                        .map(([k, v]) => `${k} ${v}`)
                        .join(' · '),
                    ],
                  }))}
                  onRow={(k) => fleet.openObject(k)}
                />
              </Card>
            </>
          )}
        </>
      ) : null}
    </>
  );
}
