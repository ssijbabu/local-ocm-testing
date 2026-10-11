// Reading the fleet from OpenSearch. The cluster collectors pull every object of a kind every minute
// or two (k8sobjects) and write each one as a document: its JSON in `body`, the kind in
// attributes.k8s.resource.name, the cluster in resource.k8s.cluster.name.
//
// "Current" objects are those of each cluster's newest pull of that kind: an object missing from it
// was deleted. A cluster whose newest pull is older than three intervals has stopped reporting; its
// objects are still returned, marked stale.
import type { OpenSearchClient } from '../../../src/core/server';
// How often the cluster collector pulls each kind (seconds); others default to a minute.
const INTERVAL: Record<string, number> = Object.fromEntries(
  ['replicasets', 'poddisruptionbudgets', 'services', 'ingresses', 'networkpolicies', 'configmaps', 'serviceaccounts', 'resourcequotas', 'persistentvolumeclaims', 'persistentvolumes', 'storageclasses', 'namespaces'].map((r) => [r, 120])
);

export interface ObjectRef {
  cluster: string;
  resource: string;
  namespace: string;
  name: string;
}

export const CLUSTER = 'resource.k8s.cluster.name.keyword';
export const NAMESPACE = 'resource.k8s.namespace.name.keyword';
export const RESOURCE = 'attributes.k8s.resource.name.keyword';

// Objects of one pull arrive within seconds of each other; pulls of a kind are a minute or more apart.
const PULL_SPREAD_MS = 50_000;

export async function search(client: OpenSearchClient, index: string, body: object): Promise<any> {
  try {
    const { body: result } = await client.search({ index, ignore_unavailable: true, allow_no_indices: true, body } as any);
    return result;
  } catch (e: any) {
    if (e?.meta?.body?.error?.type === 'index_not_found_exception') return {};
    throw e;
  }
}

export interface Obj {
  cluster: string;
  resource: string;
  environment?: string;
  // When the collector pulled it.
  seen: number;
  stale: boolean;
  obj: any;
  // Collector-added attributes (e.g. a ConfigMap's key names).
  attributes: Record<string, any>;
}

export function parse(doc: any): Obj | undefined {
  let obj: any;
  try {
    obj = typeof doc.body === 'string' ? JSON.parse(doc.body) : doc.body;
  } catch {
    return undefined;
  }
  // Watched kinds (events) arrive as watch events: { type: ADDED | MODIFIED | DELETED, object }.
  if (obj && !obj.metadata && obj.object?.metadata) obj = obj.object;
  const cluster = doc.resource?.['k8s.cluster.name'];
  const resource = doc.attributes?.['k8s.resource.name'];
  if (!cluster || !resource || !obj?.metadata?.name) return undefined;
  return {
    cluster,
    resource,
    environment: doc.resource?.['deployment.environment.name'],
    seen: Date.parse(doc['@timestamp']),
    stale: false,
    obj,
    attributes: doc.attributes ?? {},
  };
}

const windowMs = (resource: string) => Math.max(3 * 60_000, 3 * (INTERVAL[resource] ?? 60) * 1000 + 30_000);

export interface Scope {
  clusters?: string[];
  namespaces?: string[];
  // Only objects matching these terms on the body text (a cheap pre-filter; checked again exactly).
  bodyPhrases?: string[];
}

