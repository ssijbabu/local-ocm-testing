import React from 'react';
import { useTheme2 } from '@grafana/ui';
import { ShellLayout } from '../../components/ShellLayout';
import { Chip, SectionHead, formatBytes, fonts } from '../../components/kubefleetStyle';
import { useAutoRefresh } from '../../utils/useAutoRefresh';

export interface NamespaceQuotaRow {
  name: string;
  hasResourceQuota: boolean;
  hasLimitRange: boolean;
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

function StatTile({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  const theme = useTheme2();
  return (
    <div style={{ background: theme.colors.background.primary, padding: '18px 20px', minWidth: 0 }}>
      <div style={{ fontSize: 10.5, letterSpacing: '.08em', textTransform: 'uppercase', color: theme.colors.text.secondary, fontWeight: 500 }}>
        {label}
      </div>
      <div style={{ fontFamily: fonts.mono, fontSize: 28, color: theme.colors.text.primary, marginTop: 12 }}>{value}</div>
      {hint && <div style={{ fontSize: 11.5, color: theme.colors.text.secondary, marginTop: 6 }}>{hint}</div>}
    </div>
  );
}

export function StorageBody(props: StorageBodyProps) {
  const theme = useTheme2();
  const { enabled: autoRefresh, setEnabled: setAutoRefresh } = useAutoRefresh(props.onRefresh);
  const shellProps = { autoRefreshEnabled: autoRefresh, onAutoRefreshChange: setAutoRefresh };

  if (props.loading) {
    return (
      <ShellLayout {...shellProps}>
        <div style={{ padding: '20px 28px', color: theme.colors.text.secondary, fontSize: 13 }}>Loading storage…</div>
      </ShellLayout>
    );
  }

  const withoutQuota = props.namespaces.filter((n) => !n.hasResourceQuota).length;
  const withoutLimitRange = props.namespaces.filter((n) => !n.hasLimitRange).length;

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
          <StatTile label="PVCs bound" value={props.pvcBound} />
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
            title="ResourceQuota & LimitRange coverage"
            hint={`${withoutQuota} of ${props.namespaces.length} namespaces have no ResourceQuota · ${withoutLimitRange} have no LimitRange`}
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 140px 140px',
                fontSize: 10.5,
                textTransform: 'uppercase',
                letterSpacing: '.06em',
                color: theme.colors.text.secondary,
                paddingBottom: 6,
                borderBottom: `1px solid ${theme.colors.border.weak}`,
              }}
            >
              <span>Namespace</span>
              <span>ResourceQuota</span>
              <span>LimitRange</span>
            </div>
            {props.namespaces.map((ns) => (
              <div key={ns.name} style={{ display: 'grid', gridTemplateColumns: '1fr 140px 140px', alignItems: 'center', fontSize: 12.5 }}>
                <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary }}>{ns.name}</span>
                <Chip tone={ns.hasResourceQuota ? 'healthy' : 'warning'}>{ns.hasResourceQuota ? 'Yes' : 'No'}</Chip>
                <Chip tone={ns.hasLimitRange ? 'healthy' : 'warning'}>{ns.hasLimitRange ? 'Yes' : 'No'}</Chip>
              </div>
            ))}
          </div>
        </div>
      </div>
    </ShellLayout>
  );
}
