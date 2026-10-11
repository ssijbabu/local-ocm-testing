// The alert rules behind every "alerts" view in the app, as OpenSearch Alerting bucket-level
// monitors over the OpenTelemetry metrics: each monitor groups the metric by cluster and object
// (node, pod, workload) and raises one alert per bucket that matches its condition — the same
// shape as a Prometheus rule's per-series ALERTS. The names match ALERT_DESCRIPTIONS
// (public/components/kubefleetStyle.tsx).
//
// provisionMonitors() creates them at startup, and updates one only when its definition here
// changed (a hash kept in the monitor's query, see withVersion), so edits made in Alerting survive restarts
// until this file changes. activeAlerts() reads what is firing.
import type { Logger, OpenSearchClient } from '../../../src/core/server';
import type { CaasConfig } from '.';
import { CLUSTER, CONTAINER, NAMESPACE, NODE, res } from './opensearch';

const PREFIX = 'caas: ';

type Severity = 'critical' | 'warning';

interface Rule {
  alertname: string;
  severity: Severity;
  // What the monitor searches: metric data points by name (metricsIndex), or, with `logs`, the
  // k8sobjects records in logsIndex matching that filter.
  metrics: string[];
  logs?: object;
  windowMinutes: number;
  // Composite-aggregation sources, in bucket-key order; `label` is the key an alert's labels
  // carry that value under (the label names the pages read, e.g. k8s_node_name).
  keys: Array<{ label: string; field: string }>;
  aggs: Record<string, object>;
  bucketsPath: Record<string, string>;
  condition: string;
  // Extra query filters, e.g. one namespace.
  filter?: object[];
  // Only the hub (config.hubCluster) or only the members — for components that run on one side
  // (Kyverno on the hub, OPA Gatekeeper on the members), so a "missing" rule does not fire elsewhere.
  clusters?: 'hub' | 'members';
  // For "missing" rules: the expected objects, one filter agg each (c0, c1, ...); an alert names the
  // ones with no data as its `missing` label.
  expected?: string[];
}

const INT = 'value@int';
const onlyMetric = (name: string, agg: object) => ({ filter: { term: { 'name.keyword': name } }, aggs: { v: agg } });

// A platform component's controllers (Deployments in one namespace): down when a Deployment has had
// no available replica for 5 minutes, missing when a cluster reports Deployments but not that one.
function controllerRules(component: string, namespace: string, deployments: string[], clusters?: Rule['clusters']): Rule[] {
  const inNamespace = { term: { [NAMESPACE]: namespace } };
  return [
    {
      alertname: `${component}ControllerDown`,
      clusters,
      severity: 'critical',
      metrics: ['k8s.deployment.available'],
      windowMinutes: 5,
      filter: [inNamespace],
      keys: [
        { label: 'cluster', field: CLUSTER },
        { label: 'k8s_namespace_name', field: NAMESPACE },
        { label: 'k8s_deployment_name', field: res('k8s.deployment.name') },
      ],
      aggs: { available: { max: { field: INT } } },
      bucketsPath: { available: 'available' },
      // No available replica at any point in the last 5 minutes (crashing, or scaled to 0).
      condition: 'params.available != null && params.available < 1',
    },
    {
      alertname: `${component}ControllerMissing`,
      severity: 'critical',
      clusters,
      // Every Deployment's desired count: a cluster with data here is reporting, so an expected
      // Deployment without any is gone (or was never installed).
      metrics: ['k8s.deployment.desired'],
      windowMinutes: 3,
      keys: [{ label: 'cluster', field: CLUSTER }],
      aggs: Object.fromEntries(
        deployments.map((d, i) => [`c${i}`, { filter: { bool: { filter: [inNamespace, { term: { [res('k8s.deployment.name')]: d } }] } } }])
      ),
      bucketsPath: Object.fromEntries(deployments.map((_, i) => [`c${i}`, `c${i}>_count`])),
      condition: deployments.map((_, i) => `params.c${i} == 0`).join(' || '),
      expected: deployments,
    },
  ];
}

