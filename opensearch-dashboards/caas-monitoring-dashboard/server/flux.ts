// The Flux objects of every cluster, as the cluster collectors' k8sobjects receiver pulls them every
// minute (flux/opentelemetry/cluster/values.yaml): the latest copy of each, with a status read from
// its conditions the way `flux get` reads it.
import type { OpenSearchClient } from '../../../src/core/server';
import type { CaasConfig } from '.';
import { documents } from './opensearch';

export const FLUX_TYPES = [
  { resource: 'helmreleases', kind: 'HelmRelease', label: 'HelmReleases' },
  { resource: 'helmrepositories', kind: 'HelmRepository', label: 'HelmRepositories' },
  { resource: 'helmcharts', kind: 'HelmChart', label: 'HelmCharts' },
  { resource: 'gitrepositories', kind: 'GitRepository', label: 'GitRepositories' },
  { resource: 'ocirepositories', kind: 'OCIRepository', label: 'OCIRepositories' },
  { resource: 'buckets', kind: 'Bucket', label: 'Buckets' },
  { resource: 'externalartifacts', kind: 'ExternalArtifact', label: 'ExternalArtifacts' },
];

export type FluxStatus = 'Ready' | 'Failed' | 'Reconciling' | 'Suspended' | 'Unknown';

export interface FluxCondition {
  type: string;
  status: string;
  reason: string;
  message: string;
  lastTransitionTime: string;
}

export interface FluxObject {
  key: string;
  resource: string;
  kind: string;
  cluster: string;
  namespace: string;
  name: string;
  status: FluxStatus;
  message: string;
  // What it reconciled: a HelmRelease's chart version, a source's artifact revision.
  revision: string;
  // Where it comes from: a URL, or the source object it references.
  source: string;
  interval: string;
  suspended: boolean;
  lastTransition: string;
  created: string;
  conditions: FluxCondition[];
}

// A content digest is unreadable at full length: sha256:7a50…, main@sha1:1f2e3d4c.
function shortRevision(rev: string | undefined): string {
  if (!rev) {
    return '—';
  }
  return rev.replace(/(sha256|sha1):([0-9a-f]{12})[0-9a-f]+/g, '$1:$2');
}

function statusOf(obj: any): { status: FluxStatus; ready?: FluxCondition } {
  const conditions: any[] = obj.status?.conditions ?? [];
  const ready = conditions.find((c) => c.type === 'Ready');
  if (obj.spec?.suspend === true) {
    return { status: 'Suspended', ready };
  }
  if (conditions.some((c) => c.type === 'Stalled' && c.status === 'True')) {
    return { status: 'Failed', ready };
  }
  if (!ready) {
    return { status: 'Unknown' };
  }
  if (ready.status === 'True') {
    return { status: 'Ready', ready };
  }
  if (ready.status === 'False') {
    return { status: 'Failed', ready };
  }
  return { status: 'Reconciling', ready };
}

function revisionOf(kind: string, obj: any): string {
  if (kind === 'HelmRelease') {
    const last = obj.status?.history?.[0];
    return last ? `${last.chartName}@${last.chartVersion}` : shortRevision(obj.status?.lastAttemptedRevision);
  }
  return shortRevision(obj.status?.artifact?.revision);
}

function sourceOf(kind: string, obj: any): string {
  const spec = obj.spec ?? {};
  const ref = (r: any) => (r ? `${r.kind}/${r.namespace ? `${r.namespace}/` : ''}${r.name}` : '');
  switch (kind) {
    case 'HelmRelease':
      return spec.chart?.spec ? `${ref(spec.chart.spec.sourceRef)} · ${spec.chart.spec.chart}` : ref(spec.chartRef);
    case 'HelmChart':
      return `${ref(spec.sourceRef)} · ${spec.chart}${spec.version ? `@${spec.version}` : ''}`;
    case 'GitRepository':
      return `${spec.url}${spec.ref?.branch ? ` (${spec.ref.branch})` : spec.ref?.tag ? ` (${spec.ref.tag})` : ''}`;
    case 'Bucket':
      return `${spec.endpoint}/${spec.bucketName}`;
    case 'ExternalArtifact':
      return ref(spec.sourceRef) || '—';
    default:
      return spec.url ?? '—';
  }
}

export async function collectFlux(client: OpenSearchClient, config: CaasConfig): Promise<FluxObject[]> {
  const docs = await documents(
    client,
    config.logsIndex,
    {
      bool: {
        filter: [
          { terms: { 'attributes.k8s.resource.name.keyword': FLUX_TYPES.map((t) => t.resource) } },
          // Pulled every minute: 3 minutes covers a missed pull, and drops deleted objects.
          { range: { '@timestamp': { gte: 'now-3m' } } },
        ],
      },
    },
    5000
  );
  const latest = new Map<string, FluxObject>();
  for (const doc of docs) {
    let obj: any;
    try {
      obj = typeof doc.body === 'string' ? JSON.parse(doc.body) : doc.body;
    } catch {
      continue;
    }
    const resource = doc.attributes?.['k8s.resource.name'];
    const type = FLUX_TYPES.find((t) => t.resource === resource);
    const cluster = doc.resource?.['k8s.cluster.name'];
    if (!type || !cluster || !obj?.metadata?.name) {
      continue;
    }
    const key = `${cluster}/${resource}/${obj.metadata.namespace}/${obj.metadata.name}`;
    if (latest.has(key)) {
      continue; // newest first
    }
    const { status, ready } = statusOf(obj);
    latest.set(key, {
      key,
      resource,
      kind: type.kind,
      cluster,
      namespace: obj.metadata.namespace ?? '',
      name: obj.metadata.name,
      status,
      message: ready?.message ?? '',
      revision: revisionOf(type.kind, obj),
      source: sourceOf(type.kind, obj),
      interval: obj.spec?.interval ?? '—',
      suspended: obj.spec?.suspend === true,
      lastTransition: ready?.lastTransitionTime ?? '',
      created: obj.metadata.creationTimestamp ?? '',
      conditions: (obj.status?.conditions ?? []).map((c: any) => ({
        type: c.type,
        status: c.status,
        reason: c.reason ?? '',
        message: c.message ?? '',
        lastTransitionTime: c.lastTransitionTime ?? '',
      })),
    });
  }
  return Array.from(latest.values());
}
