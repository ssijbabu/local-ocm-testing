// Policies settings (Settings → Policies): which engine controllers the Policies page shows, and which
// KPIs in what order. All of Kyverno and Gatekeeper are listed, including optional components.
import { ControllerDef, KpiDef, PageSettings, defaultSettings, validateSettings } from './settings';

export const POLICY_CONTROLLERS: ControllerDef[] = [
  { id: 'kyverno-admission-controller', label: 'kyverno-admission-controller', group: 'Kyverno', description: 'Validates and mutates requests at admission (webhooks)', standard: true },
  { id: 'kyverno-background-controller', label: 'kyverno-background-controller', group: 'Kyverno', description: 'Applies mutate-existing and generate rules in the background', standard: true },
  { id: 'kyverno-cleanup-controller', label: 'kyverno-cleanup-controller', group: 'Kyverno', description: 'Runs cleanup policies (deletes resources on a schedule)', standard: true },
  { id: 'kyverno-reports-controller', label: 'kyverno-reports-controller', group: 'Kyverno', description: 'Scans existing resources and writes PolicyReports', standard: true },
  { id: 'policy-reporter', label: 'policy-reporter', group: 'Kyverno', description: 'Policy Reporter: report UI, metrics and notifications (optional add-on)', standard: false },
  { id: 'gatekeeper-controller-manager', label: 'gatekeeper-controller-manager', group: 'Gatekeeper', description: 'Admission webhook: enforces constraints and runs mutators', standard: true },
  { id: 'gatekeeper-audit', label: 'gatekeeper-audit', group: 'Gatekeeper', description: 'Audits existing resources and records violations on constraints', standard: true },
];

export const POLICY_KPIS: KpiDef[] = [
  { id: 'controllers', label: 'Controllers', group: 'Overview', description: 'Enabled engine controllers ready, across clusters', default: true },
  { id: 'policies', label: 'Policies', group: 'Overview', description: 'Kyverno policies and Gatekeeper constraints', default: true },
  { id: 'violations', label: 'Violations', group: 'Overview', description: 'Failing Kyverno results and Gatekeeper audit violations', default: true },
  { id: 'enforced', label: 'Enforced violations', group: 'Overview', description: 'Violations of policies that deny (not audit / dryrun / warn)', default: true },
  { id: 'clusters', label: 'Clusters affected', group: 'Overview', description: 'Clusters with at least one violation, of those with policies', default: true },
  { id: 'exceptions', label: 'Exceptions', group: 'Overview', description: 'Kyverno PolicyExceptions', default: true },
  { id: 'objects', label: 'Objects violating', group: 'Overview', description: 'Distinct objects with at least one violation', default: false },
  { id: 'namespaces', label: 'Namespaces affected', group: 'Overview', description: 'Namespaces with at least one violation', default: false },
  { id: 'notReady', label: 'Policies not ready', group: 'Overview', description: 'Kyverno policies not ready, Gatekeeper templates not created', default: false },
  { id: 'kyvernoPolicies', label: 'Kyverno policies', group: 'Kyverno', description: 'Validating, mutating and namespaced policies', default: false, kinds: ['ValidatingPolicy', 'MutatingPolicy', 'NamespacedValidatingPolicy', 'NamespacedMutatingPolicy'] },
  { id: 'kyvernoFail', label: 'Kyverno fail', group: 'Kyverno', description: 'Report results that fail', default: false },
  { id: 'kyvernoWarn', label: 'Kyverno warn', group: 'Kyverno', description: 'Report results that warn', default: false },
  { id: 'kyvernoError', label: 'Kyverno error', group: 'Kyverno', description: 'Report results that errored (the policy could not be evaluated)', default: false },
  { id: 'reports', label: 'Policy reports', group: 'Kyverno', description: 'PolicyReports and ClusterPolicyReports collected', default: false, kinds: ['PolicyReport', 'ClusterPolicyReport'] },
  { id: 'gatekeeperConstraints', label: 'Gatekeeper constraints', group: 'Gatekeeper', description: 'Constraints (one per template use)', default: false },
  { id: 'templates', label: 'Constraint templates', group: 'Gatekeeper', description: 'ConstraintTemplates created / total', default: false, kinds: ['ConstraintTemplate'] },
  { id: 'mutators', label: 'Mutators', group: 'Gatekeeper', description: 'Assign and AssignMetadata mutators', default: false, kinds: ['Assign', 'AssignMetadata'] },
  { id: 'gatekeeperDeny', label: 'Gatekeeper deny', group: 'Gatekeeper', description: 'Violations of constraints that deny', default: false },
  { id: 'gatekeeperDryrun', label: 'Gatekeeper dryrun', group: 'Gatekeeper', description: 'Violations of constraints in dryrun', default: false },
  { id: 'gatekeeperWarn', label: 'Gatekeeper warn', group: 'Gatekeeper', description: 'Violations of constraints that warn', default: false },
  { id: 'lastAudit', label: 'Oldest audit', group: 'Gatekeeper', description: 'How long ago the least recently audited constraint was audited', default: false },
  { id: 'restarts', label: 'Controller restarts', group: 'Controllers', description: 'Restarts of the enabled controllers, summed', default: false },
  { id: 'versions', label: 'Engine versions', group: 'Controllers', description: 'Distinct controller versions in the fleet (more than one = skew)', default: false },
];

export type PolicySettings = PageSettings;

export const DEFAULT_POLICY_SETTINGS: PolicySettings = defaultSettings(POLICY_CONTROLLERS, POLICY_KPIS);

export const validatePolicySettings = (s: PolicySettings) => validateSettings(s, POLICY_CONTROLLERS, POLICY_KPIS);

// Namespaces the engines' pods run in.
export const POLICY_NAMESPACES = ['kyverno', 'gatekeeper-system', 'policy-reporter'];