const RULES: Rule[] = [
  ...controllerRules('Flux', 'flux-system', ['source-controller', 'helm-controller']),
  // Kyverno runs on the hub, OPA Gatekeeper on the members.
  ...controllerRules(
    'Kyverno',
    'kyverno',
    ['kyverno-admission-controller', 'kyverno-background-controller', 'kyverno-reports-controller', 'kyverno-cleanup-controller'],
    'hub'
  ),
  ...controllerRules('Gatekeeper', 'gatekeeper-system', ['gatekeeper-controller-manager', 'gatekeeper-audit'], 'members'),
  {
    alertname: 'KubeNodeNotReady',
    severity: 'critical',
    metrics: ['k8s.node.condition_ready'],
    windowMinutes: 5,
    keys: [
      { label: 'cluster', field: CLUSTER },
      { label: 'k8s_node_name', field: NODE },
    ],
    aggs: { ready: { max: { field: INT } } },
    bucketsPath: { ready: 'ready' },
    // Not Ready at any point in the last 5 minutes.
    condition: 'params.ready != null && params.ready < 1',
  },
  {
    alertname: 'KubeNodeDown',
    severity: 'critical',
    // The node's own kubelet stats, from the agent DaemonSet pod on it: they stop when the node (or
    // its kubelet) is gone — unlike k8s_cluster's readiness, which needs the cluster collector,
    // itself possibly on that node.
    metrics: ['k8s.node.cpu.usage'],
    windowMinutes: 30,
    keys: [
      { label: 'cluster', field: CLUSTER },
      { label: 'k8s_node_name', field: NODE },
    ],
    aggs: { recent: { filter: { range: { '@timestamp': { gte: '{{period_end}}||-3m', format: 'epoch_millis' } } } } },
    bucketsPath: { recent: 'recent>_count', seen: '_count' },
    // Reported in the last 30 minutes, but nothing in the last 3.
    condition: 'params.seen > 0 && params.recent == 0',
  },
  {
    alertname: 'KubeNodeCordoned',
    severity: 'warning',
    metrics: [],
    // The Node objects the cluster collectors pull every 2 minutes, with spec.unschedulable copied
    // into attributes.k8s.node.unschedulable (flux/opentelemetry/cluster/values.yaml).
    logs: { term: { 'attributes.k8s.resource.name.keyword': 'nodes' } },
    windowMinutes: 5,
    keys: [
      { label: 'cluster', field: CLUSTER },
      { label: 'k8s_node_name', field: 'attributes.k8s.node.name.keyword' },
    ],
    aggs: { cordoned: { filter: { term: { 'attributes.k8s.node.unschedulable': true } } } },
    bucketsPath: { cordoned: 'cordoned>_count', seen: '_count' },
    // Cordoned in every pull of the last 5 minutes.
    condition: 'params.seen > 0 && params.cordoned == params.seen',
  },
  {
    alertname: 'KubeNodePressure',
    severity: 'warning',
    metrics: ['k8s.node.condition_memory_pressure', 'k8s.node.condition_disk_pressure', 'k8s.node.condition_pid_pressure'],
    windowMinutes: 5,
    keys: [
      { label: 'cluster', field: CLUSTER },
      { label: 'k8s_node_name', field: NODE },
      { label: 'condition', field: 'name.keyword' },
    ],
    aggs: { pressure: { min: { field: INT } } },
    bucketsPath: { pressure: 'pressure' },
    condition: 'params.pressure != null && params.pressure > 0',
  },
  {
    alertname: 'KubePodCrashLooping',
    severity: 'warning',
    metrics: ['k8s.container.restarts'],
    windowMinutes: 15,
    keys: [
      { label: 'cluster', field: CLUSTER },
      { label: 'k8s_namespace_name', field: NAMESPACE },
      { label: 'k8s_pod_name', field: res('k8s.pod.name') },
      { label: 'k8s_container_name', field: CONTAINER },
    ],
    aggs: { hi: { max: { field: INT } }, lo: { min: { field: INT } } },
    bucketsPath: { hi: 'hi', lo: 'lo' },
    // More than 3 restarts in the last 15 minutes.
    condition: 'params.hi != null && params.lo != null && params.hi - params.lo > 3',
  },
  {
    alertname: 'KubePodNotRunning',
    severity: 'warning',
    metrics: ['k8s.pod.phase'],
    windowMinutes: 10,
    keys: [
      { label: 'cluster', field: CLUSTER },
      { label: 'k8s_namespace_name', field: NAMESPACE },
      { label: 'k8s_pod_name', field: res('k8s.pod.name') },
    ],
    aggs: { lo: { min: { field: INT } }, hi: { max: { field: INT } }, n: { value_count: { field: INT } } },
    bucketsPath: { lo: 'lo', hi: 'hi', n: 'n' },
    // The whole 10 minutes (>= 15 of the 20 samples) in Pending (1), Failed (4) or Unknown (5).
    condition: 'params.n >= 15 && params.lo == params.hi && (params.lo == 1 || params.lo >= 4)',
  },
  {
    alertname: 'KubeDeploymentReplicasMismatch',
    severity: 'warning',
    metrics: ['k8s.deployment.desired', 'k8s.deployment.available'],
    windowMinutes: 10,
    keys: [
      { label: 'cluster', field: CLUSTER },
      { label: 'k8s_namespace_name', field: NAMESPACE },
      { label: 'k8s_deployment_name', field: res('k8s.deployment.name') },
    ],
    aggs: {
      desired: onlyMetric('k8s.deployment.desired', { min: { field: INT } }),
      available: onlyMetric('k8s.deployment.available', { max: { field: INT } }),
    },
    bucketsPath: { desired: 'desired>v', available: 'available>v' },
    // Fewer available replicas than desired for the whole 10 minutes.
    condition: 'params.desired != null && params.available != null && params.available < params.desired',
  },
  {
    alertname: 'KubeDaemonSetNotFullyScheduled',
    severity: 'warning',
    metrics: ['k8s.daemonset.desired_scheduled_nodes', 'k8s.daemonset.ready_nodes'],
    windowMinutes: 10,
    keys: [
      { label: 'cluster', field: CLUSTER },
      { label: 'k8s_namespace_name', field: NAMESPACE },
      { label: 'k8s_daemonset_name', field: res('k8s.daemonset.name') },
    ],
    aggs: {
      desired: onlyMetric('k8s.daemonset.desired_scheduled_nodes', { min: { field: INT } }),
      ready: onlyMetric('k8s.daemonset.ready_nodes', { max: { field: INT } }),
    },
    bucketsPath: { desired: 'desired>v', ready: 'ready>v' },
    condition: 'params.desired != null && params.ready != null && params.ready < params.desired',
  },
];

