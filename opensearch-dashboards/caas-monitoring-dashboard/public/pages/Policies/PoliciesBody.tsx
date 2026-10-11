import React, { useEffect, useMemo, useState } from 'react';
import { useTheme2 } from '../../shim/theme';
import { Combobox } from '../../shim/Combobox';
import { locationService } from '../../shim/location';
import { ShellLayout } from '../../components/ShellLayout';
import { Chip, Severity, SectionHead, StatRow, StatTile, fonts, PanelSectionHeading, ColumnBox } from '../../components/kubefleetStyle';
import { SidePanel, DetailRow } from '../../components/HexGrid';
import { DataTable, Column } from '../../components/DataTable';
import { useAutoRefresh } from '../../utils/useAutoRefresh';
import { useShowAll } from '../../utils/globalControls';

// Kyverno, per cluster (server/kyverno.ts).
interface Counts {
  pass: number;
  fail: number;
  warn: number;
  error: number;
  skip: number;
}
export interface PolicyRow extends Counts {
  key: string;
  cluster: string;
  environment: string;
  // Kyverno (the hub) or Gatekeeper (the members).
  engine: string;
  kind: string;
  // A namespaced policy's namespace; '' for a cluster-wide one. `name` is <namespace>/<name> then.
  namespace: string;
  name: string;
  title: string;
  description: string;
  mode: string;
  background: boolean;
  ready: boolean;
  message: string;
  exceptions: number;
}
export interface ReportRow extends Counts {
  key: string;
  resource: string;
  source: string;
  created: string;
  cluster: string;
  environment: string;
  namespace: string;
  kind: string;
  name: string;
  results: Array<{ policy: string; rule: string; result: string; message: string }>;
}
export interface ViolationRow {
  key: string;
  cluster: string;
  engine: string;
  environment: string;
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
  environment: string;
  namespace: string;
  name: string;
  description: string;
  policies: string[];
  conditions: string[];
  reportResult: string;
  expiresAt: string;
}

export interface KyvernoController {
  cluster: string;
  engine?: string;
  name: string;
  running: boolean;
  phase: string;
  restarts: number;
}

export interface KyvernoCluster {
  name: string;
  environment: string;
  clusterGroup: string;
}

export interface PoliciesBodyProps {
  clusters: KyvernoCluster[];
  controllers: KyvernoController[];
  policies: PolicyRow[];
  reports: ReportRow[];
  violations: ViolationRow[];
  exceptions: ExceptionRow[];
  loading: boolean;
  onRefresh: () => void;
}

type Tab = 'overview' | 'policies' | 'reports' | 'violations' | 'exceptions';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'policies', label: 'Policies' },
  { id: 'reports', label: 'Policy reports' },
  { id: 'violations', label: 'Violations' },
  { id: 'exceptions', label: 'Exceptions' },
];

const URL_KEYS = { tab: 'k_tab', search: 'k_q', cluster: 'k_cl', namespace: 'k_ns', engine: 'k_eng', policy: 'k_pol', category: 'k_rc', kind: 'k_kind' } as const;

// Every Kyverno policy kind, newest API first — the Overview's columns.
const POLICY_KINDS = [
  'ValidatingPolicy',
  'MutatingPolicy',
  'GeneratingPolicy',
  'ImageValidatingPolicy',
  'DeletingPolicy',
  'NamespacedValidatingPolicy',
  'NamespacedMutatingPolicy',
  'NamespacedGeneratingPolicy',
  'NamespacedImageValidatingPolicy',
  'NamespacedDeletingPolicy',
  'ClusterPolicy',
  'Policy',
  'CleanupPolicy',
  'ClusterCleanupPolicy',
  // OPA Gatekeeper (the members): constraints and mutators.
  'Constraint',
  'Assign',
  'AssignMetadata',
];

// Kyverno's report categories. Since Kyverno 1.13 admission and background-scan reports are ephemeral
// reports (labelled with their source) that Kyverno merges into the policy reports within seconds.
const isBackground = (r: ReportRow) => r.source.startsWith('background');
const REPORT_CATEGORIES: Array<{ id: string; label: string; match: (r: ReportRow) => boolean; ephemeral: boolean }> = [
  { id: 'policy', label: 'Policy Reports', match: (r) => r.resource === 'policyreports', ephemeral: false },
  { id: 'clusterpolicy', label: 'Cluster Policy Reports', match: (r) => r.resource === 'clusterpolicyreports', ephemeral: false },
  // OPA Gatekeeper's audit results per resource (server/gatekeeper.ts): final, like Policy Reports.
  { id: 'gatekeeper', label: 'Gatekeeper Audit', match: (r) => r.resource === 'gatekeeperaudit', ephemeral: false },
  { id: 'admission', label: 'Admission Reports', match: (r) => r.resource === 'ephemeralreports' && r.source === 'admission', ephemeral: true },
  { id: 'clusteradmission', label: 'Cluster Admission Reports', match: (r) => r.resource === 'clusterephemeralreports' && r.source === 'admission', ephemeral: true },
  { id: 'background', label: 'Background Scan Reports', match: (r) => r.resource === 'ephemeralreports' && isBackground(r), ephemeral: true },
  { id: 'clusterbackground', label: 'Cluster Background Scan Reports', match: (r) => r.resource === 'clusterephemeralreports' && isBackground(r), ephemeral: true },
  { id: 'ephemeral', label: 'Ephemeral Reports', match: (r) => r.resource === 'ephemeralreports', ephemeral: true },
  { id: 'clusterephemeral', label: 'Cluster Ephemeral Reports', match: (r) => r.resource === 'clusterephemeralreports', ephemeral: true },
];
const isGatekeeper = (r: ReportRow) => r.resource === 'gatekeeperaudit';
const isFinal = (r: ReportRow) => r.resource === 'policyreports' || r.resource === 'clusterpolicyreports' || isGatekeeper(r);
const engineOf = (r: ReportRow) => (isGatekeeper(r) ? 'Gatekeeper' : 'Kyverno');

