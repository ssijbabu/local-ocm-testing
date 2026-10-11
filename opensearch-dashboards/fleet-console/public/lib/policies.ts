// The Policies page's data, its settings (Settings → Policies) and every KPI's value.
import type { ObjectRef, Tone } from '../../common';
import { DEFAULT_POLICY_SETTINGS, POLICY_KPIS } from '../../common/policies';
import { age } from './format';
import { KpiValue, useSavedSettings } from './settings';

export type Engine = 'kyverno' | 'gatekeeper';

export interface Violation {
  engine: Engine;
  cluster: string;
  policy: string;
  rule: string;
  result: string;
  action: string;
  kind: string;
  namespace: string;
  name: string;
  object?: ObjectRef;
  message: string;
  severity: string;
  tone: Tone;
}

export interface Policy {
  ref: ObjectRef;
  engine: Engine;
  cluster: string;
  kind: string;
  namespace: string;
  name: string;
  mode: string;
  status: string;
  violations: number;
  description: string;
  lastAudit?: string;
  tone: Tone;
}

export interface PolicyController {
  ref: ObjectRef;
  engine: Engine;
  cluster: string;
  name: string;
  controller: string;
  pod: string;
  phase: string;
  ready: boolean;
  restarts: number;
  version: string;
  tone: Tone;
}

export interface PoliciesResponse {
  policies: Policy[];
  violations: Violation[];
  exceptions: Array<{ ref: ObjectRef; engine: Engine; cluster: string; namespace: string; name: string; policies: string[]; conditions: string[]; description: string }>;
  controllers: PolicyController[];
  // PolicyReports and ClusterPolicyReports collected.
  reports: number;
}

export const usePolicySettings = () => useSavedSettings('policies', DEFAULT_POLICY_SETTINGS);

const TEMPLATE = 'ConstraintTemplate';
const MUTATORS = ['Assign', 'AssignMetadata'];
const KYVERNO_KINDS = ['ValidatingPolicy', 'MutatingPolicy', 'NamespacedValidatingPolicy', 'NamespacedMutatingPolicy'];
const isConstraint = (p: Policy) => p.engine === 'gatekeeper' && p.kind !== TEMPLATE && !MUTATORS.includes(p.kind);

