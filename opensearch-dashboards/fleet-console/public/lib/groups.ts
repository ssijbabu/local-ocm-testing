// Cluster groups for the cluster picker, from every enabled source (Settings → Cluster groups).
import { useMemo } from 'react';
import { DEFAULT_GROUP_SETTINGS, GroupSettings, OcmGroups } from '../../common/groups';
import { del, put, useApi } from './api';
import type { ClusterRec } from './catalog';

export interface PickerGroup {
  id: string;
  section: string;
  label: string;
  clusters: string[];
  hint?: string;
}

export function useGroupSettings() {
  const r = useApi<{ settings: GroupSettings | null }>('settings/clustergroups');
  const saved = r.data?.settings ?? undefined;
  // One object per response (not per render): editors copy it into their draft when it changes.
  const settings = useMemo(() => (saved ? { ...DEFAULT_GROUP_SETTINGS, ...saved, sources: { ...DEFAULT_GROUP_SETTINGS.sources, ...saved.sources } } : DEFAULT_GROUP_SETTINGS), [saved]);
  return {
    settings,
    saved,
    save: async (s: GroupSettings) => {
      await put('settings/clustergroups', { sources: s.sources, labelKeys: s.labelKeys, custom: s.custom });
      r.refresh();
    },
    reset: async () => {
      await del('settings/clustergroups');
      r.refresh();
    },
  };
}

export const useOcmGroups = (tick = 0) => useApi<OcmGroups>('groups', {}, tick);

// The groups the picker offers, by section, for the clusters that report and the given settings.
export function buildGroups(clusters: ClusterRec[], ocm: OcmGroups | undefined, s: GroupSettings): PickerGroup[] {
  const known = new Set(clusters.map((c) => c.name));
  // OCM may know clusters that don't report (yet); the picker only offers those that do.
  const only = (cs: string[]) => cs.filter((c) => known.has(c));
  const out: PickerGroup[] = [];
  if (s.sources.builtin) {
    out.push({ id: 'all', section: 'Groups', label: 'All clusters', clusters: [], hint: `${clusters.length}` });
    out.push({ id: 'hub', section: 'Groups', label: 'Hub', clusters: clusters.filter((c) => c.group === 'hub').map((c) => c.name) });
    out.push({ id: 'members', section: 'Groups', label: 'Members', clusters: clusters.filter((c) => c.group === 'member').map((c) => c.name) });
  }
  if (s.sources.environment) {
    for (const e of Array.from(new Set(clusters.map((c) => c.environment).filter(Boolean))).sort())
      out.push({ id: `env:${e}`, section: 'Environments', label: e, clusters: clusters.filter((c) => c.environment === e).map((c) => c.name) });
  }
  if (s.sources.clusterSets && ocm) {
    for (const set of ocm.sets)
      out.push({ id: `set:${set.name}`, section: 'OCM cluster sets', label: set.name, clusters: only(set.clusters), hint: set.selectorType === 'LabelSelector' ? 'label selector' : 'cluster set label' });
  }
  if (s.sources.placements && ocm) {
    for (const p of ocm.placements)
      out.push({ id: `placement:${p.namespace}/${p.name}`, section: 'OCM placements', label: `${p.namespace}/${p.name}`, clusters: only(p.clusters), hint: p.clusterSets.length ? `from ${p.clusterSets.join(', ')}` : undefined });
  }
  if (s.sources.labels && ocm) {
    for (const key of s.labelKeys)
      for (const v of ocm.labels[key] ?? []) out.push({ id: `label:${key}=${v.value}`, section: 'OCM cluster labels', label: `${key}=${v.value}`, clusters: only(v.clusters) });
  }
  if (s.sources.custom) {
    for (const g of s.custom) out.push({ id: `custom:${g.name}`, section: 'Custom groups', label: g.name, clusters: only(g.clusters), hint: g.clusters.length > only(g.clusters).length ? `${g.clusters.length - only(g.clusters).length} not reporting` : undefined });
  }
  return out;
}
