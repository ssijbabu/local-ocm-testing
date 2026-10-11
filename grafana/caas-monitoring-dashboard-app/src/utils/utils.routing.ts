import { PLUGIN_BASE_URL, ROUTES } from '../constants';

// Prefixes the route with the base URL of the plugin
export function prefixRoute(route: string): string {
  return `${PLUGIN_BASE_URL}/${route}`;
}

// Cross-page "filtered" deep links — each target page reads its own search
// box's initial value from this exact query-string key on mount (Nodes:
// `n_q`, Workloads: `w_q`, Clusters: `c_q` — see each page's own URL_KEYS).
// Centralized here so those three key names live in one place instead of
// being duplicated as string literals at every link call site.
export function nodesUrlForSearch(name: string): string {
  return `${prefixRoute(ROUTES.Nodes)}?n_q=${encodeURIComponent(name)}`;
}

export function workloadsUrlForSearch(name: string): string {
  return `${prefixRoute(ROUTES.Workloads)}?w_q=${encodeURIComponent(name)}`;
}

export function clustersUrlForSearch(name: string): string {
  return `${prefixRoute(ROUTES.Clusters)}?c_q=${encodeURIComponent(name)}`;
}
