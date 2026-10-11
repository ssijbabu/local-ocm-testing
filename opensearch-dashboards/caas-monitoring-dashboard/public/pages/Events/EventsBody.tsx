import React, { useMemo, useState } from 'react';
import { useTheme2 } from '../../shim/theme';
import { Combobox } from '../../shim/Combobox';
import { ShellLayout } from '../../components/ShellLayout';
import { Chip, SectionHead, fonts, gridColumns } from '../../components/kubefleetStyle';
import { useAutoRefresh } from '../../utils/useAutoRefresh';
import { useShowAll } from '../../utils/globalControls';

// One Kubernetes event (events.k8s.io), as the cluster collectors' k8sobjects receiver recorded it.
export interface EventItem {
  time: string;
  cluster: string;
  type: string;
  reason: string;
  kind: string;
  namespace: string;
  name: string;
  note: string;
  count?: number;
}

export interface EventsBodyProps {
  minutes: number;
  events: EventItem[];
  loading: boolean;
  onRefresh: () => void;
  onMinutesChange: (minutes: number) => void;
}

const RANGES = [
  { label: 'Last 15 minutes', value: 15 },
  { label: 'Last 1 hour', value: 60 },
  { label: 'Last 3 hours', value: 180 },
  { label: 'Last 24 hours', value: 1440 },
  { label: 'Last 7 days', value: 10080 },
];

const COLUMNS = gridColumns('150px 110px 80px 1fr 1.3fr 2.4fr');

export function EventsBody(props: EventsBodyProps) {
  const theme = useTheme2();
  const { enabled: autoRefresh, setEnabled: setAutoRefresh } = useAutoRefresh(props.onRefresh);
  const shellProps = { autoRefreshEnabled: autoRefresh, onAutoRefreshChange: setAutoRefresh };
  const [cluster, setCluster] = useState<string | null>(null);
  const [type, setType] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  // The global Show all: off lists only Warning events (Normal ones are not problems).
  const [showAll] = useShowAll();

  const clusterOptions = useMemo(() => Array.from(new Set(props.events.map((e) => e.cluster))).sort().map((c) => ({ label: c, value: c })), [props.events]);
  const typeOptions = useMemo(() => Array.from(new Set(props.events.map((e) => e.type))).sort().map((t) => ({ label: t, value: t })), [props.events]);
  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return props.events.filter(
      (e) =>
        (!cluster || e.cluster === cluster) &&
        (!type || e.type === type) &&
        (showAll || e.type === 'Warning') &&
        (!q || `${e.reason} ${e.kind} ${e.namespace}/${e.name} ${e.note}`.toLowerCase().includes(q))
    );
  }, [props.events, cluster, type, search, showAll]);
  const warnings = filtered.filter((e) => e.type === 'Warning').length;

  if (props.loading) {
    return (
      <ShellLayout {...shellProps}>
        <div style={{ padding: '20px 28px', color: theme.colors.text.secondary, fontSize: 13 }}>Loading events…</div>
      </ShellLayout>
    );
  }

  const inputStyle: React.CSSProperties = {
    background: theme.colors.background.primary,
    border: `1px solid ${theme.colors.border.medium}`,
    borderRadius: theme.shape.radius.sm,
    padding: '5px 9px',
    fontSize: 12.5,
    fontFamily: 'inherit',
    color: theme.colors.text.primary,
    height: 30,
    boxSizing: 'border-box',
    minWidth: 220,
  };

  return (
    <ShellLayout {...shellProps}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '20px 28px 40px' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>Filter by</span>
          <input placeholder="Search reason, object, message…" value={search} onChange={(e) => setSearch(e.target.value)} style={inputStyle} />
          <Combobox placeholder="Cluster" options={clusterOptions} value={cluster} onChange={(opt) => setCluster(opt?.value ?? null)} isClearable width={18} />
          <Combobox placeholder="Type" options={typeOptions} value={type} onChange={(opt) => setType(opt?.value ?? null)} isClearable width={14} />
          <span style={{ fontSize: 11.5, color: theme.colors.text.secondary, marginLeft: 8 }}>Time range</span>
          <Combobox options={RANGES} value={props.minutes} onChange={(opt) => props.onMinutesChange(opt.value)} width={18} />
        </div>

        <div
          style={{
            background: theme.colors.background.primary,
            border: `1px solid ${theme.colors.border.weak}`,
            borderRadius: theme.shape.radius.default,
            padding: '16px 20px',
          }}
        >
          <SectionHead
            title="Cluster events"
            hint={`${filtered.length} events · ${warnings} warnings${props.events.length >= 1000 ? ' · newest 1000 in range' : ''}`}
          />
          <div style={{ overflowX: 'auto' }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: COLUMNS,
                gap: 10,
                minWidth: 1000,
                fontSize: 10.5,
                textTransform: 'uppercase',
                letterSpacing: '.06em',
                color: theme.colors.text.secondary,
                paddingBottom: 6,
                borderBottom: `1px solid ${theme.colors.border.weak}`,
              }}
            >
              <span>Time</span>
              <span>Cluster</span>
              <span>Type</span>
              <span>Reason</span>
              <span>Object</span>
              <span>Message</span>
            </div>
            {filtered.length === 0 ? (
              <div style={{ padding: '16px 0', fontSize: 12.5, color: theme.colors.text.secondary }}>No events match the current filters.</div>
            ) : (
              filtered.map((e, i) => (
                <div
                  key={i}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: COLUMNS,
                    gap: 10,
                    minWidth: 1000,
                    padding: '7px 0',
                    alignItems: 'baseline',
                    fontSize: 12,
                    borderBottom: `1px solid ${theme.colors.border.weak}`,
                  }}
                >
                  <span style={{ fontFamily: fonts.mono, fontSize: 11, color: theme.colors.text.secondary }}>
                    {new Date(e.time).toLocaleString([], { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </span>
                  <span style={{ color: theme.colors.text.secondary }}>{e.cluster}</span>
                  <span>
                    <Chip tone={e.type === 'Warning' ? 'warning' : 'neutral'}>{e.type}</Chip>
                  </span>
                  <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary }}>
                    {e.reason}
                    {e.count && e.count > 1 ? <span style={{ color: theme.colors.text.secondary }}> ×{e.count}</span> : null}
                  </span>
                  <span
                    title={`${e.kind} ${e.namespace ? `${e.namespace}/` : ''}${e.name}`}
                    style={{ fontFamily: fonts.mono, color: theme.colors.text.primary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    <span style={{ color: theme.colors.text.secondary }}>{e.kind} </span>
                    {e.namespace ? `${e.namespace}/` : ''}
                    {e.name}
                  </span>
                  <span style={{ color: theme.colors.text.primary, wordBreak: 'break-word' }}>{e.note}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </ShellLayout>
  );
}
