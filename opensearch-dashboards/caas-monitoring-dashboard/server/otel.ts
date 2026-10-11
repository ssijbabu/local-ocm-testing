// The OpenTelemetry pipeline on every cluster, for the OpenTelemetry page:
//
//   collector pods (agent DaemonSet, cluster collector, hub gateway): the Pod and DaemonSet objects
//     (collectFleet), with usage and recent restarts;
//   each collector's own metrics (otelcol_*), which every collector pushes through the pipeline
//     every 30s (service.telemetry in flux/opentelemetry/*/values.yaml): what its receivers
//     accepted, refused or failed, what its exporters sent or failed to send, queue fill, uptime;
//   end-to-end freshness: when OpenSearch last received each cluster's data, per kind;
//   the otel-* HelmReleases (collectFlux).
import type { OpenSearchClient } from '../../../src/core/server';
import type { CaasConfig } from '.';
import { CLUSTER, attr, latest, res, search } from './opensearch';
import { PHASE_NAMES, collectFleet, currentObjects, quantity } from './fleet';
import { collectFlux } from './flux';

// The collectors run next to OpenSearch and Dashboards (flux/opentelemetry/*/helmrelease.yaml).
const NAMESPACE = 'observability';
const WINDOW_MINUTES = 15;
const SERVICE = res('service.name');
const POD = res('k8s.pod.name');

export type CollectorRole = 'agent' | 'cluster' | 'gateway';
const ROLES: CollectorRole[] = ['agent', 'cluster', 'gateway'];
const roleOf = (podName: string): CollectorRole | undefined => ROLES.find((r) => podName.startsWith(`otel-${r}-`));

type Signal = 'metrics' | 'logs' | 'traces';
const SIGNAL_SUFFIX: Record<Signal, string> = { metrics: 'metric_points', logs: 'log_records', traces: 'spans' };
type Counts = Record<Signal, number>;
const zero = (): Counts => ({ metrics: 0, logs: 0, traces: 0 });

export interface ComponentCounts {
  // A receiver or exporter of the collector (kubeletstats, otlp, opensearch, otlp_grpc/gateway...).
  name: string;
  kind: 'receiver' | 'exporter';
  // Over the last WINDOW_MINUTES, per signal. Receivers: accepted / refused / failed. Exporters:
  // sent / failed (send_failed + enqueue_failed).
  ok: Counts;
  refused: Counts;
  failed: Counts;
}

export interface CollectorRec {
  key: string;
  cluster: string;
  role: CollectorRole;
  pod: string;
  node: string;
  phase: string;
  running: boolean;
  restarts: number;
  cpuUsed: number;
  memUsed: number;
  // From its own metrics (undefined: none in the last 3 minutes — not reporting).
  reporting: boolean;
  uptimeSeconds?: number;
  rssBytes?: number;
  // Fullest exporter queue, as a share of its capacity (0..1).
  queueFill?: number;
  // Totals over WINDOW_MINUTES (exporters other than debug).
  accepted: number;
  refused: number;
  receiverFailed: number;
  sent: number;
  sendFailed: number;
  components: ComponentCounts[];
}

export interface FreshnessRec {
  cluster: string;
  // What the data is, and which collector sends it.
  signal: string;
  source: CollectorRole;
  lastSeen?: string;
}

// Increase of cumulative counters over the window, per collector pod and component — max - min of
// each series (a restarted collector is a new pod, so a new series).
async function counters(client: OpenSearchClient, index: string, names: string[], componentAttr: string) {
  const result = await search(client, index, {
    size: 0,
    query: { bool: { filter: [{ terms: { 'name.keyword': names } }, { range: { '@timestamp': { gte: `now-${WINDOW_MINUTES}m` } } }] } },
    aggs: {
      series: {
        multi_terms: {
          terms: [{ field: 'name.keyword' }, { field: CLUSTER }, { field: SERVICE }, { field: POD }, { field: attr(componentAttr), missing: '' }],
          size: 10000,
        },
        aggs: {
          max_d: { max: { field: 'value@double' } },
          min_d: { min: { field: 'value@double' } },
          max_i: { max: { field: 'value@int' } },
          min_i: { min: { field: 'value@int' } },
        },
      },
    },
  });
  return (result.aggregations?.series?.buckets ?? []).map((b: any) => {
    const [name, cluster, service, pod, component] = b.key as string[];
    const max = b.max_i.value ?? b.max_d.value;
    const min = b.min_i.value ?? b.min_d.value;
    return { name, cluster, service, pod, component, value: typeof max === 'number' && typeof min === 'number' ? max - min : 0 };
  });
}

