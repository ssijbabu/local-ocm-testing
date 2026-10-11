// Flux: the controllers on every cluster, and every Flux object (Helm releases, charts and sources) with
// its reconcile status — the Flux kinds in one place under Tools, like Helm releases.
import React, { useEffect, useMemo, useState } from 'react';
import { EuiButtonEmpty, EuiButtonGroup, EuiFieldSearch, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import { refKey } from '../../common';
import { setBreadcrumbs, useApi } from '../lib/api';
import { FLUX_CONTROLLERS } from '../../common/flux';
import { FluxItem, FluxResponse, controllerOf, fluxKpis, useFluxSettings } from '../lib/flux';
import { MONO, age, theme } from '../lib/format';
import { useFleet } from '../lib/state';
import { useCatalog } from '../lib/catalog';
import { ControllerFleet } from '../components/ControllerFleet';
import { Card, ClusterTag, ErrorBox, KpiRow, Loading, MiniTable, NothingFailing, PageTabs, PageTitle, ToneText } from '../components/ui';

const SOURCES = ['HelmRepository', 'GitRepository', 'OCIRepository', 'Bucket', 'HelmChart'];

export function FluxPage() {
  const fleet = useFleet();
  const { data, error, loading } = useApi<FluxResponse>('flux', { clusters: fleet.clusters.join(',') }, fleet.tick);
  const [kind, setKind] = useState(fleet.param('kind') ?? 'all');
  const [q, setQ] = useState('');
  const flux = useFluxSettings();
  // Overview by default (old ?tab2=controllers links land on it too); ?tab2=objects is the old name of resources.
  const tab = ['resources', 'objects'].includes(fleet.param('tab2') ?? '') ? 'resources' : 'overview';
  const setTab = (t: string) => fleet.setParams({ tab2: t === 'overview' ? undefined : t }, true);
  const { clusters: catalogClusters } = useCatalog();
  useEffect(() => setBreadcrumbs('Flux'), []);

  const items = data?.items ?? [];
  const inNs = items.filter((i) => !fleet.namespaces.length || fleet.namespaces.includes(i.namespace));
  const shown = useMemo(
    () =>
      inNs
        .filter((i) => kind === 'all' || (kind === 'sources' ? SOURCES.includes(i.kind) : i.kind === kind))
        .filter((i) => fleet.showAll || i.tone === 'critical' || i.tone === 'warning')
        .filter((i) => !q || `${i.namespace}/${i.name} ${i.what} ${i.message}`.toLowerCase().includes(q.toLowerCase())),
    [inNs, kind, q, fleet.showAll]
  );
  const count = (f: (i: FluxItem) => boolean) => inNs.filter(f).length;
  const releases = inNs.filter((i) => i.kind === 'HelmRelease');
  const sources = inNs.filter((i) => SOURCES.includes(i.kind));
  const allCtrls = data?.controllers ?? [];
  const enabled = FLUX_CONTROLLERS.filter((c) => flux.settings.controllers.includes(c.id));
  const ctrls = allCtrls.filter((c) => flux.settings.controllers.includes(controllerOf(c)));
  // Every cluster in view (from the catalog), so one without Flux counts as "not installed".
  const clusters = (fleet.clusters.length ? fleet.clusters : catalogClusters.map((c) => c.name)).slice().sort();
  // The KPIs count what the namespace picker selects.
  const kpiValues = data ? fluxKpis({ ...data, items: inNs }, flux.settings.controllers) : {};
  const kpis = flux.settings.kpis.map((id) => kpiValues[id]).filter(Boolean);

  return (
    <>
      <PageTitle
        title="Flux"
        subtitle="Flux on every cluster in view: its controllers, and every release, chart and source with its reconcile status."
        right={
          <EuiFlexGroup gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty size="s" iconType="package" onClick={() => fleet.navigate('/helm')}>
                Helm releases (versions and drift) →
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty size="s" iconType="gear" onClick={() => fleet.navigate('/settings', { tab2: 'flux' })} data-test-subj="fluxConfigure">
                Controllers and KPIs
              </EuiButtonEmpty>
            </EuiFlexItem>
          </EuiFlexGroup>
        }
      />
      <ErrorBox error={error} />
      {loading ? (
        <Loading what="Loading Flux" />
      ) : data ? (
        <>
          <PageTabs
            testPrefix="fluxTab"
            selected={tab}
            onChange={setTab}
            tabs={[
              { id: 'overview', label: 'Overview' },
              { id: 'resources', label: 'Resources', count: inNs.length },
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
                    onClick: k.id === 'failing' || k.id === 'stalled' ? () => fleet.setShowAll(false) : undefined,
                  }))}
                />
              )}
              {(() => {
                const bad = inNs.filter((i) => i.tone === 'critical' || i.tone === 'warning');
                const badCtrls = ctrls.filter((c) => !c.ready);
                return (
                  <Card
                    title="Needs attention"
                    hint="Failing, stalled or suspended objects and controllers that aren't ready"
                    right={
                      bad.length > 0 && (
                        <EuiButtonEmpty size="xs" onClick={() => (fleet.setShowAll(false), setTab('resources'))}>
                          All in Resources →
                        </EuiButtonEmpty>
                      )
                    }
                    pad={false}
                  >
                    {bad.length + badCtrls.length === 0 ? (
                      <div style={{ padding: 16, fontSize: 13, color: theme.euiColorSuccessText }}>
                        ✓ Every Flux object is ready and every enabled controller is running.
                      </div>
                    ) : (
                      <MiniTable
                        columns={['Kind', 'Object', 'Cluster', 'Status', 'Message']}
                        rows={[
                          ...badCtrls.map((c) => ({
                            key: refKey(c.ref),
                            tone: 'critical' as const,
                            cells: [
                              'Controller',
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
                          ...bad.slice(0, 10).map((i) => ({
                            key: refKey(i.ref),
                            tone: i.tone,
                            cells: [
                              i.kind,
                              <span key="o" style={{ fontFamily: MONO, fontSize: 12 }}>
                                {i.namespace}/{i.name}
                              </span>,
                              <ClusterTag key="c" name={i.cluster} />,
                              <ToneText key="s" tone={i.tone}>
                                {i.status}
                              </ToneText>,
                              <span
                                key="m"
                                style={{
                                  fontSize: 12,
                                  color: theme.euiTextSubduedColor,
                                  display: '-webkit-box',
                                  WebkitLineClamp: 2,
                                  WebkitBoxOrient: 'vertical' as any,
                                  overflow: 'hidden',
                                }}
                                title={i.message}
                              >
                                {i.message}
                              </span>,
                            ],
                          })),
                        ]}
                        onRow={(k) => fleet.openObject(k)}
                      />
                    )}
                  </Card>
                );
              })()}
              <Card
                title="Controllers"
                hint={`One row per controller across ${clusters.length} cluster${
                  clusters.length === 1 ? '' : 's'
                } — click a row for the clusters to look at · choose controllers in Settings → Flux`}
                pad={false}
              >
                <ControllerFleet
                  controllers={enabled.map((c) => ({ id: c.id, label: c.label, description: c.description }))}
                  clusters={clusters}
                  pods={ctrls.map((c) => ({ ...c, controller: controllerOf(c) }))}
                  emptyText="No controllers enabled in Settings → Flux."
                />
              </Card>
            </>
          )}
          {tab === 'resources' && (
            <>
              <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap style={{ marginBottom: 10 }}>
                <EuiFlexItem grow={false}>
                  <EuiButtonGroup
                    legend="Kind"
                    buttonSize="compressed"
                    idSelected={kind}
                    onChange={(id) => {
                      setKind(id);
                      fleet.setParams({ kind: id === 'all' ? undefined : id }, true);
                    }}
                    options={[
                      { id: 'all', label: `All (${inNs.length})` },
                      { id: 'HelmRelease', label: `Releases (${releases.length})` },
                      { id: 'sources', label: `Sources (${sources.length})` },
                      ...data.kinds
                        .filter((k) => k !== 'HelmRelease' && !SOURCES.includes(k))
                        .map((k) => ({ id: k, label: `${k}s (${count((i) => i.kind === k)})` })),
                    ]}
                  />
                </EuiFlexItem>
                <EuiFlexItem>
                  <EuiFieldSearch
                    compressed
                    fullWidth
                    placeholder="Filter by name, chart, URL or message"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    isClearable
                  />
                </EuiFlexItem>
              </EuiFlexGroup>
              {shown.length === 0 && !fleet.showAll ? (
                <NothingFailing what="No Flux object is failing or suspended" onShowAll={() => fleet.setShowAll(true)} />
              ) : (
                <Card pad={false}>
                  <MiniTable
                    columns={['Kind', 'Object', 'Cluster', 'Status', 'Chart / URL', 'Revision', 'Interval', 'Since', 'Message']}
                    rows={shown.map((i) => ({
                      key: refKey(i.ref),
                      tone: i.tone,
                      cells: [
                        i.kind,
                        <span
                          key="o"
                          title={`${i.namespace}/${i.name}`}
                          style={{
                            fontFamily: MONO,
                            fontSize: 12,
                            display: 'inline-block',
                            maxWidth: 280,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            verticalAlign: 'top',
                          }}
                        >
                          {i.namespace}/{i.name}
                        </span>,
                        <ClusterTag key="c" name={i.cluster} />,
                        <ToneText key="s" tone={i.tone}>
                          {i.status}
                        </ToneText>,
                        <span
                          key="w"
                          title={i.what}
                          style={{
                            fontFamily: MONO,
                            fontSize: 12,
                            display: 'inline-block',
                            maxWidth: 220,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            verticalAlign: 'top',
                          }}
                        >
                          {i.what}
                        </span>,
                        <span
                          key="r"
                          style={{
                            fontFamily: MONO,
                            fontSize: 11.5,
                            color: theme.euiTextSubduedColor,
                            display: 'inline-block',
                            maxWidth: 130,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            verticalAlign: 'top',
                          }}
                          title={i.revision}
                        >
                          {i.revision}
                        </span>,
                        i.interval,
                        i.since ? `${age(i.since)}` : '',
                        <span
                          key="m"
                          style={{
                            fontSize: 12,
                            color: theme.euiTextSubduedColor,
                            minWidth: 240,
                            display: '-webkit-box',
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: 'vertical' as any,
                            overflow: 'hidden',
                          }}
                          title={i.message}
                        >
                          {i.message}
                        </span>,
                      ],
                    }))}
                    onRow={(k) => fleet.openObject(k)}
                  />
                </Card>
              )}
            </>
          )}
        </>
      ) : null}
    </>
  );
}
