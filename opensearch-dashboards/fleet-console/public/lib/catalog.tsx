// What the fleet reports: its clusters and the kinds the collectors pull (sidebar, pickers, palette).
import React, { createContext, useContext, useMemo } from 'react';
import type { KindInfo } from '../../common';
import { Layout, ResolvedCategory, resolveLayout } from '../../common/layout';
import { del, put, useApi } from './api';
import { useFleet } from './state';

export interface CatalogKind extends KindInfo {
  clusters: string[];
}

export interface ClusterRec {
  name: string;
  group: 'hub' | 'member';
  environment: string;
  lastSeen: number;
  reporting: boolean;
  kubernetes: string;
  nodes: number;
  nodesReady: number;
  pods: number;
  podsProblem: number;
  cpuUsed: number;
  cpuAllocatable: number;
  memUsed: number;
  memAllocatable: number;
  warningsLastHour: number;
  ocm?: { available: string; joined: string };
}

interface Catalog {
  kinds: CatalogKind[];
  // The sidebar: categories in order, every kind placed once; hidden kinds left out.
  categories: Array<ResolvedCategory<CatalogKind>>;
  hidden: string[];
  // The saved layout (undefined: the built-in categories apply).
  layout?: Layout;
  saveLayout: (l: Layout) => Promise<void>;
  resetLayout: () => Promise<void>;
  kind: (resource: string) => CatalogKind | undefined;
  clusters: ClusterRec[];
  hub: string;
  loading: boolean;
  error?: string;
  refresh: () => void;
}

const Ctx = createContext<Catalog | undefined>(undefined);
export const useCatalog = () => useContext(Ctx)!;

export function CatalogProvider({ children }: { children: React.ReactNode }) {
  const { tick } = useFleet();
  const kinds = useApi<{ kinds: CatalogKind[] }>('catalog', {}, Math.floor(tick / 10));
  const clusters = useApi<{ hub: string; clusters: ClusterRec[] }>('clusters', {}, tick);
  const layout = useApi<{ layout: Layout | null }>('layout');
  const value = useMemo<Catalog>(() => {
    const ks = kinds.data?.kinds ?? [];
    const by = new Map(ks.map((k) => [k.resource, k]));
    return {
      kinds: ks,
      categories: resolveLayout(ks, layout.data?.layout ?? undefined),
      hidden: layout.data?.layout?.hidden ?? [],
      layout: layout.data?.layout ?? undefined,
      saveLayout: async (l) => {
        await put('layout', { categories: l.categories, hidden: l.hidden });
        layout.refresh();
      },
      resetLayout: async () => {
        await del('layout');
        layout.refresh();
      },
      kind: (r) => by.get(r),
      clusters: clusters.data?.clusters ?? [],
      hub: clusters.data?.hub ?? 'ocm-hub',
      loading: kinds.loading || clusters.loading,
      error: kinds.error ?? clusters.error,
      refresh: () => {
        kinds.refresh();
        clusters.refresh();
      },
    };
  }, [kinds.data, clusters.data, kinds.error, clusters.error, kinds.loading, clusters.loading, layout.data]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
