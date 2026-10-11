// Fleet Atlas's API: GET routes under /api/fleet_atlas/, read-only, answered from OpenSearch with the
// signed-in user's permissions.
import { schema } from '@osd/config-schema';
import type { IRouter, Logger, OpenSearchClient } from '../../../src/core/server';
import { API_BASE } from '../common';
import type { AtlasConfig } from '.';
import { changes, cluster, fleet, policies, searchWorkloads } from './atlas';

type Query = Record<string, string | undefined>;
const list = (v?: string) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined);

const handlers: Record<string, (c: OpenSearchClient, config: AtlasConfig, q: Query) => Promise<object>> = {
  fleet: (c, config, q) => fleet(c, config, q.changes === 'true'),
  cluster: async (c, config, q) => {
    if (!q.name) throw Object.assign(new Error('name is needed'), { meta: { statusCode: 400 } });
    return cluster(c, config, q.name);
  },
  policies: async (c, config, q) => ({ policies: await policies(c, config, list(q.clusters)) }),
  changes: async (c, config, q) => ({ changes: await changes(c, config, { minutes: Number(q.minutes) || 60, clusters: list(q.clusters) }) }),
  search: async (c, config, q) => ({ results: await searchWorkloads(c, config, q.q ?? '') }),
};

export function defineRoutes(router: IRouter, config: AtlasConfig, logger: Logger) {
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
