// The app-wide Autorefresh and Show all switches (the bar above the page tabs, components/App.tsx):
// one state for every page, so a choice carries over when switching pages.
//
//   useAutoRefresh (utils/useAutoRefresh.ts) reads Autorefresh and runs the page's refresh timer;
//   useShowAll is for the pages that hide healthy items by default (Clusters, Nodes, Workloads).
//     While such a page is open the switch is live; elsewhere it is shown disabled.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

interface GlobalControls {
  autoRefresh: boolean;
  setAutoRefresh: (enabled: boolean) => void;
  showAll: boolean;
  setShowAll: (showAll: boolean) => void;
  // How many mounted pages use Show all (0: the switch does nothing on this page).
  showAllUsers: number;
  registerShowAll: () => () => void;
}

const Context = createContext<GlobalControls | null>(null);

export function GlobalControlsProvider({ children }: { children: React.ReactNode }) {
  const [autoRefresh, setAutoRefresh] = useState(false);
  // On by default: every page starts with healthy items shown; switch off to see only problems.
  const [showAll, setShowAll] = useState(true);
  const [showAllUsers, setShowAllUsers] = useState(0);
  const registerShowAll = useCallback(() => {
    setShowAllUsers((n) => n + 1);
    return () => setShowAllUsers((n) => n - 1);
  }, []);
  const value = useMemo(
    () => ({ autoRefresh, setAutoRefresh, showAll, setShowAll, showAllUsers, registerShowAll }),
    [autoRefresh, showAll, showAllUsers, registerShowAll]
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useGlobalControls(): GlobalControls {
  const ctx = useContext(Context);
  if (!ctx) {
    throw new Error('useGlobalControls outside GlobalControlsProvider');
  }
  return ctx;
}

// The global Show all for a page that uses it. `fromUrl`: the page was opened with its show-all
// query parameter (a shared link) — turn the switch on.
export function useShowAll(fromUrl = false): [boolean, (showAll: boolean) => void] {
  const { showAll, setShowAll, registerShowAll } = useGlobalControls();
  useEffect(() => registerShowAll(), [registerShowAll]);
  useEffect(() => {
    if (fromUrl) {
      setShowAll(true);
    }
    // Only on mount: afterwards the switch decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [showAll, setShowAll];
}
