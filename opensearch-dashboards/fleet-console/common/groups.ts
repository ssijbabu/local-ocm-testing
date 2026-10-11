// Cluster groups for the cluster picker: built in (all, hub, members), from the collectors
// (environment), from OCM (ManagedClusterSets, Placements, ManagedCluster labels) and custom ones.
// Settings → Cluster groups chooses the sources; saved once for everyone.

export interface CustomGroup {
  name: string;
  clusters: string[];
}

export interface GroupSettings {
  sources: {
    builtin: boolean;
    environment: boolean;
    clusterSets: boolean;
    placements: boolean;
    labels: boolean;
    custom: boolean;
  };
  // ManagedCluster label keys whose values become groups (region=eastus, …).
  labelKeys: string[];
  custom: CustomGroup[];
  updatedAt?: string;
}

// Label keys grouped by default when clusters carry them.
export const COMMON_LABEL_KEYS = ['region', 'environment', 'env', 'cloud', 'vendor', 'zone', 'tier', 'topology.kubernetes.io/region'];

export const DEFAULT_GROUP_SETTINGS: GroupSettings = {
  sources: { builtin: true, environment: true, clusterSets: true, placements: true, labels: true, custom: true },
  labelKeys: COMMON_LABEL_KEYS,
  custom: [],
};

export function validateGroupSettings(s: GroupSettings): string | undefined {
  const names = new Set<string>();
  for (const g of s.custom) {
    const n = g.name.trim();
    if (!n) return 'A custom group needs a name';
    if (n.length > 60) return `Group name too long: ${n.slice(0, 60)}…`;
    if (names.has(n.toLowerCase())) return `Two custom groups are called ${n}`;
    names.add(n.toLowerCase());
  }
  if (s.custom.length > 200) return 'At most 200 custom groups';
  return undefined;
}

// What OCM says about grouping, from the hub's objects.
export interface OcmGroups {
  hub: string;
  sets: Array<{ name: string; selectorType: string; clusters: string[] }>;
  placements: Array<{ namespace: string; name: string; clusterSets: string[]; clusters: string[] }>;
  // label key → value → clusters.
  labels: Record<string, Array<{ value: string; clusters: string[] }>>;
}
