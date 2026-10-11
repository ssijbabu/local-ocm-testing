// The app's global state: the clusters and namespaces in view, the open object, Show all and
// Autorefresh, pins for Compare and the user's preferences. Scope and the open object are in the URL
// (every view can be shared); switches and preferences are remembered in this browser.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useHistory, useLocation } from 'react-router-dom';
import type { ObjectRef } from '../../common';
import { refKey } from '../../common';

function load<T>(key: string, def: T): T {
  try {
    const v = window.localStorage.getItem(`fleetConsole.${key}`);
    return v === null ? def : JSON.parse(v).value ?? def;
  } catch {
    return def;
  }
}
function save(key: string, value: unknown) {
  try {
    window.localStorage.setItem(`fleetConsole.${key}`, JSON.stringify({ value }));
  } catch {
    /* private window: not remembered */
  }
}

export function usePersistent<T>(key: string, def: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => load(key, def));
  const set = useCallback(
    (x: T) => {
      setV(x);
      save(key, x);
    },
    [key]
  );
  return [v, set];
}

export interface Prefs {
  density: 'compact' | 'comfortable';
  sidebarDensity: 'compact' | 'comfortable';
  logDensity: 'compact' | 'comfortable';
  refreshSeconds: number;
  logLimit: number;
  favourites: string[];
}

const DEFAULT_PREFS: Prefs = { density: 'compact', sidebarDensity: 'comfortable', logDensity: 'comfortable', refreshSeconds: 30, logLimit: 1000, favourites: [] };

interface FleetState {
  clusters: string[];
  namespaces: string[];
  setScope: (s: { clusters?: string[]; namespaces?: string[] }) => void;
  showAll: boolean;
  setShowAll: (v: boolean) => void;
  autorefresh: boolean;
  setAutorefresh: (v: boolean) => void;
  // Bumps every refresh interval while Autorefresh is on, and on a manual refresh.
  tick: number;
  refreshNow: () => void;
  open?: string;
  tab?: string;
  openObject: (ref: ObjectRef | string, tab?: string) => void;
  setTab: (tab: string) => void;
  closeObject: () => void;
  pins: ObjectRef[];
  pin: (ref: ObjectRef) => void;
  unpin: (ref: ObjectRef) => void;
  clearPins: () => void;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  // Query parameters of the current page, and a setter that keeps the rest.
  param: (name: string) => string | undefined;
  setParams: (p: Record<string, string | undefined>, replace?: boolean) => void;
  navigate: (path: string, params?: Record<string, string | undefined>) => void;
  paletteOpen: boolean;
  setPaletteOpen: (v: boolean) => void;
  helpOpen: boolean;
  setHelpOpen: (v: boolean) => void;
}

const Ctx = createContext<FleetState | undefined>(undefined);

export const useFleet = () => useContext(Ctx)!;

const list = (v: string | null) => (v ? v.split(',').filter(Boolean) : []);

export function FleetStateProvider({ children }: { children: React.ReactNode }) {
  const history = useHistory();
  const location = useLocation();
  const search = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const [showAll, setShowAll] = usePersistent('showAll', true);
  const [autorefresh, setAutorefresh] = usePersistent('autorefresh', false);
  const [pins, setPins] = usePersistent<ObjectRef[]>('pins', []);
  const [prefsRaw, setPrefsRaw] = usePersistent<Prefs>('prefs', DEFAULT_PREFS);
  const prefs = { ...DEFAULT_PREFS, ...prefsRaw };
  const [tick, setTick] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  // Scope remembered across visits when the URL has none.
  const [lastScope, setLastScope] = usePersistent<{ clusters: string[]; namespaces: string[] }>('scope', { clusters: [], namespaces: [] });

  const clusters = search.has('clusters') ? list(search.get('clusters')) : lastScope.clusters;
  const namespaces = search.has('ns') ? list(search.get('ns')) : lastScope.namespaces;

  useEffect(() => {
    if (!autorefresh) return;
    const id = window.setInterval(() => setTick((t) => t + 1), Math.max(10, prefs.refreshSeconds) * 1000);
    return () => window.clearInterval(id);
  }, [autorefresh, prefs.refreshSeconds]);

  const setParams = useCallback(
    (p: Record<string, string | undefined>, replace = false) => {
      const next = new URLSearchParams(history.location.search);
      for (const [k, v] of Object.entries(p)) {
        if (v === undefined || v === '') next.delete(k);
        else next.set(k, v);
      }
      const to = { pathname: history.location.pathname, search: next.toString() };
      if (replace) history.replace(to);
      else history.push(to);
    },
    [history]
  );

  const navigate = useCallback(
    (path: string, params: Record<string, string | undefined> = {}) => {
      // Scope travels with every navigation; page-specific parameters don't.
      const cur = new URLSearchParams(history.location.search);
      const next = new URLSearchParams();
      for (const k of ['clusters', 'ns']) if (cur.has(k)) next.set(k, cur.get(k)!);
      for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') next.set(k, v);
      history.push({ pathname: path, search: next.toString() });
    },
    [history]
  );

  const value: FleetState = {
    clusters,
    namespaces,
    setScope: (s) => {
      const c = s.clusters ?? clusters;
      const n = s.namespaces ?? namespaces;
      setLastScope({ clusters: c, namespaces: n });
      setParams({ clusters: c.join(','), ns: n.join(',') });
    },
    showAll,
    setShowAll,
    autorefresh,
    setAutorefresh,
    tick,
    refreshNow: () => setTick((t) => t + 1),
    open: search.get('open') ?? undefined,
    tab: search.get('tab') ?? undefined,
    openObject: (ref, tab) => setParams({ open: typeof ref === 'string' ? ref : refKey(ref), tab }),
    setTab: (tab) => setParams({ tab }, true),
    closeObject: () => setParams({ open: undefined, tab: undefined }),
    pins,
    pin: (r) => !pins.some((p) => refKey(p) === refKey(r)) && setPins([...pins, r].slice(-12)),
    unpin: (r) => setPins(pins.filter((p) => refKey(p) !== refKey(r))),
    clearPins: () => setPins([]),
    prefs,
    setPrefs: (p) => setPrefsRaw({ ...prefs, ...p }),
    param: (name) => search.get(name) ?? undefined,
    setParams,
    navigate,
    paletteOpen,
    setPaletteOpen,
    helpOpen,
    setHelpOpen,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

// Query parameters for the API: the scope as comma lists.
export function useScopeQuery() {
  const { clusters, namespaces } = useFleet();
  return { clusters: clusters.join(','), namespaces: namespaces.join(',') };
}
