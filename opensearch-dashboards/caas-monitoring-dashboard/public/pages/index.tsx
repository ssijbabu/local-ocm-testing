// One component per page: fetch the page's props from its server route and render the page body —
// the part each Grafana scene (SceneQueryRunner + DataConsumer) played in the Grafana version.
import React, { useState } from 'react';
import { useTheme2 } from '../shim/theme';
import { useApi } from '../utils/useApi';
import { FleetBody } from './Overview/FleetBody';
import { ClustersBody } from './Clusters/ClustersBody';
import { NodesBody } from './Nodes/NodesBody';
import { WorkloadsBody } from './Workloads/WorkloadsBody';
import { ControlPlaneBody } from './ControlPlane/ControlPlaneBody';
import { StorageBody } from './Storage/StorageBody';
import { PlatformComponentsBody } from './PlatformComponents/PlatformComponentsBody';
import { AlertsBody } from './Alerts/AlertsBody';
import { EventsBody } from './Events/EventsBody';
import { FluxBody } from './Flux/FluxBody';
import { PoliciesBody } from './Policies/PoliciesBody';
import { OpenTelemetryBody } from './OpenTelemetry/OpenTelemetryBody';

function ErrorBanner({ error }: { error?: string }) {
  const theme = useTheme2();
  if (!error) {
    return null;
  }
  return (
    <div
      style={{
        margin: '12px 28px 0',
        padding: '10px 14px',
        borderRadius: theme.shape.radius.default,
        background: theme.colors.error.transparent,
        color: theme.colors.error.text,
        fontSize: 12.5,
      }}
    >
      Could not load data from OpenSearch: {error}
    </div>
  );
}

function usePage<T>(route: string, empty: T, query?: Record<string, string>) {
  const { data, error, loading, refresh } = useApi<T>(route, query);
  return { props: { ...empty, ...data, loading, onRefresh: refresh }, error };
}

export function OverviewPage() {
  const { props, error } = usePage('overview', {
    clusters: [],
    alerts: [],
    fleetNodesReady: 0,
    fleetNodesTotal: 0,
    fleetPodsRunning: 0,
    fleetPodsTotal: 0,
    criticalAlerts: 0,
    warningAlerts: 0,
  });
  return (
    <>
      <ErrorBanner error={error} />
      <FleetBody {...props} />
    </>
  );
}

export function ClustersPage() {
  const { props, error } = usePage('clusters', { clusters: [], alerts: [], nodes: [], pods: [] });
  return (
    <>
      <ErrorBanner error={error} />
      <ClustersBody {...props} />
    </>
  );
}

export function NodesPage() {
  const { props, error } = usePage('nodes', { nodes: [], daemonsetColumns: [], daemonsetCoverage: {}, pods: [], alerts: [] });
  return (
    <>
      <ErrorBanner error={error} />
      <NodesBody {...props} />
    </>
  );
}

export function WorkloadsPage() {
  const { props, error } = usePage('workloads', { pods: [], alerts: [] });
  return (
    <>
      <ErrorBanner error={error} />
      <WorkloadsBody {...props} />
    </>
  );
}

export function FluxPage() {
  const { props, error } = usePage('flux', { types: [], clusters: [], controllers: [], objects: [] });
  return (
    <>
      <ErrorBanner error={error} />
      <FluxBody {...props} />
    </>
  );
}

export function OpenTelemetryPage() {
  const { props, error } = usePage('otel', { clusters: [], collectors: [], agents: [], releases: [], freshness: [], windowMinutes: 15 });
  return (
    <>
      <ErrorBanner error={error} />
      <OpenTelemetryBody {...props} />
    </>
  );
}

export function PoliciesPage() {
  const { props, error } = usePage('policies', { clusters: [], controllers: [], policies: [], reports: [], violations: [], exceptions: [] });
  return (
    <>
      <ErrorBanner error={error} />
      <PoliciesBody {...props} />
    </>
  );
}

export function ControlPlanePage() {
  const [minutes, setMinutes] = useState(180);
  const { props, error } = usePage('control-plane', { minutes, requests: [], workqueue: [] }, { minutes: String(minutes) });
  return (
    <>
      <ErrorBanner error={error} />
      <ControlPlaneBody {...props} minutes={minutes} onMinutesChange={setMinutes} />
    </>
  );
}

export function StoragePage() {
  const { props, error } = usePage('storage', { pvcBound: 0, pvcPending: 0, pvcLost: 0, pvCapacityBytes: 0, namespaces: [] });
  return (
    <>
      <ErrorBanner error={error} />
      <StorageBody {...props} />
    </>
  );
}

export function PlatformComponentsPage() {
  const { props, error } = usePage('platform-components', { hubCluster: '', components: [], clusters: [] });
  return (
    <>
      <ErrorBanner error={error} />
      <PlatformComponentsBody {...props} />
    </>
  );
}

export function AlertsPage() {
  const { props, error } = usePage('alerts', { firing: [] });
  return (
    <>
      <ErrorBanner error={error} />
      <AlertsBody {...props} />
    </>
  );
}

export function EventsPage() {
  const [minutes, setMinutes] = useState(180);
  const { props, error } = usePage('events', { minutes, events: [] }, { minutes: String(minutes) });
  return (
    <>
      <ErrorBanner error={error} />
      <EventsBody {...props} minutes={minutes} onMinutesChange={setMinutes} />
    </>
  );
}
