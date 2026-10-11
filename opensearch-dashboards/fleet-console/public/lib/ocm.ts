// The OCM page's data (from the hub), its settings and every KPI's value.
import type { ObjectRef, Tone } from '../../common';
import { DEFAULT_OCM_SETTINGS, OCM_KPIS } from '../../common/ocm';
import { ControllerPodLike, KpiValue, useSavedSettings } from './settings';

export interface WorkCell {
  ref: ObjectRef;
  work: string;
  applied: string;
  available: string;
  degraded: string;
  tone: Tone;
  manifests: Array<{ kind: string; namespace?: string; name: string; applied: string; available: string; feedback: string }>;
  message: string;
}

export interface OcmResponse {
  hub: string;
  clusters: Array<{
    ref: ObjectRef;
    name: string;
    accepted: boolean;
    joined: string;
    available: string;
    tone: Tone;
    kubernetes: string;
    set: string;
    labels: Record<string, string>;
    claims: Record<string, string>;
    addons: Array<{ ref: ObjectRef; name: string; available: string; tone: Tone }>;
  }>;
  clusterNames: string[];
  sets: Array<{ ref: ObjectRef; name: string; selector: string }>;
  works: Array<{ key: string; name: string; from: string; fromNamespace?: string; cells: Record<string, WorkCell> }>;
  replicaSets: Array<{ ref: ObjectRef; namespace: string; name: string; placements: string[]; summary: Record<string, number> }>;
  placements: Array<{
    ref: ObjectRef;
    namespace: string;
    name: string;
    selected: number;
    decisions: string[];
    satisfied: string;
    message: string;
    tone: Tone;
    clusterSets: string[];
    predicates: any[];
    numberOfClusters?: number;
  }>;
  controllers: Array<ControllerPodLike & { name: string; tone: Tone }>;
}

export const useOcmSettings = () => useSavedSettings('ocm', DEFAULT_OCM_SETTINGS);

export function ocmKpis(data: OcmResponse, enabledControllers: string[]): Record<string, KpiValue> {
  const cs = data.clusters;
  const addons = cs.flatMap((c) => c.addons);
  const cells = data.works.flatMap((w) => Object.values(w.cells));
  const manifests = cells.flatMap((c) => c.manifests);
  const ctrls = data.controllers.filter((c) => enabledControllers.includes(c.controller));
  const out: Record<string, KpiValue> = {};
  const frac = (ok: number, total: number, what: string): Omit<KpiValue, 'id' | 'label' | 'collected'> => ({
    value: `${ok}/${total}`,
    hint: ok < total ? `${total - ok} not ${what}` : what,
    tone: ok < total ? 'critical' : undefined,
  });
  for (const k of OCM_KPIS) {
    let v: Omit<KpiValue, 'id' | 'label' | 'collected'>;
    switch (k.id) {
      case 'available':
        v = frac(cs.filter((c) => c.available === 'True').length, cs.length, 'available');
        break;
      case 'joined':
        v = frac(cs.filter((c) => c.joined === 'True').length, cs.length, 'joined');
        break;
      case 'accepted':
        v = frac(cs.filter((c) => c.accepted).length, cs.length, 'accepted');
        break;
      case 'addons':
        v = frac(addons.filter((a) => a.available === 'True').length, addons.length, 'available');
        break;
      case 'clusterSets':
        v = { value: data.sets.length, hint: data.sets.map((s) => s.name).join(', ') || 'none' };
        break;
      case 'kubeVersions': {
        const vs = Array.from(new Set(cs.map((c) => c.kubernetes).filter(Boolean)));
        v = { value: vs.length, hint: vs.join(', ') || '—', tone: vs.length > 1 ? 'warning' : undefined };
        break;
      }
      case 'placements':
        v = { ...frac(data.placements.filter((p) => p.satisfied === 'True').length, data.placements.length, 'satisfied'), tone: data.placements.some((p) => p.satisfied === 'False') ? 'warning' : undefined };
        break;
      case 'decisions':
        v = { value: data.placements.reduce((t, p) => t + p.decisions.length, 0), hint: 'clusters selected' };
        break;
      case 'unsatisfied': {
        const n = data.placements.filter((p) => p.satisfied === 'False').length;
        v = { value: n, hint: 'placements', tone: n ? 'warning' : undefined };
        break;
      }
      case 'works':
        v = frac(cells.filter((c) => c.applied === 'True' && c.available === 'True').length, cells.length, 'applied and available');
        break;
      case 'worksFailing': {
        const n = cells.filter((c) => c.tone === 'critical').length;
        v = { value: n, hint: 'not applied / available, or degraded', tone: n ? 'critical' : undefined };
        break;
      }
      case 'manifests':
        v = frac(manifests.filter((m) => m.available === 'True').length, manifests.length, 'available');
        break;
      case 'replicaSets':
        v = { value: data.replicaSets.length, hint: `${data.replicaSets.filter((r) => (r.summary.available ?? 0) < (r.summary.total ?? 0)).length} not fully available` };
        break;
      case 'controllers': {
        const ready = ctrls.filter((c) => c.ready).length;
        v = { value: `${ready}/${ctrls.length}`, hint: `ready on ${new Set(ctrls.map((c) => c.cluster)).size} clusters`, tone: ready < ctrls.length ? 'critical' : undefined };
        break;
      }
      case 'restarts':
        v = { value: ctrls.reduce((t, c) => t + c.restarts, 0), hint: 'enabled components, total' };
        break;
      case 'versions': {
        const byCtrl = new Map<string, Set<string>>();
        ctrls.forEach((c) => byCtrl.set(c.controller, (byCtrl.get(c.controller) ?? new Set()).add(c.version)));
        const skewed = Array.from(byCtrl.entries()).filter(([, s]) => s.size > 1).map(([c]) => c);
        v = { value: skewed.length ? `${skewed.length} skewed` : 'consistent', hint: skewed.length ? skewed.join(', ') : Array.from(new Set(ctrls.map((c) => c.version))).join(' · '), tone: skewed.length ? 'warning' : undefined };
        break;
      }
      default:
        v = { value: '—', hint: '' };
    }
    out[k.id] = { id: k.id, label: k.label, collected: true, ...v };
  }
  return out;
}
