// The multi-cluster table: virtualized rows, sortable and hideable columns, a cluster colour bar per
// row, row marks, keyboard selection (j/k, ↑/↓, ⏎), ⌥-click to copy a cell.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EuiButtonEmpty, EuiCheckbox, EuiPopover, EuiSwitch } from '@elastic/eui';
import type { Column, Row, Tone } from '../../common';
import { copy } from '../lib/api';
import { MONO, TONE_COLOR, clusterColor, theme } from '../lib/format';
import { usePersistent, useFleet } from '../lib/state';

export interface GridProps {
  id: string;
  columns: Column[];
  rows: Row[];
  height: number;
  onOpen?: (row: Row) => void;
  selectedKey?: string;
  marks?: Set<string>;
  onMarks?: (marks: Set<string>) => void;
  // Extra per-row content after the last column (e.g. a link).
  renderExtra?: (row: Row) => React.ReactNode;
  // Cells rendered differently (by column id).
  renderCell?: (row: Row, column: Column) => React.ReactNode | undefined;
  defaultSort?: { id: string; desc: boolean };
}

const MONO_COLS = new Set(['name', 'namespace', 'node', 'ip', 'clusterip', 'images', 'image', 'keys', 'object', 'volume', 'claim', 'owner', 'ref', 'chart', 'url']);

function compare(a: any, b: any) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true });
}

export function ColumnsButton({ id, columns, hidden, setHidden }: { id: string; columns: Column[]; hidden: string[]; setHidden: (h: string[]) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <EuiPopover
      isOpen={open}
      closePopover={() => setOpen(false)}
      button={
        <EuiButtonEmpty size="xs" iconType="tableDensityNormal" onClick={() => setOpen(!open)}>
          Columns{hidden.length ? ` (${hidden.length} hidden)` : ''}
        </EuiButtonEmpty>
      }
    >
      {/* One switch per line. Hide all keeps the name column, so rows still have something to read. */}
      <div style={{ width: 240 }} data-test-subj={`${id}-columns`}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingBottom: 8, marginBottom: 8, borderBottom: `1px solid ${theme.euiBorderColor}` }}>
          <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.4, textTransform: 'uppercase', color: theme.euiTextSubduedColor, flex: 1 }}>Columns</span>
          <a style={{ fontSize: 12, cursor: hidden.length ? 'pointer' : 'default', opacity: hidden.length ? 1 : 0.4 }} onClick={() => setHidden([])}>
            Show all
          </a>
          <a style={{ fontSize: 12, cursor: 'pointer' }} onClick={() => setHidden(columns.filter((c) => c.id !== 'name').map((c) => c.id))}>
            Hide all
          </a>
        </div>
        <div style={{ maxHeight: 360, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {columns.map((c) => (
            <div key={c.id} style={{ display: 'block' }}>
              <EuiSwitch
                compressed
                label={c.label}
                checked={!hidden.includes(c.id)}
                onChange={(e) => setHidden(e.target.checked ? hidden.filter((h) => h !== c.id) : [...hidden, c.id])}
                id={`${id}-col-${c.id}`}
              />
            </div>
          ))}
        </div>
        {hidden.length > 0 && (
          <div style={{ fontSize: 11.5, color: theme.euiTextSubduedColor, paddingTop: 8, marginTop: 8, borderTop: `1px solid ${theme.euiBorderColor}` }}>
            {hidden.length} hidden · remembered for this kind in this browser
          </div>
        )}
      </div>
    </EuiPopover>
  );
}

export function useHiddenColumns(id: string) {
  return usePersistent<string[]>(`hidden.${id}`, []);
}

