// Fleet Map: every Kubernetes object the collectors report, and how they connect (owners, selectors,
// routes, mounts, bindings, Flux installs), drawn as a graph with React Flow — after Headlamp's Map.
export const PLUGIN_ID = 'fleetMap';
export const PLUGIN_NAME = 'Fleet Map';
export const API_BASE = '/api/fleet_map';

export type Tone = 'healthy' | 'warning' | 'critical' | 'neutral';

export interface MapNode {
  // cluster/resource/namespace/name — the same key Fleet Console opens objects by.
  id: string;
  cluster: string;
  resource: string;
  kind: string;
  namespace: string;
  name: string;
  tone: Tone;
  status: string;
  // The node a pod runs on, and the app.kubernetes.io/instance (or Helm release) it belongs to.
  node?: string;
  instance?: string;
  created?: string;
  labels: Record<string, string>;
  // A few facts for the details panel, label → value.
  info: Array<[string, string]>;
  // Referenced but not collected (Secrets) or not found.
  missing?: boolean;
  // Not a Kubernetes object: "outside the cluster", an IP block, any source (Network view).
  virtual?: boolean;
}

export interface MapEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  // Network view: traffic (routes, service → endpoints) or what a NetworkPolicy allows.
  type?: 'traffic' | 'policy' | 'endpoint';
  // More than the label says (the policies behind an allow edge).
  detail?: string;
}

export interface MapResponse {
  generatedAt: number;
  nodes: MapNode[];
  edges: MapEdge[];
  // Kinds that hit the per-kind cap, so some objects are left out.
  truncated: string[];
}

export interface ScopeResponse {
  hub: string;
  clusters: string[];
  namespaces: Array<{ cluster: string; name: string }>;
}

// What the map can show, in the Sources picker's groups. `on`: shown unless turned off.
export interface KindDef {
  resource: string;
  kind: string;
  label: string;
  short: string;
  namespaced: boolean;
  on: boolean;
}

export interface SourceGroup {
  id: string;
  label: string;
  color: string;
  kinds: KindDef[];
}

const k = (resource: string, kind: string, label: string, short: string, namespaced = true, on = true): KindDef => ({ resource, kind, label, short, namespaced, on });

export const SOURCES: SourceGroup[] = [
  {
    id: 'workloads',
    label: 'Workloads',
    color: '#3f6fd8',
    kinds: [
      k('deployments', 'Deployment', 'Deployments', 'Dp'),
      k('statefulsets', 'StatefulSet', 'StatefulSets', 'Ss'),
      k('daemonsets', 'DaemonSet', 'DaemonSets', 'Ds'),
      k('replicasets', 'ReplicaSet', 'ReplicaSets', 'Rs'),
      k('pods', 'Pod', 'Pods', 'Po'),
      k('cronjobs', 'CronJob', 'CronJobs', 'Cj'),
      k('jobs', 'Job', 'Jobs', 'Jb'),
    ],
  },
  {
    id: 'network',
    label: 'Network',
    color: '#0e8a7a',
    kinds: [k('services', 'Service', 'Services', 'Sv'), k('ingresses', 'Ingress', 'Ingresses', 'In'), k('networkpolicies', 'NetworkPolicy', 'NetworkPolicies', 'Np', true, false)],
  },
  {
    id: 'storage',
    label: 'Storage',
    color: '#b5651d',
    kinds: [
      k('persistentvolumeclaims', 'PersistentVolumeClaim', 'PersistentVolumeClaims', 'Pc'),
      k('persistentvolumes', 'PersistentVolume', 'PersistentVolumes', 'Pv', false),
      k('storageclasses', 'StorageClass', 'StorageClasses', 'Sc', false),
    ],
  },
  {
    id: 'config',
    label: 'Configuration',
    color: '#7a5bd0',
    // Secrets are never collected: they show as the dashed boxes workloads point at.
    kinds: [k('configmaps', 'ConfigMap', 'ConfigMaps', 'Cm'), k('secrets', 'Secret', 'Secrets (references)', 'Se')],
  },
  {
    id: 'scaling',
    label: 'Scaling',
    color: '#c2477a',
    kinds: [k('horizontalpodautoscalers', 'HorizontalPodAutoscaler', 'HorizontalPodAutoscalers', 'Hp'), k('poddisruptionbudgets', 'PodDisruptionBudget', 'PodDisruptionBudgets', 'Pd')],
  },
  {
    id: 'security',
    label: 'Security',
    color: '#5c6b7f',
    kinds: [
      k('serviceaccounts', 'ServiceAccount', 'ServiceAccounts', 'Sa', true, false),
      k('roles', 'Role', 'Roles', 'Ro', true, false),
      k('rolebindings', 'RoleBinding', 'RoleBindings', 'Rb', true, false),
    ],
  },
  {
    id: 'flux',
    label: 'Flux',
    color: '#5468ff',
    kinds: [
      k('helmreleases', 'HelmRelease', 'HelmReleases', 'Hr', true, false),
      k('kustomizations', 'Kustomization', 'Kustomizations', 'Ks', true, false),
      k('helmcharts', 'HelmChart', 'HelmCharts', 'Hc', true, false),
      k('helmrepositories', 'HelmRepository', 'HelmRepositories', 'Hy', true, false),
      k('gitrepositories', 'GitRepository', 'GitRepositories', 'Gr', true, false),
      k('ocirepositories', 'OCIRepository', 'OCIRepositories', 'Oc', true, false),
    ],
  },
  { id: 'cluster', label: 'Cluster', color: '#4b5563', kinds: [k('nodes', 'Node', 'Nodes', 'No', false, false)] },
];