// Every KPI's value for the given data (already scoped) and enabled controllers.
export function policyKpis(data: PoliciesResponse, enabledControllers: string[], reportsCount = 0): Record<string, KpiValue> {
  const { policies, violations, exceptions } = data;
  const ctrls = data.controllers.filter((c) => enabledControllers.includes(c.controller));
  const kindsSeen = new Set(policies.map((p) => p.kind));
  const ky = violations.filter((v) => v.engine === 'kyverno');
  const gk = violations.filter((v) => v.engine === 'gatekeeper');
  const n = (xs: unknown[]) => xs.length;
  const out: Record<string, KpiValue> = {};
  for (const k of POLICY_KPIS) {
    let v: Omit<KpiValue, 'id' | 'label' | 'collected'>;
    let collected = !k.kinds || k.kinds.some((x) => kindsSeen.has(x));
    switch (k.id) {
      case 'controllers': {
        const ready = ctrls.filter((c) => c.ready).length;
        v = { value: `${ready}/${ctrls.length}`, hint: `ready on ${new Set(ctrls.map((c) => c.cluster)).size} clusters`, tone: ready < ctrls.length ? 'critical' : undefined };
        break;
      }
      case 'policies': {
        const kyN = policies.filter((p) => p.engine === 'kyverno').length;
        const gkN = policies.filter(isConstraint).length;
        v = { value: kyN + gkN, hint: `${kyN} Kyverno · ${gkN} Gatekeeper` };
        break;
      }
      case 'violations': {
        const enforced = violations.filter((x) => x.tone === 'critical').length;
        v = { value: n(violations), hint: enforced ? `${enforced} enforced` : 'all audit / dryrun / warn', tone: violations.length ? 'warning' : undefined };
        break;
      }
      case 'enforced': {
        const e = violations.filter((x) => x.action === 'deny' || x.tone === 'critical').length;
        v = { value: e, hint: 'deny', tone: e ? 'critical' : undefined };
        break;
      }
      case 'clusters': {
        const withPolicies = new Set(policies.map((p) => p.cluster)).size;
        const hit = new Set(violations.map((x) => x.cluster)).size;
        v = { value: `${hit}/${withPolicies}`, hint: 'with violations', tone: hit ? 'warning' : undefined };
        break;
      }
      case 'exceptions':
        v = { value: n(exceptions), hint: 'PolicyExceptions' };
        break;
      case 'objects': {
        const objs = new Set(violations.map((x) => `${x.cluster}/${x.kind}/${x.namespace}/${x.name}`)).size;
        v = { value: objs, hint: 'distinct objects', tone: objs ? 'warning' : undefined };
        break;
      }
      case 'namespaces': {
        const ns = new Set(violations.filter((x) => x.namespace).map((x) => `${x.cluster}/${x.namespace}`)).size;
        v = { value: ns, hint: 'with violations' };
        break;
      }
      case 'notReady': {
        const bad = policies.filter((p) => p.tone === 'critical').length;
        v = { value: bad, hint: 'not ready / not created', tone: bad ? 'critical' : undefined };
        break;
      }
      case 'kyvernoPolicies': {
        const xs = policies.filter((p) => KYVERNO_KINDS.includes(p.kind));
        v = { value: `${xs.filter((p) => p.status === 'Ready').length}/${xs.length}`, hint: 'ready' };
        break;
      }
      case 'kyvernoFail':
        v = { value: ky.filter((x) => x.result === 'fail').length, hint: 'results' };
        collected = ky.length > 0 || policies.some((p) => p.engine === 'kyverno');
        break;
      case 'kyvernoWarn':
        v = { value: ky.filter((x) => x.result === 'warn').length, hint: 'results' };
        collected = policies.some((p) => p.engine === 'kyverno');
        break;
      case 'kyvernoError': {
        const e = ky.filter((x) => x.result === 'error').length;
        v = { value: e, hint: 'could not be evaluated', tone: e ? 'critical' : undefined };
        collected = policies.some((p) => p.engine === 'kyverno');
        break;
      }
      case 'reports':
        v = { value: reportsCount, hint: 'reports' };
        collected = reportsCount > 0;
        break;
      case 'gatekeeperConstraints': {
        const xs = policies.filter(isConstraint);
        v = { value: xs.length, hint: `${xs.filter((p) => p.violations).length} with violations` };
        collected = xs.length > 0;
        break;
      }
      case 'templates': {
        const xs = policies.filter((p) => p.kind === TEMPLATE);
        const bad = xs.filter((p) => p.tone === 'critical').length;
        v = { value: `${xs.length - bad}/${xs.length}`, hint: 'created', tone: bad ? 'critical' : undefined };
        break;
      }
      case 'mutators':
        v = { value: policies.filter((p) => MUTATORS.includes(p.kind)).length, hint: 'Assign · AssignMetadata' };
        break;
      case 'gatekeeperDeny': {
        const e = gk.filter((x) => x.action === 'deny').length;
        v = { value: e, hint: 'violations', tone: e ? 'critical' : undefined };
        collected = policies.some(isConstraint);
        break;
      }
      case 'gatekeeperDryrun':
        v = { value: gk.filter((x) => x.action === 'dryrun').length, hint: 'violations' };
        collected = policies.some(isConstraint);
        break;
      case 'gatekeeperWarn':
        v = { value: gk.filter((x) => x.action === 'warn').length, hint: 'violations' };
        collected = policies.some(isConstraint);
        break;
      case 'lastAudit': {
        const audits = policies.map((p) => p.lastAudit).filter(Boolean) as string[];
        const oldest = audits.sort()[0];
        v = { value: oldest ? age(oldest) : '—', hint: oldest ? 'ago (least recent constraint)' : 'no audits' };
        collected = audits.length > 0;
        break;
      }
      case 'restarts':
        v = { value: ctrls.reduce((t, c) => t + c.restarts, 0), hint: 'enabled controllers, total' };
        break;
      case 'versions': {
        const byCtrl = new Map<string, Set<string>>();
        ctrls.forEach((c) => byCtrl.set(c.controller, (byCtrl.get(c.controller) ?? new Set()).add(c.version)));
        const skewed = Array.from(byCtrl.entries()).filter(([, s]) => s.size > 1).map(([c]) => c);
        const engines = Array.from(new Set(ctrls.map((c) => `${c.engine} ${c.version}`)));
        v = { value: skewed.length ? `${skewed.length} skewed` : 'consistent', hint: skewed.length ? skewed.join(', ') : engines.join(' · '), tone: skewed.length ? 'warning' : undefined };
        break;
      }
      default:
        v = { value: '—', hint: '' };
    }
    out[k.id] = { id: k.id, label: k.label, collected, ...v, hint: collected ? v.hint : 'not collected / not installed' };
  }
  return out;
}