// The newest data point per cluster matching `filter` (within the last hour).
async function lastSeen(client: OpenSearchClient, index: string, filter: object[]): Promise<Map<string, string>> {
  const result = await search(client, index, {
    size: 0,
    query: { bool: { filter: [...filter, { range: { '@timestamp': { gte: 'now-60m' } } }] } },
    aggs: { clusters: { terms: { field: CLUSTER, size: 1000 }, aggs: { last: { max: { field: '@timestamp' } } } } },
  });
  return new Map((result.aggregations?.clusters?.buckets ?? []).map((b: any) => [b.key, b.last.value_as_string]));
}

const metricNamed = (name: string) => [{ term: { 'name.keyword': name } }];

export async function collectOtel(client: OpenSearchClient, config: CaasConfig) {
  const m = config.metricsIndex;
  const signals = Object.keys(SIGNAL_SUFFIX) as Signal[];
  const receiverNames = (kind: string) => signals.map((s) => `otelcol_receiver_${kind}_${SIGNAL_SUFFIX[s]}`);
  const exporterNames = (kind: string) => signals.map((s) => `otelcol_exporter_${kind}_${SIGNAL_SUFFIX[s]}`);

  const [fleet, flux, received, exported, uptime, rss, queueSize, queueCap, kubelet, clusterMetrics, objects, telemetry] = await Promise.all([
    collectFleet(client, config),
    collectFlux(client, config),
    counters(client, m, [...receiverNames('accepted'), ...receiverNames('refused'), ...receiverNames('failed')], 'receiver'),
    counters(client, m, [...exporterNames('sent'), ...exporterNames('send_failed'), ...exporterNames('enqueue_failed')], 'exporter'),
    latest(client, m, 'otelcol_process_uptime', [CLUSTER, SERVICE, POD]),
    latest(client, m, 'otelcol_process_memory_rss', [CLUSTER, SERVICE, POD]),
    latest(client, m, 'otelcol_exporter_queue_size', [CLUSTER, SERVICE, POD, attr('exporter'), attr('data_type')]),
    latest(client, m, 'otelcol_exporter_queue_capacity', [CLUSTER, SERVICE, POD, attr('exporter'), attr('data_type')]),
    lastSeen(client, m, metricNamed('k8s.node.cpu.usage')),
    lastSeen(client, m, metricNamed('k8s.pod.phase')),
    lastSeen(client, config.logsIndex, [{ exists: { field: 'attributes.k8s.resource.name' } }]),
    lastSeen(client, m, metricNamed('otelcol_process_uptime')),
  ]);

  // ── Per collector pod: receivers and exporters ────────────────────────────
  const components = new Map<string, Map<string, ComponentCounts>>();
  const add = (rows: Awaited<ReturnType<typeof counters>>, kind: 'receiver' | 'exporter') => {
    for (const r of rows) {
      const podKey = `${r.cluster}/${r.pod}`;
      const byName = components.get(podKey) ?? new Map<string, ComponentCounts>();
      const c = byName.get(`${kind}/${r.component}`) ?? { name: r.component || '—', kind, ok: zero(), refused: zero(), failed: zero() };
      const signal = signals.find((s) => r.name.endsWith(SIGNAL_SUFFIX[s]))!;
      if (r.name.includes('_accepted_') || r.name.includes('_sent_')) c.ok[signal] += r.value;
      else if (r.name.includes('_refused_')) c.refused[signal] += r.value;
      else c.failed[signal] += r.value; // receiver failed, exporter send_failed / enqueue_failed
      byName.set(`${kind}/${r.component}`, c);
      components.set(podKey, byName);
    }
  };
  add(received, 'receiver');
  add(exported, 'exporter');

  const podLabelKey = (l: Record<string, string>) => `${l['k8s.cluster.name']}/${l['k8s.pod.name']}`;
  const uptimeByPod = new Map(uptime.map((r) => [podLabelKey(r.labels), r.value]));
  const rssByPod = new Map(rss.map((r) => [podLabelKey(r.labels), r.value]));
  const capacity = new Map(queueCap.map((r) => [`${podLabelKey(r.labels)}/${r.labels.exporter}/${r.labels.data_type}`, r.value ?? 0]));
  const fillByPod = new Map<string, number>();
  for (const r of queueSize) {
    const cap = capacity.get(`${podLabelKey(r.labels)}/${r.labels.exporter}/${r.labels.data_type}`);
    if (cap && cap > 0) {
      const k = podLabelKey(r.labels);
      fillByPod.set(k, Math.max(fillByPod.get(k) ?? 0, (r.value ?? 0) / cap));
    }
  }
  const sum = (c: Counts) => c.metrics + c.logs + c.traces;

  const collectors: CollectorRec[] = [];
  for (const p of fleet.pods) {
    const role = p.namespace === NAMESPACE ? roleOf(p.name) : undefined;
    if (!role) continue;
    const key = `${p.cluster}/${p.name}`;
    const comps = Array.from(components.get(key)?.values() ?? []).sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
    const receivers = comps.filter((c) => c.kind === 'receiver');
    // The debug exporter only logs a copy of what the real exporters send.
    const exporters = comps.filter((c) => c.kind === 'exporter' && c.name !== 'debug');
    collectors.push({
      key,
      cluster: p.cluster,
      role,
      pod: p.name,
      node: p.node,
      phase: p.phase !== undefined ? PHASE_NAMES[p.phase] ?? 'Unknown' : 'Unknown',
      running: p.phase === 2,
      restarts: p.restarts,
      cpuUsed: p.cpuUsed,
      memUsed: p.memUsed,
      reporting: uptimeByPod.has(key),
      uptimeSeconds: uptimeByPod.get(key),
      rssBytes: rssByPod.get(key),
      queueFill: fillByPod.get(key),
      accepted: receivers.reduce((n, c) => n + sum(c.ok), 0),
      refused: receivers.reduce((n, c) => n + sum(c.refused), 0),
      receiverFailed: receivers.reduce((n, c) => n + sum(c.failed), 0),
      sent: exporters.reduce((n, c) => n + sum(c.ok), 0),
      sendFailed: exporters.reduce((n, c) => n + sum(c.failed), 0),
      components: comps,
    });
  }

  // ── Agent DaemonSets: desired vs ready per cluster ─────────────────────────
  const agents = fleet.daemonsets
    .filter((d) => d.namespace === NAMESPACE && d.name.startsWith('otel-agent'))
    .map((d) => ({ cluster: d.cluster, desired: d.desired, ready: d.ready }));

  // ── The otel-* HelmReleases: which collectors each cluster should run ───────
  const releases = flux
    .filter((o) => o.kind === 'HelmRelease' && o.name.startsWith('otel-'))
    .map((o) => ({ cluster: o.cluster, name: o.name, role: o.name.replace(/^otel-/, '') as CollectorRole, status: o.status, revision: o.revision, message: o.message }));

  // ── End-to-end freshness: when each cluster's data last reached OpenSearch ──
  const clusterNames = fleet.clusters.map((c) => c.name);
  const freshness: FreshnessRec[] = [];
  for (const cluster of clusterNames) {
    freshness.push(
      { cluster, signal: 'Node & pod metrics', source: 'agent', lastSeen: kubelet.get(cluster) },
      { cluster, signal: 'Cluster metrics', source: 'cluster', lastSeen: clusterMetrics.get(cluster) },
      { cluster, signal: 'Objects & events', source: 'cluster', lastSeen: objects.get(cluster) },
      { cluster, signal: 'Collector telemetry', source: 'agent', lastSeen: telemetry.get(cluster) }
    );
  }

  return {
    clusters: fleet.clusters.map((c) => ({ name: c.name, environment: c.environment, clusterGroup: c.clusterGroup })),
    collectors: collectors.sort((a, b) => a.key.localeCompare(b.key)),
    agents,
    releases,
    freshness,
    windowMinutes: WINDOW_MINUTES,
  };
}

