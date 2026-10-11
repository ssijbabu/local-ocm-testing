import { useEffect, useRef } from 'react';
import { useGlobalControls } from './globalControls';

// Runs the page's refresh every `intervalMs` while the global Autorefresh switch (above the page
// tabs, utils/globalControls.tsx) is on. onRefresh is held in a ref (updated in its own effect, not
// during render) so a new render doesn't restart the interval. Skips ticks while the browser tab is
// in the background.
export function useAutoRefresh(onRefresh: () => void, intervalMs = 30000) {
  const { autoRefresh: enabled, setAutoRefresh: setEnabled } = useGlobalControls();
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
