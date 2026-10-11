// One GET route per page under /api/caas_monitoring/, each returning that page's body props (see
// public/pages/*/*Body.tsx) — what each page's scene built from PromQL results in the Grafana
// version of this app.
import { schema } from '@osd/config-schema';
import type { IRouter, OpenSearchClient } from '../../../src/core/server';
import { API_BASE } from '../common';
import type { CaasConfig } from '.';
import { CLUSTER, CONTAINER, NAMESPACE, POD_UID, attr, documents, latest, rates, res } from './opensearch';
import { ActiveAlert, activeAlerts } from './alerts';
import { Fleet, NodeRec, PHASE_NAMES, collectFleet } from './fleet';
import { FLUX_TYPES, collectFlux } from './flux';
import { collectKyverno } from './kyverno';
import { collectGatekeeper } from './gatekeeper';
import { collectOtel, collectCollectorPerformance, collectGatewayPerformance, collectCollectorFleet } from './otel';

type Handler = (client: OpenSearchClient, config: CaasConfig, query: Record<string, string | undefined>) => Promise<object>;

function clusterRows(fleet: Fleet) {
  return fleet.clusters.map((meta) => {
    const nodes = fleet.nodes.filter((n) => n.cluster === meta.name);
    const pods = fleet.pods.filter((p) => p.cluster === meta.name);
    const alerts = fleet.alerts.filter((a) => a.labels.cluster === meta.name);
    const sum = (f: (n: NodeRec) => number) => nodes.reduce((s, n) => s + f(n), 0);
    return {
      key: meta.name,
      clusterName: meta.name,
      environment: meta.environment,
      clusterGroup: meta.clusterGroup,
      nodesReady: nodes.filter((n) => n.ready).length,
      nodesTotal: nodes.length,
      // Cordoned (spec.unschedulable) nodes — the cluster is in maintenance when all of them are.
      cordonedNodes: nodes.filter((n) => n.unschedulable).length,
      podsRunning: pods.filter((p) => p.phase === 2).length,
      podsTotal: pods.length,
      podsPending: pods.filter((p) => p.phase === 1).length,
      criticalAlerts: alerts.filter((a) => a.labels.severity === 'critical').length,
      warningAlerts: alerts.filter((a) => a.labels.severity === 'warning').length,
      cpuUsedCores: sum((n) => n.cpuUsed),
      cpuTotalCores: sum((n) => n.cpuAllocatable),
      memUsedBytes: sum((n) => n.memUsed),
      memTotalBytes: sum((n) => n.memAllocatable),
      diskUsedBytes: sum((n) => n.diskUsed),
      diskTotalBytes: sum((n) => n.diskCapacity),
      k8sVersion: nodes[0]?.kubeletVersion ?? '—',
      tags: [nodes[0]?.role, nodes[0]?.osImage].filter((t): t is string => Boolean(t) && t !== '—'),
      deployment: meta.deployment,
      isReal: true,
    };
  });
}

const clusterAlerts = (alerts: ActiveAlert[]) =>
  alerts.map((a) => ({ cluster: a.labels.cluster, alertname: a.labels.alertname, severity: a.labels.severity as 'critical' | 'warning' }));

// What an alert fired on, from whichever keys its rule groups by.
function alertTarget(l: Record<string, string>): string | undefined {
  return (
    l.k8s_node_name ||
    (l.k8s_pod_name && `${l.k8s_namespace_name}/${l.k8s_pod_name}`) ||
    (l.k8s_deployment_name && `${l.k8s_namespace_name}/${l.k8s_deployment_name}`) ||
    (l.k8s_daemonset_name && `${l.k8s_namespace_name}/${l.k8s_daemonset_name}`) ||
    undefined
  );
}

