// Small shared pieces, matching CaaS Monitoring's look: tone dots and badges, cluster tags, engine
// badges, KPI tiles, cards and the empty / loading / error states.
import React from 'react';
import { EuiBadge, EuiCallOut, EuiFlexGroup, EuiFlexItem, EuiLoadingSpinner, EuiTab, EuiTabs, EuiText, EuiToolTip } from '@elastic/eui';
import type { Tone } from '../../common';
import { ENGINE, MONO, TONE_COLOR, clusterColor, theme } from '../lib/format';

export function Dot({ tone, size = 8, title }: { tone: Tone; size?: number; title?: string }) {
  return (
    <span
      title={title}
      style={{
        display: 'inline-block',
        width: size,
        height: size,
        borderRadius: '50%',
        background: TONE_COLOR[tone],
        flexShrink: 0,
        boxShadow: tone === 'critical' ? `0 0 0 3px ${TONE_COLOR.critical}33` : undefined,
      }}
    />
  );
}

export function ToneText({ tone, children }: { tone?: Tone; children: React.ReactNode }) {
  const color = tone === 'critical' ? theme.euiColorDangerText : tone === 'warning' ? theme.euiColorWarningText : tone === 'healthy' ? theme.euiColorSuccessText : undefined;
  return <span style={{ color, fontWeight: tone === 'critical' || tone === 'warning' ? 600 : undefined }}>{children}</span>;
}

export function ToneBadge({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  const color = tone === 'healthy' ? 'secondary' : tone === 'warning' ? 'warning' : tone === 'critical' ? 'danger' : 'hollow';
  return <EuiBadge color={color as any}>{children}</EuiBadge>;
}

export function ClusterTag({ name, onClick, muted }: { name: string; onClick?: () => void; muted?: boolean }) {
  return (
    <span
      onClick={onClick}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        fontFamily: MONO,
        fontSize: 12,
        cursor: onClick ? 'pointer' : undefined,
        opacity: muted ? 0.55 : 1,
        whiteSpace: 'nowrap',
      }}
    >
      <span style={{ width: 3, height: 14, borderRadius: 2, background: clusterColor(name) }} />
      {name}
    </span>
  );
}

export function EngineBadge({ engine }: { engine: 'kyverno' | 'gatekeeper' }) {
  const e = ENGINE[engine];
  return (
    <span style={{ fontSize: 11, fontWeight: 600, padding: '1px 7px', borderRadius: 10, color: e.color, background: e.bg, whiteSpace: 'nowrap' }}>{e.label}</span>
  );
}

export interface Kpi {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: Tone;
  onClick?: () => void;
}

// KPI tiles in one box; with `columns`, they wrap into rows of that many, separated by a line.
export function KpiRow({ items, columns }: { items: Kpi[]; columns?: number }) {
  const cols = columns ?? items.length;
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        border: `1px solid ${theme.euiBorderColor}`,
        borderRadius: 6,
        background: theme.euiColorEmptyShade,
        marginBottom: 16,
      }}
    >
      {items.map((k, i) => (
        <div
          key={k.label}
          onClick={k.onClick}
          style={{
            padding: '12px 16px',
            borderLeft: i % cols ? `1px solid ${theme.euiBorderColor}` : undefined,
            borderTop: i >= cols ? `1px solid ${theme.euiBorderColor}` : undefined,
            cursor: k.onClick ? 'pointer' : undefined,
            minWidth: 0,
          }}
        >
          <div style={{ fontSize: 11, letterSpacing: 0.4, textTransform: 'uppercase', color: theme.euiTextSubduedColor, fontWeight: 600 }}>{k.label}</div>
          <div
            style={{
              fontSize: 22,
              fontWeight: 600,
              marginTop: 4,
              color: k.tone === 'critical' ? theme.euiColorDangerText : k.tone === 'warning' ? theme.euiColorWarningText : theme.euiTextColor,
            }}
          >
            {k.value}
          </div>
          {k.hint && <div style={{ fontSize: 12, color: theme.euiTextSubduedColor, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k.hint}</div>}
        </div>
      ))}
      {/* Blank cells finish a short last row, so the lines between tiles run the full width. */}
      {Array.from({ length: items.length > cols && items.length % cols ? cols - (items.length % cols) : 0 }, (_, j) => (
        <div key={`blank-${j}`} style={{ borderLeft: `1px solid ${theme.euiBorderColor}`, borderTop: `1px solid ${theme.euiBorderColor}` }} />
      ))}
    </div>
  );
}

export function Card({ title, hint, right, children, pad = true, style }: { title?: React.ReactNode; hint?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; pad?: boolean; style?: React.CSSProperties }) {
  return (
    <div style={{ border: `1px solid ${theme.euiBorderColor}`, borderRadius: 6, background: theme.euiColorEmptyShade, marginBottom: 16, minWidth: 0, ...style }}>
      {(title || right) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px', borderBottom: `1px solid ${theme.euiBorderColor}` }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>{title}</div>
            {hint && <div style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>{hint}</div>}
          </div>
          {right}
        </div>
      )}
      <div style={{ padding: pad ? 14 : 0 }}>{children}</div>
    </div>
  );
}

export function PageTitle({ title, subtitle, right }: { title: React.ReactNode; subtitle?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false} style={{ marginBottom: 12, flexGrow: 0 }}>
      <EuiFlexItem>
        <div style={{ fontSize: 20, fontWeight: 600 }}>{title}</div>
        {subtitle && <div style={{ fontSize: 13, color: theme.euiTextSubduedColor, marginTop: 2 }}>{subtitle}</div>}
      </EuiFlexItem>
      {right && <EuiFlexItem grow={false}>{right}</EuiFlexItem>}
    </EuiFlexGroup>
  );
}

