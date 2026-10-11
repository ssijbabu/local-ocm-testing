// The server API (server/routes.ts), and what the app needs from OpenSearch Dashboards' core.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppMountParameters, CoreStart } from '../../../../src/core/public';
import { API_BASE, PLUGIN_NAME } from '../../common';
import type { BrowserConfig } from '../plugin';

let core: CoreStart | undefined;
let mount: AppMountParameters | undefined;
let config: BrowserConfig = { hubCluster: 'ocm-hub', caasApp: 'caasMonitoringDashboard' };

export function setCore(c: CoreStart, params: AppMountParameters, cfg: BrowserConfig) {
  core = c;
  mount = params;
  config = { ...config, ...cfg };
}

export const getConfig = () => config;
export const getCore = () => core!;

export function get<T>(route: string, query: Record<string, string | number | boolean | undefined> = {}): Promise<T> {
  const q: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') q[k] = String(v);
  return core!.http.get<T>(`${API_BASE}/${route}`, { query: q });
}

// Writes (only the sidebar layout is written; everything else is read-only).
export function put<T>(route: string, body: unknown): Promise<T> {
  return core!.http.put<T>(`${API_BASE}/${route}`, { body: JSON.stringify(body) });
}
export function del<T>(route: string): Promise<T> {
  return core!.http.delete<T>(`${API_BASE}/${route}`);
}

export const errorText = (e: any) => e?.body?.message ?? e?.message ?? String(e);

// One route's response. `loading` is only true until the first response: a refresh updates in place.
// `tick` (the autorefresh clock) refetches without blanking.
export function useApi<T>(route: string | undefined, query: Record<string, string | number | boolean | undefined> = {}, tick = 0) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState(0);
  const key = JSON.stringify(query);
  const latest = useRef(0);
  const lastKey = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!route) return;
    const id = ++latest.current;
    // A different query (not a refresh) blanks the old data, so it isn't shown as the new one's.
    if (lastKey.current !== `${route}?${key}`) {
      setData(undefined);
      setError(undefined);
      lastKey.current = `${route}?${key}`;
    }
    setBusy(true);
    get<T>(route, JSON.parse(key))
      .then((body) => {
        if (id === latest.current) {
          setData(body);
          setError(undefined);
        }
      })
      .catch((e) => id === latest.current && setError(errorText(e)))
      .finally(() => id === latest.current && setBusy(false));
  }, [route, key, tick, manual]);

  const refresh = useCallback(() => setManual((t) => t + 1), []);
  return { data, error, loading: !!route && data === undefined && error === undefined, busy, refresh };
}

// "Fleet Console › <page>" in the header and the browser tab title.
export function setBreadcrumbs(...titles: string[]) {
  core?.chrome.setBreadcrumbs([{ text: PLUGIN_NAME, href: mount?.history.createHref({ pathname: '/' }) }, ...titles.map((text) => ({ text }))]);
  core?.chrome.docTitle.change([...titles.slice().reverse(), PLUGIN_NAME]);
}

// A link into CaaS Monitoring (a separate app: plain URLs only).
export function caasUrl(route: string, params: Record<string, string> = {}) {
  const qs = new URLSearchParams(params).toString();
  return core!.http.basePath.prepend(`/app/${config.caasApp}/${route}${qs ? `?${qs}` : ''}`);
}

export function toast(title: string, kind: 'success' | 'danger' | 'warning' = 'success') {
  if (kind === 'success') core?.notifications.toasts.addSuccess(title);
  else if (kind === 'warning') core?.notifications.toasts.addWarning(title);
  else core?.notifications.toasts.addDanger(title);
}

export async function copy(text: string, what = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what}: ${text.length > 60 ? `${text.slice(0, 60)}…` : text}`);
  } catch {
    toast('Copy failed (clipboard not available)', 'warning');
  }
}
