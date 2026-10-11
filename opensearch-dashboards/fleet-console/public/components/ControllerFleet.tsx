// Controllers across a fleet of any size: one row per controller (not per cluster). Each row sums up
// the fleet — a health bar, the versions running and restarts — and
// opens to list only the clusters that need a look (not ready, not installed, an odd version), or all.
import React, { useMemo, useState } from 'react';
import { EuiButtonEmpty, EuiFieldSearch, EuiIcon } from '@elastic/eui';
import type { ObjectRef, Tone } from '../../common';
import { refKey } from '../../common';
import { MONO, TONE_COLOR, clusterColor, theme } from '../lib/format';
import { useFleet } from '../lib/state';
import { ClusterTag, Dot, ToneText } from './ui';

export interface ControllerDef {
  id: string;
  label: string;
  description?: string;
  // Engine / product it belongs to (Kyverno, Gatekeeper).
  group?: string;
}

export interface ControllerPod {
  ref: ObjectRef;
  cluster: string;
  controller: string;
  pod: string;
  phase: string;
  ready: boolean;
  restarts: number;
  version: string;
}

type State = 'ready' | 'notReady' | 'missing';

interface Cell {
  cluster: string;
  state: State;
  pods: ControllerPod[];
  version: string;
  restarts: number;
  oddVersion: boolean;
}

const STATE_COLOR: Record<State, string> = { ready: TONE_COLOR.healthy, notReady: TONE_COLOR.critical, missing: theme.euiColorLightShade };
const STATE_LABEL: Record<State, string> = { ready: 'Ready', notReady: 'Not ready', missing: 'Not installed' };

function summarize(def: ControllerDef, clusters: string[], pods: ControllerPod[]) {
  const mine = pods.filter((p) => p.controller === def.id);
  const versions = new Map<string, number>();
  const cells: Cell[] = clusters.map((cluster) => {
    const ps = mine.filter((p) => p.cluster === cluster);
    const state: State = ps.length === 0 ? 'missing' : ps.every((p) => p.ready) ? 'ready' : 'notReady';
    const version = ps[0]?.version ?? '';
    if (version) versions.set(version, (versions.get(version) ?? 0) + 1);
    return { cluster, state, pods: ps, version, restarts: ps.reduce((t, p) => t + p.restarts, 0), oddVersion: false };
  });
  const byCount = Array.from(versions.entries()).sort((a, b) => b[1] - a[1]);
  const majority = byCount[0]?.[0];
  cells.forEach((c) => (c.oddVersion = !!c.version && byCount.length > 1 && c.version !== majority));
  const count = (s: State) => cells.filter((c) => c.state === s).length;
  const top = cells.reduce<Cell | undefined>((m, c) => (!m || c.restarts > m.restarts ? c : m), undefined);
  // Problems first, then odd versions, then the rest by name.
  const rank = (c: Cell) => (c.state === 'notReady' ? 0 : c.state === 'missing' && mine.length ? 1 : c.oddVersion ? 2 : 3);
  cells.sort((a, b) => rank(a) - rank(b) || a.cluster.localeCompare(b.cluster));
  return {
    cells,
    ready: count('ready'),
    notReady: count('notReady'),
    missing: count('missing'),
    versions: byCount,
    restarts: cells.reduce((t, c) => t + c.restarts, 0),
    top,
    installedAnywhere: mine.length > 0,
    issues: cells.filter((c) => rank(c) < 3),
  };
}

function HealthBar({ ready, notReady, missing }: { ready: number; notReady: number; missing: number }) {
  const total = Math.max(1, ready + notReady + missing);
  const seg = (n: number, color: string) => (n ? <div style={{ width: `${(n / total) * 100}%`, background: color }} /> : null);
  return (
    <div style={{ display: 'flex', height: 8, borderRadius: 4, overflow: 'hidden', background: theme.euiColorLightestShade, width: 220 }}>
      {seg(ready, STATE_COLOR.ready)}
      {seg(notReady, STATE_COLOR.notReady)}
      {seg(missing, STATE_COLOR.missing)}
    </div>
  );
}

