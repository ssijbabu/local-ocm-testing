// Fleet Map's API: GET routes under /api/fleet_map/, read-only, answered from OpenSearch with the
// signed-in user's permissions.
import { schema } from '@osd/config-schema';
import type { IRouter, Logger, OpenSearchClient } from '../../../src/core/server';
import { API_BASE, DEFAULT_LAYERS, NETWORK_LAYERS, NetworkLayers } from '../common';
import type { MapConfig } from '.';
import { map, scope } from './map';
import { network } from './network';

type Query = Record<string, string | undefined>;
const list = (v?: string) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined);

const handlers: Record<string, (c: OpenSearchClient, config: MapConfig, q: Query) => Promise<object>> = {
  scope: (c, config) => scope(c, config),
  network: (c, config, q) => {
    const on = q.layers !== undefined ? new Set(list(q.layers) ?? []) : undefined;
    const layers = Object.fromEntries(NETWORK_LAYERS.map((l) => [l.id, on ? on.has(l.id) : DEFAULT_LAYERS[l.id]])) as unknown as NetworkLayers;
    return network(c, config, { clusters: list(q.clusters), namespaces: list(q.namespaces), layers });
  },
  map: (c, config, q) => map(c, config, { clusters: list(q.clusters), namespaces: list(q.namespaces), kinds: list(q.kinds) ?? [] }),
};

export function defineRoutes(router: IRouter, config: MapConfig, logger: Logger) {
  for (const [name, handler] of Object.entries(handlers)) {
    router.get({ path: `${API_BASE}/${name}`, validate: { query: schema.object({}, { unknowns: 'allow' }) } }, async (context, request, response) => {
      try {
        return response.ok({ body: await handler(context.core.opensearch.client.asCurrentUser, config, request.query as Query) });
      } catch (e: any) {
        const statusCode = e?.meta?.statusCode && e.meta.statusCode >= 400 ? e.meta.statusCode : 500;
        if (statusCode >= 500) logger.error(`${name}: ${e?.stack ?? e}`);
        return response.customError({ statusCode, body: { message: e?.meta?.body?.error?.root_cause?.[0]?.reason ?? e?.message ?? String(e) } });
      }
    });
  }
}
