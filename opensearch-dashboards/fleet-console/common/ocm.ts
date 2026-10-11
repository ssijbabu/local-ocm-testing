// OCM settings (Settings → OCM): which Open Cluster Management components the OCM page shows, and
// which KPIs in what order. Hub components run on the hub, klusterlet components on managed clusters.
import { ControllerDef, KpiDef, PageSettings, defaultSettings, validateSettings } from './settings';

const HUB = 'Hub (cluster manager)';
const AGENT = 'Managed clusters (klusterlet)';

export const OCM_CONTROLLERS: ControllerDef[] = [
  { id: 'cluster-manager', label: 'cluster-manager', group: HUB, description: 'Operator: installs and configures the hub components', standard: true },
  { id: 'cluster-manager-registration-controller', label: 'cluster-manager-registration-controller', group: HUB, description: 'Registers managed clusters, approves CSRs, keeps leases', standard: true },
  { id: 'cluster-manager-registration-webhook', label: 'cluster-manager-registration-webhook', group: HUB, description: 'Validates ManagedCluster and cluster set changes', standard: true },
  { id: 'cluster-manager-work-webhook', label: 'cluster-manager-work-webhook', group: HUB, description: 'Validates ManifestWorks', standard: true },
  { id: 'cluster-manager-work-controller', label: 'cluster-manager-work-controller', group: HUB, description: 'Fans ManifestWorkReplicaSets out to ManifestWorks', standard: true },
  { id: 'cluster-manager-placement-controller', label: 'cluster-manager-placement-controller', group: HUB, description: 'Schedules Placements into PlacementDecisions', standard: true },
  { id: 'cluster-manager-addon-manager-controller', label: 'cluster-manager-addon-manager-controller', group: HUB, description: 'Installs add-ons on managed clusters', standard: true },
  { id: 'cluster-manager-addon-webhook', label: 'cluster-manager-addon-webhook', group: HUB, description: 'Validates add-on resources', standard: false },
  { id: 'cluster-manager-grpc-server', label: 'cluster-manager-grpc-server', group: HUB, description: 'gRPC registration / work driver for agents', standard: false },
  { id: 'cluster-proxy-addon-manager', label: 'cluster-proxy-addon-manager', group: HUB, description: 'Cluster proxy add-on: tunnels from the hub to managed clusters (optional add-on)', standard: false },
  { id: 'managed-serviceaccount-addon-manager', label: 'managed-serviceaccount-addon-manager', group: HUB, description: 'Managed service account add-on (optional add-on)', standard: false },
  { id: 'governance-policy-propagator', label: 'governance-policy-propagator', group: HUB, description: 'Policy framework: propagates OCM Policies to clusters (optional add-on)', standard: false },
  { id: 'klusterlet', label: 'klusterlet', group: AGENT, description: 'Operator: installs and configures the agents', standard: true },
  { id: 'klusterlet-registration-agent', label: 'klusterlet-registration-agent', group: AGENT, description: 'Registers the cluster with the hub, renews its lease', standard: true },
  { id: 'klusterlet-work-agent', label: 'klusterlet-work-agent', group: AGENT, description: 'Applies ManifestWorks and reports their status', standard: true },
  { id: 'klusterlet-agent', label: 'klusterlet-agent', group: AGENT, description: 'Registration and work in one agent (singleton mode)', standard: false },
  { id: 'cluster-proxy-proxy-agent', label: 'cluster-proxy-proxy-agent', group: AGENT, description: 'Cluster proxy agent (optional add-on)', standard: false },
  { id: 'managed-serviceaccount-addon-agent', label: 'managed-serviceaccount-addon-agent', group: AGENT, description: 'Managed service account agent (optional add-on)', standard: false },
  { id: 'governance-policy-framework', label: 'governance-policy-framework', group: AGENT, description: 'Policy framework agent (optional add-on)', standard: false },
  { id: 'config-policy-controller', label: 'config-policy-controller', group: AGENT, description: 'Configuration policy controller (optional add-on)', standard: false },
];

export const OCM_KPIS: KpiDef[] = [
  { id: 'available', label: 'Managed clusters', group: 'Clusters', description: 'Managed clusters available / total', default: true },
  { id: 'addons', label: 'Add-ons', group: 'Clusters', description: 'Managed cluster add-ons available / total', default: true },
  { id: 'placements', label: 'Placements', group: 'Placement', description: 'Placements satisfied / total', default: true },
  { id: 'works', label: 'ManifestWorks', group: 'Work', description: 'ManifestWorks applied and available / total', default: true },
  { id: 'replicaSets', label: 'Work replica sets', group: 'Work', description: 'ManifestWorkReplicaSets', default: true },
  { id: 'controllers', label: 'Controllers', group: 'Controllers', description: 'Enabled OCM components ready, where they run', default: true },
  { id: 'joined', label: 'Joined', group: 'Clusters', description: 'Managed clusters joined / total', default: false },
  { id: 'accepted', label: 'Accepted', group: 'Clusters', description: 'Managed clusters the hub accepts / total', default: false },
  { id: 'clusterSets', label: 'Cluster sets', group: 'Clusters', description: 'ManagedClusterSets', default: false },
  { id: 'kubeVersions', label: 'Kubernetes versions', group: 'Clusters', description: 'Distinct Kubernetes versions of managed clusters (more than one = skew)', default: false },
  { id: 'decisions', label: 'Decisions', group: 'Placement', description: 'Clusters selected by placements, summed', default: false },
  { id: 'unsatisfied', label: 'Unsatisfied placements', group: 'Placement', description: 'Placements that select fewer clusters than they want', default: false },
  { id: 'manifests', label: 'Manifests', group: 'Work', description: 'Manifests across all ManifestWorks, available / total', default: false },
  { id: 'worksFailing', label: 'Works failing', group: 'Work', description: 'ManifestWorks not applied, not available, or degraded', default: false },
  { id: 'restarts', label: 'Controller restarts', group: 'Controllers', description: 'Restarts of the enabled components, summed', default: false },
  { id: 'versions', label: 'OCM versions', group: 'Controllers', description: 'Distinct component versions in the fleet (more than one = skew)', default: false },
];

export type OcmSettings = PageSettings;
export const DEFAULT_OCM_SETTINGS: OcmSettings = defaultSettings(OCM_CONTROLLERS, OCM_KPIS);
export const validateOcmSettings = (s: OcmSettings) => validateSettings(s, OCM_CONTROLLERS, OCM_KPIS);

// Where OCM's pods run.
export const OCM_NAMESPACES = ['open-cluster-management', 'open-cluster-management-hub', 'open-cluster-management-agent', 'open-cluster-management-agent-addon', 'open-cluster-management-addon'];