export function ControllerFleet({
  controllers,
  clusters,
  pods,
  emptyText,
  clustersOf,
  scopeText,
}: {
  controllers: ControllerDef[];
  clusters: string[];
  pods: ControllerPod[];
  emptyText?: string;
  // The clusters a controller is expected on (default: all of them) — e.g. only those running its engine.
  clustersOf?: (def: ControllerDef) => string[];
  // Shown under the health bar when a row counts only some clusters ("of 1 running Kyverno").
  scopeText?: (def: ControllerDef, n: number) => string | undefined;
}) {
  const fleet = useFleet();
  const [open, setOpen] = useState<string>();
  const [showAll, setShowAll] = useState(false);
  const [q, setQ] = useState('');
  const rows = useMemo(() => controllers.map((d) => ({ def: d, s: summarize(d, clustersOf ? clustersOf(d) : clusters, pods) })), [controllers, clusters, pods, clustersOf]);
  const th: React.CSSProperties = { textAlign: 'left', padding: '7px 12px', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.3, color: theme.euiTextSubduedColor, borderBottom: `1px solid ${theme.euiBorderColor}`, whiteSpace: 'nowrap' };
  const td: React.CSSProperties = { padding: '9px 12px', verticalAlign: 'middle', borderBottom: `1px solid ${theme.euiBorderColor}`, fontSize: 12.5 };

  if (!controllers.length) return <div style={{ padding: 16, fontSize: 13, color: theme.euiTextSubduedColor }}>{emptyText ?? 'No controllers enabled.'}</div>;

  return (
    <table style={{ borderCollapse: 'collapse', width: '100%' }} data-test-subj="controllerFleet">
      <thead>
        <tr>
          <th style={{ ...th, width: 24 }} />
          <th style={th}>Controller</th>
          <th style={th}>{clustersOf ? 'Health' : `Health · ${clusters.length} clusters`}</th>
          <th style={th}>Versions</th>
          <th style={th}>Restarts</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ def, s }) => {
          const expanded = open === def.id;
          const list = (showAll ? s.cells : s.issues).filter((c) => !q || c.cluster.toLowerCase().includes(q.toLowerCase()));
          const tone: Tone = s.notReady ? 'critical' : !s.installedAnywhere ? 'neutral' : s.versions.length > 1 || s.missing ? 'warning' : 'healthy';
          return (
            <React.Fragment key={def.id}>
              <tr onClick={() => (setOpen(expanded ? undefined : def.id), setShowAll(false), setQ(''))} style={{ cursor: 'pointer', background: expanded ? theme.euiColorLightestShade : undefined }} data-test-subj={`controllerRow-${def.id}`}>
                <td style={td}>
                  <EuiIcon type={expanded ? 'arrowDown' : 'arrowRight'} size="s" color="subdued" />
                </td>
                <td style={td}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Dot tone={tone} />
                    <span style={{ fontFamily: MONO, fontSize: 13 }}>{def.label}</span>
                  </div>
                  {def.description && <div style={{ fontSize: 11.5, color: theme.euiTextSubduedColor, marginLeft: 16 }}>{def.description}</div>}
                </td>
                <td style={td}>
                  {s.installedAnywhere ? (
                    <>
                      <HealthBar ready={s.ready} notReady={s.notReady} missing={s.missing} />
                      <div style={{ fontSize: 11.5, marginTop: 4, whiteSpace: 'nowrap' }}>
                        <ToneText tone="healthy">{s.ready} ready</ToneText>
                        {s.notReady > 0 && (
                          <>
                            {' · '}
                            <ToneText tone="critical">{s.notReady} not ready</ToneText>
                          </>
                        )}
                        {s.missing > 0 && <span style={{ color: theme.euiTextSubduedColor }}> · {s.missing} not installed</span>}
                        {scopeText?.(def, s.cells.length) && <span style={{ color: theme.euiTextSubduedColor }}> · {scopeText(def, s.cells.length)}</span>}
                      </div>
                    </>
                  ) : (
                    <span style={{ color: theme.euiTextSubduedColor }}>not installed on any cluster</span>
                  )}
                </td>
                <td style={td}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {s.versions.slice(0, 3).map(([v, n], i) => (
                      <span key={v} style={{ fontFamily: MONO, fontSize: 11.5, padding: '1px 7px', borderRadius: 8, background: i === 0 ? theme.euiColorLightestShade : `${theme.euiColorWarning}22`, border: `1px solid ${i === 0 ? theme.euiBorderColor : theme.euiColorWarning}` }}>
                        {v} ×{n}
                      </span>
                    ))}
                    {s.versions.length > 3 && <span style={{ fontSize: 11.5, color: theme.euiTextSubduedColor }}>+{s.versions.length - 3}</span>}
                    {!s.versions.length && <span style={{ color: theme.euiTextSubduedColor }}>—</span>}
                  </div>
                </td>
                <td style={td}>
                  {s.restarts ? (
                    <>
                      <div>{s.restarts.toLocaleString()} total</div>
                      {s.top && s.top.restarts > 0 && (
                        <div style={{ fontSize: 11.5, color: theme.euiTextSubduedColor, whiteSpace: 'nowrap' }}>
                          most: {s.top.restarts} on {s.top.cluster}
                        </div>
                      )}
                    </>
                  ) : (
                    <span style={{ color: theme.euiTextSubduedColor }}>0</span>
                  )}
                </td>
              </tr>
              {expanded && (
                <tr>
                  <td colSpan={5} style={{ padding: '10px 12px 14px 40px', background: theme.euiColorLightestShade, borderBottom: `1px solid ${theme.euiBorderColor}` }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                        {showAll ? `All ${s.cells.length} clusters` : s.issues.length ? `${s.issues.length} cluster${s.issues.length === 1 ? '' : 's'} to look at` : 'Nothing to look at'}
                      </span>
                      <span style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>{!showAll && 'not ready, not installed, or a version different from most clusters'}</span>
                      <span style={{ flex: 1 }} />
                      <div style={{ width: 220 }}>
                        <EuiFieldSearch compressed placeholder="Find a cluster" value={q} onChange={(e) => setQ(e.target.value)} isClearable />
                      </div>
                      <EuiButtonEmpty size="xs" onClick={() => setShowAll(!showAll)}>
                        {showAll ? 'Only clusters to look at' : `Show all ${s.cells.length}`}
                      </EuiButtonEmpty>
                    </div>
                    {list.length === 0 ? (
                      <div style={{ fontSize: 12.5, color: theme.euiColorSuccessText }}>✓ {s.ready} of {s.cells.length} clusters run it, ready, on the same version.</div>
                    ) : (
                      <div style={{ maxHeight: 320, overflowY: 'auto', border: `1px solid ${theme.euiBorderColor}`, borderRadius: 6, background: theme.euiColorEmptyShade }}>
                        <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 12.5 }}>
                          <tbody>
                            {list.map((c) => (
                              <tr key={c.cluster} onClick={() => c.pods[0] && fleet.openObject(refKey(c.pods[0].ref))} style={{ cursor: c.pods[0] ? 'pointer' : undefined, borderBottom: `1px solid ${theme.euiBorderColor}` }}>
                                <td style={{ padding: '5px 10px', width: 200 }}>
                                  <ClusterTag name={c.cluster} />
                                </td>
                                <td style={{ padding: '5px 10px', width: 130 }}>
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                    <span style={{ width: 9, height: 9, borderRadius: 2, background: STATE_COLOR[c.state] }} />
                                    {c.state === 'notReady' ? c.pods.find((p) => !p.ready)?.phase ?? 'Not ready' : STATE_LABEL[c.state]}
                                  </span>
                                </td>
                                <td style={{ padding: '5px 10px', fontFamily: MONO, width: 140, color: c.oddVersion ? theme.euiColorWarningText : undefined }}>
                                  {c.version || '—'}
                                  {c.oddVersion && ' ◆'}
                                </td>
                                <td style={{ padding: '5px 10px', width: 110, color: c.restarts ? theme.euiColorWarningText : theme.euiTextSubduedColor }}>{c.restarts} restarts</td>
                                <td style={{ padding: '5px 10px', fontFamily: MONO, fontSize: 11.5, color: theme.euiTextSubduedColor }}>{c.pods.map((p) => p.pod).join(', ')}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </td>
                </tr>
              )}
            </React.Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

export { clusterColor };
