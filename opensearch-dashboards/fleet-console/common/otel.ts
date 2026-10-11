// OpenTelemetry settings (Settings → OpenTelemetry): which collector deployments the OpenTelemetry page
// shows, and which KPIs in what order. Everything is listed, optional components included.
import { ControllerDef, KpiDef, PageSettings, defaultSettings, validateSettings } from './settings';

export const OTEL_CONTROLLERS: ControllerDef[] = [
  { id: 'otel-agent', label: 'otel-agent', group: 'Collectors', description: 'Agent (DaemonSet, one per node): kubeletstats, container logs', standard: true },
  { id: 'otel-cluster', label: 'otel-cluster', group: 'Collectors', description: 'Cluster collector (one per cluster): k8sobjects, k8s_cluster, events, control-plane scrapes', standard: true },
  { id: 'otel-gateway', label: 'otel-gateway', group: 'Gateway', description: 'Gateway on the hub: receives from every cluster, writes to OpenSearch', standard: true },
  { id: 'opentelemetry-operator', label: 'opentelemetry-operator', group: 'Operator', description: 'OpenTelemetry Operator: manages collectors and auto-instrumentation (optional)', standard: false },
  { id: 'otel-targetallocator', label: 'otel-targetallocator', group: 'Operator', description: 'Target allocator: shares Prometheus scrape targets between collectors (optional)', standard: false },
  { id: 'otel-collector', label: 'otel-collector', group: 'Collectors', description: 'A collector deployed under the default name (optional)', standard: false },
];

export const OTEL_KPIS: KpiDef[] = [
  { id: 'collectors', label: 'Collectors', group: 'Overview', description: 'Enabled collector pods ready, across clusters', default: true },
  { id: 'reporting', label: 'Clusters reporting', group: 'Overview', description: 'Clusters whose objects, metrics and logs are all fresh (under 5 minutes old)', default: true },
  { id: 'recordsIn', label: 'Records in', group: 'Overview', description: 'Records accepted by every receiver, per second (logs + metric points + spans)', default: true },
  { id: 'gatewayOut', label: 'Written to OpenSearch', group: 'Gateway', description: 'Records the gateway exported, per second', default: true },
  { id: 'dropped', label: 'Dropped', group: 'Overview', description: 'Records refused or failed by receivers, or that exporters failed to send, last 5 min', default: true },
  { id: 'queue', label: 'Fullest queue', group: 'Overview', description: 'The fullest exporter queue, % of its capacity', default: true },
  { id: 'recordsOut', label: 'Records out', group: 'Overview', description: 'Records sent by every exporter, per second', default: false },
  { id: 'refused', label: 'Refused', group: 'Overview', description: 'Records receivers refused (memory limiter, back-pressure), last 5 min', default: false },
  { id: 'sendFailed', label: 'Export failures', group: 'Overview', description: 'Records exporters failed to send, last 5 min', default: false },
  { id: 'objectsPerSec', label: 'Kubernetes objects', group: 'Signals', description: 'k8sobjects records stored per second', default: false },
  { id: 'eventsPerSec', label: 'Events', group: 'Signals', description: 'Kubernetes events stored per second', default: false },
  { id: 'logsPerSec', label: 'Container logs', group: 'Signals', description: 'Container log lines stored per second', default: false },
  { id: 'metricsPerSec', label: 'Metric points', group: 'Signals', description: 'Metric data points stored per second', default: false },
  { id: 'stale', label: 'Stale signals', group: 'Signals', description: 'Cluster × signal pairs with no data for 5 minutes', default: false },
  { id: 'gatewayIn', label: 'Gateway in', group: 'Gateway', description: 'Records the gateway received, per second', default: false },
  { id: 'gatewayQueue', label: 'Gateway queue', group: 'Gateway', description: "The gateway exporters' queue, % of capacity", default: false },
  { id: 'cpu', label: 'Collector CPU', group: 'Resources', description: 'CPU used by every collector, cores', default: false },
  { id: 'memory', label: 'Collector memory', group: 'Resources', description: 'Memory (RSS) of every collector, summed', default: false },
  { id: 'restarts', label: 'Restarts', group: 'Resources', description: 'Restarts of the enabled collector pods, summed', default: false },
  { id: 'recentRestarts', label: 'Restarted (1 h)', group: 'Resources', description: 'Collectors whose uptime is under an hour', default: false },
  { id: 'versions', label: 'Collector versions', group: 'Resources', description: 'Distinct collector versions in the fleet (more than one = skew)', default: false },
];

export type OtelSettings = PageSettings;
export const DEFAULT_OTEL_SETTINGS: OtelSettings = defaultSettings(OTEL_CONTROLLERS, OTEL_KPIS);
export const validateOtelSettings = (s: OtelSettings) => validateSettings(s, OTEL_CONTROLLERS, OTEL_KPIS);

export const OTEL_NAMESPACES = ['observability', 'opentelemetry-operator-system'];
