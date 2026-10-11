import { useEffect, useRef, useState } from 'react';

// Owns the on/off state and the interval timer. On each tick, calls
// onRefresh() (expected to be timeRange.onRefresh(), which re-resolves
// "now" and lets the already-subscribed SceneQueryRunner re-query on its
// own — see the comment at the call site in overviewScene.ts /
// alertsScene.ts for why NOT to call runQueries() directly here).
// onRefresh is held in a ref (updated in its own effect, not during
// render) so a new render doesn't restart the interval. Skips ticks while
// the tab is backgrounded, matching SceneRefreshPicker's own behavior.
export function useAutoRefresh(onRefresh: () => void, intervalMs = 30000) {
  const [enabled, setEnabled] = useState(false);
  const onRefreshRef = useRef(onRefresh);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') {
        onRefreshRef.current();
      }
    }, intervalMs);
    return () => clearInterval(id);
  }, [enabled, intervalMs]);

  return { enabled, setEnabled };
}
