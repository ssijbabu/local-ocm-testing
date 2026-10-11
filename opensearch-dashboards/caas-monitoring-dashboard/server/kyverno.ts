// Kyverno on every cluster, from the objects the cluster collectors' k8sobjects receiver pulls every
// minute (flux/opentelemetry/cluster/values.yaml): its policies, PolicyExceptions and PolicyReports —
// the latest copy of each — turned into the Policies page's four lists.
import type { OpenSearchClient } from '../../../src/core/server';
import type { CaasConfig } from '.';
import { documents } from './opensearch';

const POLICY_RESOURCES: Record<string, string> = {
  validatingpolicies: 'ValidatingPolicy',
  mutatingpolicies: 'MutatingPolicy',
  generatingpolicies: 'GeneratingPolicy',
  imagevalidatingpolicies: 'ImageValidatingPolicy',
  deletingpolicies: 'DeletingPolicy',
  // Their namespaced forms: each lives in, and only applies to, its own namespace.
  namespacedvalidatingpolicies: 'NamespacedValidatingPolicy',
  namespacedmutatingpolicies: 'NamespacedMutatingPolicy',
  namespacedgeneratingpolicies: 'NamespacedGeneratingPolicy',
  namespacedimagevalidatingpolicies: 'NamespacedImageValidatingPolicy',
  namespaceddeletingpolicies: 'NamespacedDeletingPolicy',
  // Kyverno's older kinds (kyverno.io; deprecated, still supported).
  clusterpolicies: 'ClusterPolicy',
  policies: 'Policy',
  cleanuppolicies: 'CleanupPolicy',
  clustercleanuppolicies: 'ClusterCleanupPolicy',
};
// Deleting/cleanup policies run on a schedule and have no admission or report results.
const SCHEDULED_KINDS = ['DeletingPolicy', 'NamespacedDeletingPolicy', 'CleanupPolicy', 'ClusterCleanupPolicy'];
// Final reports (one per resource), and Kyverno's ephemeral reports: what admission or a background
// scan just found, merged into the final reports within seconds. Since Kyverno 1.13 these replace the
// admission and background-scan report kinds; their audit.kyverno.io/source label says which.
const REPORT_RESOURCES = ['policyreports', 'clusterpolicyreports', 'ephemeralreports', 'clusterephemeralreports'];
const EPHEMERAL = ['ephemeralreports', 'clusterephemeralreports'];
const EXCEPTION_RESOURCE = 'policyexceptions';

type Counts = { pass: number; fail: number; warn: number; error: number; skip: number };
const zero = (): Counts => ({ pass: 0, fail: 0, warn: 0, error: 0, skip: 0 });

export interface PolicyRow extends Counts {
  key: string;
  cluster: string;
  // The policy engine: Kyverno (the hub) or Gatekeeper (the members, server/gatekeeper.ts).
  engine: string;
  kind: string;
  // A namespaced policy's namespace; '' for a cluster-wide one.
  namespace: string;
  name: string;
  title: string;
  description: string;
  // Audit / Deny (validating policies), or what the policy kind does.
  mode: string;
  background: boolean;
  ready: boolean;
  message: string;
  exceptions: number;
}

export interface ReportRow extends Counts {
  key: string;
  // policyreports | clusterpolicyreports | ephemeralreports | clusterephemeralreports
  resource: string;
  // Ephemeral reports: admission | background-scan (their audit.kyverno.io/source label).
  source: string;
  created: string;
  cluster: string;
  namespace: string;
  kind: string;
  name: string;
  results: Array<{ policy: string; rule: string; result: string; message: string }>;
}

export interface ViolationRow {
  key: string;
  cluster: string;
  // Kyverno (the hub) or Gatekeeper (the members).
  engine: string;
  policy: string;
  rule: string;
  result: string;
  message: string;
  kind: string;
  namespace: string;
  name: string;
  timestamp: string;
}

export interface ExceptionRow {
  key: string;
  cluster: string;
  engine: string;
  namespace: string;
  name: string;
  description: string;
  policies: string[];
  conditions: string[];
  reportResult: string;
  expiresAt: string;
}

