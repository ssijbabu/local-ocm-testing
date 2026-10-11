import pluginJson from './plugin.json';

export const PLUGIN_BASE_URL = `/a/${pluginJson.id}`;

export enum ROUTES {
  Overview = 'overview',
  Clusters = 'clusters',
  Nodes = 'nodes',
  Workloads = 'workloads',
  ControlPlane = 'control-plane',
  Storage = 'storage',
  PlatformComponents = 'platform-components',
  Alerts = 'alerts',
  Events = 'events',
}

// Matches the fixed `uid:` set on these datasources in
// K8s/grafana/values.yaml, so they resolve reliably regardless of the
// auto-generated uid Grafana would otherwise assign.
export const PROMETHEUS_DATASOURCE_REF = {
  uid: 'prometheus',
  type: 'prometheus',
};

export const LOKI_DATASOURCE_REF = {
  uid: 'loki',
  type: 'loki',
};
