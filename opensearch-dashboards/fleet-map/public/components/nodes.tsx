// The boxes on the map: an object, a group's frame, and a collapsed group's summary.
import React, { memo } from 'react';
import { Handle, NodeProps, Position } from '@xyflow/react';
import { EuiIcon } from '@elastic/eui';
import { MapNode, styleOf } from '../../common';
import { HEADER, NODE_H, NODE_W, SUMMARY_H, SUMMARY_W } from '../lib/layout';
import { C, MONO, TONE } from '../lib/theme';

const hidden: React.CSSProperties = { opacity: 0, width: 1, height: 1, minWidth: 0, minHeight: 0, border: 'none', pointerEvents: 'none' };

export interface ObjectData extends Record<string, unknown> {
  n: MapNode;
  dim: boolean;
  focus: boolean;
  showCluster: boolean;
}

export const ObjectNode = memo(({ data, selected }: NodeProps & { data: ObjectData }) => {
  const { n, dim, focus, showCluster } = data;
  const def = styleOf(n.resource);
  const color = def.color;
  return (
    <div
      data-test-subj={`mapNode-${n.kind}`}
      title={`${n.kind} ${n.namespace ? `${n.namespace}/` : ''}${n.name}${n.status ? ` — ${n.status}` : ''}`}
      style={{
        width: NODE_W,
        height: NODE_H,
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        paddingRight: 10,
        background: n.virtual ? C.virtual : C.card,
        border: `1px ${n.missing ? 'dashed' : 'solid'} ${selected || focus ? C.primary : n.missing && n.tone === 'critical' ? TONE.critical : C.border}`,
        boxShadow: selected ? `0 0 0 2px ${C.primary}55` : '0 1px 2px rgba(0,0,0,0.06)',
        borderRadius: 8,
        overflow: 'hidden',
        opacity: dim ? 0.28 : 1,
        transition: 'opacity 120ms',
        cursor: 'pointer',
      }}
    >
      <Handle type="target" position={Position.Left} style={hidden} isConnectable={false} />
      <div style={{ alignSelf: 'stretch', width: 4, background: n.missing ? 'transparent' : TONE[n.tone], flex: 'none' }} />
      <div
        style={{
          width: 30,
          height: 30,
          flex: 'none',
          borderRadius: n.virtual ? 15 : 7,
          background: n.missing ? 'transparent' : color,
          border: n.missing ? `1px dashed ${color}` : undefined,
          color: n.missing ? color : '#fff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 11.5,
          fontWeight: 700,
          letterSpacing: 0.2,
        }}
      >
        {def.short}
      </div>
      <div style={{ minWidth: 0, flex: 1, lineHeight: 1.25 }}>
        <div style={{ fontSize: 10.5, color: C.subdued, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {n.kind}
          {showCluster ? ` · ${n.cluster}` : ''}
        </div>
        <div style={{ fontFamily: MONO, fontSize: 12.5, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{n.name}</div>
        <div style={{ fontSize: 11, color: n.tone === 'critical' || n.tone === 'warning' ? TONE[n.tone] : C.subdued, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {n.status || ' '}
        </div>
      </div>
      <Handle type="source" position={Position.Right} style={hidden} isConnectable={false} />
    </div>
  );
});

export interface GroupData extends Record<string, unknown> {
  label: string;
  cluster?: string;
  count: number;
  problems: number;
  w: number;
  h: number;
  onToggle: () => void;
}

function ProblemPill({ n }: { n: number }) {
  if (!n) return null;
  return (
    <span style={{ fontSize: 11, fontWeight: 600, color: '#fff', background: TONE.critical, borderRadius: 9, padding: '1px 7px' }} title={`${n} need attention`}>
      {n}
    </span>
  );
}

function ClusterChip({ name }: { name?: string }) {
  if (!name) return null;
  return <span style={{ fontSize: 10.5, color: C.subdued, border: `1px solid ${C.border}`, borderRadius: 4, padding: '0 5px', whiteSpace: 'nowrap' }}>{name}</span>;
}

export const GroupNode = memo(({ data }: NodeProps & { data: GroupData }) => (
  <div
    data-test-subj="mapGroup"
    style={{ width: data.w, height: data.h, boxSizing: 'border-box', background: C.group, border: `1px solid ${C.groupBorder}`, borderRadius: 12 }}
  >
    <div
      style={{ height: HEADER, display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px 0 12px', borderBottom: `1px solid ${C.groupBorder}`, cursor: 'grab' }}
    >
      <button
        type="button"
        className="nodrag"
        onClick={data.onToggle}
        aria-label="Collapse group"
        data-test-subj="mapGroupToggle"
        style={{ border: 'none', background: 'none', padding: 2, cursor: 'pointer', color: C.subdued, display: 'flex' }}
      >
        <EuiIcon type="arrowDown" size="s" />
      </button>
      <span style={{ fontWeight: 600, fontSize: 13, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{data.label}</span>
      <ClusterChip name={data.cluster} />
      <span style={{ fontSize: 12, color: C.subdued }}>{data.count}</span>
      <span style={{ flex: 1 }} />
      <ProblemPill n={data.problems} />
    </div>
  </div>
));

export interface SummaryData extends Record<string, unknown> {
  label: string;
  cluster?: string;
  count: number;
  problems: number;
  kinds: Array<[string, number]>;
  dim: boolean;
  onToggle: () => void;
}

export const SummaryNode = memo(({ data }: NodeProps & { data: SummaryData }) => (
  <div
    data-test-subj="mapSummary"
    onClick={data.onToggle}
    title="Expand"
    style={{
      width: SUMMARY_W,
      height: SUMMARY_H,
      boxSizing: 'border-box',
      background: C.card,
      border: `1px solid ${data.problems ? TONE.critical : C.groupBorder}`,
      borderRadius: 12,
      padding: '10px 12px',
      cursor: 'pointer',
      opacity: data.dim ? 0.35 : 1,
      boxShadow: `4px 4px 0 -1px ${C.card}, 4px 4px 0 0 ${C.groupBorder}`,
    }}
  >
    <Handle type="target" position={Position.Left} style={hidden} isConnectable={false} />
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <EuiIcon type="arrowRight" size="s" color="subdued" />
      <span style={{ fontWeight: 600, fontSize: 13, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{data.label}</span>
      <ClusterChip name={data.cluster} />
      <span style={{ flex: 1 }} />
      <ProblemPill n={data.problems} />
    </div>
    <div style={{ fontSize: 12, color: C.subdued, marginTop: 6 }}>{data.count} objects</div>
    <div style={{ fontSize: 11.5, color: C.text, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
      {data.kinds
        .slice(0, 4)
        .map(([k, n]) => `${n} ${k}`)
        .join(' · ')}
      {data.kinds.length > 4 ? ' · …' : ''}
    </div>
    <Handle type="source" position={Position.Right} style={hidden} isConnectable={false} />
  </div>
));

export const NODE_TYPES = { object: ObjectNode, frame: GroupNode, summary: SummaryNode };
