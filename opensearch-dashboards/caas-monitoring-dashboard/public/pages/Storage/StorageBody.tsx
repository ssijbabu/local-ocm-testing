import React from 'react';
import { useTheme2 } from '../../shim/theme';
import { ShellLayout } from '../../components/ShellLayout';
import { Chip, SectionHead, StatTile, formatBytes, fonts, gridColumns } from '../../components/kubefleetStyle';
import { useAutoRefresh } from '../../utils/useAutoRefresh';
import { useShowAll } from '../../utils/globalControls';

// One namespace in one cluster. LimitRanges aren't reported by any OpenTelemetry receiver, so
// only ResourceQuota coverage is shown.
export interface NamespaceQuotaRow {
  cluster: string;
  name: string;
  hasResourceQuota: boolean;
}

export interface StorageBodyProps {
  pvcBound: number;
  pvcPending: number;
  pvcLost: number;
  pvCapacityBytes: number;
  namespaces: NamespaceQuotaRow[];
  loading: boolean;
  onRefresh: () => void;
}

export function StorageBody(props: StorageBodyProps) {
  const theme = useTheme2();
  const { enabled: autoRefresh, setEnabled: setAutoRefresh } = useAutoRefresh(props.onRefresh);
  const shellProps = { autoRefreshEnabled: autoRefresh, onAutoRefreshChange: setAutoRefresh };
  // The global Show all: off lists only the namespaces without a ResourceQuota.
  const [showAll] = useShowAll();

  if (props.loading) {
    return (
      <ShellLayout {...shellProps}>
        <div style={{ padding: '20px 28px', color: theme.colors.text.secondary, fontSize: 13 }}>Loading storage…</div>
      </ShellLayout>
    );
  }

  const withoutQuota = props.namespaces.filter((n) => !n.hasResourceQuota).length;
  const columns = gridColumns('0.8fr 1.4fr 140px');

  return (
    <ShellLayout {...shellProps}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18, padding: '20px 28px 40px' }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: 1,
            background: theme.colors.border.weak,
            border: `1px solid ${theme.colors.border.weak}`,
            borderRadius: theme.shape.radius.default,
            overflow: 'hidden',
          }}
        >
          <StatTile label="PVCs bound" value={props.pvcBound} hint="across fleet" />
          <StatTile label="PVCs pending" value={<span style={{ color: props.pvcPending > 0 ? theme.colors.warning.text : undefined }}>{props.pvcPending}</span>} />
          <StatTile label="PVCs lost" value={<span style={{ color: props.pvcLost > 0 ? theme.colors.error.text : undefined }}>{props.pvcLost}</span>} />
          <StatTile label="Total PV capacity" value={formatBytes(props.pvCapacityBytes)} />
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
            title="ResourceQuota coverage"
            hint={`${withoutQuota} of ${props.namespaces.length} namespaces have no ResourceQuota · LimitRanges are not collected`}
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: columns,
                fontSize: 10.5,
                textTransform: 'uppercase',
                letterSpacing: '.06em',
                color: theme.colors.text.secondary,
                paddingBottom: 6,
                borderBottom: `1px solid ${theme.colors.border.weak}`,
              }}
            >
              <span>Cluster</span>
              <span>Namespace</span>
              <span>ResourceQuota</span>
            </div>
            {props.namespaces.filter((ns) => showAll || !ns.hasResourceQuota).map((ns) => (
              <div key={`${ns.cluster}/${ns.name}`} style={{ display: 'grid', gridTemplateColumns: columns, alignItems: 'center', fontSize: 12.5 }}>
                <span style={{ color: theme.colors.text.secondary }}>{ns.cluster}</span>
                <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary }}>{ns.name}</span>
                <span>
                  <Chip tone={ns.hasResourceQuota ? 'healthy' : 'warning'}>{ns.hasResourceQuota ? 'Yes' : 'No'}</Chip>
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </ShellLayout>
  );
}
