// Fleet Console's API: GET routes under /api/fleet_console/, all read-only, all answered from
// OpenSearch with the signed-in user's own permissions (asCurrentUser).
import { schema } from '@osd/config-schema';
import type { IRouter, Logger, OpenSearchClient } from '../../../src/core/server';
import { API_BASE, ObjectRef, parseRefKey } from '../common';
import { Layout, validateLayout } from '../common/layout';
import { validateFluxSettings } from '../common/flux';
import { validatePolicySettings } from '../common/policies';
import { validateHelmSettings } from '../common/helm';
import { validateOcmSettings } from '../common/ocm';
import { validateOtelSettings } from '../common/otel';
import type { PageSettings } from '../common/settings';
import { GroupSettings, validateGroupSettings } from '../common/groups';
import type { FleetConfig } from '.';
import { compare, copiesOf, details, history } from './details';
import { around, logs, sources } from './logs';
import { catalog, clusters, eventRow, events, table } from './objects';
import { currentObjects } from './store';
import { attention, clusterGroups, flux, helm, otelView, policyView, metricLabels, metricNames, metricSeries, ocm, searchObjects, usage } from './views';

type Query = Record<string, string | undefined>;
type Handler = (client: OpenSearchClient, config: FleetConfig, q: Query) => Promise<object>;

const list = (v?: string) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
const num = (v: string | undefined, def: number, min: number, max: number) => Math.min(max, Math.max(min, Number(v) || def));

function bad(message: string): never {
  throw Object.assign(new Error(message), { meta: { statusCode: 400 } });
}

function ref(q: Query): ObjectRef {
  const r = q.key ? parseRefKey(q.key) : q.cluster && q.resource && q.name ? { cluster: q.cluster, resource: q.resource, namespace: q.namespace ?? '', name: q.name } : undefined;
  return r ?? bad('An object is needed: key=<cluster>/<resource>/<namespace>/<name>');
}

