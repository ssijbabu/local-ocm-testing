export const PLUGIN_ID = 'caasMonitoringDashboard';
export const PLUGIN_NAME = 'CaaS Monitoring';

// Server routes, one per page (server/routes.ts); each returns that page's body props.
export const API_BASE = '/api/caas_monitoring';

export enum ROUTES {
  Overview = 'overview',
  Clusters = 'clusters',
  Nodes = 'nodes',
  Workloads = 'workloads',
  Flux = 'flux',
  OpenTelemetry = 'opentelemetry',
  Policies = 'policies',
  ControlPlane = 'control-plane',
  Storage = 'storage',
  PlatformComponents = 'platform-components',
  Alerts = 'alerts',
  Events = 'events',
}

export const PAGES: Array<{ route: ROUTES; title: string; subTitle: string }> = [
  { route: ROUTES.Overview, title: 'Fleet', subTitle: 'Top-down health of every cluster in the fleet, at a glance.' },
  { route: ROUTES.Clusters, title: 'Clusters', subTitle: 'Every cluster, filterable by environment, group and deployment.' },
  { route: ROUTES.Nodes, title: 'Nodes', subTitle: 'Node health, capacity and DaemonSet coverage across the fleet.' },
  { route: ROUTES.Workloads, title: 'Workloads', subTitle: 'Pods across the fleet: phase, usage against requests, restarts.' },
  { route: ROUTES.Flux, title: 'Flux', subTitle: 'Flux sources and Helm releases on every cluster, with their reconcile status.' },
  { route: ROUTES.OpenTelemetry, title: 'OpenTelemetry', subTitle: 'The telemetry pipeline on every cluster: collectors, the hub gateway, and whether data is arriving.' },
  { route: ROUTES.Policies, title: 'Policies', subTitle: 'Policies on every cluster — Kyverno on the hub, OPA Gatekeeper on the members: their status, reports, violations and exceptions.' },
  { route: ROUTES.ControlPlane, title: 'Control Plane', subTitle: 'API server traffic, errors and internal queues per cluster.' },
  { route: ROUTES.Storage, title: 'Storage & Quotas', subTitle: 'PersistentVolumeClaims and namespace quota coverage.' },
  { route: ROUTES.PlatformComponents, title: 'Platform Components', subTitle: 'Versions of the platform components on each cluster.' },
  { route: ROUTES.Alerts, title: 'Alerts', subTitle: 'Active OpenSearch alerts, grouped by rule.' },
  { route: ROUTES.Events, title: 'Events', subTitle: 'Kubernetes events from every cluster.' },
];
