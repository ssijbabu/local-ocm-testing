// A table in the style of the Pods/Flux tables (sticky header, one grid per row with identical
// columns, click to open), driven by a column list — for pages with several tables.
import React from 'react';
import { useTheme2 } from '../shim/theme';
import { Severity, fonts, gridColumns } from './kubefleetStyle';
import { useFitHeight } from '../utils/useFitHeight';

export interface Column<T> {
  title: string;
  // A grid track, e.g. '1.2fr' or '90px'.
  width: string;
  render: (row: T) => React.ReactNode;
  // Plain text cell: truncated with an ellipsis, full value on hover.
  text?: (row: T) => string;
  mono?: boolean;
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  tone,
  onSelect,
  minWidth = 1200,
  empty = 'Nothing matches the current filters.',
}: {
  columns: Array<Column<T>>;
  rows: T[];
  rowKey: (row: T) => string;
  tone?: (row: T) => Severity;
  onSelect?: (row: T) => void;
  minWidth?: number;
  empty?: string;
}) {
  const theme = useTheme2();
  const fit = useFitHeight();
  const template = gridColumns(`${tone ? '20px ' : ''}${columns.map((c) => c.width).join(' ')}`);
  const dot = (s: Severity) => (s === 'critical' ? theme.colors.error.main : s === 'warning' ? theme.colors.warning.main : theme.colors.success.main);
  return (
    <div ref={fit.ref} style={{ maxHeight: fit.maxHeight, overflowY: 'auto', overflowX: 'auto' }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: template,
          gap: 10,
          minWidth,
          fontSize: 10.5,
          textTransform: 'uppercase',
          letterSpacing: '.06em',
          color: theme.colors.text.secondary,
          paddingBottom: 6,
          borderBottom: `1px solid ${theme.colors.border.weak}`,
          position: 'sticky',
          top: 0,
          zIndex: 1,
          background: theme.colors.background.primary,
        }}
      >
        {tone && <span />}
        {columns.map((c) => (
          <span key={c.title}>{c.title}</span>
        ))}
      </div>
      {rows.length === 0 ? (
        <div style={{ padding: '16px 0', fontSize: 12.5, color: theme.colors.text.secondary }}>{empty}</div>
      ) : (
        rows.map((row) => (
          <div
            key={rowKey(row)}
            onClick={onSelect ? () => onSelect(row) : undefined}
            style={{
              display: 'grid',
              gridTemplateColumns: template,
              gap: 10,
              minWidth,
              padding: '8px 0',
              alignItems: 'center',
              fontSize: 12,
              cursor: onSelect ? 'pointer' : 'default',
              borderBottom: `1px solid ${theme.colors.border.weak}`,
            }}
          >
            {tone && <span style={{ width: 8, height: 8, borderRadius: '50%', background: dot(tone(row)) }} />}
            {columns.map((c) =>
              c.text ? (
                <span
                  key={c.title}
                  title={c.text(row)}
                  style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    fontFamily: c.mono ? fonts.mono : undefined,
                    color: c.mono ? theme.colors.text.primary : theme.colors.text.secondary,
                  }}
                >
                  {c.render(row)}
                </span>
              ) : (
                <span key={c.title} style={{ minWidth: 0 }}>
                  {c.render(row)}
                </span>
              )
            )}
          </div>
        ))
      )}
    </div>
  );
}