const handlers: Record<string, Handler> = {
  async clusters(client, config) {
    return { hub: config.hubCluster, clusters: await clusters(client, config) };
  },

  async catalog(client, config) {
    return { kinds: await catalog(client, config) };
  },

  async namespaces(client, config, q) {
    const objs = await currentObjects(client, config.logsIndex, 'namespaces', { clusters: list(q.clusters) });
    const byName = new Map<string, string[]>();
    for (const o of objs) byName.set(o.obj.metadata.name, [...(byName.get(o.obj.metadata.name) ?? []), o.cluster]);
    return { namespaces: Array.from(byName.entries()).map(([name, cs]) => ({ name, clusters: cs.sort() })).sort((a, b) => a.name.localeCompare(b.name)) };
  },

  async objects(client, config, q) {
    if (!q.resource) bad('resource is needed');
    return table(client, config, q.resource!, { clusters: list(q.clusters), namespaces: list(q.namespaces) }, q.problems === 'true');
  },

  async object(client, config, q) {
    return details(client, config, ref(q));
  },

  async history(client, config, q) {
    return history(client, config, ref(q), num(q.hours, 24, 1, 72));
  },

  // Either the copies of one object across clusters (resource, namespace, name), or given objects (keys).
  async compare(client, config, q) {
    let refs: ObjectRef[];
    if (q.keys) refs = list(q.keys).map((k) => parseRefKey(k) ?? bad(`Not an object: ${k}`));
    else if (q.resource && q.name) refs = await copiesOf(client, config, q.resource, q.namespace ?? '', q.name, list(q.clusters));
    else bad('keys, or resource and name, are needed');
    if (refs!.length > 12) bad('At most 12 objects can be compared');
    return compare(client, config, refs!, q.all === 'true');
  },

  async attention(client, config, q) {
    return attention(client, config, list(q.clusters), list(q.namespaces));
  },

  async events(client, config, q) {
    const minutes = num(q.minutes, 60, 5, 7 * 24 * 60);
    const r = q.kind && q.name && q.cluster ? { cluster: q.cluster, kind: q.kind, name: q.name, namespace: q.namespace } : undefined;
    const evs = await events(client, config, { clusters: list(q.clusters), namespaces: list(q.namespaces), type: q.type, object: r, text: q.text }, minutes, 5000);
    return { minutes, events: evs, rows: evs.map(eventRow) };
  },

  async logs(client, config, q) {
    const to = q.to ? Date.parse(q.to) : Date.now();
    const from = q.from ? Date.parse(q.from) : to - num(q.minutes, 15, 1, 3 * 24 * 60) * 60_000;
    if (!isFinite(from) || !isFinite(to) || from >= to) bad('Bad time range');
    const scope = {
      clusters: list(q.clusters),
      namespaces: list(q.namespaces),
      pods: list(q.pods),
      podUid: q.podUid,
      container: q.container,
      node: q.node,
      workload: q.workloadKind && q.workloadName ? { kind: q.workloadKind, name: q.workloadName } : undefined,
    };
    return logs(client, config, scope, q.q ?? '', from, to, num(q.limit, 500, 10, 5000), q.order === 'asc' ? 'asc' : 'desc');
  },

  async logcontext(client, config, q) {
    if (!q.podUid || !q.container || !q.time) bad('podUid, container and time are needed');
    return around(client, config, q.podUid!, q.container!, q.time!, num(q.n, 50, 5, 500));
  },

  async logsources(client, config, q) {
    return { sources: await sources(client, config, { clusters: list(q.clusters), namespaces: list(q.namespaces) }, num(q.minutes, 60, 5, 3 * 24 * 60)) };
  },

  async usage(client, config, q) {
    return usage(client, config, ref(q), num(q.minutes, 60, 5, 7 * 24 * 60));
  },

  async metricnames(client, config) {
    return { metrics: await metricNames(client, config) };
  },

  async metriclabels(client, config, q) {
    if (!q.metric) bad('metric is needed');
    return metricLabels(client, config, q.metric!);
  },

  async metric(client, config, q) {
    if (!q.metric) bad('metric is needed');
    const agg = q.agg === 'max' || q.agg === 'sum' ? q.agg : 'avg';
    return metricSeries(client, config, q.metric!, q.by ?? '', num(q.minutes, 60, 5, 7 * 24 * 60), list(q.clusters), num(q.top, 10, 1, 50), agg);
  },

  async policies(client, config, q) {
    return policyView(client, config, list(q.clusters));
  },

  async flux(client, config, q) {
    return flux(client, config, list(q.clusters));
  },

  async helm(client, config, q) {
    return helm(client, config, list(q.clusters));
  },

  async otel(client, config, q) {
    return otelView(client, config, list(q.clusters));
  },

  async groups(client, config) {
    return clusterGroups(client, config);
  },

  async ocm(client, config, q) {
    return ocm(client, config, list(q.clusters));
  },

  async search(client, config, q) {
    return searchObjects(client, config, q.q ?? '', list(q.clusters));
  },
};

export function defineRoutes(router: IRouter, config: FleetConfig, logger: Logger) {
  for (const [name, handler] of Object.entries(handlers)) {
    router.get(
      { path: `${API_BASE}/${name}`, validate: { query: schema.object({}, { unknowns: 'allow' }) } },
      async (context, request, response) => {
        try {
          const body = await handler(context.core.opensearch.client.asCurrentUser, config, request.query as Query);
          return response.ok({ body });
        } catch (e: any) {
          const statusCode = e?.meta?.statusCode && e.meta.statusCode >= 400 ? e.meta.statusCode : 500;
          if (statusCode >= 500) logger.error(`${name}: ${e?.stack ?? e}`);
          return response.customError({
            statusCode,
            body: { message: e?.meta?.body?.error?.root_cause?.[0]?.reason ?? e?.meta?.body?.error?.reason ?? e?.message ?? String(e) },
          });
        }
      }
    );
  }
}

// ── The sidebar layout (Settings → Sidebar categories) ───────────────────────────────────────

export const LAYOUT_TYPE = 'fleet-console-layout';
const LAYOUT_ID = 'sidebar';

