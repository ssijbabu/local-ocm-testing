// The containers' logs, as the agents tail them (filelog, one document per line) into the
// fleet-logs-YYYY.MM.DD indices.
import type { OpenSearchClient } from '../../../src/core/server';
import { LogQuery, SourceField, lineFields, lineLevel, lineMatches, needsLineFilter, parseLogQuery } from '../common/logquery';
import type { FleetConfig } from '.';
import { search } from './store';

const FIELD: Record<SourceField, string> = {
  cluster: 'resource.k8s.cluster.name.keyword',
  namespace: 'resource.k8s.namespace.name.keyword',
  pod: 'resource.k8s.pod.name.keyword',
  container: 'resource.k8s.container.name.keyword',
  stream: 'attributes.log.iostream.keyword',
  node: 'resource.k8s.node.name.keyword',
};

export interface LogScope {
  clusters?: string[];
  namespaces?: string[];
  // One pod (by uid, so a pod of the same name in another cluster isn't mixed in) and container.
  podUid?: string;
  pods?: string[];
  container?: string;
  // Pods of a workload: resource.k8s.<kind>.name, set by the k8sattributes processor.
  workload?: { kind: string; name: string };
  node?: string;
}

export interface LogLine {
  id: string;
  time: string;
  cluster: string;
  namespace: string;
  pod: string;
  podUid: string;
  container: string;
  node: string;
  stream: string;
  restart: string;
  line: string;
  level?: string;
}

const WORKLOAD_FIELDS: Record<string, string> = {
  Deployment: 'resource.k8s.deployment.name.keyword',
  StatefulSet: 'resource.k8s.statefulset.name.keyword',
  DaemonSet: 'resource.k8s.daemonset.name.keyword',
  ReplicaSet: 'resource.k8s.replicaset.name.keyword',
  Job: 'resource.k8s.job.name.keyword',
  CronJob: 'resource.k8s.cronjob.name.keyword',
};

const wildcard = (field: string, v: string) => (v.includes('*') ? { wildcard: { [field]: { value: v, case_insensitive: true } } } : { term: { [field]: v } });

function baseQuery(scope: LogScope, q: LogQuery, range: object) {
  const filter: object[] = [{ range: { '@timestamp': range } }];
  const must_not: object[] = [];
  if (scope.clusters?.length) filter.push({ terms: { [FIELD.cluster]: scope.clusters } });
  if (scope.namespaces?.length) filter.push({ terms: { [FIELD.namespace]: scope.namespaces } });
  if (scope.pods?.length) filter.push({ terms: { [FIELD.pod]: scope.pods } });
  if (scope.podUid) filter.push({ term: { 'resource.k8s.pod.uid.keyword': scope.podUid } });
  if (scope.container) filter.push({ term: { [FIELD.container]: scope.container } });
  if (scope.node) filter.push({ term: { [FIELD.node]: scope.node } });
  if (scope.workload && WORKLOAD_FIELDS[scope.workload.kind]) filter.push({ term: { [WORKLOAD_FIELDS[scope.workload.kind]]: scope.workload.name } });
  for (const s of q.sources) (s.negate ? must_not : filter).push(wildcard(FIELD[s.field], s.value));
  // Text: OpenSearch matches words; lineMatches checks substrings exactly afterwards.
  for (const t of q.include) filter.push({ match_phrase: { body: t } });
  for (const t of q.exclude) if (/^\w+$/.test(t)) must_not.push({ match_phrase: { body: t } });
  return { bool: { filter, must_not } };
}

function toLine(h: any): LogLine {
  const s = h._source;
  const r = s.resource ?? {};
  const a = s.attributes ?? {};
  const line = typeof s.body === 'string' ? s.body : JSON.stringify(s.body);
  return {
    id: h._id,
    time: s['@timestamp'],
    cluster: r['k8s.cluster.name'] ?? '',
    namespace: r['k8s.namespace.name'] ?? '',
    pod: r['k8s.pod.name'] ?? '',
    podUid: r['k8s.pod.uid'] ?? '',
    container: r['k8s.container.name'] ?? '',
    node: r['k8s.node.name'] ?? '',
    stream: a['log.iostream'] ?? '',
    restart: r['k8s.container.restart_count'] ?? '',
    line,
    level: lineLevel(line, lineFields(line)),
  };
}

const intervalFor = (ms: number) => {
  const target = ms / 60;
  for (const s of [1, 5, 10, 30, 60, 120, 300, 600, 1800, 3600, 10800, 21600, 43200, 86400]) if (s * 1000 >= target) return s;
  return 86400;
};

