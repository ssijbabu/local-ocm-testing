// Fetches one page's props from its server route (server/routes.ts) — what the Grafana version's
// SceneQueryRunner + DataConsumer did. `loading` is only true until the first response, so a
// refresh (manual or the Autorefresh switch) updates the page in place instead of blanking it.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { HttpSetup } from '../../../../src/core/public';
import { API_BASE } from '../constants';

let http: HttpSetup | undefined;

export function setHttp(h: HttpSetup) {
  http = h;
}

export function useApi<T>(route: string, query?: Record<string, string>) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [tick, setTick] = useState(0);
  const queryKey = JSON.stringify(query ?? {});
  const latestRequest = useRef(0);

  useEffect(() => {
    const id = ++latestRequest.current;
    http!
      .get<T>(`${API_BASE}/${route}`, { query: JSON.parse(queryKey) })
      .then((body) => {
        if (id === latestRequest.current) {
          setData(body);
          setError(undefined);
        }
      })
      .catch((e: any) => {
        if (id === latestRequest.current) {
          setError(e?.body?.message ?? e?.message ?? String(e));
        }
      });
  }, [route, queryKey, tick]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading: data === undefined && error === undefined, refresh };
}