export function Loading({ what = 'Loading' }: { what?: string }) {
  return (
    <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} style={{ padding: 24 }}>
      <EuiFlexItem grow={false}>
        <EuiLoadingSpinner size="m" />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="s" color="subdued">
          {what}…
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

export function ErrorBox({ error, title = 'Could not load this view' }: { error?: string; title?: string }) {
  if (!error) return null;
  return (
    <EuiCallOut color="danger" iconType="alert" title={title} size="s" style={{ marginBottom: 12 }}>
      <p style={{ fontFamily: MONO, fontSize: 12 }}>{error}</p>
    </EuiCallOut>
  );
}

// Shown when Show all is off and nothing has a problem — as in CaaS Monitoring.
export function NothingFailing({ what = 'Nothing failing', onShowAll }: { what?: string; onShowAll?: () => void }) {
  return (
    <div style={{ padding: 32, textAlign: 'center', color: theme.euiColorSuccessText }}>
      <div style={{ fontSize: 15, fontWeight: 600 }}>✓ {what}</div>
      {onShowAll && (
        <div style={{ fontSize: 13, color: theme.euiTextSubduedColor, marginTop: 4 }}>
          Turn on{' '}
          <a onClick={onShowAll} style={{ cursor: 'pointer' }}>
            Show all
          </a>{' '}
          to list everything.
        </div>
      )}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div style={{ padding: 24, textAlign: 'center', color: theme.euiTextSubduedColor, fontSize: 13 }}>{children}</div>;
}

// A stale cluster's rows are what it last reported.
export function StaleStrip({ clusters, what }: { clusters: string[]; what?: string }) {
  if (!clusters.length) return null;
  return (
    <EuiCallOut color="warning" iconType="clock" size="s" style={{ marginBottom: 8 }} title={`${clusters.join(', ')}: no fresh data${what ? ` for ${what}` : ''} — showing what was last reported`} />
  );
}

export function Mono({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return <span style={{ fontFamily: MONO, fontSize: 12, ...style }}>{children}</span>;
}

export function Tip({ content, children }: { content: React.ReactNode; children: React.ReactElement }) {
  return <EuiToolTip content={content}>{children}</EuiToolTip>;
}

// key: value pairs (labels, annotations), as compact chips.
export function Chips({ items, max = 12 }: { items: Record<string, string>; max?: number }) {
  const entries = Object.entries(items ?? {});
  if (!entries.length) return <span style={{ color: theme.euiTextSubduedColor }}>—</span>;
  return (
    <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 4 }}>
      {entries.slice(0, max).map(([k, v]) => (
        <span key={k} style={{ fontFamily: MONO, fontSize: 11, padding: '1px 6px', borderRadius: 4, background: theme.euiColorLightestShade, border: `1px solid ${theme.euiBorderColor}`, maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={`${k}=${v}`}>
          {k}={v}
        </span>
      ))}
      {entries.length > max && <span style={{ fontSize: 11, color: theme.euiTextSubduedColor }}>+{entries.length - max} more</span>}
    </span>
  );
}

// A two-column table of facts.
export function Facts({ rows }: { rows: Array<[React.ReactNode, React.ReactNode] | false | undefined | null> }) {
  return (
    <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 13 }}>
      <tbody>
        {rows.filter(Boolean).map((r, i) => (
          <tr key={i} style={{ borderBottom: `1px solid ${theme.euiBorderColor}` }}>
            <td style={{ padding: '6px 12px 6px 0', color: theme.euiTextSubduedColor, whiteSpace: 'nowrap', verticalAlign: 'top', width: 180 }}>{(r as any)[0]}</td>
            <td style={{ padding: '6px 0', verticalAlign: 'top', wordBreak: 'break-word' }}>{(r as any)[1]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// A plain small table (inside details tabs).
export function MiniTable({ columns, rows, onRow, empty = 'None' }: { columns: string[]; rows: Array<{ key: string; cells: React.ReactNode[]; tone?: Tone }>; onRow?: (key: string) => void; empty?: string }) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 12.5 }}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c} style={{ textAlign: 'left', padding: '6px 8px', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.3, color: theme.euiTextSubduedColor, borderBottom: `1px solid ${theme.euiBorderColor}`, whiteSpace: 'nowrap' }}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} onClick={onRow ? () => onRow(r.key) : undefined} style={{ cursor: onRow ? 'pointer' : undefined, borderBottom: `1px solid ${theme.euiBorderColor}` }}>
              {r.cells.map((c, i) => (
                <td key={i} style={{ padding: '6px 8px', verticalAlign: 'top', borderLeft: i === 0 && r.tone && r.tone !== 'healthy' && r.tone !== 'neutral' ? `3px solid ${TONE_COLOR[r.tone]}` : undefined }}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Tabs inside a page (Flux, OCM, Settings): the same small size and type as the details flyout's,
// counts as a quiet number after the label.
export function PageTabs({ tabs, selected, onChange, testPrefix }: { tabs: Array<{ id: string; label: string; count?: React.ReactNode }>; selected: string; onChange: (id: string) => void; testPrefix?: string }) {
  return (
    <EuiTabs size="s" style={{ marginBottom: 16 }}>
      {tabs.map((t) => (
        <EuiTab key={t.id} isSelected={selected === t.id} onClick={() => onChange(t.id)} data-test-subj={testPrefix ? `${testPrefix}-${t.id}` : undefined}>
          {t.label}
          {t.count !== undefined && (
            <span style={{ marginLeft: 6, fontSize: 11.5, fontWeight: 500, padding: '0 6px', borderRadius: 8, background: theme.euiColorLightShade, color: theme.euiTextSubduedColor }}>{t.count}</span>
          )}
        </EuiTab>
      ))}
    </EuiTabs>
  );
}