const layoutSchema = schema.object({
  categories: schema.arrayOf(
    schema.object({ id: schema.string({ maxLength: 60 }), name: schema.string({ maxLength: 40 }), kinds: schema.arrayOf(schema.string({ maxLength: 120 }), { maxSize: 500 }) }),
    { maxSize: 50 }
  ),
  hidden: schema.arrayOf(schema.string({ maxLength: 120 }), { maxSize: 500 }),
});

export function defineLayoutRoutes(router: IRouter, logger: Logger) {
  const fail = (response: any, e: any) => {
    const statusCode = e?.output?.statusCode ?? (e?.meta?.statusCode >= 400 ? e.meta.statusCode : 500);
    if (statusCode >= 500) logger.error(`layout: ${e?.stack ?? e}`);
    return response.customError({ statusCode, body: { message: e?.message ?? String(e) } });
  };

  // The saved layout, or { layout: null } when none was saved (the built-in categories apply).
  router.get({ path: `${API_BASE}/layout`, validate: false }, async (context, _request, response) => {
    try {
      const so = await context.core.savedObjects.client.get<{ layout: string }>(LAYOUT_TYPE, LAYOUT_ID);
      return response.ok({ body: { layout: JSON.parse(so.attributes.layout) } });
    } catch (e: any) {
      if (e?.output?.statusCode === 404) return response.ok({ body: { layout: null } });
      return fail(response, e);
    }
  });

  router.put({ path: `${API_BASE}/layout`, validate: { body: layoutSchema } }, async (context, request, response) => {
    try {
      const layout: Layout = { ...(request.body as Layout), updatedAt: new Date().toISOString() };
      const problem = validateLayout(layout);
      if (problem) return response.badRequest({ body: { message: problem } });
      await context.core.savedObjects.client.create(LAYOUT_TYPE, { title: 'Fleet Console sidebar', layout: JSON.stringify(layout) }, { id: LAYOUT_ID, overwrite: true });
      return response.ok({ body: { layout } });
    } catch (e: any) {
      return fail(response, e);
    }
  });

  // Back to the built-in categories.
  router.delete({ path: `${API_BASE}/layout`, validate: false }, async (context, _request, response) => {
    try {
      await context.core.savedObjects.client.delete(LAYOUT_TYPE, LAYOUT_ID);
    } catch (e: any) {
      if (e?.output?.statusCode !== 404) return fail(response, e);
    }
    return response.ok({ body: { layout: null } });
  });
}

// ── Page settings (Settings → Flux, Settings → Policies) ─────────────────────────────────────
// Stored like the layout: saved objects of the same type, one per page (ids "flux", "policies").

const settingsSchema = schema.object({
  controllers: schema.arrayOf(schema.string({ maxLength: 80 }), { maxSize: 50 }),
  kpis: schema.arrayOf(schema.string({ maxLength: 80 }), { maxSize: 50 }),
});

const PAGES: Record<string, { title: string; validate: (s: PageSettings) => string | undefined }> = {
  flux: { title: 'Fleet Console Flux settings', validate: validateFluxSettings },
  policies: { title: 'Fleet Console Policies settings', validate: validatePolicySettings },
  helm: { title: 'Fleet Console Helm releases settings', validate: validateHelmSettings },
  ocm: { title: 'Fleet Console OCM settings', validate: validateOcmSettings },
  otel: { title: 'Fleet Console OpenTelemetry settings', validate: validateOtelSettings },
};

