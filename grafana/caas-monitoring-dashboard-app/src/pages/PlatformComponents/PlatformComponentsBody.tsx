import React from 'react';
import { useTheme2 } from '@grafana/ui';
import { ShellLayout } from '../../components/ShellLayout';
import { Chip, SectionHead, SimBadge, SimFootnote, fonts } from '../../components/kubefleetStyle';
import { useAutoRefresh } from '../../utils/useAutoRefresh';

export interface RealComponentVersions {
  prometheusVersion: string;
  lokiVersion: string;
  grafanaVersion: string;
  ingressVersion: string;
}

export interface PlatformComponentsBodyProps {
  real: RealComponentVersions;
  loading: boolean;
  onRefresh: () => void;
}

// Simulated fleet rows for the version-drift table — this cluster only has
// one real cluster to show, so a "drift across the fleet" view needs at
// least a couple more rows to mean anything. Client-side constants only,
// never queried, and rendered with a SIMULATED badge next to each fake
// cluster name so the one real row (this cluster, using the versions
// actually queried above) is never confused with them.
const SIMULATED_CLUSTERS = [
  { name: 'prod-us-east-1', grafana: '11.4.0', loki: '3.2.0', prometheus: 'v2.53.0', ingress: '1.11.2' },
  { name: 'prod-eu-west-1', grafana: '12.3.1', loki: '3.6.11', prometheus: 'v3.14.0', ingress: '1.13.0' },
];

const SIMULATED_CERTS = [
  { name: 'grafana.local (ingress TLS)', issuer: 'Let’s Encrypt', expiresInDays: 62 },
  { name: 'internal-registry.local', issuer: 'Internal CA', expiresInDays: 11 },
  { name: 'webhook-server-cert', issuer: 'cert-manager self-signed', expiresInDays: 340 },
];

const SIMULATED_MESH = { control: 'istiod', version: '1.22.1', proxySyncLatencyMs: 4.2, healthy: true };
const SIMULATED_CNI = { plugin: 'Cilium', bpfMapPressurePct: 34, policyEnforcement: 'enabled' };
const SIMULATED_AUTOSCALER = { scaleOutsLast24h: 3, scaleInsLast24h: 2, pendingUnschedulable: 0 };
const SIMULATED_SPOT = { interruptionsLast7d: 1, spotNodePct: 40 };
const SIMULATED_BACKUP = { lastSnapshot: '2026-09-19T02:00:00Z', snapshotOk: true, lastRestoreTest: '2026-08-02' };

function InfoTile({ label, value, tone }: { label: string; value: React.ReactNode; tone?: 'warning' | 'critical' | 'healthy' }) {
  const theme = useTheme2();
  return (
    <div style={{ background: theme.colors.background.primary, padding: '14px 16px', minWidth: 0 }}>
      <div style={{ fontSize: 10.5, letterSpacing: '.08em', textTransform: 'uppercase', color: theme.colors.text.secondary, fontWeight: 500 }}>
        {label}
      </div>
      <div style={{ marginTop: 8 }}>
        {tone ? (
          <Chip tone={tone}>{value}</Chip>
        ) : (
          <span style={{ fontFamily: fonts.mono, fontSize: 15, color: theme.colors.text.primary }}>{value}</span>
        )}
      </div>
    </div>
  );
}

