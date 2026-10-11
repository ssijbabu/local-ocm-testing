// The containers' logs (fleet-logs-*), merged across pods and clusters by time: a histogram, the query
// language (common/logquery.ts), and four views — Lines, Table (JSON / logfmt fields), Patterns and
// Sources. Follow polls for new lines.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPopover,
  EuiSelect,
  EuiSwitch,
  EuiToolTip,
} from '@elastic/eui';
import { BarSeries, Axis, Chart, DARK_THEME, LIGHT_THEME, Position, ScaleType, Settings, timeFormatter, niceTimeFormatByDay } from '@elastic/charts';
import { highlights, lineFields, parseLogQuery } from '../../common/logquery';
import { errorText, get } from '../lib/api';
import { MONO, clusterColor, dateTime, isDark, theme, time } from '../lib/format';
import { patterns } from '../lib/patterns';
import { useFleet } from '../lib/state';
import { Empty, ErrorBox, Loading, MiniTable } from './ui';

export interface LogScope {
  clusters?: string;
  namespaces?: string;
  pods?: string;
  podUid?: string;
  container?: string;
  node?: string;
  workloadKind?: string;
  workloadName?: string;
}

interface LogLine {
  id: string;
  time: string;
  cluster: string;
  namespace: string;
  pod: string;
  podUid: string;
  container: string;
  node: string;
  stream: string;
  restart: string;
  line: string;
  level?: string;
}

interface LogsResponse {
  lines: LogLine[];
  total: number;
  scanned: number;
  matched: number;
  truncated: boolean;
  lineFiltered: boolean;
  interval: number;
  histogram: Array<{ t: number; count: number; errors: number }>;
  histogramOf: string;
  sources: Array<{ cluster: string; namespace: string; pod: string; container: string; lines: number; stderr: number; last: number }>;
  errors: string[];
}

const RANGES = [
  { value: '5', text: 'Last 5 minutes' },
  { value: '15', text: 'Last 15 minutes' },
  { value: '60', text: 'Last hour' },
  { value: '360', text: 'Last 6 hours' },
  { value: '1440', text: 'Last 24 hours' },
  { value: '4320', text: 'Last 3 days' },
];

const LEVEL_STYLE: Record<string, { label: string; color: string }> = {
  error: { label: 'ERR', color: theme.euiColorDangerText },
  warn: { label: 'WRN', color: theme.euiColorWarningText },
  info: { label: 'INF', color: theme.euiTextSubduedColor },
  debug: { label: 'DBG', color: theme.euiColorMediumShade },
};

const HELP = (
  <div style={{ fontSize: 12, maxWidth: 460, lineHeight: 1.6 }}>
    <div><code>timeout "connection refused"</code> lines containing all of these</div>
    <div><code>-healthz -"GET /ready"</code> lines without these</div>
    <div><code>/err(or)?\s+\d+/</code> a regular expression</div>
    <div><code>pod:api-* ns:shop container:app cluster:ocm-member1 stream:stderr</code> where from</div>
    <div><code>level:error,warn</code> the detected level</div>
    <div><code>status&gt;=500 user=alice msg~retry method!=GET</code> JSON / logfmt fields</div>
    <div style={{ marginTop: 6, color: theme.euiTextSubduedColor }}>Words match whole words in OpenSearch first, then substrings exactly. Regexes, levels and fields are checked on up to 10,000 lines.</div>
  </div>
);

