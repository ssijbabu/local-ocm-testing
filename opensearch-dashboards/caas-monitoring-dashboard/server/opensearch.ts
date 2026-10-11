// Query helpers over the OpenTelemetry metrics the gateway's opensearch exporter indexes: one
// document per data point, { name, value@double | value@int, @timestamp, resource.*, attributes.* }.
// Each helper answers what a PromQL instant query answered for the Grafana version of this app
// (latest value per series, increase over a window, per-interval rate), returning rows of
// labels + value, where labels are the data point's resource and attribute values keyed by their
// OpenTelemetry names (k8s.pod.name, verb, ...).
import type { OpenSearchClient } from '../../../src/core/server';

export interface Row {
  labels: Record<string, string>;
  value: number | undefined;
}

export interface SeriesPoints {
  labels: Record<string, string>;
  points: Array<[number, number]>;
}

// Aggregatable (keyword) field for a resource attribute / data point attribute.
export const res = (attr: string) => `resource.${attr}.keyword`;
export const attr = (name: string) => `attributes.${name}.keyword`;

export const CLUSTER = res('k8s.cluster.name');
export const NODE = res('k8s.node.name');
export const NAMESPACE = res('k8s.namespace.name');
export const POD_UID = res('k8s.pod.uid');
export const CONTAINER = res('k8s.container.name');

const SOURCE = ['name', 'resource', 'attributes', 'value@double', 'value@int', '@timestamp'];

export function labelsOf(src: any): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const part of [src?.resource, src?.attributes]) {
    for (const [k, v] of Object.entries(part ?? {})) {
      if (v !== null && v !== undefined && typeof v !== 'object') {
        labels[k] = String(v);
      }
    }
  }
  return labels;
}

function valueOf(src: any): number | undefined {
  const v = src?.['value@double'] ?? src?.['value@int'];
  return typeof v === 'number' ? v : undefined;
}

function metricFilter(metric: string | string[], windowMinutes: number, extra: object[] = []) {
  return {
    bool: {
      filter: [
        Array.isArray(metric) ? { terms: { 'name.keyword': metric } } : { term: { 'name.keyword': metric } },
        { range: { '@timestamp': { gte: `now-${windowMinutes}m` } } },
        ...extra,
      ],
    },
  };
}

// One bucket per distinct combination of `keys` (terms for one key, multi_terms for several).
function bucketsBy(keys: string[], aggs: object) {
  const size = 10000;
  return keys.length === 1
    ? { terms: { field: keys[0], size }, aggs }
    : { multi_terms: { terms: keys.map((field) => ({ field })), size }, aggs };
}

export async function search(client: OpenSearchClient, index: string, body: object): Promise<any> {
  try {
    const { body: result } = await client.search({ index, ignore_unavailable: true, body } as any);
    return result;
  } catch (e: any) {
    // No index yet (nothing exported so far) reads as no data, not as an error.
    if (e?.meta?.body?.error?.type === 'index_not_found_exception') {
      return {};
    }
    throw e;
  }
}

// Latest data point per series — the equivalent of a PromQL instant query. A series is one
// combination of `keys`; windowMinutes bounds how stale "latest" may be (the collectors report
// every 30s, so a series with nothing in the window is gone: a deleted pod, a removed node).
export async function latest(
  client: OpenSearchClient,
  index: string,
  metric: string | string[],
  keys: string[],
  windowMinutes = 3
): Promise<Row[]> {
  const result = await search(client, index, {
    size: 0,
    query: metricFilter(metric, windowMinutes),
    aggs: {
      series: bucketsBy(keys, {
        top: { top_hits: { size: 1, sort: [{ '@timestamp': { order: 'desc' } }], _source: SOURCE } },
      }),
    },
  });
  return (result.aggregations?.series?.buckets ?? []).map((b: any) => {
    const src = b.top.hits.hits[0]?._source;
    return { labels: { ...labelsOf(src), __name: src?.name ?? '' }, value: valueOf(src) };
  });
}

// max - min per series over the window — increase() of a counter that only goes up while its
// series lives (container restart counts), with the latest point's labels.
export async function increase(
  client: OpenSearchClient,
  index: string,
  metric: string,
  keys: string[],
  windowMinutes: number
): Promise<Row[]> {
  const field = 'value@int';
  const result = await search(client, index, {
    size: 0,
    query: metricFilter(metric, windowMinutes),
    aggs: {
      series: bucketsBy(keys, {
        max_d: { max: { field: 'value@double' } },
        min_d: { min: { field: 'value@double' } },
        max_i: { max: { field } },
        min_i: { min: { field } },
        top: { top_hits: { size: 1, sort: [{ '@timestamp': { order: 'desc' } }], _source: ['resource', 'attributes'] } },
      }),
    },
  });
  return (result.aggregations?.series?.buckets ?? []).map((b: any) => {
    const max = b.max_i.value ?? b.max_d.value;
    const min = b.min_i.value ?? b.min_d.value;
    return {
      labels: labelsOf(b.top.hits.hits[0]?._source),
      value: typeof max === 'number' && typeof min === 'number' ? max - min : undefined,
    };
  });
}

// Per-second rate of a cumulative counter per series, one point per interval — rate() over a
// range query. Counter resets (a restarted API server) count from zero instead of going negative.
export async function rates(
  client: OpenSearchClient,
  index: string,
  metric: string,
  keys: string[],
  windowMinutes: number,
  intervalSeconds: number
): Promise<SeriesPoints[]> {
  const result = await search(client, index, {
    size: 0,
    query: metricFilter(metric, windowMinutes),
    aggs: {
      series: bucketsBy(keys, {
        // Sorted: a score-sorted top_hits here fails with a null scorer (filter context).
        top: { top_hits: { size: 1, sort: [{ '@timestamp': { order: 'desc' } }], _source: ['resource', 'attributes'] } },
        t: {
          date_histogram: { field: '@timestamp', fixed_interval: `${intervalSeconds}s`, min_doc_count: 1 },
          aggs: { v: { max: { field: 'value@double' } } },
        },
      }),
    },
  });
  return (result.aggregations?.series?.buckets ?? []).map((b: any) => {
    const raw: Array<[number, number]> = b.t.buckets
      .filter((p: any) => typeof p.v.value === 'number')
      .map((p: any) => [p.key, p.v.value]);
    const points: Array<[number, number]> = [];
    for (let i = 1; i < raw.length; i++) {
      const dt = (raw[i][0] - raw[i - 1][0]) / 1000;
      const dv = raw[i][1] >= raw[i - 1][1] ? raw[i][1] - raw[i - 1][1] : raw[i][1];
      points.push([raw[i][0], dt > 0 ? dv / dt : 0]);
    }
    return { labels: labelsOf(b.top.hits.hits[0]?._source), points };
  });
}

// Raw documents (newest first) — for logs, which have no value to aggregate.
export async function documents(client: OpenSearchClient, index: string, query: object, size: number): Promise<any[]> {
  const result = await search(client, index, { size, query, sort: [{ '@timestamp': { order: 'desc' } }] });
  return (result.hits?.hits ?? []).map((h: any) => h._source);
}
