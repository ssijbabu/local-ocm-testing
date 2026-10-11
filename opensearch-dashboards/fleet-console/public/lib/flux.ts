// Flux settings (which controllers and KPIs the Flux page shows) and the KPI values themselves.
import type { ObjectRef, Tone } from '../../common';
import { DEFAULT_FLUX_SETTINGS, FLUX_CONTROLLERS, FLUX_KPIS } from '../../common/flux';
import { KpiValue, useSavedSettings } from './settings';

export interface FluxItem {
  ref: ObjectRef;
  cluster: string;
  resource: string;
  kind: string;
  namespace: string;
  name: string;
  status: string;
  tone: Tone;
  suspended: boolean;
  message: string;
  since: string;
  interval: string;
  what: string;
  revision: string;
  source: string;
}

export interface FluxControllerPod {
  ref: ObjectRef;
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

export interface FluxResponse {
  items: FluxItem[];
  controllers: FluxControllerPod[];
  kinds: string[];
}

export const useFluxSettings = () => useSavedSettings('flux', DEFAULT_FLUX_SETTINGS);

// A controller pod's id: the Flux controller it runs.
export const controllerOf = (p: FluxControllerPod) => FLUX_CONTROLLERS.find((c) => c.id === p.controller || p.name.startsWith(c.id))?.id ?? p.controller;

export type { KpiValue };

// Every KPI's value, for the given objects and enabled controllers.
export function fluxKpis(data: FluxResponse, enabledControllers: string[]): Record<string, KpiValue> {
  const items = data.items;
  const kindsSeen = new Set(items.map((i) => i.kind));
  const ctrls = data.controllers.filter((c) => enabledControllers.includes(controllerOf(c)));
  const out: Record<string, KpiValue> = {};
  const readyOf = (kinds: string[]) => {
    const xs = items.filter((i) => kinds.includes(i.kind));
    const ready = xs.filter((i) => i.status === 'Ready').length;
    const failing = xs.filter((i) => i.tone === 'critical').length;
    return { value: `${ready}/${xs.length}`, hint: xs.length ? (failing ? `${failing} failing` : 'ready') : 'none reported', tone: failing ? ('critical' as Tone) : undefined };
  };
  for (const k of FLUX_KPIS) {
    const collected = !k.kinds || k.kinds.some((x) => kindsSeen.has(x));
    let v: Omit<KpiValue, 'id' | 'label' | 'collected'>;
    switch (k.id) {
      case 'controllers': {
        const ready = ctrls.filter((c) => c.ready).length;
        v = { value: `${ready}/${ctrls.length}`, hint: `ready on ${new Set(ctrls.map((c) => c.cluster)).size} clusters`, tone: ready < ctrls.length ? 'critical' : undefined };
        break;
      }
      case 'failing': {
        const n = items.filter((i) => i.status === 'Failed' || i.status === 'Stalled').length;
        v = { value: n, hint: 'Ready=False or Stalled', tone: n ? 'critical' : undefined };
        break;
      }
      case 'suspended': {
        const n = items.filter((i) => i.suspended).length;
        v = { value: n, hint: 'spec.suspend', tone: n ? 'warning' : undefined };
        break;
      }
      case 'stalled': {
        const n = items.filter((i) => i.status === 'Stalled').length;
        v = { value: n, hint: 'given up retrying', tone: n ? 'critical' : undefined };
        break;
      }
      case 'reconciling': {
        const n = items.filter((i) => i.status === 'Reconciling' || i.status === 'Unknown').length;
        v = { value: n, hint: 'in progress', tone: n ? 'warning' : undefined };
        break;
      }
      case 'clusters': {
        const withFlux = new Set(data.controllers.map((c) => c.cluster)).size;
        v = { value: withFlux, hint: 'run a Flux controller' };
        break;
      }
      case 'drift': {
        const versions = new Map<string, Set<string>>();
        for (const i of items.filter((x) => x.kind === 'HelmRelease')) {
          const key = `${i.namespace}/${i.name}`;
          versions.set(key, (versions.get(key) ?? new Set()).add(i.what));
        }
        const n = Array.from(versions.values()).filter((s) => s.size > 1).length;
        v = { value: n, hint: 'releases differing between clusters', tone: n ? 'warning' : undefined };
        break;
      }
      case 'restarts': {
        const n = ctrls.reduce((t, c) => t + c.restarts, 0);
        v = { value: n, hint: 'enabled controllers, total' };
        break;
      }
      case 'versions': {
        const vs = Array.from(new Set(ctrls.map((c) => `${controllerOf(c)}@${c.version}`)));
        const byCtrl = new Map<string, Set<string>>();
        ctrls.forEach((c) => byCtrl.set(controllerOf(c), (byCtrl.get(controllerOf(c)) ?? new Set()).add(c.version)));
        const skewed = Array.from(byCtrl.entries()).filter(([, s]) => s.size > 1).map(([c]) => c);
        v = { value: skewed.length ? `${skewed.length} skewed` : 'consistent', hint: skewed.length ? skewed.join(', ') : `${vs.length} controller versions`, tone: skewed.length ? 'warning' : undefined };
        break;
      }
      default:
        v = readyOf(k.kinds ?? []);
    }
    out[k.id] = { id: k.id, label: k.label, collected, ...v, hint: collected ? v.hint : 'not collected / not installed' };
  }
  return out;
}