export interface Kyverno {
  policies: PolicyRow[];
  reports: ReportRow[];
  violations: ViolationRow[];
  exceptions: ExceptionRow[];
}

function modeOf(kind: string, spec: any): string {
  if (['ValidatingPolicy', 'ImageValidatingPolicy', 'NamespacedValidatingPolicy', 'NamespacedImageValidatingPolicy'].includes(kind)) {
    return (spec?.validationActions ?? ['Deny']).join(', ');
  }
  if (SCHEDULED_KINDS.includes(kind)) {
    return `Delete · ${spec?.schedule ?? '?'}`;
  }
  if (kind === 'ClusterPolicy' || kind === 'Policy') {
    // What its rules do: a validate rule's failure action (Audit/Enforce), else mutate/generate/verify.
    const rules: any[] = spec?.rules ?? [];
    const modes = new Set(
      rules.map((r) =>
        r.validate ? r.validate.failureAction ?? spec?.validationFailureAction ?? 'Audit' : r.mutate ? 'Mutate' : r.generate ? 'Generate' : 'Verify images'
      )
    );
    return Array.from(modes).join(', ') || '—';
  }
  return kind.endsWith('MutatingPolicy') ? 'Mutate' : 'Generate';
}

// conditionStatus.ready (policies.kyverno.io), a Ready condition (kyverno.io); scheduled policies have
// neither — they count as ready unless one says otherwise.
function readyOf(kind: string, status: any): boolean {
  if (typeof status?.conditionStatus?.ready === 'boolean') {
    return status.conditionStatus.ready;
  }
  const ready = (status?.conditions ?? []).find((c: any) => c.type === 'Ready');
  if (ready) {
    return ready.status === 'True';
  }
  return SCHEDULED_KINDS.includes(kind);
}

