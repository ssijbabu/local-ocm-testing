import { useEffect, useRef, useState } from 'react';
import type { CoreStart } from '../../../../src/core/public';
import { API_BASE, PLUGIN_NAME } from '../../common';

let core: CoreStart | undefined;
let config = { hubCluster: 'ocm-hub', consoleApp: 'fleetConsole' };

export function setCore(c: CoreStart, cfg: Partial<typeof config>) {
  core = c;
  config = { ...config, ...cfg };
}

export function get<T>(route: string, query: Record<string, string | number | boolean | undefined> = {}): Promise<T> {
  const q: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') q[k] = String(v);
  return core!.http.get<T>(`${API_BASE}/${route}`, { query: q });
}

// Fetched now and every `every` seconds; a refetch keeps the old data on screen until it lands.
export function useLive<T>(route: string, query: Record<string, string | number | boolean | undefined> = {}, every = 60) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [fetching, setFetching] = useState(false);
  const key = JSON.stringify(query);
  const last = useRef(0);
  useEffect(() => {
    let live = true;
    const load = () => {
      const id = ++last.current;
      setFetching(true);
      get<T>(route, JSON.parse(key))
        .then((d) => live && id === last.current && (setData(d), setError(undefined)))
        .catch((e) => live && id === last.current && setError(e?.body?.message ?? e?.message ?? String(e)))
        .finally(() => live && id === last.current && setFetching(false));
    };
    load();
    const t = window.setInterval(load, every * 1000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [route, key, every]);
  return { data, error, fetching };
}

export function setTitle(...titles: string[]) {
  core?.chrome.setBreadcrumbs([{ text: PLUGIN_NAME }, ...titles.map((text) => ({ text }))]);
  core?.chrome.docTitle.change([...titles.slice().reverse(), PLUGIN_NAME]);
}

// An object opened in Fleet Console (another app).
export function consoleUrl(resource: string, key: string, cluster: string) {
  const qs = new URLSearchParams({ open: key, clusters: cluster }).toString();
  return core!.http.basePath.prepend(`/app/${config.consoleApp}/r/${resource}?${qs}`);
}
