// A page's saved settings (Settings → Flux / Policies), shared by everyone; the defaults until saved.
import type { PageSettings } from '../../common/settings';
import { del, put, useApi } from './api';

export function useSavedSettings(page: string, defaults: PageSettings) {
  const r = useApi<{ settings: PageSettings | null }>(`settings/${page}`);
  const saved = r.data?.settings ?? undefined;
  return {
    settings: saved ?? defaults,
    saved,
    loading: r.loading,
    save: async (s: PageSettings) => {
      await put(`settings/${page}`, { controllers: s.controllers, kpis: s.kpis });
      r.refresh();
    },
    reset: async () => {
      await del(`settings/${page}`);
      r.refresh();
    },
  };
}

export interface KpiValue {
  id: string;
  label: string;
  value: string | number;
  hint: string;
  tone?: 'healthy' | 'warning' | 'critical' | 'neutral';
  // False when nothing it counts is reported (not installed, or not collected).
  collected: boolean;
}

// A controller pod as the settings editor and the controllers table see it.
export interface ControllerPodLike {
  ref: { cluster: string; resource: string; namespace: string; name: string };
  cluster: string;
  controller: string;
  pod: string;
  phase: string;
  ready: boolean;
  restarts: number;
  version: string;
}