export const KINDS = SOURCES.flatMap((g) => g.kinds.map((x) => ({ ...x, group: g.id, color: g.color })));
export const KIND_BY_RESOURCE = new Map(KINDS.map((x) => [x.resource, x]));
export const KIND_BY_KIND = new Map(KINDS.map((x) => [x.kind, x]));
export const DEFAULT_KINDS = KINDS.filter((x) => x.on).map((x) => x.resource);

// Network view settings: what's drawn besides Services and Ingresses.
export interface NetworkLayers {
  entry: boolean;
  endpointslices: boolean;
  pods: boolean;
  policies: boolean;
  connectedOnly: boolean;
}
export const NETWORK_LAYERS: Array<{ id: keyof NetworkLayers; label: string; help: string; on: boolean }> = [
  { id: 'entry', label: 'Entry points', help: 'Outside the cluster → LoadBalancer / NodePort Services and the ingress controller serving each Ingress', on: true },
  { id: 'policies', label: 'Network policies', help: 'Dashed edges: what each NetworkPolicy rule allows, from which peers, on which ports', on: true },
  { id: 'endpointslices', label: 'EndpointSlices', help: 'Show the EndpointSlices between a Service and what it reaches', on: false },
  { id: 'pods', label: 'Individual pods', help: 'Pods one by one, instead of one box per workload', on: false },
  { id: 'connectedOnly', label: 'Only connected objects', help: 'Hide workloads and Services nothing routes to and no policy mentions', on: true },
];
export const DEFAULT_LAYERS: NetworkLayers = Object.fromEntries(NETWORK_LAYERS.map((l) => [l.id, l.on])) as unknown as NetworkLayers;

// How boxes that aren't in the Sources catalog look.
const EXTRA: Record<string, { short: string; color: string; label: string }> = {
  endpointslices: { short: 'Es', color: '#0e8a7a', label: 'EndpointSlices' },
  external: { short: '⇄', color: '#334155', label: 'Outside the cluster' },
  ipblocks: { short: 'IP', color: '#64748b', label: 'IP blocks' },
  anypeer: { short: '*', color: '#64748b', label: 'Any source' },
  namespaces: { short: 'Ns', color: '#4b5563', label: 'Namespaces' },
};
export const styleOf = (resource: string): { short: string; color: string; label: string } => {
  const k = KIND_BY_RESOURCE.get(resource);
  return k ? { short: k.short, color: k.color, label: k.label } : EXTRA[resource] ?? { short: resource.slice(0, 2), color: '#64748b', label: resource };
};

export const refKey = (cluster: string, resource: string, namespace: string, name: string) => `${cluster}/${resource}/${namespace}/${name}`;