export async function collectKyverno(client: OpenSearchClient, config: CaasConfig): Promise<Kyverno> {
  const docs = await documents(
    client,
    config.logsIndex,
    {
      bool: {
        filter: [
          { terms: { 'attributes.k8s.resource.name.keyword': [...Object.keys(POLICY_RESOURCES), ...REPORT_RESOURCES, EXCEPTION_RESOURCE] } },
          // Pulled every minute: 3 minutes covers a missed pull, and drops deleted objects.
          { range: { '@timestamp': { gte: 'now-3m' } } },
        ],
      },
    },
    10000
  );

  // Latest copy of each object (documents are newest first).
  const latest = new Map<string, { resource: string; cluster: string; obj: any }>();
  for (const doc of docs) {
    let obj: any;
    try {
      obj = typeof doc.body === 'string' ? JSON.parse(doc.body) : doc.body;
    } catch {
      continue;
    }
    const resource = doc.attributes?.['k8s.resource.name'];
    const cluster = doc.resource?.['k8s.cluster.name'];
    const key = `${cluster}/${resource}/${obj?.metadata?.namespace ?? ''}/${obj?.metadata?.name}`;
    if (cluster && obj?.metadata?.name && !latest.has(key)) {
      latest.set(key, { resource, cluster, obj });
    }
  }
  const all = Array.from(latest.entries());

  // ── Reports and their failing results ─────────────────────────────────────
  const reports: ReportRow[] = [];
  const violations: ViolationRow[] = [];
  const byPolicy = new Map<string, Counts>();
  for (const [key, { resource, cluster, obj }] of all) {
    if (!REPORT_RESOURCES.includes(resource)) {
      continue;
    }
    const ephemeral = EPHEMERAL.includes(resource);
    const labels = obj.metadata.labels ?? {};
    // Ephemeral reports keep their resource in spec.owner (empty at admission, before the object
    // exists) and labels; final reports in scope.
    const owner = obj.spec?.owner ?? {};
    const scope = ephemeral
      ? {
          kind: owner.kind || labels['audit.kyverno.io/resource.kind'] || '',
          name: owner.name || labels['audit.kyverno.io/resource.name'] || '(at admission)',
          namespace: obj.metadata.namespace,
        }
      : obj.scope ?? {};
    const counts = zero();
    const results = ((ephemeral ? obj.spec?.results : obj.results) ?? []).map((r: any) => {
      const result = String(r.result ?? '');
      if (result in counts) {
        counts[result as keyof Counts]++;
      }
      // Totals and violations from the final reports only: ephemeral results are already in them.
      if (ephemeral) {
        return { policy: r.policy, rule: r.rule ?? '', result, message: r.message ?? '' };
      }
      const policyKey = `${cluster}/${r.policy}`;
      const pc = byPolicy.get(policyKey) ?? zero();
      if (result in pc) {
        pc[result as keyof Counts]++;
      }
      byPolicy.set(policyKey, pc);
      if (result === 'fail' || result === 'error' || result === 'warn') {
        violations.push({
          key: `${key}/${r.policy}/${r.rule ?? ''}`,
          cluster,
          engine: 'Kyverno',
          policy: r.policy,
          rule: r.rule ?? '',
          result,
          message: r.message ?? '',
          kind: scope.kind ?? 'Cluster',
          namespace: scope.namespace ?? obj.metadata.namespace ?? '',
          name: scope.name ?? obj.metadata.name,
          timestamp: r.timestamp?.seconds ? new Date(r.timestamp.seconds * 1000).toISOString() : '',
        });
      }
      return { policy: r.policy, rule: r.rule ?? '', result, message: r.message ?? '' };
    });
    reports.push({
      key,
      resource,
      source: ephemeral ? labels['audit.kyverno.io/source'] ?? '' : '',
      created: obj.metadata.creationTimestamp ?? '',
      cluster,
      namespace: scope.namespace ?? obj.metadata.namespace ?? '',
      kind: scope.kind ?? 'Cluster',
      name: scope.name ?? obj.metadata.name,
      ...counts,
      results,
    });
  }

  // ── Exceptions ────────────────────────────────────────────────────────────
  const exceptions: ExceptionRow[] = all
    .filter(([, v]) => v.resource === EXCEPTION_RESOURCE)
    .map(([key, { cluster, obj }]) => ({
      key,
      cluster,
      engine: 'Kyverno',
      namespace: obj.metadata.namespace ?? '',
      name: obj.metadata.name,
      description: obj.metadata.annotations?.['policies.kyverno.io/description'] ?? '',
      policies: (obj.spec?.policyRefs ?? []).map((r: any) => r.name),
      conditions: (obj.spec?.matchConditions ?? []).map((c: any) => c.expression),
      reportResult: obj.spec?.reportResult ?? 'skip',
      expiresAt: obj.spec?.expiresAt ?? '',
    }));

  // ── Policies ──────────────────────────────────────────────────────────────
  const policies: PolicyRow[] = all
    .filter(([, v]) => v.resource in POLICY_RESOURCES)
    .map(([key, { resource, cluster, obj }]) => {
      const kind = POLICY_RESOURCES[resource];
      const annotations = obj.metadata.annotations ?? {};
      // A namespaced policy's results are reported as <namespace>/<name>.
      const name = obj.metadata.namespace ? `${obj.metadata.namespace}/${obj.metadata.name}` : obj.metadata.name;
      const lastRun = obj.status?.lastExecutionTime;
      return {
        key,
        cluster,
        engine: 'Kyverno',
        kind,
        namespace: obj.metadata.namespace ?? '',
        name,
        title: annotations['policies.kyverno.io/title'] ?? '',
        description: annotations['policies.kyverno.io/description'] ?? '',
        mode: modeOf(kind, obj.spec),
        background: SCHEDULED_KINDS.includes(kind) ? false : obj.spec?.evaluation?.background?.enabled ?? obj.spec?.background ?? true,
        ready: readyOf(kind, obj.status),
        message: lastRun ? `last run ${lastRun}` : obj.status?.conditionStatus?.message ?? '',
        exceptions: exceptions.filter((e) => e.cluster === cluster && e.policies.includes(obj.metadata.name)).length,
        ...(byPolicy.get(`${cluster}/${name}`) ?? zero()),
      };
    });

  const order = (a: { key: string }, b: { key: string }) => a.key.localeCompare(b.key);
  return { policies: policies.sort(order), reports: reports.sort(order), violations: violations.sort(order), exceptions: exceptions.sort(order) };
}