export function defineSettingsRoutes(router: IRouter, logger: Logger) {
  const fail = (response: any, e: any, id: string) => {
    const statusCode = e?.output?.statusCode ?? (e?.meta?.statusCode >= 400 ? e.meta.statusCode : 500);
    if (statusCode >= 500) logger.error(`${id} settings: ${e?.stack ?? e}`);
    return response.customError({ statusCode, body: { message: e?.message ?? String(e) } });
  };
  for (const [id, page] of Object.entries(PAGES)) {
    router.get({ path: `${API_BASE}/settings/${id}`, validate: false }, async (context, _request, response) => {
      try {
        const so = await context.core.savedObjects.client.get<{ layout: string }>(LAYOUT_TYPE, id);
        return response.ok({ body: { settings: JSON.parse(so.attributes.layout) } });
      } catch (e: any) {
        if (e?.output?.statusCode === 404) return response.ok({ body: { settings: null } });
        return fail(response, e, id);
      }
    });
    router.put({ path: `${API_BASE}/settings/${id}`, validate: { body: settingsSchema } }, async (context, request, response) => {
      try {
        const settings: PageSettings = { ...(request.body as PageSettings), updatedAt: new Date().toISOString() };
        const problem = page.validate(settings);
        if (problem) return response.badRequest({ body: { message: problem } });
        await context.core.savedObjects.client.create(LAYOUT_TYPE, { title: page.title, layout: JSON.stringify(settings) }, { id, overwrite: true });
        return response.ok({ body: { settings } });
      } catch (e: any) {
        return fail(response, e, id);
      }
    });
    router.delete({ path: `${API_BASE}/settings/${id}`, validate: false }, async (context, _request, response) => {
      try {
        await context.core.savedObjects.client.delete(LAYOUT_TYPE, id);
      } catch (e: any) {
        if (e?.output?.statusCode !== 404) return fail(response, e, id);
      }
      return response.ok({ body: { settings: null } });
    });
  }
}

// ── Cluster groups settings (Settings → Cluster groups) ──────────────────────────────────────

const groupsSchema = schema.object({
  sources: schema.object({
    builtin: schema.boolean(),
    environment: schema.boolean(),
    clusterSets: schema.boolean(),
    placements: schema.boolean(),
    labels: schema.boolean(),
    custom: schema.boolean(),
  }),
  labelKeys: schema.arrayOf(schema.string({ maxLength: 253 }), { maxSize: 50 }),
  custom: schema.arrayOf(schema.object({ name: schema.string({ maxLength: 60 }), clusters: schema.arrayOf(schema.string({ maxLength: 253 }), { maxSize: 1000 }) }), { maxSize: 200 }),
});

export function defineGroupSettingsRoutes(router: IRouter, logger: Logger) {
  const ID = 'clustergroups';
  const fail = (response: any, e: any) => {
    const statusCode = e?.output?.statusCode ?? (e?.meta?.statusCode >= 400 ? e.meta.statusCode : 500);
    if (statusCode >= 500) logger.error(`cluster groups: ${e?.stack ?? e}`);
    return response.customError({ statusCode, body: { message: e?.message ?? String(e) } });
  };
  router.get({ path: `${API_BASE}/settings/${ID}`, validate: false }, async (context, _request, response) => {
    try {
      const so = await context.core.savedObjects.client.get<{ layout: string }>(LAYOUT_TYPE, ID);
      return response.ok({ body: { settings: JSON.parse(so.attributes.layout) } });
    } catch (e: any) {
      if (e?.output?.statusCode === 404) return response.ok({ body: { settings: null } });
      return fail(response, e);
    }
  });
  router.put({ path: `${API_BASE}/settings/${ID}`, validate: { body: groupsSchema } }, async (context, request, response) => {
    try {
      const settings: GroupSettings = { ...(request.body as GroupSettings), updatedAt: new Date().toISOString() };
      const problem = validateGroupSettings(settings);
      if (problem) return response.badRequest({ body: { message: problem } });
      await context.core.savedObjects.client.create(LAYOUT_TYPE, { title: 'Fleet Console cluster groups', layout: JSON.stringify(settings) }, { id: ID, overwrite: true });
      return response.ok({ body: { settings } });
    } catch (e: any) {
      return fail(response, e);
    }
  });
  router.delete({ path: `${API_BASE}/settings/${ID}`, validate: false }, async (context, _request, response) => {
    try {
      await context.core.savedObjects.client.delete(LAYOUT_TYPE, ID);
    } catch (e: any) {
      if (e?.output?.statusCode !== 404) return fail(response, e);
    }
    return response.ok({ body: { settings: null } });
  });
}
