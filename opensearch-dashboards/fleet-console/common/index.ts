// Shared by the server and the browser: the plugin's ids, its API, and the catalog of resource kinds
// the OpenTelemetry cluster collectors pull (flux/opentelemetry/cluster/values.yaml, k8sobjects).
//
// Fleet Console is read-only: everything it shows comes from OpenSearch, where the collectors write
// each object every minute or two, their metrics, the Kubernetes events and the containers' logs.

export const PLUGIN_ID = 'fleetConsole';
export const PLUGIN_NAME = 'Fleet Console';
export const API_BASE = '/api/fleet_console';

export type Category = 'Workloads' | 'Network' | 'Config' | 'Storage' | 'Cluster' | 'OCM' | 'Flux' | 'Policies' | 'Other';

export const CATEGORIES: Category[] = ['Workloads', 'Network', 'Config', 'Storage', 'Cluster', 'OCM', 'Flux', 'Policies', 'Other'];

export interface KindInfo {
  // The plural resource name, as the collector reports it (attributes.k8s.resource.name).
  resource: string;
  group: string;
  kind: string;
  label: string;
  category: Category;
  namespaced: boolean;
  // How often the collector pulls it, in seconds: "current" means the newest pull of each cluster.
  interval: number;
  // k9s-style short names for the command line (`:po`, `:deploy`).
  aliases?: string[];
}

const k = (
  resource: string,
  group: string,
  kind: string,
  category: Category,
  namespaced: boolean,
  interval: number,
  aliases: string[] = [],
  label?: string
): KindInfo => ({ resource, group, kind, label: label ?? `${kind}s`.replace(/ys$/, 'ies').replace(/ss$/, 'sses'), category, namespaced, interval, aliases });

