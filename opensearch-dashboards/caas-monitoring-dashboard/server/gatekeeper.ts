// OPA Gatekeeper on the member clusters (flux/gatekeeper, policies/gatekeeper), for the Policies page,
// in the same shape as Kyverno's (server/kyverno.ts) so both engines share its lists:
//
//   policies    — each constraint (mode from its enforcementAction; title and description from its
//                 ConstraintTemplate) and each mutator (Assign, AssignMetadata, ...);
//   reports     — one "Gatekeeper audit" report per resource with violations, from every constraint's
//                 audit results;
//   violations  — each audit violation.
//
// Gatekeeper records violations only, no passing results: its policies and reports carry fail counts
// and pass 0. The objects come from the cluster collectors' k8sobjects/policies receiver
// (flux/opentelemetry/<cluster>/values.yaml), pulled every minute.
import type { OpenSearchClient } from '../../../src/core/server';
import type { CaasConfig } from '.';
import { documents } from './opensearch';
import type { Kyverno, PolicyRow, ReportRow, ViolationRow } from './kyverno';

const MUTATORS: Record<string, string> = { assign: 'Assign', assignmetadata: 'AssignMetadata', assignimage: 'AssignImage', modifyset: 'ModifySet' };
// Pulled every minute: 3 minutes covers a missed pull, and drops deleted objects.
const WINDOW = 'now-3m';

interface Doc {
  resource: string;
  cluster: string;
  obj: any;
}

// The latest copy of each object of these resource types (documents are newest first).
async function latestObjects(client: OpenSearchClient, index: string, resources: string[]): Promise<Doc[]> {
  if (resources.length === 0) return [];
  const docs = await documents(
    client,
    index,
    { bool: { filter: [{ terms: { 'attributes.k8s.resource.name.keyword': resources } }, { range: { '@timestamp': { gte: WINDOW } } }] } },
    10000
  );
  const seen = new Set<string>();
  const out: Doc[] = [];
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
    if (cluster && obj?.metadata?.name && !seen.has(key)) {
      seen.add(key);
      out.push({ resource, cluster, obj });
    }
  }
  return out;
}

const zero = () => ({ pass: 0, fail: 0, warn: 0, error: 0, skip: 0 });

// dryrun → Audit, deny → Deny, warn → Warn (the names the page uses for Kyverno's actions).
function modeOf(action: string | undefined): string {
  switch (action) {
    case 'deny':
      return 'Deny';
    case 'warn':
      return 'Warn';
    default:
      return 'Audit';
  }
}

// Enforced by every Gatekeeper pod that reports on it (status.byPod).
const enforced = (status: any) => (status?.byPod ?? []).length > 0 && (status.byPod as any[]).every((p) => p.enforced !== false);

export async function collectGatekeeper(client: OpenSearchClient, config: CaasConfig): Promise<Kyverno> {
  const index = config.logsIndex;
  // A constraint's resource type is its template's name (the lower-cased constraint kind).
  const [templates, mutators] = await Promise.all([latestObjects(client, index, ['constrainttemplates']), latestObjects(client, index, Object.keys(MUTATORS))]);
  const constraintTypes = Array.from(new Set(templates.map((t) => t.obj.metadata.name)));
  const constraints = await latestObjects(client, index, constraintTypes);
  const templateOf = new Map(templates.map((t) => [`${t.cluster}/${t.obj.metadata.name}`, t.obj]));

  // ── Violations, and one report per resource ─────────────────────────────────
  const violations: ViolationRow[] = [];
  const reportsByResource = new Map<string, ReportRow>();
  for (const { cluster, obj } of constraints) {
    const name = obj.metadata.name;
    const audited = obj.status?.auditTimestamp ?? '';
    for (const v of obj.status?.violations ?? []) {
      const result = v.enforcementAction === 'warn' ? 'warn' : 'fail';
      violations.push({
        key: `${cluster}/gatekeeper/${name}/${v.kind}/${v.namespace ?? ''}/${v.name}/${violations.length}`,
        cluster,
        engine: 'Gatekeeper',
        policy: name,
        rule: obj.kind,
        result,
        message: v.message ?? '',
        kind: v.kind,
        namespace: v.namespace ?? '',
        name: v.name,
        timestamp: audited,
      });
      const rk = `${cluster}/gatekeeper/${v.namespace ?? ''}/${v.kind}/${v.name}`;
      const r: ReportRow =
        reportsByResource.get(rk) ??
        { key: rk, resource: 'gatekeeperaudit', source: 'audit', created: audited, cluster, namespace: v.namespace ?? '', kind: v.kind, name: v.name, ...zero(), results: [] };
      r[result as 'fail' | 'warn']++;
      r.results.push({ policy: name, rule: obj.kind, result, message: v.message ?? '' });
      reportsByResource.set(rk, r);
    }
  }
  const reports = Array.from(reportsByResource.values());

  // ── Policies: constraints (failing resources per constraint) and mutators ────
  const failingResources = new Map<string, Set<string>>();
  for (const v of violations) {
    const k = `${v.cluster}/${v.policy}`;
    failingResources.set(k, (failingResources.get(k) ?? new Set()).add(`${v.kind}/${v.namespace}/${v.name}`));
  }
  const policies: PolicyRow[] = [
    ...constraints.map(({ cluster, obj }) => {
      const template = templateOf.get(`${cluster}/${obj.kind.toLowerCase()}`);
      const annotations = template?.metadata?.annotations ?? {};
      const audited = obj.status?.auditTimestamp;
      return {
        key: `${cluster}/gatekeeper/constraint/${obj.metadata.name}`,
        cluster,
        engine: 'Gatekeeper',
        kind: 'Constraint',
        namespace: '',
        name: obj.metadata.name,
        title: annotations['metadata.gatekeeper.sh/title'] ?? obj.kind,
        description: annotations.description ?? '',
        mode: modeOf(obj.spec?.enforcementAction),
        // Gatekeeper's audit re-checks existing objects every minute — its background scan.
        background: true,
        ready: enforced(obj.status),
        message: audited ? `last run ${audited}` : '',
        exceptions: 0,
        ...zero(),
        fail: failingResources.get(`${cluster}/${obj.metadata.name}`)?.size ?? 0,
      };
    }),
    ...mutators.map(({ resource, cluster, obj }) => ({
      key: `${cluster}/gatekeeper/${resource}/${obj.metadata.name}`,
      cluster,
      engine: 'Gatekeeper',
      kind: MUTATORS[resource],
      namespace: '',
      name: obj.metadata.name,
      title: obj.metadata.name,
      description: `Sets ${obj.spec?.location ?? '?'} to ${JSON.stringify(obj.spec?.parameters?.assign?.value ?? obj.spec?.parameters?.assign?.fromMetadata ?? '?')}${
        obj.spec?.match?.namespaces ? ` in ${obj.spec.match.namespaces.join(', ')}` : ''
      }.`,
      mode: 'Mutate',
      background: false,
      ready: enforced(obj.status),
      message: '',
      exceptions: 0,
      ...zero(),
    })),
  ];

  const order = (a: { key: string }, b: { key: string }) => a.key.localeCompare(b.key);
  return { policies: policies.sort(order), reports: reports.sort(order), violations: violations.sort(order), exceptions: [] };
}
