// Helm releases settings (Settings → Helm releases): which controllers the Helm releases page shows,
// and which KPIs in what order. Releases here are Flux HelmReleases.
import { ControllerDef, KpiDef, PageSettings, defaultSettings, validateSettings } from './settings';

export const HELM_CONTROLLERS: ControllerDef[] = [
  { id: 'helm-controller', label: 'helm-controller', group: 'Flux', description: 'Installs, upgrades and rolls back HelmReleases', standard: true },
  { id: 'source-controller', label: 'source-controller', group: 'Flux', description: 'Fetches the charts (HelmRepository, OCIRepository, HelmChart)', standard: true },
];

export const HELM_KPIS: KpiDef[] = [
  { id: 'releases', label: 'Releases', group: 'Overview', description: 'Distinct releases (namespace/name), across clusters', default: true },
  { id: 'installs', label: 'Installs', group: 'Overview', description: 'Release installs ready / total (one per cluster)', default: true },
  { id: 'failed', label: 'Failed', group: 'Overview', description: 'Installs whose last install / upgrade failed (Ready=False or Stalled)', default: true },
  { id: 'suspended', label: 'Suspended', group: 'Overview', description: 'Installs with spec.suspend: true', default: true },
  { id: 'drift', label: 'Version drift', group: 'Overview', description: 'Releases whose chart version differs between clusters', default: true },
  { id: 'clusters', label: 'Clusters', group: 'Overview', description: 'Clusters with at least one release', default: true },
  { id: 'stalled', label: 'Stalled', group: 'Status', description: 'Installs Flux has given up retrying (Stalled=True)', default: false },
  { id: 'inProgress', label: 'In progress', group: 'Status', description: 'Installs whose Ready condition is Unknown (installing / upgrading)', default: false },
  { id: 'pendingVersion', label: 'Pending version', group: 'Status', description: 'Installs that want a chart version other than the one deployed', default: false },
  { id: 'deployed24h', label: 'Deployed (24 h)', group: 'Activity', description: 'Installs deployed or upgraded in the last 24 hours', default: false },
  { id: 'oldestDeploy', label: 'Oldest deploy', group: 'Activity', description: 'How long ago the least recently deployed install was deployed', default: false },
  { id: 'maxRevision', label: 'Most revisions', group: 'Activity', description: 'The highest Helm revision of any install (many = frequent upgrades)', default: false },
  { id: 'charts', label: 'Charts', group: 'Charts', description: 'Distinct charts in use', default: false },
  { id: 'chartVersions', label: 'Chart versions', group: 'Charts', description: 'Distinct chart@version in use', default: false },
  { id: 'controllers', label: 'Controllers', group: 'Controllers', description: 'Enabled controllers ready, across clusters', default: false },
  { id: 'restarts', label: 'Controller restarts', group: 'Controllers', description: 'Restarts of the enabled controllers, summed', default: false },
  { id: 'versions', label: 'Controller versions', group: 'Controllers', description: 'Distinct controller versions in the fleet (more than one = skew)', default: false },
];

export type HelmSettings = PageSettings;
export const DEFAULT_HELM_SETTINGS: HelmSettings = defaultSettings(HELM_CONTROLLERS, HELM_KPIS);
export const validateHelmSettings = (s: HelmSettings) => validateSettings(s, HELM_CONTROLLERS, HELM_KPIS);
