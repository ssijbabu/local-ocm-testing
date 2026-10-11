// Helm releases, as Flux's HelmReleases report them, laid out like Flux: an Overview (KPIs, what needs
// attention, the controllers releases depend on), every release with its copy on each cluster, and the
// releases whose chart version differs between clusters. Settings → Helm releases picks the
// controllers and KPIs.
import React, { useEffect, useState } from 'react';
import { EuiButtonEmpty, EuiFieldSearch, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import type { Tone } from '../../common';
import { refKey } from '../../common';
import { HELM_CONTROLLERS } from '../../common/helm';
import { setBreadcrumbs, useApi } from '../lib/api';
import { useCatalog } from '../lib/catalog';
import { MONO, age, theme } from '../lib/format';
import { HelmResponse, Release, helmKpis, pendingVersion, useHelmSettings } from '../lib/helm';
import { useFleet } from '../lib/state';
import { ControllerFleet } from '../components/ControllerFleet';
import { Card, ClusterTag, Dot, ErrorBox, KpiRow, Loading, MiniTable, NothingFailing, PageTabs, PageTitle, ToneText } from '../components/ui';

const TABS = ['overview', 'releases', 'drift'];

// Every release with one row per cluster it is installed on; differing versions marked ◆.
function ReleasesTable({ releases, onOpen }: { releases: Release[]; onOpen: (r: any) => void }) {
  const th: React.CSSProperties = {
    textAlign: 'left',
    padding: '6px 8px',
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
    color: theme.euiTextSubduedColor,
    borderBottom: `1px solid ${theme.euiBorderColor}`,
    whiteSpace: 'nowrap',
  };
  const td: React.CSSProperties = { padding: '5px 8px', borderBottom: `1px solid ${theme.euiBorderColor}`, verticalAlign: 'top', fontSize: 12.5 };
  return (
    <Card pad={false}>
      <table style={{ borderCollapse: 'collapse', width: '100%' }}>
        <thead>
          <tr>
            {['Release', 'Cluster', 'Chart', 'Version', 'App version', 'Revision', 'Status', 'Deployed', 'Message'].map((h) => (
              <th key={h} style={th}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {releases.map((r) =>
            r.instances.map((i, n) => {
              const counts = new Map<string, number>();
              r.instances.forEach((x) => counts.set(x.version, (counts.get(x.version) ?? 0) + 1));
              const majority = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
              const odd = r.drift && i.version !== majority;
              return (
                <tr key={refKey(i.ref)} onClick={() => onOpen(i.ref)} style={{ cursor: 'pointer' }}>
                  {n === 0 && (
                    <td style={{ ...td, fontFamily: MONO }} rowSpan={r.instances.length}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <Dot tone={r.tone} />
                        {r.namespace}/{r.name}
                      </span>
                      {r.drift && (
                        <div style={{ fontSize: 11, color: theme.euiColorWarningText, marginTop: 2, fontFamily: 'inherit' }}>
                          ◆ versions differ: {r.versions.join(', ')}
                        </div>
                      )}
                    </td>
                  )}
                  <td style={td}>
                    <ClusterTag name={i.cluster} />
                  </td>
                  <td style={{ ...td, fontFamily: MONO }}>{i.chart}</td>
                  <td style={{ ...td, fontFamily: MONO, background: odd ? `${theme.euiColorWarning}22` : undefined }}>
                    {i.version || '—'}
                    {odd && <span style={{ color: theme.euiColorWarningText }}> ◆</span>}
                    {pendingVersion(i) && <div style={{ fontSize: 11, color: theme.euiColorWarningText }}>wants {i.wanted}</div>}
                  </td>
                  <td style={td}>{i.appVersion || '—'}</td>
                  <td style={td}>{i.revision ?? '—'}</td>
                  <td style={td}>
                    <ToneText tone={i.tone}>{i.status}</ToneText>
                  </td>
                  <td style={td}>{i.deployed ? `${age(i.deployed)} ago` : '—'}</td>
                  <td style={{ ...td, maxWidth: 420, color: theme.euiTextSubduedColor }}>{i.message.slice(0, 220)}</td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </Card>
  );
}

export function HelmPage() {
  const fleet = useFleet();
  const { clusters: catalogClusters } = useCatalog();
  const settings = useHelmSettings();
  const { data, error, loading } = useApi<HelmResponse>('helm', { clusters: fleet.clusters.join(',') }, fleet.tick);
  const tab = TABS.includes(fleet.param('tab2') ?? '') ? (fleet.param('tab2') as string) : 'overview';
  const setTab = (t: string) => fleet.setParams({ tab2: t === 'overview' ? undefined : t }, true);
  const [q, setQ] = useState('');
  useEffect(() => setBreadcrumbs('Helm releases'), []);

  const all = (data?.releases ?? []).filter((r) => !fleet.namespaces.length || fleet.namespaces.includes(r.namespace));
  const scoped: HelmResponse | undefined = data && { ...data, releases: all };
  const match = (r: Release) => !q || r.key.includes(q) || r.instances.some((i) => i.chart.includes(q) || i.message.toLowerCase().includes(q.toLowerCase()));
  const releases = all.filter((r) => fleet.showAll || r.tone !== 'healthy' || r.drift).filter(match);
  const drift = all.filter((r) => r.drift).filter(match);
  const enabled = HELM_CONTROLLERS.filter((c) => settings.settings.controllers.includes(c.id));
  const ctrls = (data?.controllers ?? []).filter((c) => settings.settings.controllers.includes(c.controller));
  const clusters = (fleet.clusters.length ? fleet.clusters : catalogClusters.map((c) => c.name)).slice().sort();
  const kpiValues = scoped ? helmKpis(scoped, settings.settings.controllers) : {};
  const kpis = settings.settings.kpis.map((id) => kpiValues[id]).filter(Boolean);

  const search = (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} style={{ marginBottom: 10 }}>
      <EuiFlexItem>
        <EuiFieldSearch compressed fullWidth placeholder="Filter releases, charts or messages" value={q} onChange={(e) => setQ(e.target.value)} isClearable />
      </EuiFlexItem>
    </EuiFlexGroup>
  );

  return (
    <>
      <PageTitle
        title="Helm releases"
        subtitle="Flux HelmReleases on every cluster in view: chart versions, status and drift between clusters."
        right={
          <EuiFlexGroup gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty size="s" iconType="merge" onClick={() => fleet.navigate('/flux')}>
                Flux →
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty size="s" iconType="gear" onClick={() => fleet.navigate('/settings', { tab2: 'helm' })} data-test-subj="helmConfigure">
                Controllers and KPIs
              </EuiButtonEmpty>
            </EuiFlexItem>
          </EuiFlexGroup>
        }
      />
      <ErrorBox error={error} />
      {loading ? (
        <Loading what="Loading releases" />
      ) : scoped ? (
        <>
          <PageTabs
            testPrefix="helmTab"
            selected={tab}
            onChange={setTab}
            tabs={[
              { id: 'overview', label: 'Overview' },
              { id: 'releases', label: 'Releases', count: all.length },
              { id: 'drift', label: 'Drift', count: all.filter((r) => r.drift).length },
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
                    onClick: k.id === 'drift' ? () => setTab('drift') : k.id === 'releases' || k.id === 'installs' ? () => setTab('releases') : undefined,
                  }))}
                />
              )}
              {(() => {
                const items = all.flatMap((r) => r.instances.map((i) => ({ r, i })));
                const bad = items.filter(({ i }) => i.tone === 'critical' || i.tone === 'warning' || pendingVersion(i));
                const badCtrls = ctrls.filter((c) => !c.ready);
                const rows = [
                  ...badCtrls.map((c) => ({
                    key: refKey(c.ref),
                    tone: 'critical' as Tone,
                    open: () => fleet.openObject(refKey(c.ref)),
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
                  ...bad.map(({ r, i }) => ({
                    key: refKey(i.ref),
                    tone: (i.tone === 'healthy' ? 'warning' : i.tone) as Tone,
                    open: () => fleet.openObject(i.ref),
                    cells: [
                      'Release',
                      <span key="o" style={{ fontFamily: MONO, fontSize: 12 }}>
                        {r.namespace}/{r.name}
                      </span>,
                      <ClusterTag key="c" name={i.cluster} />,
                      <ToneText key="s" tone={i.tone === 'healthy' ? 'warning' : i.tone}>
                        {i.tone === 'healthy' ? 'Pending version' : i.status}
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
                        {pendingVersion(i) ? `${i.version} deployed, wants ${i.wanted}. ` : ''}
                        {i.message}
                      </span>,
                    ],
                  })),
                  ...all
                    .filter((r) => r.drift)
                    .map((r) => ({
                      key: `drift:${r.key}`,
                      tone: 'warning' as Tone,
                      open: () => setTab('drift'),
                      cells: [
                        'Drift',
                        <span key="o" style={{ fontFamily: MONO, fontSize: 12 }}>
                          {r.key}
                        </span>,
                        `${r.instances.length} clusters`,
                        <ToneText key="s" tone="warning">
                          versions differ
                        </ToneText>,
                        r.versions.join(', '),
                      ],
                    })),
                ];
                return (
                  <Card
                    title="Needs attention"
                    hint="Failed, stalled or suspended installs, installs waiting for another version, drift between clusters, and controllers that aren't ready"
                    right={
                      <EuiButtonEmpty size="xs" onClick={() => (fleet.setShowAll(false), setTab('releases'))}>
                        All in Releases →
                      </EuiButtonEmpty>
                    }
                    pad={false}
                  >
                    {rows.length === 0 ? (
                      <div style={{ padding: 16, fontSize: 13, color: theme.euiColorSuccessText }}>
                        ✓ Every release is ready, on the version it wants, and the same on every cluster.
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
                hint={`The Flux controllers releases depend on, one row each across ${clusters.length} cluster${
                  clusters.length === 1 ? '' : 's'
                } — choose them in Settings → Helm releases`}
                pad={false}
              >
                <ControllerFleet
                  controllers={enabled.map((c) => ({ id: c.id, label: c.label, group: c.group, description: c.description }))}
                  clusters={clusters}
                  pods={ctrls}
                  emptyText="No controllers enabled in Settings → Helm releases."
                />
              </Card>
            </>
          )}

          {tab === 'releases' && (
            <>
              {search}
              {releases.length === 0 ? (
                <NothingFailing what="No failed, suspended or drifting releases" onShowAll={fleet.showAll ? undefined : () => fleet.setShowAll(true)} />
              ) : (
                <ReleasesTable releases={releases} onOpen={(r) => fleet.openObject(r)} />
              )}
              <div style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>
                Releases installed with the helm CLI (not by Flux) aren't listed: their state lives in Secrets, which aren't collected.
              </div>
            </>
          )}

          {tab === 'drift' && (
            <>
              {search}
              {drift.length === 0 ? (
                <NothingFailing what="Every release runs the same chart version on every cluster" />
              ) : (
                <>
                  <div style={{ fontSize: 12.5, color: theme.euiTextSubduedColor, marginBottom: 8 }}>
                    Releases whose chart version differs between clusters — the odd one out is marked ◆. Compare a release's values with its row's Compare tab.
                  </div>
                  <ReleasesTable releases={drift} onOpen={(r) => fleet.openObject(r, 'compare')} />
                </>
              )}
            </>
          )}
        </>
      ) : null}
    </>
  );
}