// The current objects of one kind: the latest copy of each object in each cluster's newest pull.
export async function currentObjects(client: OpenSearchClient, index: string, resource: string, scope: Scope = {}): Promise<Obj[]> {
  const span = windowMs(resource);
  const filter: object[] = [{ term: { [RESOURCE]: resource } }, { range: { '@timestamp': { gte: `now-${Math.round(span / 1000)}s` } } }];
  if (scope.clusters?.length) filter.push({ terms: { [CLUSTER]: scope.clusters } });
  if (scope.namespaces?.length) filter.push({ terms: { [NAMESPACE]: scope.namespaces } });
  for (const p of scope.bodyPhrases ?? []) filter.push({ match_phrase: { body: p } });
  const result = await search(client, index, { size: 10000, query: { bool: { filter } }, sort: [{ '@timestamp': { order: 'desc' } }] });
  const newest = new Map<string, number>();
  const seen = new Set<string>();
  const out: Obj[] = [];
  const now = Date.now();
  for (const h of result.hits?.hits ?? []) {
    const d = parse(h._source);
    if (!d) continue;
    if (!newest.has(d.cluster)) newest.set(d.cluster, d.seen);
    const key = `${d.cluster}/${d.obj.metadata.namespace ?? ''}/${d.obj.metadata.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (d.seen >= newest.get(d.cluster)! - PULL_SPREAD_MS) {
      d.stale = now - newest.get(d.cluster)! > span;
      out.push(d);
    }
  }
  return out;
}

// One object's current copy.
export async function currentObject(client: OpenSearchClient, index: string, ref: ObjectRef): Promise<Obj | undefined> {
  const all = await currentObjects(client, index, ref.resource, {
    clusters: [ref.cluster],
    namespaces: ref.namespace ? [ref.namespace] : undefined,
    bodyPhrases: [`"name":"${ref.name}"`],
  });
  return all.find((o) => o.obj.metadata.name === ref.name && (o.obj.metadata.namespace ?? '') === ref.namespace);
}

// Every copy of one object over a time range (oldest first), one per pull.
export async function objectVersions(client: OpenSearchClient, index: string, ref: ObjectRef, hours: number): Promise<Obj[]> {
  const filter: object[] = [
    { term: { [RESOURCE]: ref.resource } },
    { term: { [CLUSTER]: ref.cluster } },
    { match_phrase: { body: `"name":"${ref.name}"` } },
    { range: { '@timestamp': { gte: `now-${hours}h` } } },
  ];
  if (ref.namespace) filter.push({ term: { [NAMESPACE]: ref.namespace } });
  const result = await search(client, index, { size: 5000, query: { bool: { filter } }, sort: [{ '@timestamp': { order: 'asc' } }] });
  return (result.hits?.hits ?? [])
    .map((h: any) => parse(h._source))
    .filter((d: Obj | undefined): d is Obj => !!d && d.obj.metadata.name === ref.name && (d.obj.metadata.namespace ?? '') === ref.namespace);
}

// Which kinds each cluster reports, with a sample document per kind (for kinds not in the catalog).
export async function reportedKinds(client: OpenSearchClient, index: string) {
  const result = await search(client, index, {
    size: 0,
    query: { range: { '@timestamp': { gte: 'now-10m' } } },
    aggs: {
      kinds: {
        terms: { field: RESOURCE, size: 500 },
        aggs: {
          clusters: { terms: { field: CLUSTER, size: 500 }, aggs: { sample: { top_hits: { size: 1, sort: [{ '@timestamp': { order: 'desc' } }], _source: ['body'] } } } },
        },
      },
    },
  });
  return (result.aggregations?.kinds?.buckets ?? []).map((b: any) => {
    let sample: any;
    try {
      sample = JSON.parse(b.clusters.buckets[0]?.sample?.hits?.hits?.[0]?._source?.body ?? '{}');
    } catch {
      sample = {};
    }
    return {
      resource: b.key as string,
      clusters: (b.clusters.buckets as any[]).map((c) => ({ cluster: c.key as string, docs: c.doc_count as number })),
      apiVersion: sample.apiVersion ?? '',
      kind: sample.kind ?? '',
      namespaced: !!sample.metadata?.namespace,
    };
  });
}

// The newest data point per series of a metric (keys: fields to group by), within `minutes`.
export async function latestMetric(client: OpenSearchClient, index: string, metric: string, keys: string[], filter: object[] = [], minutes = 3) {
  const result = await search(client, index, {
    size: 0,
    query: { bool: { filter: [{ term: { 'name.keyword': metric } }, { range: { '@timestamp': { gte: `now-${minutes}m` } } }, ...filter] } },
    aggs: {
      s: {
        multi_terms: { terms: keys.map((field) => ({ field })), size: 10000 },
        aggs: { top: { top_hits: { size: 1, sort: [{ '@timestamp': { order: 'desc' } }], _source: ['value@double', 'value@int'] } } },
      },
    },
  });
  return (result.aggregations?.s?.buckets ?? []).map((b: any) => {
    const src = b.top.hits.hits[0]?._source ?? {};
    return { key: b.key as string[], value: (src['value@double'] ?? src['value@int']) as number | undefined };
  });
}

export function valueOfDoc(src: any): number | undefined {
  const v = src?.['value@double'] ?? src?.['value@int'];
  return typeof v === 'number' ? v : undefined;
}
