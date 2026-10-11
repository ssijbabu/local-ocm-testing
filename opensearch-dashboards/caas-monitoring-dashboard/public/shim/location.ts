// Stand-in for @grafana/runtime's locationService, for the pages that keep their filters in the
// query string: read the current search params, and merge changes into them through the app's
// ScopedHistory (set when the app mounts, see application.tsx).
import type { ScopedHistory } from '../../../../src/core/public';

let history: ScopedHistory | undefined;

export function setHistory(h: ScopedHistory) {
  history = h;
}

export const locationService = {
  getSearchObject(): Record<string, string | undefined> {
    return Object.fromEntries(new URLSearchParams(history?.location.search ?? window.location.search).entries());
  },

  // Undefined removes a key.
  partial(params: Record<string, string | undefined>, replace = false) {
    if (!history) {
      return;
    }
    const current = new URLSearchParams(history.location.search);
    for (const [k, value] of Object.entries(params)) {
      if (value === undefined) {
        current.delete(k);
      } else {
        current.set(k, value);
      }
    }
    const qs = current.toString();
    const search = qs ? `?${qs}` : '';
    if (search === history.location.search) {
      return;
    }
    const next = { pathname: history.location.pathname, search };
    if (replace) {
      history.replace(next);
    } else {
      history.push(next);
    }
  },
};