const handlers: Record<string, Handler> = {
  async overview(client, config) {
    const fleet = await collectFleet(client, config);
    const clusters = clusterRows(fleet);
    return {
      clusters,
      alerts: clusterAlerts(fleet.alerts),
      fleetNodesReady: clusters.reduce((s, c) => s + c.nodesReady, 0),
      fleetNodesTotal: clusters.reduce((s, c) => s + c.nodesTotal, 0),
      fleetPodsRunning: clusters.reduce((s, c) => s + c.podsRunning, 0),
      fleetPodsTotal: clusters.reduce((s, c) => s + c.podsTotal, 0),
      criticalAlerts: fleet.alerts.filter((a) => a.labels.severity === 'critical').length,
      warningAlerts: fleet.alerts.filter((a) => a.labels.severity === 'warning').length,
    };
  },

  async clusters(client, config) {
    const fleet = await collectFleet(client, config);
    return {
      clusters: clusterRows(fleet),
      alerts: clusterAlerts(fleet.alerts),
      nodes: fleet.nodes.map((n) => ({
        key: n.name,
        cluster: n.cluster,
        status: n.status,
        cpuUsed: n.cpuUsed,
        cpuTotal: n.cpuAllocatable,
        memUsed: n.memUsed,
        memTotal: n.memAllocatable,
        unschedulable: n.unschedulable,
      })),
      pods: fleet.pods.map((p) => ({
        node: p.node,
        cluster: p.cluster,
        name: p.name,
        namespace: p.namespace,
        cpuUsed: p.cpuUsed,
        memUsedBytes: p.memUsed,
        restarts: p.restarts,
        nodeBusy: p.nodeBusy,
      })),
    };
  },

  async nodes(client, config) {
    const fleet = await collectFleet(client, config);
    const meta = new Map(fleet.clusters.map((c) => [c.name, c]));
    const nodes = fleet.nodes.map((n) => ({
      key: n.name,
      name: n.name,
      status: n.status,
      role: n.role,
      k8sVersion: n.kubeletVersion,
      osImage: n.osImage,
      containerRuntimeVersion: n.runtimeVersion,
      cpuUsed: n.cpuUsed,
      cpuTotal: n.cpuAllocatable,
      cpuRequested: n.cpuRequested,
      memUsed: n.memUsed,
      memTotal: n.memAllocatable,
      memRequested: n.memRequested,
      diskUsed: n.diskUsed,
      diskTotal: n.diskCapacity,
      diskRequested: n.diskRequested,
      environment: meta.get(n.cluster)?.environment ?? '—',
      clusterGroup: meta.get(n.cluster)?.clusterGroup ?? '—',
      cluster: n.cluster,
      isReal: true,
      unschedulable: n.unschedulable,
      pressureConditions: n.pressureConditions,
    }));

    // One column per DaemonSet name across the fleet. A node only has coverage entries for the
    // DaemonSets of its own cluster (others render as not applicable): covered when a Running pod
    // of that DaemonSet is on the node.
    const columns = new Map<string, { namespace: string; name: string; isReal: boolean }>();
    const coverage: Record<string, boolean> = {};
    for (const ds of fleet.daemonsets) {
      columns.set(`${ds.namespace}/${ds.name}`, { namespace: ds.namespace, name: ds.name, isReal: true });
      for (const n of fleet.nodes.filter((node) => node.cluster === ds.cluster)) {
        coverage[`${n.name}|${ds.namespace}/${ds.name}`] = fleet.pods.some(
          (p) =>
            p.cluster === ds.cluster &&
            p.node === n.name &&
            p.namespace === ds.namespace &&
            p.workloadType === 'DaemonSet' &&
            p.name.startsWith(`${ds.name}-`) &&
            p.phase === 2
        );
      }
    }

    const podNode = new Map(fleet.pods.map((p) => [`${p.cluster}/${p.namespace}/${p.name}`, p.node]));
    const alerts = fleet.alerts
      .map((a) => {
        const l = a.labels;
        const node = l.k8s_node_name ?? (l.k8s_pod_name ? podNode.get(`${l.cluster}/${l.k8s_namespace_name}/${l.k8s_pod_name}`) : undefined);
        return node ? { node, alertname: l.alertname, severity: l.severity as 'critical' | 'warning', target: alertTarget(l) } : undefined;
      })
      .filter(Boolean);

    return {
      nodes,
      daemonsetColumns: Array.from(columns.values()).sort((a, b) => `${a.namespace}/${a.name}`.localeCompare(`${b.namespace}/${b.name}`)),
      daemonsetCoverage: coverage,
      pods: fleet.pods.map((p) => ({
        node: p.node,
        name: p.name,
        namespace: p.namespace,
        cpuUsed: p.cpuUsed,
        memUsedBytes: p.memUsed,
        restarts: p.restarts,
        nodeBusy: p.nodeBusy,
        isReal: true,
      })),
      alerts,
    };
  },

  async workloads(client, config) {
    const fleet = await collectFleet(client, config);
    const meta = new Map(fleet.clusters.map((c) => [c.name, c]));
    return {
      pods: fleet.pods.map((p) => ({
        key: `${p.cluster}/${p.uid}`,
        name: p.name,
        namespace: p.namespace,
        node: p.node,
        environment: meta.get(p.cluster)?.environment ?? '—',
        clusterGroup: meta.get(p.cluster)?.clusterGroup ?? '—',
        cluster: p.cluster,
        phase: p.phase !== undefined ? PHASE_NAMES[p.phase] ?? 'Unknown' : undefined,
        workloadType: p.workloadType,
        cpuUsed: p.cpuUsed,
        memUsedBytes: p.memUsed,
        restarts: p.restarts,
        cpuRequested: p.cpuRequested,
        memRequested: p.memRequested,
        nodeBusy: p.nodeBusy,
        isReal: true,
      })),
      // Pod-scoped alerts only, keyed like WorkloadsBody's podKeyForAlert (cluster/namespace/pod).
      alerts: fleet.alerts
        .filter((a) => a.labels.k8s_pod_name)
        .map((a) => ({
          podKey: `${a.labels.cluster}/${a.labels.k8s_namespace_name}/${a.labels.k8s_pod_name}`,
          alertname: a.labels.alertname,
          severity: a.labels.severity,
        })),
    };
  },

  async alerts(client) {
    const alerts = await activeAlerts(client);
    return { firing: alerts.map((a) => ({ labels: a.labels, value: 1, since: a.sinceSeconds })) };
  },

  async storage(client, config) {
    const m = config.metricsIndex;
    const [pvcPhase, pvCapacity, namespaces, quotas] = await Promise.all([
      latest(client, m, 'k8s.persistentvolumeclaim.status.phase', [CLUSTER, res('k8s.persistentvolumeclaim.uid'), attr('k8s.persistentvolumeclaim.status.phase')]),
      latest(client, m, 'k8s.persistentvolume.storage.capacity', [CLUSTER, res('k8s.persistentvolume.uid')]),
      latest(client, m, 'k8s.namespace.phase', [CLUSTER, NAMESPACE]),
      latest(client, m, 'k8s.resource_quota.hard_limit', [CLUSTER, NAMESPACE, res('k8s.resourcequota.name')]),
    ]);
    // One data point per possible phase per PVC; the current phase is the one with value 1.
    const inPhase = (phase: string) => pvcPhase.filter((r) => r.value === 1 && r.labels['k8s.persistentvolumeclaim.status.phase'] === phase).length;
    const withQuota = new Set(quotas.map((r) => `${r.labels['k8s.cluster.name']}/${r.labels['k8s.namespace.name']}`));
    return {
      pvcBound: inPhase('Bound'),
      pvcPending: inPhase('Pending'),
      pvcLost: inPhase('Lost'),
      pvCapacityBytes: pvCapacity.reduce((s, r) => s + (r.value ?? 0), 0),
      namespaces: namespaces
        .map((r) => ({
          cluster: r.labels['k8s.cluster.name'],
          name: r.labels['k8s.namespace.name'],
          hasResourceQuota: withQuota.has(`${r.labels['k8s.cluster.name']}/${r.labels['k8s.namespace.name']}`),
        }))
        .sort((a, b) => `${a.cluster}/${a.name}`.localeCompare(`${b.cluster}/${b.name}`)),
    };
  },

  async 'platform-components'(client, config) {
    // Every running container's image, from the k8s_cluster receiver's container metrics.
    const containers = await latest(client, config.metricsIndex, 'k8s.container.ready', [CLUSTER, POD_UID, CONTAINER]);
    const components: Array<{ name: string; match: (image: string) => boolean }> = [
      { name: 'OCM', match: (i) => i.includes('open-cluster-management/registration') && !i.includes('operator') },
      { name: 'Flux', match: (i) => i.includes('fluxcd/helm-controller') },
      { name: 'OTel Collector', match: (i) => i.includes('otel/opentelemetry-collector') },
      { name: 'Traefik', match: (i) => /(^|\/)traefik$/.test(i) },
      { name: 'OpenSearch', match: (i) => i.endsWith('opensearchproject/opensearch') },
      { name: 'OpenSearch Dashboards', match: (i) => i.includes('opensearch-dashboards') },
    ];
    const versions = new Map<string, Record<string, Set<string>>>();
    for (const r of containers) {
      const cluster = r.labels['k8s.cluster.name'];
      const image = r.labels['container.image.name'] ?? '';
      const tag = r.labels['container.image.tag'];
      const component = components.find((c) => c.match(image));
      if (!cluster || !component || !tag) {
        continue;
      }
      const byComponent = versions.get(cluster) ?? {};
      (byComponent[component.name] ??= new Set()).add(tag);
      versions.set(cluster, byComponent);
    }
    const fleet = await collectFleet(client, config);
    return {
      hubCluster: config.hubCluster,
      components: ['Kubernetes', ...components.map((c) => c.name)],
      clusters: fleet.clusters.map((c) => ({
        name: c.name,
        clusterGroup: c.clusterGroup,
        versions: {
          Kubernetes: fleet.nodes.find((n) => n.cluster === c.name)?.kubeletVersion ?? '—',
          ...Object.fromEntries(Object.entries(versions.get(c.name) ?? {}).map(([k, v]) => [k, Array.from(v).sort().join(', ')])),
        },
      })),
    };
  },

  async 'control-plane'(client, config, query) {
    const minutes = Math.min(24 * 60, Math.max(15, Number(query.minutes) || 180));
    const interval = minutes <= 60 ? 30 : minutes <= 360 ? 60 : 300;
    const m = config.metricsIndex;
    const [requests, workqueue] = await Promise.all([
      rates(client, m, 'apiserver_request_total', [CLUSTER, attr('verb'), attr('code')], minutes, interval),
      latest(client, m, 'workqueue_depth', [CLUSTER, attr('name')]),
    ]);
    return {
      minutes,
      requests: requests.map((s) => ({ cluster: s.labels['k8s.cluster.name'], verb: s.labels.verb, code: s.labels.code, points: s.points })),
      workqueue: workqueue.map((r) => ({ cluster: r.labels['k8s.cluster.name'], name: r.labels.name, depth: r.value ?? 0 })),
    };
  },

  async flux(client, config) {
    const [objects, fleet] = await Promise.all([collectFlux(client, config), collectFleet(client, config)]);
    const meta = new Map(fleet.clusters.map((c) => [c.name, c]));
    // The Flux controllers (Deployments in flux-system), from the pod data: running or not, restarts.
    const controllers = fleet.pods
      .filter((p) => p.namespace === 'flux-system' && p.workloadType === 'Deployment')
      .map((p) => ({
        cluster: p.cluster,
        name: p.name.replace(/-[a-z0-9]+-[a-z0-9]+$/, ''),
        running: p.phase === 2,
        phase: p.phase !== undefined ? PHASE_NAMES[p.phase] ?? 'Unknown' : 'Unknown',
        restarts: p.restarts,
      }))
      .sort((a, b) => `${a.cluster}/${a.name}`.localeCompare(`${b.cluster}/${b.name}`));
    return {
      types: FLUX_TYPES.map(({ resource, kind, label }) => ({ resource, kind, label })),
      clusters: fleet.clusters.map((c) => ({ name: c.name, environment: c.environment, clusterGroup: c.clusterGroup })),
      controllers,
      objects: objects
        .map((o) => ({ ...o, environment: meta.get(o.cluster)?.environment ?? '—', clusterGroup: meta.get(o.cluster)?.clusterGroup ?? '—' }))
        .sort((a, b) => a.key.localeCompare(b.key)),
    };
  },

  async otel(client, config) {
    return collectOtel(client, config);
  },

  async 'otel-fleet'(client, config, query) {
    return collectCollectorFleet(client, config, Number(query.minutes), { environment: query.environment, group: query.group, role: query.role });
  },

  async 'otel-gateway'(client, config, query) {
    return collectGatewayPerformance(client, config, Number(query.minutes));
  },

  async 'otel-collector'(client, config, query) {
    return collectCollectorPerformance(client, config, Number(query.minutes), query.cluster ?? '', query.pod ?? '');
  },

  async policies(client, config) {
    // Kyverno on the hub, OPA Gatekeeper on the members: one list each, in the same shape.
    const [ky, gk, fleet] = await Promise.all([collectKyverno(client, config), collectGatekeeper(client, config), collectFleet(client, config)]);
    const kyverno = {
      policies: [...ky.policies, ...gk.policies],
      reports: [...ky.reports, ...gk.reports],
      violations: [...ky.violations, ...gk.violations],
      exceptions: [...ky.exceptions, ...gk.exceptions],
    };
    const environment = new Map(fleet.clusters.map((c) => [c.name, c.environment]));
    const withEnv = <T extends { cluster: string }>(rows: T[]) => rows.map((r) => ({ ...r, environment: environment.get(r.cluster) ?? '—' }));
    // The policy engines' controllers (Deployments in kyverno / gatekeeper-system), from the pod data.
    const controllers = fleet.pods
      .filter((p) => (p.namespace === 'kyverno' || p.namespace === 'gatekeeper-system') && p.workloadType === 'Deployment')
      .map((p) => ({
        cluster: p.cluster,
        engine: p.namespace === 'kyverno' ? 'Kyverno' : 'Gatekeeper',
        name: p.name.replace(/^kyverno-/, '').replace(/-[a-z0-9]+-[a-z0-9]+$/, ''),
        running: p.phase === 2,
        phase: p.phase !== undefined ? PHASE_NAMES[p.phase] ?? 'Unknown' : 'Unknown',
        restarts: p.restarts,
      }))
      .sort((a, b) => `${a.cluster}/${a.name}`.localeCompare(`${b.cluster}/${b.name}`));
    return {
      clusters: fleet.clusters.map((c) => ({ name: c.name, environment: c.environment, clusterGroup: c.clusterGroup })),
      controllers,
      policies: withEnv(kyverno.policies),
      reports: withEnv(kyverno.reports),
      violations: withEnv(kyverno.violations),
      exceptions: withEnv(kyverno.exceptions),
    };
  },

  async events(client, config, query) {
    const minutes = Math.min(7 * 24 * 60, Math.max(5, Number(query.minutes) || 180));
    const docs = await documents(
      client,
      config.logsIndex,
      {
        bool: {
          filter: [{ term: { 'attributes.k8s.resource.name.keyword': 'events' } }, { range: { '@timestamp': { gte: `now-${minutes}m` } } }],
        },
      },
      1000
    );
    return {
      minutes,
      events: docs.map((d) => {
        const a = d.attributes ?? {};
        return {
          time: d['@timestamp'],
          cluster: d.resource?.['k8s.cluster.name'] ?? '—',
          type: a['k8s.event.type'] ?? '—',
          reason: a['k8s.event.reason'] ?? '—',
          kind: a['k8s.event.object.kind'] ?? '',
          namespace: a['k8s.event.object.namespace'] ?? '',
          name: a['k8s.event.object.name'] ?? '',
          note: a['k8s.event.note'] ?? '',
          count: typeof a['k8s.event.count'] === 'number' ? a['k8s.event.count'] : undefined,
        };
      }),
    };
  },
};

export function defineRoutes(router: IRouter, config: CaasConfig) {
  for (const [name, handler] of Object.entries(handlers)) {
    router.get(
      {
        path: `${API_BASE}/${name}`,
        validate: {
          query: schema.object({
            minutes: schema.maybe(schema.string()),
            cluster: schema.maybe(schema.string()),
            pod: schema.maybe(schema.string()),
            environment: schema.maybe(schema.string()),
            group: schema.maybe(schema.string()),
            role: schema.maybe(schema.string()),
          }),
        },
      },
      async (context, request, response) => {
        try {
          const body = await handler(context.core.opensearch.client.asCurrentUser, config, request.query as Record<string, string | undefined>);
          return response.ok({ body });
        } catch (e: any) {
          return response.customError({
            statusCode: e?.meta?.statusCode && e.meta.statusCode >= 400 ? e.meta.statusCode : 500,
            body: { message: e?.meta?.body?.error?.root_cause?.[0]?.reason ?? e?.meta?.body?.error?.reason ?? e?.message ?? String(e) },
          });
        }
      }
    );
  }
}