export function ResourceGrid({ id, columns, rows, height, onOpen, selectedKey, marks, onMarks, renderExtra, renderCell, defaultSort }: GridProps) {
  const { prefs } = useFleet();
  const rowH = prefs.density === 'comfortable' ? 36 : 28;
  const [hidden] = useHiddenColumns(id);
  const [sort, setSort] = usePersistent<{ id: string; desc: boolean } | undefined>(`sort.${id}`, defaultSort);
  const [scroll, setScroll] = useState(0);
  const [cursor, setCursor] = useState<number>(-1);
  const ref = useRef<HTMLDivElement>(null);
  const visibleCols = columns.filter((c) => !hidden.includes(c.id));
  const markable = !!onMarks;

  const sorted = useMemo(() => {
    if (!sort || !columns.some((c) => c.id === sort.id)) return rows;
    const out = rows.slice();
    out.sort((a, b) => {
      const ca = a.cells[sort.id];
      const cb = b.cells[sort.id];
      const r = compare(ca?.sort ?? ca?.text, cb?.sort ?? cb?.text);
      return sort.desc ? -r : r;
    });
    return out;
  }, [rows, sort, columns]);

  // Keep the cursor on the open row.
  useEffect(() => {
    if (selectedKey) {
      const i = sorted.findIndex((r) => r.key === selectedKey);
      if (i >= 0) setCursor(i);
    }
  }, [selectedKey, sorted]);

  const scrollTo = (i: number) => {
    const el = ref.current;
    if (!el) return;
    const top = i * rowH;
    const bodyH = height - rowH;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + rowH > el.scrollTop + bodyH) el.scrollTop = top + rowH - bodyH;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const move = (d: number) => {
      e.preventDefault();
      const n = Math.max(0, Math.min(sorted.length - 1, (cursor < 0 ? -1 : cursor) + d));
      setCursor(n);
      scrollTo(n);
    };
    if (e.key === 'j' || e.key === 'ArrowDown') move(1);
    else if (e.key === 'k' || e.key === 'ArrowUp') move(-1);
    else if (e.key === 'PageDown') move(Math.floor(height / rowH) - 1);
    else if (e.key === 'PageUp') move(-(Math.floor(height / rowH) - 1));
    else if (e.key === 'g') move(-sorted.length);
    else if (e.key === 'G') move(sorted.length);
    else if (e.key === 'Enter' && cursor >= 0 && sorted[cursor]) {
      e.preventDefault();
      onOpen?.(sorted[cursor]);
    } else if (e.key === ' ' && markable && cursor >= 0 && sorted[cursor]) {
      e.preventDefault();
      const next = new Set(marks);
      const k = sorted[cursor].key;
      if (next.has(k)) next.delete(k);
      else next.add(k);
      onMarks!(next);
      move(1);
    } else if (e.key === 'a' && markable) {
      e.preventDefault();
      onMarks!(marks && marks.size === sorted.length ? new Set() : new Set(sorted.map((r) => r.key)));
    } else if (e.key === 'c' && cursor >= 0 && sorted[cursor]) {
      const names = marks?.size ? sorted.filter((r) => marks.has(r.key)).map((r) => r.ref.name) : [sorted[cursor].ref.name];
      copy(names.join('\n'), names.length > 1 ? `Copied ${names.length} names` : 'Copied');
    }
  };

  const bodyH = Math.max(rowH, height - rowH);
  const first = Math.max(0, Math.floor(scroll / rowH) - 10);
  const last = Math.min(sorted.length, Math.ceil((scroll + bodyH) / rowH) + 10);
  const markW = markable ? 30 : 0;
  const widths = visibleCols.map((c) => c.width ?? 120);
  const total = markW + widths.reduce((s, w) => s + w, 0) + (renderExtra ? 90 : 0);
  const template = `${markable ? `${markW}px ` : ''}${widths.map((w, i) => (i === widths.length - 1 ? `minmax(${w}px, 1fr)` : `${w}px`)).join(' ')}${renderExtra ? ' 90px' : ''}`;

  const headerCell: React.CSSProperties = {
    padding: '0 8px',
    fontSize: 11,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    fontWeight: 700,
    color: theme.euiTextSubduedColor,
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    cursor: 'pointer',
    userSelect: 'none',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
  };

  return (
    <div
      ref={ref}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onScroll={(e) => setScroll((e.target as HTMLDivElement).scrollTop)}
      data-test-subj={`fleetGrid-${id}`}
      style={{ height, overflow: 'auto', border: `1px solid ${theme.euiBorderColor}`, borderRadius: 6, background: theme.euiColorEmptyShade, outline: 'none', position: 'relative' }}
    >
      <div style={{ minWidth: total }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: template,
            height: rowH,
            position: 'sticky',
            top: 0,
            zIndex: 1,
            background: theme.euiColorLightestShade,
            borderBottom: `1px solid ${theme.euiBorderColor}`,
          }}
        >
          {markable && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <EuiCheckbox
                id={`${id}-markall`}
                checked={!!marks && marks.size > 0 && marks.size === sorted.length}
                indeterminate={!!marks && marks.size > 0 && marks.size < sorted.length}
                onChange={() => onMarks!(marks && marks.size ? new Set() : new Set(sorted.map((r) => r.key)))}
              />
            </div>
          )}
          {visibleCols.map((c) => (
            <div
              key={c.id}
              style={{ ...headerCell, justifyContent: c.numeric ? 'flex-end' : undefined }}
              onClick={() => setSort(sort?.id === c.id ? (sort.desc ? undefined : { id: c.id, desc: true }) : { id: c.id, desc: false })}
              title={`Sort by ${c.label}`}
            >
              {c.label}
              {sort?.id === c.id && <span>{sort.desc ? '↓' : '↑'}</span>}
            </div>
          ))}
          {renderExtra && <div />}
        </div>
        <div style={{ height: sorted.length * rowH, position: 'relative' }}>
          {sorted.slice(first, last).map((r, j) => {
            const i = first + j;
            const selected = r.key === selectedKey;
            const isCursor = i === cursor;
            const marked = marks?.has(r.key);
            return (
              <div
                key={r.key}
                onClick={(e) => {
                  setCursor(i);
                  if (e.altKey) return;
                  if (e.shiftKey && markable) {
                    const next = new Set(marks);
                    if (next.has(r.key)) next.delete(r.key);
                    else next.add(r.key);
                    onMarks!(next);
                    return;
                  }
                  onOpen?.(r);
                }}
                style={{
                  position: 'absolute',
                  top: i * rowH,
                  left: 0,
                  right: 0,
                  height: rowH,
                  display: 'grid',
                  gridTemplateColumns: template,
                  alignItems: 'center',
                  borderBottom: `1px solid ${theme.euiBorderColor}`,
                  background: selected ? theme.euiFocusBackgroundColor ?? theme.euiColorLightShade : marked ? theme.euiColorLightestShade : undefined,
                  boxShadow: isCursor ? `inset 2px 0 0 ${theme.euiColorPrimary}` : undefined,
                  cursor: onOpen ? 'pointer' : undefined,
                  fontSize: 12.5,
                }}
              >
                {markable && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={(e) => e.stopPropagation()}>
                    <EuiCheckbox
                      id={`${id}-m-${r.key}`}
                      checked={!!marked}
                      onChange={() => {
                        const next = new Set(marks);
                        if (next.has(r.key)) next.delete(r.key);
                        else next.add(r.key);
                        onMarks!(next);
                      }}
                    />
                  </div>
                )}
                {visibleCols.map((c, ci) => {
                  const cell = r.cells[c.id];
                  const custom = renderCell?.(r, c);
                  const text = cell?.text ?? '—';
                  return (
                    <div
                      key={c.id}
                      title={text}
                      onClick={(e) => {
                        if (e.altKey) {
                          e.stopPropagation();
                          copy(text);
                        }
                      }}
                      style={{
                        padding: '0 8px',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        textAlign: c.numeric ? 'right' : undefined,
                        fontFamily: MONO_COLS.has(c.id) ? MONO : undefined,
                        fontSize: MONO_COLS.has(c.id) ? 12 : undefined,
                        color: toneColor(cell?.tone),
                        fontWeight: cell?.tone === 'critical' || cell?.tone === 'warning' ? 600 : undefined,
                        display: ci === 0 ? 'flex' : undefined,
                        alignItems: ci === 0 ? 'center' : undefined,
                        gap: ci === 0 ? 6 : undefined,
                      }}
                    >
                      {ci === 0 && <RowMarker tone={r.tone} cluster={r.ref.cluster} />}
                      {custom ?? text}
                    </div>
                  );
                })}
                {renderExtra && <div style={{ padding: '0 8px', textAlign: 'right' }}>{renderExtra(r)}</div>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function toneColor(t?: Tone) {
  return t === 'critical' ? theme.euiColorDangerText : t === 'warning' ? theme.euiColorWarningText : t === 'healthy' ? theme.euiColorSuccessText : undefined;
}

// The row's cluster colour bar and its tone dot.
function RowMarker({ tone, cluster }: { tone: Tone; cluster: string }) {
  return (
    <>
      <span style={{ width: 3, height: 16, borderRadius: 2, background: clusterColor(cluster), flexShrink: 0 }} />
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: TONE_COLOR[tone], flexShrink: 0 }} />
    </>
  );
}