export function PlatformComponentsBody(props: PlatformComponentsBodyProps) {
  const theme = useTheme2();
  const { enabled: autoRefresh, setEnabled: setAutoRefresh } = useAutoRefresh(props.onRefresh);
  const shellProps = { autoRefreshEnabled: autoRefresh, onAutoRefreshChange: setAutoRefresh };

  if (props.loading) {
    return (
      <ShellLayout {...shellProps}>
        <div style={{ padding: '20px 28px', color: theme.colors.text.secondary, fontSize: 13 }}>Loading platform components…</div>
      </ShellLayout>
    );
  }

  const tileGridStyle: React.CSSProperties = {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
    gap: 1,
    background: theme.colors.border.weak,
    border: `1px solid ${theme.colors.border.weak}`,
    borderRadius: theme.shape.radius.default,
    overflow: 'hidden',
  };
  const cardStyle: React.CSSProperties = {
    background: theme.colors.background.primary,
    border: `1px solid ${theme.colors.border.weak}`,
    borderRadius: theme.shape.radius.default,
    padding: '16px 20px',
  };

  return (
    <ShellLayout {...shellProps}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18, padding: '20px 28px 40px' }}>
        {/* ── Version drift across the fleet ─────────────────────────── */}
        <div style={cardStyle}>
          <SectionHead title="Platform component versions" hint="one real cluster + simulated fleet rows for drift comparison" />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1.4fr 1fr 1fr 1fr 1fr',
                fontSize: 10.5,
                textTransform: 'uppercase',
                letterSpacing: '.06em',
                color: theme.colors.text.secondary,
                paddingBottom: 6,
                borderBottom: `1px solid ${theme.colors.border.weak}`,
              }}
            >
              <span>Cluster</span>
              <span>Grafana</span>
              <span>Loki</span>
              <span>Prometheus</span>
              <span>ingress-nginx</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr 1fr 1fr', alignItems: 'center', fontSize: 12.5 }}>
              <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary }}>docker-desktop (this cluster)</span>
              <span style={{ fontFamily: fonts.mono }}>{props.real.grafanaVersion}</span>
              <span style={{ fontFamily: fonts.mono }}>{props.real.lokiVersion}</span>
              <span style={{ fontFamily: fonts.mono }}>{props.real.prometheusVersion}</span>
              <span style={{ fontFamily: fonts.mono }}>{props.real.ingressVersion}</span>
            </div>
            {SIMULATED_CLUSTERS.map((c) => (
              <div key={c.name} style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr 1fr 1fr', alignItems: 'center', fontSize: 12.5 }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontFamily: fonts.mono, color: theme.colors.text.primary }}>
                  {c.name} <SimBadge />
                </span>
                <span style={{ fontFamily: fonts.mono, color: c.grafana !== props.real.grafanaVersion ? theme.colors.warning.text : undefined }}>
                  {c.grafana}
                </span>
                <span style={{ fontFamily: fonts.mono, color: c.loki !== props.real.lokiVersion ? theme.colors.warning.text : undefined }}>
                  {c.loki}
                </span>
                <span style={{ fontFamily: fonts.mono, color: c.prometheus !== props.real.prometheusVersion ? theme.colors.warning.text : undefined }}>
                  {c.prometheus}
                </span>
                <span style={{ fontFamily: fonts.mono, color: c.ingress !== props.real.ingressVersion ? theme.colors.warning.text : undefined }}>
                  {c.ingress}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* ── Certificate inventory ──────────────────────────────────── */}
        <div style={cardStyle}>
          <SectionHead title="Certificate inventory" right={<SimBadge />} hint="name, issuer, days to expiry" />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {SIMULATED_CERTS.map((c) => (
              <div key={c.name} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5 }}>
                <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary, flex: 1 }}>{c.name}</span>
                <span style={{ color: theme.colors.text.secondary }}>{c.issuer}</span>
                <Chip tone={c.expiresInDays < 14 ? 'critical' : c.expiresInDays < 30 ? 'warning' : 'healthy'}>
                  {c.expiresInDays}d left
                </Chip>
              </div>
            ))}
          </div>
        </div>

        {/* ── Service mesh / CNI / Autoscaler / Spot / Backup ────────── */}
        <div style={cardStyle}>
          <SectionHead title="Service mesh" right={<SimBadge />} />
          <div style={tileGridStyle}>
            <InfoTile label="Control plane" value={`${SIMULATED_MESH.control} ${SIMULATED_MESH.version}`} />
            <InfoTile label="Proxy sync latency" value={`${SIMULATED_MESH.proxySyncLatencyMs.toFixed(1)} ms`} />
            <InfoTile label="Status" value={SIMULATED_MESH.healthy ? 'Healthy' : 'Degraded'} tone={SIMULATED_MESH.healthy ? 'healthy' : 'critical'} />
          </div>
        </div>

        <div style={cardStyle}>
          <SectionHead title="CNI" right={<SimBadge />} />
          <div style={tileGridStyle}>
            <InfoTile label="Plugin" value={SIMULATED_CNI.plugin} />
            <InfoTile label="BPF map pressure" value={`${SIMULATED_CNI.bpfMapPressurePct}%`} />
            <InfoTile label="Policy enforcement" value={SIMULATED_CNI.policyEnforcement} tone="healthy" />
          </div>
        </div>

        <div style={cardStyle}>
          <SectionHead title="Cluster autoscaler & spot nodes" right={<SimBadge />} />
          <div style={tileGridStyle}>
            <InfoTile label="Scale-outs (24h)" value={SIMULATED_AUTOSCALER.scaleOutsLast24h} />
            <InfoTile label="Scale-ins (24h)" value={SIMULATED_AUTOSCALER.scaleInsLast24h} />
            <InfoTile
              label="Pending unschedulable"
              value={SIMULATED_AUTOSCALER.pendingUnschedulable}
              tone={SIMULATED_AUTOSCALER.pendingUnschedulable > 0 ? 'warning' : 'healthy'}
            />
            <InfoTile label="Spot interruptions (7d)" value={SIMULATED_SPOT.interruptionsLast7d} />
            <InfoTile label="Spot node share" value={`${SIMULATED_SPOT.spotNodePct}%`} />
          </div>
        </div>

        <div style={cardStyle}>
          <SectionHead title="Backup & disaster recovery" right={<SimBadge />} />
          <div style={tileGridStyle}>
            <InfoTile
              label="Last etcd snapshot"
              value={new Date(SIMULATED_BACKUP.lastSnapshot).toLocaleString()}
              tone={SIMULATED_BACKUP.snapshotOk ? 'healthy' : 'critical'}
            />
            <InfoTile label="Last restore test" value={SIMULATED_BACKUP.lastRestoreTest} tone="warning" />
          </div>
        </div>

        <SimFootnote />
      </div>
    </ShellLayout>
  );
}