export async function logs(
  client: OpenSearchClient,
  config: FleetConfig,
  scope: LogScope,
  query: string,
  from: number,
  to: number,
  limit: number,
  order: 'desc' | 'asc' = 'desc'
) {
  const q = parseLogQuery(query);
  const range = { gte: new Date(from).toISOString(), lte: new Date(to).toISOString() };
  const bq = baseQuery(scope, q, range);
  const filtered = needsLineFilter(q) || q.include.length > 0 || q.exclude.length > 0;
  const interval = intervalFor(to - from);
  // Line filters need more lines than shown: scan up to 10 000 and filter.
  const scan = needsLineFilter(q) || q.exclude.length > 0 ? 10000 : limit;
  const result = await search(client, config.containerLogsIndex, {
    size: scan,
    query: bq,
    sort: [{ '@timestamp': { order } }],
    track_total_hits: true,
    aggs: {
      histogram: {
        date_histogram: { field: '@timestamp', fixed_interval: `${interval}s`, min_doc_count: 0, extended_bounds: { min: from, max: to } },
        aggs: { stderr: { filter: { term: { [FIELD.stream]: 'stderr' } } } },
      },
      sources: {
        multi_terms: { terms: [{ field: FIELD.cluster }, { field: FIELD.namespace }, { field: FIELD.pod }, { field: FIELD.container }], size: 500 },
        aggs: { last: { max: { field: '@timestamp' } }, stderr: { filter: { term: { [FIELD.stream]: 'stderr' } } } },
      },
    },
  });
  const hits: any[] = result.hits?.hits ?? [];
  const all = hits.map(toLine);
  const matched = filtered ? all.filter((l) => lineMatches(q, l.line)) : all;
  const total = result.hits?.total?.value ?? 0;
  // With line filters, the histogram counts the matched lines among those scanned.
  let histogram: Array<{ t: number; count: number; errors: number }>;
  if (needsLineFilter(q) || q.exclude.length > 0) {
    const buckets = new Map<number, { t: number; count: number; errors: number }>();
    for (let t = Math.floor(from / (interval * 1000)) * interval * 1000; t <= to; t += interval * 1000) buckets.set(t, { t, count: 0, errors: 0 });
    for (const l of matched) {
      const t = Math.floor(Date.parse(l.time) / (interval * 1000)) * interval * 1000;
      const b = buckets.get(t);
      if (b) {
        b.count++;
        if (l.level === 'error') b.errors++;
      }
    }
    histogram = Array.from(buckets.values());
  } else {
    histogram = (result.aggregations?.histogram?.buckets ?? []).map((b: any) => ({ t: b.key, count: b.doc_count, errors: b.stderr.doc_count }));
  }
  return {
    lines: matched.slice(0, limit),
    // Lines matching before line filters (OpenSearch's count), how many were scanned, matched.
    total,
    scanned: hits.length,
    matched: matched.length,
    truncated: matched.length > limit || (scan === 10000 && total > hits.length),
    lineFiltered: needsLineFilter(q) || q.exclude.length > 0,
    interval,
    histogram,
    histogramOf: needsLineFilter(q) || q.exclude.length > 0 ? 'matched lines among scanned' : 'all lines (stderr as errors)',
    sources: (result.aggregations?.sources?.buckets ?? []).map((b: any) => ({
      cluster: b.key[0],
      namespace: b.key[1],
      pod: b.key[2],
      container: b.key[3],
      lines: b.doc_count,
      stderr: b.stderr.doc_count,
      last: b.last.value,
    })),
    errors: q.errors,
  };
}

// The lines just before and after one line, from the same container.
export async function around(client: OpenSearchClient, config: FleetConfig, podUid: string, container: string, time: string, n = 50) {
  const filter = [{ term: { 'resource.k8s.pod.uid.keyword': podUid } }, { term: { [FIELD.container]: container } }];
  const [before, after] = await Promise.all([
    search(client, config.containerLogsIndex, { size: n, query: { bool: { filter: [...filter, { range: { '@timestamp': { lt: time } } }] } }, sort: [{ '@timestamp': { order: 'desc' } }] }),
    search(client, config.containerLogsIndex, { size: n + 1, query: { bool: { filter: [...filter, { range: { '@timestamp': { gte: time } } }] } }, sort: [{ '@timestamp': { order: 'asc' } }] }),
  ]);
  return { lines: [...(before.hits?.hits ?? []).reverse(), ...(after.hits?.hits ?? [])].map(toLine) };
}

// The containers that wrote logs in the window (for the source picker).
export async function sources(client: OpenSearchClient, config: FleetConfig, scope: LogScope, minutes: number) {
  const result = await search(client, config.containerLogsIndex, {
    size: 0,
    query: baseQuery(scope, parseLogQuery(''), { gte: `now-${minutes}m` }),
    aggs: { s: { multi_terms: { terms: [{ field: FIELD.cluster }, { field: FIELD.namespace }, { field: FIELD.pod }, { field: FIELD.container }], size: 2000 } } },
  });
  return (result.aggregations?.s?.buckets ?? []).map((b: any) => ({ cluster: b.key[0], namespace: b.key[1], pod: b.key[2], container: b.key[3], lines: b.doc_count }));
}