function definition(rule: Rule, config: CaasConfig) {
  return {
    type: 'monitor',
    monitor_type: 'bucket_level_monitor',
    name: `${PREFIX}${rule.alertname}`,
    enabled: true,
    schedule: { period: { interval: 1, unit: 'MINUTES' } },
    inputs: [
      {
        search: {
          indices: [rule.logs ? config.logsIndex : config.metricsIndex],
          query: {
            size: 0,
            query: {
              bool: {
                filter: [
                  rule.logs ?? { terms: { 'name.keyword': rule.metrics } },
                  ...(rule.filter ?? []),
                  ...(rule.clusters === 'hub' ? [{ term: { [CLUSTER]: config.hubCluster } }] : []),
                  ...(rule.clusters === 'members' ? [{ bool: { must_not: [{ term: { [CLUSTER]: config.hubCluster } }] } }] : []),
                  {
                    range: {
                      '@timestamp': { gte: `{{period_end}}||-${rule.windowMinutes}m`, lte: '{{period_end}}', format: 'epoch_millis' },
                    },
                  },
                ],
              },
            },
            aggregations: {
              composite_agg: {
                composite: { size: 1000, sources: rule.keys.map((k) => ({ [k.label]: { terms: { field: k.field } } })) },
                aggs: rule.aggs,
              },
            },
          },
        },
      },
    ],
    triggers: [
      {
        bucket_level_trigger: {
          name: rule.alertname,
          severity: rule.severity === 'critical' ? '1' : '2',
          condition: {
            buckets_path: rule.bucketsPath,
            parent_bucket_path: 'composite_agg',
            script: { source: rule.condition, lang: 'painless' },
          },
          actions: [],
        },
      },
    ],
  };
}