// Which policy engine a row comes from: Kyverno (the hub) or OPA Gatekeeper (the members). Its own
// colours, apart from the status colours, so the two engines' data stays recognisable on every tab.
const ENGINE_STYLE: Record<string, { fg: string; bg: string; border: string; title: string }> = {
  Kyverno: { fg: '#6d28d9', bg: 'rgba(124, 58, 237, 0.10)', border: 'rgba(124, 58, 237, 0.40)', title: 'Kyverno — the hub cluster' },
  Gatekeeper: { fg: '#1d4ed8', bg: 'rgba(37, 99, 235, 0.10)', border: 'rgba(37, 99, 235, 0.40)', title: 'OPA Gatekeeper — the member clusters' },
};
function EngineChip({ engine }: { engine?: string }) {
  if (!engine) return null;
  const c = ENGINE_STYLE[engine] ?? { fg: 'inherit', bg: 'transparent', border: 'currentColor', title: engine };
  return (
    <span
      title={c.title}
      style={{ display: 'inline-flex', alignItems: 'center', padding: '1px 7px', borderRadius: 4, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap', color: c.fg, background: c.bg, border: `1px solid ${c.border}` }}
    >
      {engine}
    </span>
  );
}
const ENGINES = ['Kyverno', 'Gatekeeper'];

// A report's own type: the final kinds, or an ephemeral report by its source.
function reportType(r: ReportRow): string {
  const cluster = r.resource.startsWith('cluster') ? 'Cluster ' : '';
  if (isGatekeeper(r)) {
    return 'Gatekeeper Audit';
  }
  if (isFinal(r)) {
    return `${cluster}Policy Report`;
  }
  return r.source === 'admission' ? `${cluster}Admission Report` : isBackground(r) ? `${cluster}Background Scan Report` : `${cluster}Ephemeral Report`;
}

// Without its namespace prefix: the Namespace column shows it.
const policyName = (p: PolicyRow) => (p.namespace && p.name.startsWith(`${p.namespace}/`) ? p.name.slice(p.namespace.length + 1) : p.name);

// The policies a report fails, each once — Gatekeeper reports every failing container or volume
// separately, so a policy failing several times shows as "name ×n".
function failingPolicies(r: ReportRow): string {
  const counts = new Map<string, number>();
  for (const x of r.results) {
    if (x.result === 'fail' || x.result === 'error') counts.set(x.policy, (counts.get(x.policy) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([p, n]) => (n > 1 ? `${p} ×${n}` : p))
    .join(', ');
}

const policyTone = (p: PolicyRow): Severity => (!p.ready ? 'critical' : p.fail + p.error > 0 ? 'warning' : 'healthy');
const reportTone = (r: Counts): Severity => (r.error > 0 || r.fail > 0 ? 'critical' : r.warn > 0 ? 'warning' : 'healthy');
const resultTone = (result: string): Severity | 'neutral' =>
  result === 'fail' || result === 'error' ? 'critical' : result === 'warn' ? 'warning' : result === 'pass' ? 'healthy' : 'neutral';

function age(iso: string): string {
  const t = Date.parse(iso);
  if (!isFinite(t)) return '—';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return `${Math.round(s)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

// `violationsOnly`: Gatekeeper records violations, no passing results — no pass count to show.
function CountChips({ c, violationsOnly = false }: { c: Counts; violationsOnly?: boolean }) {
  return (
    <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
      {!violationsOnly && <Chip tone="healthy">{c.pass} pass</Chip>}
      {violationsOnly && c.fail + c.error + c.warn === 0 && <Chip tone="healthy">no violations</Chip>}
      {c.fail > 0 && <Chip tone="critical">{c.fail} fail</Chip>}
      {c.error > 0 && <Chip tone="critical">{c.error} error</Chip>}
      {c.warn > 0 && <Chip tone="warning">{c.warn} warn</Chip>}
      {c.skip > 0 && <Chip tone="neutral">{c.skip} skip</Chip>}
    </span>
  );
}

export function PoliciesBody(props: PoliciesBodyProps) {
  const theme = useTheme2();
  const initialParams = locationService.getSearchObject();
  const [tab, setTab] = useState<Tab>(() => (initialParams[URL_KEYS.tab] as Tab) ?? 'overview');
  const [kindFilter, setKindFilter] = useState<string | null>(() => initialParams[URL_KEYS.kind] ?? null);
  const [search, setSearch] = useState(() => initialParams[URL_KEYS.search] ?? '');
  const [clusterFilter, setClusterFilter] = useState<string | null>(() => initialParams[URL_KEYS.cluster] ?? null);
  const [namespaceFilter, setNamespaceFilter] = useState<string | null>(() => initialParams[URL_KEYS.namespace] ?? null);
  // Kyverno or Gatekeeper only.
  const [engineFilter, setEngineFilter] = useState<string | null>(() => initialParams[URL_KEYS.engine] ?? null);
  const [policyFilter, setPolicyFilter] = useState<string | null>(() => initialParams[URL_KEYS.policy] ?? null);
  // null: every report.
  const [category, setCategory] = useState<string | null>(() => initialParams[URL_KEYS.category] ?? null);
  const [selected, setSelected] = useState<{ kind: 'policy' | 'report'; key: string } | undefined>(undefined);
  const { enabled: autoRefresh, setEnabled: setAutoRefresh } = useAutoRefresh(props.onRefresh);
  const shellProps = { autoRefreshEnabled: autoRefresh, onAutoRefreshChange: setAutoRefresh };
  // The global Show all: off lists only policies that are not Ready or have failing results, and
  // reports with failures (violations are all problems; exceptions are always listed).
  const [showAll] = useShowAll();

  useEffect(() => {
    locationService.partial(
      {
        [URL_KEYS.tab]: tab !== 'overview' ? tab : undefined,
        [URL_KEYS.kind]: kindFilter ?? undefined,
        [URL_KEYS.search]: search || undefined,
        [URL_KEYS.cluster]: clusterFilter || undefined,
        [URL_KEYS.namespace]: namespaceFilter || undefined,
        [URL_KEYS.engine]: engineFilter || undefined,
        [URL_KEYS.policy]: policyFilter || undefined,
        [URL_KEYS.category]: category ?? undefined,
      },
      true
    );
  }, [tab, search, clusterFilter, namespaceFilter, engineFilter, policyFilter, category, kindFilter]);

  const clusterOptions = useMemo(
    () => Array.from(new Set(props.policies.map((p) => p.cluster))).sort().map((c) => ({ label: c, value: c })),
    [props.policies]
  );
  // Namespaces that have reports, violations or exceptions (in the selected cluster).
  const namespaceOptions = useMemo(
    () =>
      Array.from(
        new Set(
          [...props.reports, ...props.violations, ...props.exceptions]
            .filter((x) => !clusterFilter || x.cluster === clusterFilter)
            .map((x) => x.namespace)
            .filter((n) => !!n)
        )
      )
        .sort()
        .map((n) => ({ label: n, value: n })),
    [props.reports, props.violations, props.exceptions, clusterFilter]
  );
  // With a namespace selected, a policy's results are counted from that namespace's policy reports only.
  const namespaceCounts = useMemo(() => {
    const byPolicy = new Map<string, Counts>();
    if (!namespaceFilter) {
      return byPolicy;
    }
    for (const r of props.reports) {
      if (!isFinal(r) || r.namespace !== namespaceFilter) {
        continue;
      }
      for (const x of r.results) {
        const key = `${r.cluster}/${x.policy}`;
        const c = byPolicy.get(key) ?? { pass: 0, fail: 0, warn: 0, error: 0, skip: 0 };
        if (x.result in c) {
          c[x.result as keyof Counts]++;
        }
        byPolicy.set(key, c);
      }
    }
    return byPolicy;
  }, [props.reports, namespaceFilter]);
  // Clusters where the selected namespace exists (has reports, violations or exceptions).
  const namespaceClusters = useMemo(
    () => new Set([...props.reports, ...props.violations, ...props.exceptions].filter((x) => x.namespace === namespaceFilter).map((x) => x.cluster)),
    [props.reports, props.violations, props.exceptions, namespaceFilter]
  );
  const policyOptions = useMemo(
    () => Array.from(new Set(props.policies.map((p) => p.name))).sort().map((n) => ({ label: n, value: n })),
    [props.policies]
  );

  const q = search.toLowerCase();
  const inCluster = (c: string) => !clusterFilter || c === clusterFilter;
  const inNamespace = (n: string) => !namespaceFilter || n === namespaceFilter;
  const inEngine = (e: string) => !engineFilter || e === engineFilter;
  // Cluster-wide policies apply to every namespace; a namespaced policy only to its own.
  const policyInNamespace = (p: PolicyRow) => !namespaceFilter || (namespaceClusters.has(p.cluster) && (!p.namespace || p.namespace === namespaceFilter));
  const policies = props.policies
    .filter(
      (p) =>
        inCluster(p.cluster) &&
        policyInNamespace(p) &&
        inEngine(p.engine) &&
        (showAll || !p.ready || p.fail + p.error > 0) &&
        (!kindFilter || p.kind === kindFilter) &&
        (!policyFilter || p.name === policyFilter) &&
        (!q || `${p.name} ${p.namespace} ${p.title} ${p.description}`.toLowerCase().includes(q))
    )
    .map((p) => (namespaceFilter ? { ...p, pass: 0, fail: 0, warn: 0, error: 0, skip: 0, ...namespaceCounts.get(`${p.cluster}/${p.name}`) } : p));
  // Every category's reports under the current filters; `reports` is the selected category's.
  const filteredReports = props.reports
    .filter(
      (r) =>
        inCluster(r.cluster) &&
        inNamespace(r.namespace) &&
        inEngine(engineOf(r)) &&
        (showAll || r.fail + r.error > 0) &&
        (!policyFilter || r.results.some((x) => x.policy === policyFilter)) &&
        (!q || `${r.kind} ${r.namespace}/${r.name}`.toLowerCase().includes(q))
    )
    .sort((a, b) => b.fail + b.error - (a.fail + a.error) || a.key.localeCompare(b.key));
  const currentCategory = REPORT_CATEGORIES.find((c) => c.id === category);
  const reports = currentCategory ? filteredReports.filter(currentCategory.match) : filteredReports;
  const violations = props.violations.filter(
    (v) =>
      inCluster(v.cluster) &&
      inNamespace(v.namespace) &&
      inEngine(v.engine) &&
      (!policyFilter || v.policy === policyFilter) &&
      (!q || `${v.policy} ${v.kind} ${v.namespace}/${v.name} ${v.message}`.toLowerCase().includes(q))
  );
  const exceptions = props.exceptions.filter(
    (e) =>
      inCluster(e.cluster) &&
      inNamespace(e.namespace) &&
      inEngine(e.engine) &&
      (!policyFilter || e.policies.includes(policyFilter)) &&
      (!q || `${e.namespace}/${e.name} ${e.policies.join(' ')} ${e.description}`.toLowerCase().includes(q))
  );

  const counts: Record<Tab, number> = {
    overview: props.clusters.length,
    policies: policies.length,
    reports: reports.length,
    violations: violations.length,
    exceptions: exceptions.length,
  };
  const failingReports = props.reports.filter((r) => isFinal(r) && inCluster(r.cluster) && inNamespace(r.namespace) && inEngine(engineOf(r)) && r.fail + r.error > 0).length;

  if (props.loading) {
    return (
      <ShellLayout {...shellProps}>
        <div style={{ padding: '20px 28px', color: theme.colors.text.secondary, fontSize: 13 }}>Loading policies…</div>
      </ShellLayout>
    );
  }

  // ── Columns ───────────────────────────────────────────────────────────────
  const policyColumns: Array<Column<PolicyRow>> = [
    { title: 'Policy', width: '1.5fr', mono: true, text: (p) => p.name, render: (p) => policyName(p) },
    { title: 'Kind', width: '1.1fr', text: (p) => p.kind, render: (p) => p.kind },
    { title: 'Engine', width: '0.7fr', text: (p) => p.engine, render: (p) => <EngineChip engine={p.engine} /> },
    {
      title: 'Namespace',
      width: '1fr',
      text: (p) => p.namespace,
      render: (p) => p.namespace || <span style={{ color: theme.colors.text.secondary }}>cluster-wide</span>,
    },
    { title: 'Mode', width: '0.6fr', render: (p) => <Chip tone={p.mode.includes('Deny') ? 'accent' : 'neutral'}>{p.mode}</Chip> },
    { title: 'Environment', width: '0.7fr', text: (p) => p.environment, render: (p) => p.environment },
    { title: 'Cluster', width: '0.7fr', text: (p) => p.cluster, render: (p) => p.cluster },
    { title: 'Status', width: '0.5fr', render: (p) => <Chip tone={p.ready ? 'healthy' : 'critical'}>{p.ready ? 'Ready' : 'Not ready'}</Chip> },
    { title: 'Results', width: '1.4fr', render: (p) => <CountChips c={p} violationsOnly={p.engine === 'Gatekeeper'} /> },
    { title: 'Exceptions', width: '0.6fr', render: (p) => (p.exceptions > 0 ? <Chip tone="accent">{p.exceptions}</Chip> : <span style={{ color: theme.colors.text.disabled }}>—</span>) },
    { title: 'Description', width: '2fr', text: (p) => p.description, render: (p) => p.description || p.title || '—' },
  ];
  const reportColumns: Array<Column<ReportRow>> = [
    { title: 'Resource', width: '1.8fr', mono: true, text: (r) => r.name, render: (r) => r.name },
    { title: 'Kind', width: '0.8fr', text: (r) => r.kind, render: (r) => r.kind },
    {
      title: 'Engine',
      width: '0.7fr',
      text: (r) => engineOf(r),
      render: (r) => <EngineChip engine={engineOf(r)} />,
    },
    {
      title: 'Report type',
      width: '1.2fr',
      render: (r) => <Chip tone={isFinal(r) ? 'accent' : 'neutral'}>{reportType(r)}</Chip>,
    },
    { title: 'Namespace', width: '1fr', text: (r) => r.namespace || '—', render: (r) => r.namespace || '—' },
    { title: 'Environment', width: '0.7fr', text: (r) => r.environment, render: (r) => r.environment },
    { title: 'Cluster', width: '0.7fr', text: (r) => r.cluster, render: (r) => r.cluster },
    { title: 'Results', width: '1.6fr', render: (r) => <CountChips c={r} violationsOnly={isGatekeeper(r)} /> },
    {
      title: 'Failing policies',
      width: '2fr',
      text: (r) => failingPolicies(r),
      render: (r) => failingPolicies(r) || '—',
    },
  ];
  const violationColumns: Array<Column<ViolationRow>> = [
    { title: 'Policy', width: '1.4fr', mono: true, text: (v) => v.policy, render: (v) => v.policy },
    { title: 'Engine', width: '0.7fr', text: (v) => v.engine, render: (v) => <EngineChip engine={v.engine} /> },
    { title: 'Resource', width: '1.7fr', mono: true, text: (v) => `${v.kind} ${v.name}`, render: (v) => <><span style={{ color: theme.colors.text.secondary }}>{v.kind} </span>{v.name}</> },
    { title: 'Namespace', width: '0.9fr', text: (v) => v.namespace, render: (v) => v.namespace || '—' },
    { title: 'Cluster', width: '0.7fr', text: (v) => v.cluster, render: (v) => v.cluster },
    { title: 'Result', width: '0.5fr', render: (v) => <Chip tone={resultTone(v.result)}>{v.result}</Chip> },
    { title: 'Message', width: '2.6fr', text: (v) => v.message, render: (v) => v.message },
    { title: 'Seen', width: '0.4fr', mono: true, text: (v) => v.timestamp, render: (v) => age(v.timestamp) },
  ];
  const exceptionColumns: Array<Column<ExceptionRow>> = [
    { title: 'Exception', width: '1.5fr', mono: true, text: (e) => e.name, render: (e) => e.name },
    { title: 'Engine', width: '0.7fr', text: (e) => e.engine, render: (e) => <EngineChip engine={e.engine} /> },
    { title: 'Namespace', width: '0.7fr', text: (e) => e.namespace, render: (e) => e.namespace },
    { title: 'Cluster', width: '0.7fr', text: (e) => e.cluster, render: (e) => e.cluster },
    { title: 'Exempts from', width: '1.3fr', render: (e) => <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>{e.policies.map((p) => <Chip key={p} tone="accent">{p}</Chip>)}</span> },
    { title: 'For', width: '2.4fr', mono: true, text: (e) => e.conditions.join(' && '), render: (e) => e.conditions.join(' && ') || 'everything' },
    { title: 'Reported as', width: '0.6fr', render: (e) => <Chip tone="neutral">{e.reportResult}</Chip> },
    { title: 'Expires', width: '0.6fr', text: (e) => e.expiresAt, render: (e) => (e.expiresAt ? new Date(e.expiresAt).toLocaleDateString() : 'never') },
    { title: 'Why', width: '1.8fr', text: (e) => e.description, render: (e) => e.description || '—' },
  ];

  // From the filtered rows, so its results follow the namespace filter.
  const selectedPolicy = selected?.kind === 'policy' ? policies.find((p) => p.key === selected.key) ?? props.policies.find((p) => p.key === selected.key) : undefined;
  const selectedReport = selected?.kind === 'report' ? props.reports.find((r) => r.key === selected.key) : undefined;

  const inputStyle: React.CSSProperties = {
    background: theme.colors.background.primary,
    border: `1px solid ${theme.colors.border.medium}`,
    borderRadius: theme.shape.radius.sm,
    padding: '5px 9px',
    fontSize: 12.5,
    fontFamily: 'inherit',
    color: theme.colors.text.primary,
    height: 30,
    boxSizing: 'border-box',
    minWidth: 220,
  };
  const card: React.CSSProperties = {
    background: theme.colors.background.primary,
    border: `1px solid ${theme.colors.border.weak}`,
    borderRadius: theme.shape.radius.default,
    padding: '16px 20px',
  };

  return (
    <ShellLayout {...shellProps}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '20px 28px 40px' }}>
        {/* ── Sub-tabs ─────────────────────────────────────────────────── */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {TABS.map((t) => {
            const active = t.id === tab;
            return (
              <button
                key={t.id}
                onClick={() => {
                  setTab(t.id);
                  setSelected(undefined);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 12px',
                  fontSize: 12.5,
                  fontFamily: 'inherit',
                  cursor: 'pointer',
                  borderRadius: theme.shape.radius.default,
                  border: `1px solid ${active ? theme.colors.primary.main : theme.colors.border.medium}`,
                  background: active ? theme.colors.primary.transparent : theme.colors.background.primary,
                  color: active ? theme.colors.text.primary : theme.colors.text.secondary,
                  fontWeight: active ? 600 : 400,
                }}
              >
                {t.label}
                {t.id === 'violations' && counts.violations > 0 ? (
                  <Chip tone="critical">{counts.violations}</Chip>
                ) : (
                  <span style={{ fontFamily: fonts.mono, fontSize: 11, color: theme.colors.text.secondary }}>{counts[t.id]}</span>
                )}
                {t.id === 'reports' && failingReports > 0 && <Chip tone="critical">{failingReports} failing</Chip>}
              </button>
            );
          })}
        </div>

        {tab === 'overview' && <KyvernoKpis {...props} />}

        {tab === 'overview' && (
          <TopFailing
            violations={props.violations}
            onOpen={(filter) => {
              setTab('violations');
              setClusterFilter(null);
              setNamespaceFilter(filter.namespace ?? null);
              setPolicyFilter(filter.policy ?? null);
              setKindFilter(null);
              setCategory(null);
              setSearch('');
              setSelected(undefined);
            }}
          />
        )}

        {tab === 'overview' && (
          <KyvernoOverview
            {...props}
            onOpen={(next, cluster, kind) => {
              setTab(next);
              setClusterFilter(cluster);
              setNamespaceFilter(null);
              setKindFilter(kind ?? null);
              setPolicyFilter(null);
              setCategory(null);
              setSearch('');
              setSelected(undefined);
            }}
          />
        )}


        {/* ── Filters ─────────────────────────────────────────────────── */}
        <div style={{ display: tab === 'overview' ? 'none' : 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>Filter by</span>
          <input placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} style={inputStyle} />
          <Combobox placeholder="Cluster" options={clusterOptions} value={clusterFilter} onChange={(opt) => setClusterFilter(opt?.value ?? null)} isClearable width={18} />
          <Combobox
            placeholder="Namespace"
            options={namespaceOptions}
            value={namespaceFilter}
            onChange={(opt) => setNamespaceFilter(opt?.value ?? null)}
            isClearable
            width={24}
          />
          <Combobox placeholder="Engine" options={ENGINES.map((e) => ({ label: e, value: e }))} value={engineFilter} onChange={(opt) => setEngineFilter(opt?.value ?? null)} isClearable width={14} />
          <Combobox placeholder="Policy" options={policyOptions} value={policyFilter} onChange={(opt) => setPolicyFilter(opt?.value ?? null)} isClearable width={28} />
          {tab === 'policies' && (
            <Combobox
              placeholder="Kind"
              options={POLICY_KINDS.map((k) => ({ label: k, value: k }))}
              value={kindFilter}
              onChange={(opt) => setKindFilter(opt?.value ?? null)}
              isClearable
              width={24}
            />
          )}
          {tab === 'reports' && (
            <Combobox
              placeholder={`All report types (${filteredReports.length})`}
              options={REPORT_CATEGORIES.map((c) => ({ label: `${c.label} (${filteredReports.filter(c.match).length})`, value: c.id }))}
              value={category}
              onChange={(opt) => setCategory(opt?.value ?? null)}
              isClearable
              width={34}
            />
          )}
        </div>

        {/* ── The tab's table ─────────────────────────────────────────── */}
        <div style={{ ...card, display: tab === 'overview' ? 'none' : undefined }}>
          {tab !== 'overview' && <SectionHead title={TABS.find((t) => t.id === tab)!.label} hint={`${counts[tab]} matching the current filters`} />}
          {tab === 'policies' && (
            <DataTable
              columns={policyColumns}
              rows={policies}
              rowKey={(p) => p.key}
              tone={policyTone}
              onSelect={(p) => setSelected({ kind: 'policy', key: p.key })}
              minWidth={1550}
              empty="No policies match — is Kyverno installed (scripts/install-kyverno.sh)?"
            />
          )}
          {tab === 'reports' && currentCategory?.ephemeral && (
            <div style={{ fontSize: 11.5, color: theme.colors.text.secondary, marginBottom: 10 }}>
              Kyverno writes these {currentCategory.label.toLowerCase()} at {currentCategory.id.includes('background') ? 'a background scan' : currentCategory.id.includes('admission') ? 'admission' : 'admission or a background scan'} and merges them into the policy reports within seconds (since Kyverno 1.13 they replace the separate admission and background-scan report kinds). Shown: what the collectors caught in the last 3 minutes.
            </div>
          )}
          {tab === 'reports' && (
            <DataTable
              columns={reportColumns}
              rows={reports}
              rowKey={(r) => r.key}
              tone={reportTone}
              onSelect={(r) => setSelected({ kind: 'report', key: r.key })}
              minWidth={1400}
            />
          )}
          {tab === 'violations' && (
            <DataTable
              columns={violationColumns}
              rows={violations}
              rowKey={(v) => v.key}
              tone={(v) => (v.result === 'warn' ? 'warning' : 'critical')}
              minWidth={1500}
              empty="No violations — every resource passes."
            />
          )}
          {tab === 'exceptions' && <DataTable columns={exceptionColumns} rows={exceptions} rowKey={(e) => e.key} minWidth={1400} empty="No PolicyExceptions." />}
        </div>
      </div>

      {selectedPolicy && (
        <SidePanel
          title={policyName(selectedPolicy)}
          subtitle={`${selectedPolicy.kind} · ${selectedPolicy.namespace ? `namespace ${selectedPolicy.namespace} · ` : ''}${selectedPolicy.cluster} · ${selectedPolicy.environment}${namespaceFilter ? ` · results in ${namespaceFilter}` : ''}`}
          onClose={() => setSelected(undefined)}
        >
          <div style={{ display: 'flex', gap: 6 }}>
            <EngineChip engine={selectedPolicy.engine} />
            <Chip tone={selectedPolicy.ready ? 'healthy' : 'critical'}>{selectedPolicy.ready ? 'Ready' : 'Not ready'}</Chip>
            <Chip tone={selectedPolicy.mode.includes('Deny') ? 'accent' : 'neutral'}>{selectedPolicy.mode}</Chip>
            {selectedPolicy.background && <Chip tone="neutral">background scan</Chip>}
          </div>
          {selectedPolicy.description && <div style={{ fontSize: 12.5, color: theme.colors.text.primary }}>{selectedPolicy.description}</div>}
          {selectedPolicy.message.startsWith('last run ') && (
            <div style={{ fontSize: 12, color: theme.colors.text.secondary }}>
              Last run {age(selectedPolicy.message.slice('last run '.length))} ago ({new Date(selectedPolicy.message.slice('last run '.length)).toLocaleString()})
            </div>
          )}
          <PanelSectionHeading>Results</PanelSectionHeading>
          <ColumnBox columns={5}>
            {(['pass', 'fail', 'warn', 'error', 'skip'] as const).map((k, i) => (
              <div key={k} style={{ paddingLeft: i > 0 ? 12 : 0, paddingRight: 12 }}>
                <DetailRow label={k} value={selectedPolicy[k]} />
              </div>
            ))}
          </ColumnBox>
          <PanelSectionHeading>Violations</PanelSectionHeading>
          <PanelList
            items={props.violations.filter((v) => v.cluster === selectedPolicy.cluster && v.policy === selectedPolicy.name && inNamespace(v.namespace))}
            render={(v) => (
              <>
                <span style={{ fontFamily: fonts.mono }}>
                  {v.kind} {v.namespace ? `${v.namespace}/` : ''}
                  {v.name}
                </span>
                <span style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>{v.message}</span>
              </>
            )}
            empty="No violations."
          />
          <PanelSectionHeading>Exceptions</PanelSectionHeading>
          <PanelList
            items={props.exceptions.filter((e) => e.cluster === selectedPolicy.cluster && e.policies.includes(selectedPolicy.name) && inNamespace(e.namespace))}
            render={(e) => (
              <>
                <span style={{ fontFamily: fonts.mono }}>
                  {e.namespace}/{e.name}
                </span>
                <span style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>{e.description || e.conditions.join(' && ')}</span>
              </>
            )}
            empty="No exceptions."
          />
        </SidePanel>
      )}

      {selectedReport && (
        <SidePanel
          title={`${selectedReport.kind} ${selectedReport.namespace ? `${selectedReport.namespace}/` : ''}${selectedReport.name}`}
          subtitle={`${selectedReport.cluster} · ${selectedReport.environment}`}
          onClose={() => setSelected(undefined)}
        >
          <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <EngineChip engine={engineOf(selectedReport)} />
            <CountChips c={selectedReport} violationsOnly={isGatekeeper(selectedReport)} />
          </span>
          <PanelSectionHeading>Results</PanelSectionHeading>
          <div style={{ border: `1px solid ${theme.colors.border.weak}`, borderRadius: theme.shape.radius.default, padding: '6px 16px' }}>
            {selectedReport.results
              .slice()
              .sort((a, b) => (a.result === b.result ? a.policy.localeCompare(b.policy) : a.result === 'fail' ? -1 : 1))
              .map((r) => (
                <div key={`${r.policy}/${r.rule}`} style={{ display: 'flex', flexDirection: 'column', gap: 3, padding: '7px 0', borderBottom: `1px solid ${theme.colors.border.weak}` }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                    <Chip tone={resultTone(r.result)}>{r.result}</Chip>
                    <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary }}>{r.policy}</span>
                  </div>
                  {r.message && r.message !== 'success' && <div style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>{r.message}</div>}
                </div>
              ))}
          </div>
        </SidePanel>
      )}
    </ShellLayout>
  );
}

function PanelList<T>({ items, render, empty }: { items: T[]; render: (item: T) => React.ReactNode; empty: string }) {
  const theme = useTheme2();
  return (
    <div style={{ border: `1px solid ${theme.colors.border.weak}`, borderRadius: theme.shape.radius.default, padding: '6px 16px' }}>
      {items.length === 0 ? (
        <div style={{ padding: '6px 0', fontSize: 12.5, color: theme.colors.text.secondary }}>{empty}</div>
      ) : (
        items.map((item, i) => (
          <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 2, padding: '7px 0', fontSize: 12.5, borderBottom: `1px solid ${theme.colors.border.weak}` }}>
            {render(item)}
          </div>
        ))
      )}
    </div>
  );
}

// Clusters × Kyverno: its controllers, its policies (all kinds: how many are Ready, and their failing
// results), and its reports, violations and exceptions. A cell opens the matching tab, filtered to the
// cluster.
function KyvernoOverview(props: PoliciesBodyProps & { onOpen: (tab: Tab, cluster: string, kind?: string) => void }) {
  const theme = useTheme2();
  const clusters = props.clusters.length > 0 ? props.clusters : Array.from(new Set(props.policies.map((p) => p.cluster))).sort().map((name) => ({ name, environment: '—', clusterGroup: '—' }));
  const columns = 'minmax(0, 1.1fr) minmax(0, 1.2fr) minmax(0, 1.2fr) repeat(3, minmax(0, 0.9fr))';
  const minWidth = 900;
  const dot = (s: Severity) => (s === 'critical' ? theme.colors.error.main : s === 'warning' ? theme.colors.warning.main : theme.colors.success.main);
  const cell = (onClick: () => void, title: string, children: React.ReactNode) => (
    <span onClick={onClick} title={title} style={{ display: 'flex', gap: 4, flexWrap: 'wrap', cursor: 'pointer' }}>
      {children}
    </span>
  );
  const none = <span style={{ color: theme.colors.text.disabled }}>—</span>;

  return (
    <div
      style={{
        background: theme.colors.background.primary,
        border: `1px solid ${theme.colors.border.weak}`,
        borderRadius: theme.shape.radius.default,
        padding: '16px 20px',
      }}
    >
      <SectionHead title="Overview" hint="the policy engine per cluster (Kyverno on the hub, OPA Gatekeeper on the members): policies (Ready · failing results), reports, violations, exceptions · click a cell for details" />
      <div style={{ overflowX: 'auto' }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: columns,
            gap: 10,
            minWidth,
            fontSize: 10.5,
            textTransform: 'uppercase',
            letterSpacing: '.06em',
            color: theme.colors.text.secondary,
            paddingBottom: 6,
            borderBottom: `1px solid ${theme.colors.border.weak}`,
          }}
        >
          <span>Cluster</span>
          <span>Controllers</span>
          <span>Policies</span>
          <span>Reports</span>
          <span>Violations</span>
          <span>Exceptions</span>
        </div>
        {clusters.map((c) => {
          const policies = props.policies.filter((p) => p.cluster === c.name);
          const controllers = props.controllers.filter((k) => k.cluster === c.name);
          const reports = props.reports.filter((r) => r.cluster === c.name && isFinal(r));
          const failingReports = reports.filter((r) => r.fail + r.error > 0).length;
          const violations = props.violations.filter((v) => v.cluster === c.name).length;
          const exceptions = props.exceptions.filter((e) => e.cluster === c.name).length;
          const worst: Severity =
            policies.some((p) => !p.ready) || controllers.some((k) => !k.running) ? 'critical' : violations > 0 ? 'warning' : 'healthy';
          return (
            <div
              key={c.name}
              style={{
                display: 'grid',
                gridTemplateColumns: columns,
                gap: 10,
                minWidth,
                padding: '10px 0',
                alignItems: 'center',
                fontSize: 12,
                borderBottom: `1px solid ${theme.colors.border.weak}`,
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: dot(worst), flexShrink: 0 }} />
                <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary }}>{c.name}</span>
                    {Array.from(new Set(controllers.map((k) => k.engine).filter(Boolean))).map((e) => (
                      <EngineChip key={e} engine={e} />
                    ))}
                  </span>
                  <span style={{ fontSize: 11, color: theme.colors.text.secondary }}>
                    {c.environment} · {c.clusterGroup}
                  </span>
                </span>
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {controllers.length === 0
                  ? <span style={{ color: theme.colors.text.disabled }}>No policy engine found</span>
                  : controllers.map((k) => (
                      <span key={k.name} title={`${k.name}: ${k.phase}${k.restarts > 0 ? `, ${Math.round(k.restarts)} restarts (15m)` : ''}`} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ width: 6, height: 6, borderRadius: '50%', background: k.running ? theme.colors.success.main : theme.colors.error.main }} />
                        <span style={{ fontFamily: fonts.mono, fontSize: 11.5, color: theme.colors.text.primary }}>{k.name}</span>
                      </span>
                    ))}
              </span>
              <span>
                {policies.length === 0
                  ? none
                  : (() => {
                      const notReady = policies.filter((p) => !p.ready).length;
                      const fails = policies.reduce((sum, p) => sum + p.fail + p.error, 0);
                      const kinds = Array.from(new Set(policies.map((p) => p.kind))).sort();
                      return cell(
                        () => props.onOpen('policies', c.name),
                        `${policies.length} policies (${kinds.join(', ')}): ${policies.length - notReady} Ready, ${notReady} not ready, ${fails} failing results`,
                        <>
                          {notReady > 0 && <Chip tone="critical">{notReady} not ready</Chip>}
                          {policies.length - notReady > 0 && <Chip tone="healthy">{policies.length - notReady} Ready</Chip>}
                          {fails > 0 && <Chip tone="warning">{fails} fail</Chip>}
                        </>
                      );
                    })()}
              </span>
              <span>
                {reports.length === 0
                  ? none
                  : cell(
                      () => props.onOpen('reports', c.name),
                      `${reports.length} policy reports, ${failingReports} with failures`,
                      <>
                        {failingReports > 0 && <Chip tone="critical">{failingReports} failing</Chip>}
                        <Chip tone="neutral">{reports.length}</Chip>
                      </>
                    )}
              </span>
              <span>
                {cell(
                  () => props.onOpen('violations', c.name),
                  `${violations} failing results`,
                  violations > 0 ? <Chip tone="critical">{violations}</Chip> : <Chip tone="healthy">0</Chip>
                )}
              </span>
              <span>
                {exceptions === 0 ? none : cell(() => props.onOpen('exceptions', c.name), `${exceptions} PolicyExceptions`, <Chip tone="accent">{exceptions}</Chip>)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Fleet-wide current status, every cluster added up: Kyverno's controllers, its policies, and the
// results of the final policy reports (ephemeral reports are already merged into them).
// Compliance is pass ÷ (pass + fail + error); warn and skip results do not count either way.
function KyvernoKpis(props: PoliciesBodyProps) {
  const controllersUp = props.controllers.filter((k) => k.running);
  const down = props.controllers.filter((k) => !k.running);
  const restarts = props.controllers.reduce((sum, k) => sum + (k.restarts ?? 0), 0);

  const ready = props.policies.filter((p) => p.ready);
  const notReady = props.policies.filter((p) => !p.ready);
  const deny = props.policies.filter((p) => p.mode.includes('Deny')).length;
  const audit = props.policies.filter((p) => p.mode === 'Audit').length;
  const other = props.policies.length - deny - audit;

  const finals = props.reports.filter(isFinal);
  const sum = (rows: ReportRow[], k: keyof Counts) => rows.reduce((n, r) => n + r[k], 0);
  // Compliance needs passing results too: Kyverno's reports only (Gatekeeper records violations only).
  const kyvernoFinals = finals.filter((r) => !isGatekeeper(r));
  const pass = sum(kyvernoFinals, 'pass');
  const checked = pass + sum(kyvernoFinals, 'fail') + sum(kyvernoFinals, 'error');
  const fail = sum(finals, 'fail');
  const error = sum(finals, 'error');
  const failingResources = finals.filter((r) => r.fail + r.error > 0).length;
  const compliance = checked > 0 ? Math.round((pass / checked) * 100) : undefined;
  const clusters = Array.from(new Set(finals.map((r) => r.cluster)));
  const compliant = clusters.filter((c) => !finals.some((r) => r.cluster === c && r.fail + r.error > 0)).length;

  return (
    <StatRow minTileWidth={170}>
      <StatTile
        label="Controllers up"
        value={`${controllersUp.length}/${props.controllers.length}`}
        tone={down.length > 0 || props.controllers.length === 0 ? 'critical' : undefined}
        hint={down.length > 0 ? `down: ${down.map((k) => `${k.cluster}/${k.name}`).join(', ')}` : restarts > 0 ? `${Math.round(restarts)} restarts (15m)` : 'all running, no restarts (15m)'}
      />
      <StatTile
        label="Policies ready"
        value={`${ready.length}/${props.policies.length}`}
        tone={notReady.length > 0 ? 'critical' : undefined}
        hint={
          notReady.length > 0
            ? `not ready: ${notReady.map((p) => p.name).join(', ')}`
            : `${ENGINES.map((e) => `${e} ${props.policies.filter((p) => p.engine === e).length}`).join(' · ')} · ${deny} Deny · ${audit} Audit · ${other} mutate/other`
        }
      />
      <StatTile
        label="Compliance"
        value={compliance !== undefined ? `${compliance}%` : '—'}
        tone={compliance !== undefined && compliance < 100 ? (compliance < 80 ? 'critical' : 'warning') : undefined}
        hint={`Kyverno: ${pass} of ${checked} checks pass (Gatekeeper records violations only) · ${compliant}/${clusters.length} clusters compliant`}
      />
      <StatTile label="Failing checks" value={fail + error} tone={fail + error > 0 ? 'critical' : undefined} hint={ENGINES.map((e) => `${e} ${finals.filter((r) => engineOf(r) === e).reduce((n, r) => n + r.fail + r.error, 0)}`).join(' · ')} />
      <StatTile
        label="Resources failing"
        value={failingResources}
        tone={failingResources > 0 ? 'warning' : undefined}
        hint={`of ${finals.length} resources checked`}
      />
      <StatTile label="Exceptions" value={props.exceptions.length} hint={props.exceptions.length > 0 ? 'PolicyExceptions in place' : 'none'} />
    </StatRow>
  );
}

// The policies and namespaces with the most failing results (fail and error), across the fleet.
function TopFailing({ violations, onOpen }: { violations: ViolationRow[]; onOpen: (filter: { policy?: string; namespace?: string }) => void }) {
  const theme = useTheme2();
  const failing = violations.filter((v) => v.result === 'fail' || v.result === 'error');
  const top = (key: (v: ViolationRow) => string) => {
    const counts = new Map<string, { n: number; clusters: Set<string>; engines: Set<string> }>();
    for (const v of failing) {
      const k = key(v);
      if (!k) continue;
      const c = counts.get(k) ?? { n: 0, clusters: new Set<string>(), engines: new Set<string>() };
      c.n++;
      c.clusters.add(v.cluster);
      c.engines.add(v.engine);
      counts.set(k, c);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))
      .slice(0, 5);
  };
  const card: React.CSSProperties = {
    background: theme.colors.background.primary,
    border: `1px solid ${theme.colors.border.weak}`,
    borderRadius: theme.shape.radius.default,
    padding: '16px 20px',
    minWidth: 0,
  };
  const list = (title: string, rows: ReturnType<typeof top>, open: (k: string) => void) => (
    <div style={card}>
      <SectionHead title={title} hint="failing results · click to see them" />
      {rows.length === 0 ? (
        <div style={{ fontSize: 12.5, color: theme.colors.text.secondary }}>Nothing failing.</div>
      ) : (
        rows.map(([k, { n, clusters, engines }]) => (
          <div
            key={k}
            onClick={() => open(k)}
            style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', fontSize: 12.5, cursor: 'pointer', borderBottom: `1px solid ${theme.colors.border.weak}` }}
          >
            <span style={{ fontFamily: fonts.mono, color: theme.colors.text.primary, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={k}>
              {k}
            </span>
            {Array.from(engines)
              .sort()
              .map((e) => (
                <EngineChip key={e} engine={e} />
              ))}
            <span style={{ fontSize: 11.5, color: theme.colors.text.secondary }}>
              {clusters.size} {clusters.size === 1 ? 'cluster' : 'clusters'}
            </span>
            <Chip tone="critical">{n}</Chip>
          </div>
        ))
      )}
    </div>
  );
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 12 }}>
      {list('Top failing policies', top((v) => v.policy), (policy) => onOpen({ policy }))}
      {list('Top failing namespaces', top((v) => v.namespace), (namespace) => onOpen({ namespace }))}
    </div>
  );
}
