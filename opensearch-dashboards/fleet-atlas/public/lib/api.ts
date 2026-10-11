import { useEffect, useRef, useState } from 'react';
import type { AppMountParameters, CoreStart } from '../../../../src/core/public';
import { API_BASE, PLUGIN_NAME } from '../../common';

let core: CoreStart | undefined;
let config = { hubCluster: 'ocm-hub', consoleApp: 'fleetConsole' };

export function setCore(c: CoreStart, _p: AppMountParameters, cfg: Partial<typeof config>) {
  core = c;
  config = { ...config, ...cfg };
}

export const getConfig = () => config;

export function get<T>(route: string, query: Record<string, string | number | boolean | undefined> = {}): Promise<T> {
  const q: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') q[k] = String(v);
  return core!.http.get<T>(`${API_BASE}/${route}`, { query: q });
}

// Fetched now and every `every` seconds (the map is live); refetches keep the old data on screen.
export function useLive<T>(route: string | undefined, query: Record<string, string | number | boolean | undefined> = {}, every = 30) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const key = JSON.stringify(query);
  const last = useRef(0);
  const lastKey = useRef('');
  useEffect(() => {
    if (!route) return;
    if (lastKey.current !== `${route}?${key}`) {
      setData(undefined);
      lastKey.current = `${route}?${key}`;
    }
    let live = true;
    const load = () => {
      const id = ++last.current;
      get<T>(route, JSON.parse(key))
        .then((d) => live && id === last.current && (setData(d), setError(undefined)))
        .catch((e) => live && id === last.current && setError(e?.body?.message ?? e?.message ?? String(e)));
    };
    load();
    const t = window.setInterval(load, every * 1000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [route, key, every]);
  return { data, error, loading: !!route && data === undefined && error === undefined };
}

export function setTitle(...titles: string[]) {
  core?.chrome.setBreadcrumbs([{ text: PLUGIN_NAME }, ...titles.map((text) => ({ text }))]);
  core?.chrome.docTitle.change([...titles.slice().reverse(), PLUGIN_NAME]);
}

// A link into Fleet Console (another app).
export function consoleUrl(path: string, params: Record<string, string> = {}) {
  const qs = new URLSearchParams(params).toString();
  return core!.http.basePath.prepend(`/app/${config.consoleApp}${path}${qs ? `?${qs}` : ''}`);
}