// The definition's hash, stored in the monitor itself as a named no-op clause of its query (a
// match_all with _name): Alerting keeps the query as sent, but drops ui_metadata from bucket-level
// monitors, so that can't carry it.
const versionMarker = (version: string) => `caas-definition-${version}`;

function withVersion(def: ReturnType<typeof definition>, version: string) {
  const search = def.inputs[0].search;
  const query = search.query.query as { bool: { filter: object[] } };
  return {
    ...def,
    inputs: [
      {
        search: {
          ...search,
          query: { ...search.query, query: { bool: { filter: [...query.bool.filter, { match_all: { _name: versionMarker(version) } }] } } },
        },
      },
    ],
  };
}

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  }
  return (h >>> 0).toString(16);
}

export async function provisionMonitors(client: OpenSearchClient, config: CaasConfig, logger: Logger) {
  let existing: any[] = [];
  try {
    const { body } = await client.transport.request({
      method: 'POST',
      path: '/_plugins/_alerting/monitors/_search',
      body: { size: 100, query: { prefix: { 'monitor.name.keyword': PREFIX } } },
    });
    existing = (body as any).hits?.hits ?? [];
  } catch (e: any) {
    // Alerting's config index only exists once a first monitor was created.
    if (e?.meta?.statusCode !== 404) {
      throw e;
    }
  }

  for (const rule of RULES) {
    const def = definition(rule, config);
    const version = hash(JSON.stringify(def));
    const body = withVersion(def, version);
    // The search returns the monitor's fields directly as _source.
    const monitorOf = (h: any) => h._source?.monitor ?? h._source;
    const found = existing.find((h) => monitorOf(h)?.name === def.name);
    if (!found) {
      await client.transport.request({ method: 'POST', path: '/_plugins/_alerting/monitors', body });
      logger.info(`Created alert monitor "${def.name}"`);
    } else if (!JSON.stringify(monitorOf(found)?.inputs ?? []).includes(versionMarker(version))) {
      await client.transport.request({ method: 'PUT', path: `/_plugins/_alerting/monitors/${found._id}`, body });
      logger.info(`Updated alert monitor "${def.name}"`);
    }
  }
}

export interface ActiveAlert {
  // alertname, severity, cluster and the rule's own keys (k8s_node_name, k8s_pod_name, ...).
  labels: Record<string, string>;
  sinceSeconds: number;
}

export async function activeAlerts(client: OpenSearchClient): Promise<ActiveAlert[]> {
  let alerts: any[] = [];
  try {
    const { body } = await client.transport.request({
      method: 'GET',
      path: '/_plugins/_alerting/monitors/alerts',
      querystring: { alertState: 'ACTIVE', size: 1000 },
    });
    alerts = (body as any).alerts ?? [];
  } catch (e: any) {
    if (e?.meta?.statusCode !== 404) {
      throw e;
    }
  }
  const now = Date.now();
  const out: ActiveAlert[] = [];
  for (const a of alerts) {
    const rule = RULES.find((r) => `${PREFIX}${r.alertname}` === a.monitor_name);
    if (!rule) {
      continue;
    }
    // bucket.key maps each composite source to its value; bucket_keys is the same values in an
    // unreliable order, so it is not used.
    const key: Record<string, unknown> = a.agg_alert_content?.bucket?.key ?? {};
    const labels: Record<string, string> = { alertname: rule.alertname, severity: rule.severity };
    for (const k of rule.keys) {
      if (key[k.label] !== undefined && key[k.label] !== null) {
        labels[k.label] = String(key[k.label]);
      }
    }
    if (rule.expected) {
      const bucket = a.agg_alert_content?.bucket ?? {};
      labels.missing = rule.expected.filter((_, i) => (bucket[`c${i}`]?.doc_count ?? 0) === 0).join(', ');
    }
    out.push({ labels, sinceSeconds: typeof a.start_time === 'number' ? (now - a.start_time) / 1000 : NaN });
  }
  return out;
}