// The kinds the collectors pull, in sidebar order. Kinds found in OpenSearch but not listed here
// (a Gatekeeper constraint's kind, a CRD) are added at run time under their API group.
export const KINDS: KindInfo[] = [
  k('pods', '', 'Pod', 'Workloads', true, 60, ['po', 'pod']),
  k('deployments', 'apps', 'Deployment', 'Workloads', true, 60, ['deploy', 'dp']),
  k('statefulsets', 'apps', 'StatefulSet', 'Workloads', true, 60, ['sts']),
  k('daemonsets', 'apps', 'DaemonSet', 'Workloads', true, 60, ['ds']),
  k('replicasets', 'apps', 'ReplicaSet', 'Workloads', true, 120, ['rs']),
  k('jobs', 'batch', 'Job', 'Workloads', true, 60, ['job']),
  k('cronjobs', 'batch', 'CronJob', 'Workloads', true, 60, ['cj']),
  k('horizontalpodautoscalers', 'autoscaling', 'HorizontalPodAutoscaler', 'Workloads', true, 60, ['hpa'], 'HPAs'),
  k('poddisruptionbudgets', 'policy', 'PodDisruptionBudget', 'Workloads', true, 120, ['pdb'], 'PodDisruptionBudgets'),
  k('services', '', 'Service', 'Network', true, 120, ['svc']),
  k('endpointslices', 'discovery.k8s.io', 'EndpointSlice', 'Network', true, 60, ['eps'], 'EndpointSlices'),
  k('ingresses', 'networking.k8s.io', 'Ingress', 'Network', true, 120, ['ing'], 'Ingresses'),
  k('networkpolicies', 'networking.k8s.io', 'NetworkPolicy', 'Network', true, 120, ['netpol'], 'NetworkPolicies'),
  k('configmaps', '', 'ConfigMap', 'Config', true, 120, ['cm']),
  k('serviceaccounts', '', 'ServiceAccount', 'Config', true, 120, ['sa']),
  k('resourcequotas', '', 'ResourceQuota', 'Config', true, 120, ['quota']),
  k('persistentvolumeclaims', '', 'PersistentVolumeClaim', 'Storage', true, 120, ['pvc'], 'PersistentVolumeClaims'),
  k('persistentvolumes', '', 'PersistentVolume', 'Storage', false, 120, ['pv'], 'PersistentVolumes'),
  k('storageclasses', 'storage.k8s.io', 'StorageClass', 'Storage', false, 120, ['sc'], 'StorageClasses'),
  k('nodes', '', 'Node', 'Cluster', false, 60, ['no', 'node']),
  k('namespaces', '', 'Namespace', 'Cluster', false, 120, ['ns']),
  k('events', 'events.k8s.io', 'Event', 'Cluster', true, 0, ['ev']),
  k('managedclusters', 'cluster.open-cluster-management.io', 'ManagedCluster', 'OCM', false, 60, ['mcl']),
  k('managedclustersets', 'cluster.open-cluster-management.io', 'ManagedClusterSet', 'OCM', false, 120, ['mclset']),
  k('managedclustersetbindings', 'cluster.open-cluster-management.io', 'ManagedClusterSetBinding', 'OCM', true, 120),
  k('placements', 'cluster.open-cluster-management.io', 'Placement', 'OCM', true, 60, ['plc']),
  k('placementdecisions', 'cluster.open-cluster-management.io', 'PlacementDecision', 'OCM', true, 60),
  k('manifestworks', 'work.open-cluster-management.io', 'ManifestWork', 'OCM', true, 60, ['mw']),
  k('manifestworkreplicasets', 'work.open-cluster-management.io', 'ManifestWorkReplicaSet', 'OCM', true, 60, ['mwrs']),
  k('managedclusteraddons', 'addon.open-cluster-management.io', 'ManagedClusterAddOn', 'OCM', true, 120),
  k('clustermanagementaddons', 'addon.open-cluster-management.io', 'ClusterManagementAddOn', 'OCM', false, 120),
  k('helmreleases', 'helm.toolkit.fluxcd.io', 'HelmRelease', 'Flux', true, 60, ['hr']),
  k('helmrepositories', 'source.toolkit.fluxcd.io', 'HelmRepository', 'Flux', true, 60, [], 'HelmRepositories'),
  k('helmcharts', 'source.toolkit.fluxcd.io', 'HelmChart', 'Flux', true, 60),
  k('gitrepositories', 'source.toolkit.fluxcd.io', 'GitRepository', 'Flux', true, 60, [], 'GitRepositories'),
  k('ocirepositories', 'source.toolkit.fluxcd.io', 'OCIRepository', 'Flux', true, 60, [], 'OCIRepositories'),
  k('kustomizations', 'kustomize.toolkit.fluxcd.io', 'Kustomization', 'Flux', true, 60, ['ks']),
  k('buckets', 'source.toolkit.fluxcd.io', 'Bucket', 'Flux', true, 60),
  k('imagerepositories', 'image.toolkit.fluxcd.io', 'ImageRepository', 'Flux', true, 60, [], 'ImageRepositories'),
  k('imagepolicies', 'image.toolkit.fluxcd.io', 'ImagePolicy', 'Flux', true, 60, [], 'ImagePolicies'),
  k('imageupdateautomations', 'image.toolkit.fluxcd.io', 'ImageUpdateAutomation', 'Flux', true, 60),
  k('alerts', 'notification.toolkit.fluxcd.io', 'Alert', 'Flux', true, 60),
  k('providers', 'notification.toolkit.fluxcd.io', 'Provider', 'Flux', true, 60),
  k('receivers', 'notification.toolkit.fluxcd.io', 'Receiver', 'Flux', true, 60),
  k('validatingpolicies', 'policies.kyverno.io', 'ValidatingPolicy', 'Policies', false, 60, [], 'ValidatingPolicies'),
  k('mutatingpolicies', 'policies.kyverno.io', 'MutatingPolicy', 'Policies', false, 60, [], 'MutatingPolicies'),
  k('namespacedvalidatingpolicies', 'policies.kyverno.io', 'NamespacedValidatingPolicy', 'Policies', true, 60, [], 'NamespacedValidatingPolicies'),
  k('namespacedmutatingpolicies', 'policies.kyverno.io', 'NamespacedMutatingPolicy', 'Policies', true, 60, [], 'NamespacedMutatingPolicies'),
  k('policyreports', 'wgpolicyk8s.io', 'PolicyReport', 'Policies', true, 60, ['polr']),
  k('clusterpolicyreports', 'wgpolicyk8s.io', 'ClusterPolicyReport', 'Policies', false, 60),
  k('policyexceptions', 'policies.kyverno.io', 'PolicyException', 'Policies', true, 60),
  k('constrainttemplates', 'templates.gatekeeper.sh', 'ConstraintTemplate', 'Policies', false, 60),
  k('assign', 'mutations.gatekeeper.sh', 'Assign', 'Policies', false, 60, [], 'Assign mutators'),
  k('assignmetadata', 'mutations.gatekeeper.sh', 'AssignMetadata', 'Policies', false, 60, [], 'AssignMetadata mutators'),
];

export const KIND_BY_RESOURCE = new Map(KINDS.map((x) => [x.resource, x]));

// A kind not in KINDS, discovered in OpenSearch (its apiVersion and kind from a sample object).
export function discoveredKind(resource: string, apiVersion: string, kind: string, namespaced: boolean): KindInfo {
  const group = apiVersion.includes('/') ? apiVersion.split('/')[0] : '';
  const category: Category = group.endsWith('gatekeeper.sh') || group.endsWith('kyverno.io') ? 'Policies' : 'Other';
  return { resource, group, kind, label: kind, category, namespaced, interval: 60, aliases: [] };
}

// A reference to one object of one cluster.
export interface ObjectRef {
  cluster: string;
  resource: string;
  namespace: string;
  name: string;
}

export const refKey = (r: ObjectRef) => `${r.cluster}/${r.resource}/${r.namespace}/${r.name}`;

export function parseRefKey(key: string): ObjectRef | undefined {
  const [cluster, resource, namespace, ...rest] = key.split('/');
  return cluster && resource && rest.length > 0 ? { cluster, resource, namespace, name: rest.join('/') } : undefined;
}

export type Tone = 'healthy' | 'warning' | 'critical' | 'neutral';

// One table cell: what is shown, and what it sorts by.
export interface Cell {
  text: string;
  sort?: number | string;
  tone?: Tone;
}

export interface Row {
  key: string;
  ref: ObjectRef;
  uid: string;
  created: string;
  tone: Tone;
  cells: Record<string, Cell>;
  labels: Record<string, string>;
}

export interface Column {
  id: string;
  label: string;
  width?: number;
  numeric?: boolean;
}