// ── Performance over time (the OpenTelemetry page's Performance tab) ─────────

interface ChartSeries {
  name: string;
  points: Array<[number, number]>;
}

interface RawSeries {
  name: string;
  cluster: string;
  service: string;
  pod: string;
  // The receiver/exporter, or the queue's data_type ('' when the metric has none).
  component: string;
  dataType: string;
  points: Array<[number, number]>;
}

// One series per metric × collector pod × component, bucketed by `intervalSeconds`: the bucket's
// latest value (max, for counters) or its average (gauges). Integer and float values both count.
async function rangeSeries(
  client: OpenSearchClient,
  index: string,
  names: string[],
  componentAttr: string | undefined,
  minutes: number,
  intervalSeconds: number,
  agg: 'max' | 'avg',
  filter: object[] = []
): Promise<RawSeries[]> {
  const result = await search(client, index, {
    size: 0,
    query: { bool: { filter: [{ terms: { 'name.keyword': names } }, { range: { '@timestamp': { gte: `now-${minutes}m` } } }, ...filter] } },
    aggs: {
      series: {
        multi_terms: {
          terms: [
            { field: 'name.keyword' },
            { field: CLUSTER },
            { field: SERVICE },
            { field: POD },
            { field: componentAttr ? attr(componentAttr) : 'name.keyword', missing: '' },
            { field: attr('data_type'), missing: '' },
          ],
          size: 10000,
        },
        aggs: {
          t: {
            date_histogram: { field: '@timestamp', fixed_interval: `${intervalSeconds}s`, min_doc_count: 1 },
            aggs: { d: { [agg]: { field: 'value@double' } }, i: { [agg]: { field: 'value@int' } } },
          },
        },
      },
    },
  });
  return (result.aggregations?.series?.buckets ?? []).map((b: any) => {
    const [name, cluster, service, pod, component, dataType] = b.key as string[];
    const points: Array<[number, number]> = b.t.buckets
      .map((p: any) => [p.key, p.i.value ?? p.d.value] as [number, unknown])
      .filter((p: [number, unknown]): p is [number, number] => typeof p[1] === 'number');
    return { name, cluster, service, pod, component: componentAttr ? component : '', dataType, points };
  });
}