function Highlighted({ text, q }: { text: string; q: ReturnType<typeof parseLogQuery> }) {
  const hs = highlights(q, text);
  if (!hs.length) return <>{text}</>;
  const out: React.ReactNode[] = [];
  let at = 0;
  hs.forEach(([s, e], i) => {
    if (s > at) out.push(text.slice(at, s));
    out.push(
      <mark key={i} style={{ background: isDark ? 'rgba(250,204,21,.35)' : 'rgba(250,204,21,.55)', color: 'inherit', padding: 0 }}>
        {text.slice(s, e)}
      </mark>
    );
    at = e;
  });
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

const TRACE_KEYS = ['trace_id', 'traceId', 'traceID', 'trace.id', 'TraceId'];

function LineDetails({ l, onQuery }: { l: LogLine; onQuery: (q: string) => void }) {
  const [context, setContext] = useState<LogLine[] | undefined>();
  const [err, setErr] = useState<string>();
  const fields = useMemo(() => lineFields(l.line), [l.line]);
  const trace = fields && TRACE_KEYS.map((k) => fields[k]).find(Boolean);
  return (
    <div style={{ padding: '8px 12px 12px 28px', background: theme.euiColorLightestShade, borderBottom: `1px solid ${theme.euiBorderColor}`, fontSize: 12 }}>
      <EuiFlexGroup gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty size="xs" iconType="filter" onClick={() => onQuery(`pod:${l.pod} container:${l.container}`)}>
            Only this container
          </EuiButtonEmpty>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="xs"
            iconType="list"
            onClick={() =>
              get<{ lines: LogLine[] }>('logcontext', { podUid: l.podUid, container: l.container, time: l.time, n: 25 })
                .then((r) => setContext(r.lines))
                .catch((e) => setErr(errorText(e)))
            }
          >
            Lines around it
          </EuiButtonEmpty>
        </EuiFlexItem>
        {trace && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="xs" iconType="branch" onClick={() => onQuery(`${TRACE_KEYS.find((k) => fields![k])}=${trace}`)}>
              Follow trace {String(trace).slice(0, 12)}…
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <div style={{ fontFamily: MONO, color: theme.euiTextSubduedColor, margin: '4px 0' }}>
        {dateTime(l.time)} · {l.cluster} · {l.namespace}/{l.pod} · {l.container} · {l.stream}
        {l.node ? ` · node ${l.node}` : ''}
        {l.restart ? ` · restart #${l.restart}` : ''}
      </div>
      {fields && (
        <table style={{ borderCollapse: 'collapse', fontFamily: MONO, marginTop: 4 }}>
          <tbody>
            {Object.entries(fields).slice(0, 60).map(([k, v]) => (
              <tr key={k}>
                <td style={{ padding: '1px 12px 1px 0', color: theme.euiTextSubduedColor, cursor: 'pointer' }} title="Filter on this value" onClick={() => onQuery(`${k}=${typeof v === 'string' && /\s/.test(v) ? JSON.stringify(v) : v}`)}>
                  {k}
                </td>
                <td style={{ padding: '1px 0', wordBreak: 'break-all' }}>{typeof v === 'object' ? JSON.stringify(v) : String(v)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ErrorBox error={err} />
      {context && (
        <div style={{ marginTop: 8, maxHeight: 320, overflow: 'auto', fontFamily: MONO, border: `1px solid ${theme.euiBorderColor}`, background: theme.euiColorEmptyShade }}>
          {context.map((c) => (
            <div key={c.id} style={{ padding: '1px 6px', whiteSpace: 'pre-wrap', wordBreak: 'break-all', background: c.id === l.id ? (isDark ? 'rgba(250,204,21,.18)' : 'rgba(250,204,21,.3)') : undefined }}>
              <span style={{ color: theme.euiTextSubduedColor }}>{time(c.time)} </span>
              {c.line}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Rows of the Lines view: lines, plus a marker where a container's restart count changed.
type Item = { kind: 'line'; l: LogLine } | { kind: 'marker'; text: string; key: string };

function withMarkers(lines: LogLine[]): Item[] {
  const out: Item[] = [];
  const lastRestart = new Map<string, string>();
  // Lines are newest first; walk oldest first to see changes in order, then reverse.
  const asc = lines.slice().reverse();
  for (const l of asc) {
    const k = `${l.cluster}/${l.podUid}/${l.container}`;
    const prev = lastRestart.get(k);
    if (prev !== undefined && l.restart && prev !== l.restart) out.push({ kind: 'marker', key: `m-${l.id}`, text: `${l.pod}/${l.container} restarted (restart #${l.restart})` });
    if (l.restart) lastRestart.set(k, l.restart);
    out.push({ kind: 'line', l });
  }
  return out.reverse();
}

// Line spacing per density (Settings → Preferences → Logs).
const LOG_DENSITY = {
  compact: { rowH: 20, font: 12, pad: '0 8px', cell: '2px 8px' },
  comfortable: { rowH: 26, font: 13, pad: '0 12px', cell: '5px 10px' },
};

function Lines({ lines, q, onQuery, height, wrap }: { lines: LogLine[]; q: ReturnType<typeof parseLogQuery>; onQuery: (q: string) => void; height: number; wrap: boolean }) {
  const d = LOG_DENSITY[useFleet().prefs.logDensity ?? 'comfortable'];
  const [open, setOpen] = useState<string>();
  const [scroll, setScroll] = useState(0);
  const items = useMemo(() => withMarkers(lines), [lines]);
  const multiPod = new Set(lines.map((l) => `${l.cluster}/${l.pod}/${l.container}`)).size > 1;
  const multiCluster = new Set(lines.map((l) => l.cluster)).size > 1;
  const rowH = d.rowH;
  // Wrapped lines and expanded rows have variable heights: draw everything (up to the limit) then.
  const virtual = !wrap && !open;
  const first = virtual ? Math.max(0, Math.floor(scroll / rowH) - 30) : 0;
  const last = virtual ? Math.min(items.length, Math.ceil((scroll + height) / rowH) + 30) : items.length;
  return (
    <div
      onScroll={(e) => setScroll((e.target as HTMLDivElement).scrollTop)}
      style={{ height, overflow: 'auto', fontFamily: MONO, fontSize: d.font, border: `1px solid ${theme.euiBorderColor}`, borderRadius: 6, background: theme.euiColorEmptyShade }}
      data-test-subj="fleetLogLines"
    >
      <div style={{ height: virtual ? items.length * rowH : undefined, position: 'relative' }}>
        {items.slice(first, last).map((it, j) => {
          const style: React.CSSProperties = virtual ? { position: 'absolute', top: (first + j) * rowH, left: 0, right: 0, height: rowH } : {};
          if (it.kind === 'marker')
            return (
              <div key={it.key} style={{ ...style, display: 'flex', alignItems: 'center', gap: 8, padding: d.pad, color: theme.euiColorWarningText, fontWeight: 600, borderBottom: `1px dashed ${theme.euiColorWarning}` }}>
                ── {it.text} ──
              </div>
            );
          const l = it.l;
          const lv = l.level ? LEVEL_STYLE[l.level] : undefined;
          return (
            <div key={l.id} style={virtual ? style : undefined}>
              <div
                onClick={() => setOpen(open === l.id ? undefined : l.id)}
                style={{
                  display: 'flex',
                  gap: 10,
                  padding: d.pad,
                  lineHeight: `${rowH}px`,
                  cursor: 'pointer',
                  whiteSpace: wrap ? 'pre-wrap' : 'pre',
                  wordBreak: wrap ? 'break-all' : undefined,
                  background: l.level === 'error' ? (isDark ? 'rgba(239,68,68,.08)' : 'rgba(239,68,68,.05)') : undefined,
                }}
              >
                <span style={{ color: theme.euiTextSubduedColor, flexShrink: 0 }}>{time(l.time)}</span>
                {multiCluster && <span style={{ width: 3, background: clusterColor(l.cluster), flexShrink: 0, margin: '3px 0' }} title={l.cluster} />}
                {multiPod && (
                  <span style={{ color: theme.euiColorPrimaryText, flexShrink: 0, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }} title={`${l.cluster} ${l.namespace}/${l.pod}/${l.container}`}>
                    {l.pod}/{l.container}
                  </span>
                )}
                <span style={{ width: 26, flexShrink: 0, color: lv?.color, fontWeight: 700 }}>{lv?.label ?? ''}</span>
                <span style={{ color: l.stream === 'stderr' && !lv ? theme.euiColorWarningText : undefined, overflow: wrap ? undefined : 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
                  <Highlighted text={l.line} q={q} />
                </span>
              </div>
              {open === l.id && <LineDetails l={l} onQuery={onQuery} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function FieldTable({ lines, height, onOpenQuery }: { lines: LogLine[]; height: number; onOpenQuery: (q: string) => void }) {
  const d = LOG_DENSITY[useFleet().prefs.logDensity ?? 'comfortable'];
  const parsed = useMemo(() => lines.map((l) => ({ l, f: lineFields(l.line) })).filter((x) => x.f), [lines]);
  const counts = new Map<string, number>();
  parsed.forEach((p) => Object.keys(p.f!).forEach((k) => counts.set(k, (counts.get(k) ?? 0) + 1)));
  const cols = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k]) => k);
  if (!parsed.length) return <Empty>No JSON or logfmt lines among these — the Table view shows structured fields.</Empty>;
  return (
    <div style={{ height, overflow: 'auto', border: `1px solid ${theme.euiBorderColor}`, borderRadius: 6, background: theme.euiColorEmptyShade }}>
      <table style={{ borderCollapse: 'collapse', fontFamily: MONO, fontSize: d.font, width: '100%' }}>
        <thead style={{ position: 'sticky', top: 0, background: theme.euiColorLightestShade }}>
          <tr>
            {['time', 'pod', ...cols].map((c) => (
              <th key={c} style={{ textAlign: 'left', padding: d.cell, borderBottom: `1px solid ${theme.euiBorderColor}`, whiteSpace: 'nowrap' }}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {parsed.slice(0, 2000).map(({ l, f }) => (
            <tr key={l.id} style={{ borderBottom: `1px solid ${theme.euiBorderColor}` }}>
              <td style={{ padding: d.cell, whiteSpace: 'nowrap', color: theme.euiTextSubduedColor }}>{time(l.time)}</td>
              <td style={{ padding: d.cell, whiteSpace: 'nowrap' }}>{l.pod}</td>
              {cols.map((c) => (
                <td key={c} style={{ padding: d.cell, maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: f![c] !== undefined ? 'pointer' : undefined }} onClick={() => f![c] !== undefined && onOpenQuery(`${c}=${f![c]}`)}>
                  {f![c] === undefined ? '' : typeof f![c] === 'object' ? JSON.stringify(f![c]) : String(f![c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Patterns({ lines, height }: { lines: LogLine[]; height: number }) {
  const ps = useMemo(() => patterns(lines), [lines]);
  const clusters = Array.from(new Set(lines.map((l) => l.cluster))).sort();
  return (
    <div style={{ height, overflow: 'auto', border: `1px solid ${theme.euiBorderColor}`, borderRadius: 6, background: theme.euiColorEmptyShade }}>
      <MiniTable
        columns={['Count', ...(clusters.length > 1 ? clusters : []), 'Errors', 'Last', 'Pattern']}
        rows={ps.slice(0, 500).map((p) => ({
          key: p.template,
          tone: p.errors ? 'critical' : undefined,
          cells: [
            <b key="c">{p.count}</b>,
            ...(clusters.length > 1 ? clusters.map((c) => <span key={c} style={{ color: p.byCluster[c] ? undefined : theme.euiTextSubduedColor }}>{p.byCluster[c] ?? 0}</span>) : []),
            p.errors || '',
            time(p.last),
            <span key="t" style={{ fontFamily: MONO, fontSize: 12, wordBreak: 'break-all' }} title={p.sample.line}>
              {p.template}
            </span>,
          ],
        }))}
        empty="No lines"
      />
    </div>
  );
}

function Histogram({ data, onBrush }: { data: LogsResponse; onBrush: (from: number, to: number) => void }) {
  const h = data.histogram;
  if (!h.length) return null;
  const span = (h[h.length - 1]?.t ?? 0) - (h[0]?.t ?? 0);
  return (
    <div style={{ height: 90, marginBottom: 8 }}>
      <Chart>
        <Settings baseTheme={isDark ? DARK_THEME : LIGHT_THEME} onBrushEnd={(e: any) => e.x && onBrush(e.x[0], e.x[1])} theme={{ background: { color: 'transparent' } } as any} showLegend={false} />
        <Axis id="x" position={Position.Bottom} tickFormat={timeFormatter(niceTimeFormatByDay(Math.max(1, span / 86_400_000)))} />
        <Axis id="y" position={Position.Left} ticks={2} />
        <BarSeries id="lines" name="Lines" xScaleType={ScaleType.Time} yScaleType={ScaleType.Linear} data={h.map((b) => [b.t, b.count - b.errors])} xAccessor={0} yAccessors={[1]} stackAccessors={[0]} color={theme.euiColorPrimary} />
        <BarSeries id="errors" name={data.lineFiltered ? 'Errors' : 'stderr'} xScaleType={ScaleType.Time} yScaleType={ScaleType.Linear} data={h.map((b) => [b.t, b.errors])} xAccessor={0} yAccessors={[1]} stackAccessors={[0]} color={theme.euiColorDanger} />
      </Chart>
    </div>
  );
}

export function LogViewer({ scope, height, initialQuery = '', syncUrl = false, compact = false }: { scope: LogScope; height: number; initialQuery?: string; syncUrl?: boolean; compact?: boolean }) {
  const fleet = useFleet();
  const [query, setQuery] = useState(syncUrl ? fleet.param('q') ?? initialQuery : initialQuery);
  const [draft, setDraft] = useState(query);
  const [minutes, setMinutes] = useState(syncUrl ? fleet.param('minutes') ?? '15' : '15');
  const [range, setRange] = useState<{ from: number; to: number } | undefined>();
  const [view, setView] = useState('lines');
  const [follow, setFollow] = useState(false);
  const [wrap, setWrap] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [data, setData] = useState<LogsResponse>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState<string[]>(() => {
    try {
      return JSON.parse(window.localStorage.getItem('fleetConsole.recentLogQueries') ?? '[]');
    } catch {
      return [];
    }
  });
  const req = useRef(0);
  const scopeKey = JSON.stringify(scope);
  const parsed = useMemo(() => parseLogQuery(query), [query]);

  const run = () => {
    const id = ++req.current;
    setBusy(true);
    const params: Record<string, any> = { ...scope, q: query, limit: fleet.prefs.logLimit };
    if (range) {
      params.from = new Date(range.from).toISOString();
      params.to = new Date(range.to).toISOString();
    } else params.minutes = minutes;
    get<LogsResponse>('logs', params)
      .then((r) => {
        if (id !== req.current) return;
        setData(r);
        setError(undefined);
      })
      .catch((e) => id === req.current && setError(errorText(e)))
      .finally(() => id === req.current && setBusy(false));
  };

  useEffect(run, [scopeKey, query, minutes, range, fleet.tick, fleet.prefs.logLimit]);
  useEffect(() => {
    if (!follow) return;
    const t = window.setInterval(run, 5000);
    return () => window.clearInterval(t);
  });
  useEffect(() => {
    if (syncUrl) fleet.setParams({ q: query || undefined, minutes: minutes === '15' ? undefined : minutes }, true);
  }, [query, minutes]);

  const submit = (q: string) => {
    setDraft(q);
    setQuery(q);
    if (q.trim()) {
      const next = [q, ...recent.filter((r) => r !== q)].slice(0, 15);
      setRecent(next);
      try {
        window.localStorage.setItem('fleetConsole.recentLogQueries', JSON.stringify(next));
      } catch {
        /* not remembered */
      }
    }
  };

  const exportLines = () => {
    if (!data) return;
    const text = data.lines.slice().reverse().map((l) => `${l.time} ${l.cluster} ${l.namespace}/${l.pod}/${l.container} ${l.line}`).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = `logs-${new Date().toISOString().replace(/[:.]/g, '-')}.log`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const bodyH = Math.max(160, height - (compact ? 150 : 190));

  return (
    <div>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap style={{ marginBottom: 6 }}>
        <EuiFlexItem style={{ minWidth: 300 }}>
          <EuiFieldText
            compressed
            fullWidth
            placeholder='Query: timeout -healthz /err\d+/ level:error status>=500 pod:api-*'
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit(draft);
              if (e.key === 'ArrowUp' && recent.length && !draft) setDraft(recent[0]);
            }}
            isInvalid={!!data?.errors.length}
            prepend={
              <EuiPopover isOpen={helpOpen} closePopover={() => setHelpOpen(false)} button={<EuiButtonEmpty size="xs" onClick={() => setHelpOpen(!helpOpen)} iconType="questionInCircle" aria-label="Query help" />}>
                {HELP}
                {recent.length > 0 && (
                  <div style={{ marginTop: 10, fontSize: 12 }}>
                    <div style={{ fontWeight: 600 }}>Recent</div>
                    {recent.map((r) => (
                      <div key={r} style={{ fontFamily: MONO, cursor: 'pointer', padding: '1px 0' }} onClick={() => { submit(r); setHelpOpen(false); }}>
                        {r}
                      </div>
                    ))}
                  </div>
                )}
              </EuiPopover>
            }
            data-test-subj="fleetLogQuery"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiSelect compressed options={RANGES} value={range ? '' : minutes} onChange={(e) => { setRange(undefined); setMinutes(e.target.value); }} hasNoInitialSelection={!!range} />
        </EuiFlexItem>
        {range && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="xs" iconType="cross" onClick={() => setRange(undefined)}>
              {dateTime(range.from)} – {time(range.to)}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
        <EuiFlexItem grow={false}>
          <EuiSwitch compressed label="Follow" checked={follow} onChange={(e) => { setFollow(e.target.checked); setRange(undefined); }} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiSwitch compressed label="Wrap" checked={wrap} onChange={(e) => setWrap(e.target.checked)} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonGroup
            legend="View"
            buttonSize="compressed"
            options={[
              { id: 'lines', label: 'Lines' },
              { id: 'table', label: 'Table' },
              { id: 'patterns', label: 'Patterns' },
              { id: 'sources', label: 'Sources' },
            ]}
            idSelected={view}
            onChange={setView}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiToolTip content="Download the lines shown">
            <EuiButtonEmpty size="xs" iconType="download" onClick={exportLines} aria-label="Export" />
          </EuiToolTip>
        </EuiFlexItem>
      </EuiFlexGroup>
      {data?.errors.map((e) => <ErrorBox key={e} error={e} title="Query" />)}
      <ErrorBox error={error} />
      {!data && !error && <Loading what="Loading logs" />}
      {data && (
        <>
          {!compact && <Histogram data={data} onBrush={(from, to) => { setFollow(false); setRange({ from, to }); }} />}
          <div style={{ fontSize: 12, color: theme.euiTextSubduedColor, marginBottom: 6, display: 'flex', gap: 12 }}>
            <span>
              {data.lineFiltered
                ? `${data.matched.toLocaleString()} matching among ${data.scanned.toLocaleString()} scanned (${data.total.toLocaleString()} in range)`
                : `${data.total.toLocaleString()} lines in range`}
              {data.lines.length < (data.lineFiltered ? data.matched : data.total) ? ` · showing the newest ${data.lines.length.toLocaleString()}` : ''}
            </span>
            {busy && <span>refreshing…</span>}
            {follow && (
              <span style={{ color: theme.euiColorSuccessText }}>
                <EuiIcon type="dot" color="success" size="s" /> following (every 5 s)
              </span>
            )}
          </div>
          {data.lines.length === 0 && view !== 'sources' ? (
            <Empty>No log lines {query ? 'match the query' : 'in this range'}. Container logs are kept for 3 days.</Empty>
          ) : view === 'lines' ? (
            <Lines lines={data.lines} q={parsed} onQuery={submit} height={bodyH} wrap={wrap} />
          ) : view === 'table' ? (
            <FieldTable lines={data.lines} height={bodyH} onOpenQuery={submit} />
          ) : view === 'patterns' ? (
            <Patterns lines={data.lines} height={bodyH} />
          ) : (
            <div style={{ height: bodyH, overflow: 'auto' }}>
              <MiniTable
                columns={['Cluster', 'Namespace', 'Pod', 'Container', 'Lines', 'stderr', 'Last line']}
                rows={data.sources
                  .sort((a, b) => b.lines - a.lines)
                  .map((s) => ({
                    key: `${s.cluster}/${s.namespace}/${s.pod}/${s.container}`,
                    tone: Date.now() - s.last > 10 * 60_000 ? 'warning' : undefined,
                    cells: [s.cluster, s.namespace, <span key="p" style={{ fontFamily: MONO }}>{s.pod}</span>, s.container, s.lines.toLocaleString(), s.stderr.toLocaleString(), `${time(s.last)}`],
                  }))}
                onRow={(k) => submit(`pod:${k.split('/')[2]} container:${k.split('/')[3]}`)}
                empty="No sources"
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
