// Flux settings (Settings → Flux): which controllers the Flux page shows, and which KPIs, in what
// order. Saved once for everyone. The lists cover all of Flux, including controllers and kinds this
// fleet doesn't run — they show as "not installed" / "not collected" until they are.

import { ControllerDef, KpiDef, PageSettings, defaultSettings, validateSettings } from './settings';

export type FluxController = ControllerDef;

export const FLUX_CONTROLLERS: FluxController[] = [
  { id: 'source-controller', label: 'source-controller', description: 'Fetches Git, Helm, OCI and bucket sources and serves them as artifacts', standard: true },
  { id: 'kustomize-controller', label: 'kustomize-controller', description: 'Applies Kustomizations (manifests and Kustomize overlays) from sources', standard: true },
  { id: 'helm-controller', label: 'helm-controller', description: 'Installs and upgrades HelmReleases', standard: true },
  { id: 'notification-controller', label: 'notification-controller', description: 'Sends alerts to providers (Slack, Teams, …) and receives webhooks', standard: true },
  { id: 'image-reflector-controller', label: 'image-reflector-controller', description: 'Scans container registries for new image tags (ImageRepository, ImagePolicy)', standard: false },
  { id: 'image-automation-controller', label: 'image-automation-controller', description: 'Commits image updates back to Git (ImageUpdateAutomation)', standard: false },
  { id: 'source-watcher', label: 'source-watcher', description: 'Composes artifacts from other sources (ArtifactGenerator, Flux 2.7+)', standard: false },
];

export type FluxKpi = KpiDef;

export const FLUX_KPIS: KpiDef[] = [
  { id: 'controllers', label: 'Controllers', group: 'Overview', description: 'Enabled controllers ready, across clusters', default: true },
  { id: 'helmreleases', label: 'Helm releases', group: 'Releases and Kustomizations', description: 'HelmReleases ready / total', default: true, kinds: ['HelmRelease'] },
  { id: 'kustomizations', label: 'Kustomizations', group: 'Releases and Kustomizations', description: 'Kustomizations ready / total', default: true, kinds: ['Kustomization'] },
  { id: 'sources', label: 'Sources', group: 'Sources', description: 'All sources ready / total (Git, Helm, OCI, buckets, charts)', default: true, kinds: ['GitRepository', 'HelmRepository', 'OCIRepository', 'Bucket', 'HelmChart'] },
  { id: 'failing', label: 'Failing', group: 'Overview', description: 'Objects whose Ready condition is False, or Stalled', default: true },
  { id: 'suspended', label: 'Suspended', group: 'Overview', description: 'Objects with spec.suspend: true', default: true },
  { id: 'stalled', label: 'Stalled', group: 'Overview', description: 'Objects Flux has given up retrying (Stalled=True)', default: false },
  { id: 'reconciling', label: 'Reconciling', group: 'Overview', description: 'Objects whose Ready condition is Unknown (in progress)', default: false },
  { id: 'clusters', label: 'Clusters with Flux', group: 'Overview', description: 'Clusters where any Flux controller runs', default: false },
  { id: 'gitrepositories', label: 'Git repositories', group: 'Sources', description: 'GitRepositories ready / total', default: false, kinds: ['GitRepository'] },
  { id: 'helmrepositories', label: 'Helm repositories', group: 'Sources', description: 'HelmRepositories ready / total', default: false, kinds: ['HelmRepository'] },
  { id: 'ocirepositories', label: 'OCI repositories', group: 'Sources', description: 'OCIRepositories ready / total', default: false, kinds: ['OCIRepository'] },
  { id: 'buckets', label: 'Buckets', group: 'Sources', description: 'Buckets (S3, GCS, Azure Blob) ready / total', default: false, kinds: ['Bucket'] },
  { id: 'helmcharts', label: 'Helm charts', group: 'Sources', description: 'HelmCharts ready / total', default: false, kinds: ['HelmChart'] },
  { id: 'drift', label: 'Version drift', group: 'Releases and Kustomizations', description: 'HelmReleases whose chart version differs between clusters', default: false, kinds: ['HelmRelease'] },
  { id: 'imagerepositories', label: 'Image repositories', group: 'Images', description: 'ImageRepositories ready / total', default: false, kinds: ['ImageRepository'] },
  { id: 'imagepolicies', label: 'Image policies', group: 'Images', description: 'ImagePolicies ready / total', default: false, kinds: ['ImagePolicy'] },
  { id: 'imageupdateautomations', label: 'Image automations', group: 'Images', description: 'ImageUpdateAutomations ready / total', default: false, kinds: ['ImageUpdateAutomation'] },
  { id: 'alerts', label: 'Alerts', group: 'Notifications', description: 'Alerts ready / total', default: false, kinds: ['Alert'] },
  { id: 'providers', label: 'Providers', group: 'Notifications', description: 'Notification providers ready / total', default: false, kinds: ['Provider'] },
  { id: 'receivers', label: 'Receivers', group: 'Notifications', description: 'Webhook receivers ready / total', default: false, kinds: ['Receiver'] },
  { id: 'restarts', label: 'Controller restarts', group: 'Controllers', description: 'Restarts of the enabled controllers, summed', default: false },
  { id: 'versions', label: 'Flux versions', group: 'Controllers', description: 'Distinct controller versions in the fleet (more than one = skew)', default: false },
];

export type FluxSettings = PageSettings;

export const DEFAULT_FLUX_SETTINGS: FluxSettings = defaultSettings(FLUX_CONTROLLERS, FLUX_KPIS);

export const validateFluxSettings = (s: FluxSettings) => validateSettings(s, FLUX_CONTROLLERS, FLUX_KPIS);

// The Flux kinds the page reads (collected when the cluster collector pulls them).
export const FLUX_RESOURCES = [
  'helmreleases',
  'kustomizations',
  'gitrepositories',
  'helmrepositories',
  'ocirepositories',
  'buckets',
  'helmcharts',
  'imagerepositories',
  'imagepolicies',
  'imageupdateautomations',
  'alerts',
  'providers',
  'receivers',
];