// A cumulative counter's per-second rate between consecutive buckets (a reset counts from zero).
function toRate(points: Array<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 1; i < points.length; i++) {
    const dt = (points[i][0] - points[i - 1][0]) / 1000;
    const dv = points[i][1] >= points[i - 1][1] ? points[i][1] - points[i - 1][1] : points[i][1];
    out.push([points[i][0], dt > 0 ? dv / dt : 0]);
  }
  return out;
}

// Sums series that map to the same chart line, point by point (buckets share their timestamps).
function sumInto(series: RawSeries[], lineName: (s: RawSeries) => string | undefined, transform: (p: Array<[number, number]>) => Array<[number, number]>, scale = 1): ChartSeries[] {
  const lines = new Map<string, Map<number, number>>();
  for (const s of series) {
    const name = lineName(s);
    if (!name) continue;
    const acc = lines.get(name) ?? new Map<number, number>();
    for (const [t, v] of transform(s.points)) acc.set(t, (acc.get(t) ?? 0) + v * scale);
    lines.set(name, acc);
  }
  return Array.from(lines.entries())
    .map(([name, acc]) => ({ name, points: Array.from(acc.entries()).sort((a, b) => a[0] - b[0]) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const signalOf = (metric: string) => (metric.endsWith('metric_points') ? 'metrics' : metric.endsWith('log_records') ? 'logs' : 'traces');
const MIB = 1 / 2 ** 20;

// One collector pod's own metrics over time, for its side panel on the OpenTelemetry page.
export async function collectCollectorPerformance(client: OpenSearchClient, config: CaasConfig, requestedMinutes: number, cluster: string, pod: string) {
  const minutes = Math.min(24 * 60, Math.max(15, requestedMinutes || 60));
  const interval = minutes <= 60 ? 30 : minutes <= 360 ? 60 : 300;
  const m = config.metricsIndex;
  const kinds = (prefix: string, kind: string) => ['metric_points', 'log_records', 'spans'].map((x) => `${prefix}_${kind}_${x}`);
  const id = (p: Array<[number, number]>) => p;
  const only = [{ term: { [CLUSTER]: cluster } }, { term: { [POD]: pod } }];
  const q = (names: string[], component: string | undefined, agg: 'max' | 'avg') => rangeSeries(client, m, names, component, minutes, interval, agg, only);

  const [accepted, refused, sent, failed, queue, rss, heap, cpu] = await Promise.all([
    q(kinds('otelcol_receiver', 'accepted'), 'receiver', 'max'),
    q([...kinds('otelcol_receiver', 'refused'), ...kinds('otelcol_receiver', 'failed')], 'receiver', 'max'),
    q(kinds('otelcol_exporter', 'sent'), 'exporter', 'max'),
    q([...kinds('otelcol_exporter', 'send_failed'), ...kinds('otelcol_exporter', 'enqueue_failed')], 'exporter', 'max'),
    q(['otelcol_exporter_queue_size'], 'exporter', 'avg'),
    q(['otelcol_process_memory_rss'], undefined, 'avg'),
    q(['otelcol_process_runtime_heap_alloc_bytes'], undefined, 'avg'),
    q(['otelcol_process_cpu_seconds'], undefined, 'max'),
  ]);
  // The debug exporter only logs a copy of what the real exporters send.
  const real = (rows: RawSeries[]) => rows.filter((x) => x.component !== 'debug');

  return {
    minutes,
    interval,
    // Items per second, per signal: received by its receivers, sent by its exporters.
    received: sumInto(accepted, (x) => `received ${signalOf(x.name)}`, toRate),
    sent: sumInto(real(sent), (x) => `sent ${signalOf(x.name)}`, toRate),
    failed: [
      ...sumInto(real(failed), (x) => `send failed ${signalOf(x.name)}`, toRate),
      ...sumInto(refused, (x) => `receive refused/failed ${signalOf(x.name)}`, toRate),
    ],
    queue: sumInto(real(queue), (x) => `${x.component} ${x.dataType}`, id),
    memory: [...sumInto(rss, () => 'RSS', id, MIB), ...sumInto(heap, () => 'Go heap', id, MIB)],
    cpu: sumInto(cpu, () => 'CPU', toRate),
  };
}

// The hub gateway over time, for the OpenTelemetry page's Gateway performance tab: every gateway
// replica summed, plus what each cluster's collectors sent to it (the gateway's own metrics do not
// say who sent what).
export async function collectGatewayPerformance(client: OpenSearchClient, config: CaasConfig, requestedMinutes: number) {
  const minutes = Math.min(24 * 60, Math.max(15, requestedMinutes || 60));
  const interval = minutes <= 60 ? 30 : minutes <= 360 ? 60 : 300;
  const m = config.metricsIndex;
  const kinds = (prefix: string, kind: string) => ['metric_points', 'log_records', 'spans'].map((x) => `${prefix}_${kind}_${x}`);
  const id = (p: Array<[number, number]>) => p;
  const gateway = [{ term: { [SERVICE]: 'otel-gateway' } }];
  const q = (names: string[], component: string | undefined, agg: 'max' | 'avg', filter: object[] = gateway) => rangeSeries(client, m, names, component, minutes, interval, agg, filter);

  const [accepted, refused, sent, failed, queue, rss, heap, cpu, senders] = await Promise.all([
    q(kinds('otelcol_receiver', 'accepted'), 'receiver', 'max'),
    q([...kinds('otelcol_receiver', 'refused'), ...kinds('otelcol_receiver', 'failed')], 'receiver', 'max'),
    q(kinds('otelcol_exporter', 'sent'), 'exporter', 'max'),
    q([...kinds('otelcol_exporter', 'send_failed'), ...kinds('otelcol_exporter', 'enqueue_failed')], 'exporter', 'max'),
    q(['otelcol_exporter_queue_size'], 'exporter', 'avg'),
    q(['otelcol_process_memory_rss'], undefined, 'avg'),
    q(['otelcol_process_runtime_heap_alloc_bytes'], undefined, 'avg'),
    q(['otelcol_process_cpu_seconds'], undefined, 'max'),
    // Every other collector's exporter to the gateway.
    q(kinds('otelcol_exporter', 'sent'), 'exporter', 'max', [{ bool: { must_not: gateway } }]),
  ]);
  const real = (rows: RawSeries[]) => rows.filter((x) => x.component !== 'debug');
  const replicas = new Set([...rss, ...cpu].map((x) => `${x.cluster}/${x.pod}`)).size;

  return {
    minutes,
    interval,
    replicas,
    // Items per second into the gateway, by the cluster that sent them.
    incomingByCluster: sumInto(senders.filter((x) => x.component.includes('gateway')), (x) => x.cluster, toRate),
    received: sumInto(accepted, (x) => `received ${signalOf(x.name)}`, toRate),
    exported: sumInto(real(sent), (x) => `into OpenSearch ${signalOf(x.name)}`, toRate),
    failed: [
      ...sumInto(real(failed), (x) => `export failed ${signalOf(x.name)}`, toRate),
      ...sumInto(refused, (x) => `receive refused/failed ${signalOf(x.name)}`, toRate),
    ],
    queue: sumInto(real(queue), (x) => `${x.component} ${x.dataType}`, id),
    memory: [...sumInto(rss, () => 'RSS', id, MIB), ...sumInto(heap, () => 'Go heap', id, MIB)],
    cpu: sumInto(cpu, () => 'CPU', toRate),
  };
}

// ── Collector fleet: every agent and cluster collector, summarised so the page stays the same size
// whether there are 5 collectors or 5,000 (the OpenTelemetry page's Collector fleet tab) ──────────
//
//   trends: per collector and time bucket, ratios that compare collectors of any size (drop ratio,
//     queue fill, memory ÷ limit) and CPU cores — then p50 / p95 / max across collectors per bucket:
//     three lines per chart, however many collectors;
//   throughput: summed per role (agent, cluster);
//   top: the 10 worst collectors per KPI (current, last WINDOW_MINUTES);
//   clusters: one entry per cluster, coloured by its worst collector.
//
// The ratios and percentiles are computed here from per-collector series, which is fine for tens
// of collectors. For thousands, the same output should come from OpenSearch percentiles / terms
// aggregations or a per-collector-per-minute summary index (an OpenSearch transform).

const TOP_N = 10;
const COLLECTOR_SERVICES = ['otel-agent', 'otel-cluster'];

type Health = 'critical' | 'warning' | 'healthy';

interface FleetFilters {
  environment?: string;
  group?: string;
  role?: string;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

// p50 / p95 / max across collectors per timestamp, from one series per collector.
function spread(perCollector: Map<string, Map<number, number>>, scale = 1): ChartSeries[] {
  const byT = new Map<number, number[]>();
  for (const series of perCollector.values()) {
    for (const [t, v] of series) {
      if (isFinite(v)) byT.set(t, [...(byT.get(t) ?? []), v * scale]);
    }
  }
  const ts = Array.from(byT.keys()).sort((a, b) => a - b);
  const line = (name: string, f: (vs: number[]) => number) => ({ name, points: ts.map((t) => [t, f(byT.get(t)!.slice().sort((a, b) => a - b))] as [number, number]) });
  return [line('p50', (v) => percentile(v, 50)), line('p95', (v) => percentile(v, 95)), line('max', (v) => v[v.length - 1])];
}

// One series per collector pod (summing its components and signals), as a timestamp → value map.
function perCollector(series: RawSeries[], transform: (p: Array<[number, number]>) => Array<[number, number]>): Map<string, Map<number, number>> {
  const out = new Map<string, Map<number, number>>();
  for (const x of series) {
    const key = `${x.cluster}/${x.pod}`;
    const acc = out.get(key) ?? new Map<number, number>();
    for (const [t, v] of transform(x.points)) acc.set(t, (acc.get(t) ?? 0) + v);
    out.set(key, acc);
  }
  return out;
}

// a ÷ b per collector and timestamp (0 when b is 0 — nothing accepted, nothing to drop).
function ratio(a: Map<string, Map<number, number>>, b: Map<string, Map<number, number>> | ((key: string) => number | undefined)): Map<string, Map<number, number>> {
  const out = new Map<string, Map<number, number>>();
  const keys = typeof b === 'function' ? a.keys() : new Set([...a.keys(), ...b.keys()]).values();
  for (const key of keys) {
    const num = a.get(key) ?? new Map<number, number>();
    const m = new Map<number, number>();
    if (typeof b === 'function') {
      const d = b(key);
      if (!d) continue;
      for (const [t, v] of num) m.set(t, v / d);
    } else {
      for (const [t, d] of b.get(key) ?? new Map<number, number>()) m.set(t, d > 0 ? (num.get(t) ?? 0) / d : 0);
    }
    out.set(key, m);
  }
  return out;
}

export async function collectCollectorFleet(client: OpenSearchClient, config: CaasConfig, requestedMinutes: number, filters: FleetFilters) {
  const minutes = Math.min(24 * 60, Math.max(15, requestedMinutes || 60));
  const interval = minutes <= 60 ? 30 : minutes <= 360 ? 60 : 300;
  const m = config.metricsIndex;
  const kinds = (prefix: string, kind: string) => ['metric_points', 'log_records', 'spans'].map((x) => `${prefix}_${kind}_${x}`);
  const id = (p: Array<[number, number]>) => p;
  const services = filters.role ? [`otel-${filters.role}`] : COLLECTOR_SERVICES;
  const only = [{ terms: { [SERVICE]: services } }];
  const q = (names: string[], component: string | undefined, agg: 'max' | 'avg') => rangeSeries(client, m, names, component, minutes, interval, agg, only);

  const [otel, podObjs, accepted, refused, sent, sendFailed, queue, capacity, rss, cpu] = await Promise.all([
    collectOtel(client, config),
    currentObjects(client, config.logsIndex, 'pods'),
    q(kinds('otelcol_receiver', 'accepted'), 'receiver', 'max'),
    q([...kinds('otelcol_receiver', 'refused'), ...kinds('otelcol_receiver', 'failed')], 'receiver', 'max'),
    q(kinds('otelcol_exporter', 'sent'), 'exporter', 'max'),
    q([...kinds('otelcol_exporter', 'send_failed'), ...kinds('otelcol_exporter', 'enqueue_failed')], 'exporter', 'max'),
    q(['otelcol_exporter_queue_size'], 'exporter', 'avg'),
    q(['otelcol_exporter_queue_capacity'], 'exporter', 'avg'),
    q(['otelcol_process_memory_rss'], undefined, 'avg'),
    q(['otelcol_process_cpu_seconds'], undefined, 'max'),
  ]);

  // ── Scope: the clusters matching the environment / group filters ────────────
  const clusters = otel.clusters.filter((c) => (!filters.environment || c.environment === filters.environment) && (!filters.group || c.clusterGroup === filters.group));
  const inScope = new Set(clusters.map((c) => c.name));
  const scoped = (rows: RawSeries[]) => rows.filter((x) => inScope.has(x.cluster) && x.component !== 'debug');

  // Memory limit per collector pod (its Pod object), for memory pressure.
  const memLimit = new Map<string, number>();
  for (const { cluster, obj } of podObjs) {
    const limit = (obj.spec?.containers ?? []).reduce((n: number, c: any) => n + (quantity(c.resources?.limits?.memory) ?? 0), 0);
    if (limit > 0) memLimit.set(`${cluster}/${obj.metadata.name}`, limit);
  }

  // ── Trends: ratios per collector, then their spread across collectors ─────────
  const acceptedPer = perCollector(scoped(accepted), toRate);
  const droppedPer = perCollector([...scoped(refused), ...scoped(sendFailed)], toRate);
  const trends = {
    dropRatio: spread(ratio(droppedPer, acceptedPer), 100),
    queueFill: spread(ratio(perCollector(scoped(queue), id), perCollector(scoped(capacity), id)), 100),
    memPressure: spread(ratio(perCollector(scoped(rss), id), (key) => memLimit.get(key)), 100),
    cpu: spread(perCollector(scoped(cpu), toRate), 1000),
  };
  const roleName = (x: RawSeries) => x.service.replace(/^otel-/, '');
  const throughput = [
    ...sumInto(scoped(accepted), (x) => `${roleName(x)} accepted`, toRate),
    ...sumInto(scoped(sent), (x) => `${roleName(x)} sent`, toRate),
  ];

  // ── Current state per collector (last WINDOW_MINUTES) ─────────────────────────
  const now = Date.now();
  const ageOf = (cluster: string, role: CollectorRole) => {
    const seen = otel.freshness.filter((f) => f.cluster === cluster && f.source === role && f.signal !== 'Collector telemetry').map((f) => (f.lastSeen ? (now - Date.parse(f.lastSeen)) / 1000 : Infinity));
    return seen.length > 0 ? Math.max(...seen) : undefined;
  };
  const rows = otel.collectors
    .filter((c) => c.role !== 'gateway' && inScope.has(c.cluster) && (!filters.role || c.role === filters.role))
    .map((c) => {
      const dropped = c.refused + c.receiverFailed + c.sendFailed;
      const limit = memLimit.get(c.key);
      const staleSeconds = ageOf(c.cluster, c.role);
      const k = {
        dropRatio: c.accepted > 0 ? (dropped / c.accepted) * 100 : 0,
        queueFill: (c.queueFill ?? 0) * 100,
        memPressure: limit && c.rssBytes !== undefined ? (c.rssBytes / limit) * 100 : undefined,
        cpu: c.cpuUsed * 1000,
        staleSeconds,
        restarts: c.restarts,
      };
      const health: Health =
        !c.running || !c.reporting || c.sendFailed > 0 || (staleSeconds ?? 0) >= 300
          ? 'critical'
          : k.dropRatio > 0 || k.queueFill > 50 || (k.memPressure ?? 0) > 80 || k.restarts > 0 || (staleSeconds ?? 0) >= 120
            ? 'warning'
            : 'healthy';
      return { key: c.key, cluster: c.cluster, role: c.role, pod: c.pod, health, ...k };
    });

  type Row = (typeof rows)[number];
  const top = (value: (r: Row) => number | undefined) =>
    rows
      .map((r) => ({ key: r.key, cluster: r.cluster, role: r.role, pod: r.pod, health: r.health, value: value(r) }))
      .filter((r): r is typeof r & { value: number } => r.value !== undefined && isFinite(r.value))
      .sort((a, b) => b.value - a.value)
      .slice(0, TOP_N);

  const rank: Record<Health, number> = { critical: 0, warning: 1, healthy: 2 };
  const clusterRows = clusters
    .map((c) => {
      const mine = rows.filter((r) => r.cluster === c.name);
      const worst = mine.reduce<Health>((w, r) => (rank[r.health] < rank[w] ? r.health : w), mine.length === 0 ? 'critical' : 'healthy');
      return { name: c.name, environment: c.environment, clusterGroup: c.clusterGroup, health: worst, collectors: mine.length, unhealthy: mine.filter((r) => r.health !== 'healthy').length };
    })
    .sort((a, b) => rank[a.health] - rank[b.health] || a.name.localeCompare(b.name));

  return {
    minutes,
    interval,
    windowMinutes: WINDOW_MINUTES,
    options: {
      environments: Array.from(new Set(otel.clusters.map((c) => c.environment))).sort(),
      groups: Array.from(new Set(otel.clusters.map((c) => c.clusterGroup))).sort(),
      roles: ['agent', 'cluster'],
    },
    summary: {
      collectors: rows.length,
      healthy: rows.filter((r) => r.health === 'healthy').length,
      warning: rows.filter((r) => r.health === 'warning').length,
      critical: rows.filter((r) => r.health === 'critical').length,
      dropping: rows.filter((r) => r.dropRatio > 0).length,
      staleClusters: clusterRows.filter((c) => rows.some((r) => r.cluster === c.name && (r.staleSeconds ?? 0) >= 120)).length,
      clusters: clusterRows.length,
      worstQueueFill: Math.max(0, ...rows.map((r) => r.queueFill)),
      worstMemPressure: Math.max(0, ...rows.map((r) => r.memPressure ?? 0)),
    },
    trends,
    throughput,
    top: {
      dropRatio: top((r) => r.dropRatio),
      queueFill: top((r) => r.queueFill),
      memPressure: top((r) => r.memPressure),
      cpu: top((r) => r.cpu),
      staleSeconds: top((r) => r.staleSeconds),
      restarts: top((r) => r.restarts),
    },
    clusters: clusterRows,
  };
}
