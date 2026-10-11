// The Helm releases page's data (Flux HelmReleases), its settings and every KPI's value.
import type { ObjectRef, Tone } from '../../common';
import { DEFAULT_HELM_SETTINGS, HELM_KPIS } from '../../common/helm';
import { age } from './format';
import { ControllerPodLike, KpiValue, useSavedSettings } from './settings';

export interface Instance {
  ref: ObjectRef;
  cluster: string;
  chart: string;
  version: string;
  wanted: string;
  appVersion: string;
  revision?: number;
  status: string;
  tone: Tone;
  suspended: boolean;
  message: string;
  deployed: string;
  targetNamespace: string;
}

export interface Release {
  key: string;
  namespace: string;
  name: string;
  instances: Instance[];
  drift: boolean;
  versions: string[];
  tone: Tone;
}

export type HelmController = ControllerPodLike & { name: string; tone: Tone };

export interface HelmResponse {
  releases: Release[];
  controllers: HelmController[];
}

export const useHelmSettings = () => useSavedSettings('helm', DEFAULT_HELM_SETTINGS);

// Whether an install wants a chart version other than the one deployed (a pinned version, not a range).
export const pendingVersion = (i: Instance) => !!i.wanted && i.wanted !== '*' && !/[<>~^*x ]|\|\|/.test(i.wanted) && !!i.version && i.wanted !== i.version;

export function helmKpis(data: HelmResponse, enabledControllers: string[]): Record<string, KpiValue> {
  const all = data.releases.flatMap((r) => r.instances);
  const ctrls = data.controllers.filter((c) => enabledControllers.includes(c.controller));
  const out: Record<string, KpiValue> = {};
  for (const k of HELM_KPIS) {
    let v: Omit<KpiValue, 'id' | 'label' | 'collected'>;
    switch (k.id) {
      case 'releases':
        v = { value: data.releases.length, hint: `${all.length} installs` };
        break;
      case 'installs': {
        const ready = all.filter((i) => i.status === 'Ready').length;
        v = { value: `${ready}/${all.length}`, hint: ready < all.length ? `${all.length - ready} not ready` : 'ready', tone: all.some((i) => i.tone === 'critical') ? 'critical' : undefined };
        break;
      }
      case 'failed': {
        const n = all.filter((i) => i.status === 'Failed' || i.status === 'Stalled').length;
        v = { value: n, hint: 'Ready=False or Stalled', tone: n ? 'critical' : undefined };
        break;
      }
      case 'suspended': {
        const n = all.filter((i) => i.suspended).length;
        v = { value: n, hint: 'spec.suspend', tone: n ? 'warning' : undefined };
        break;
      }
      case 'drift': {
        const n = data.releases.filter((r) => r.drift).length;
        v = { value: n, hint: 'versions differ between clusters', tone: n ? 'warning' : undefined };
        break;
      }
      case 'clusters':
        v = { value: new Set(all.map((i) => i.cluster)).size, hint: 'with releases' };
        break;
      case 'stalled': {
        const n = all.filter((i) => i.status === 'Stalled').length;
        v = { value: n, hint: 'given up retrying', tone: n ? 'critical' : undefined };
        break;
      }
      case 'inProgress': {
        const n = all.filter((i) => i.status === 'Reconciling' || i.status === 'Unknown').length;
        v = { value: n, hint: 'installing / upgrading', tone: n ? 'warning' : undefined };
        break;
      }
      case 'pendingVersion': {
        const n = all.filter(pendingVersion).length;
        v = { value: n, hint: 'want another version', tone: n ? 'warning' : undefined };
        break;
      }
      case 'deployed24h':
        v = { value: all.filter((i) => i.deployed && Date.now() - Date.parse(i.deployed) < 86_400_000).length, hint: 'installs or upgrades' };
        break;
      case 'oldestDeploy': {
        const oldest = all.map((i) => i.deployed).filter(Boolean).sort()[0];
        v = { value: oldest ? age(oldest) : '—', hint: oldest ? 'ago' : 'none' };
        break;
      }
      case 'maxRevision': {
        const top = all.reduce<Instance | undefined>((m, i) => ((i.revision ?? 0) > (m?.revision ?? 0) ? i : m), undefined);
        v = { value: top?.revision ?? 0, hint: top ? `${top.ref.namespace}/${top.ref.name} on ${top.cluster}` : '' };
        break;
      }
      case 'charts':
        v = { value: new Set(all.map((i) => i.chart).filter(Boolean)).size, hint: 'distinct' };
        break;
      case 'chartVersions':
        v = { value: new Set(all.map((i) => `${i.chart}@${i.version}`)).size, hint: 'distinct chart@version' };
        break;
      case 'controllers': {
        const ready = ctrls.filter((c) => c.ready).length;
        v = { value: `${ready}/${ctrls.length}`, hint: `ready on ${new Set(ctrls.map((c) => c.cluster)).size} clusters`, tone: ready < ctrls.length ? 'critical' : undefined };
        break;
      }
      case 'restarts':
        v = { value: ctrls.reduce((t, c) => t + c.restarts, 0), hint: 'enabled controllers, total' };
        break;
      case 'versions': {
        const byCtrl = new Map<string, Set<string>>();
        ctrls.forEach((c) => byCtrl.set(c.controller, (byCtrl.get(c.controller) ?? new Set()).add(c.version)));
        const skewed = Array.from(byCtrl.entries()).filter(([, s]) => s.size > 1).map(([c]) => c);
        v = { value: skewed.length ? `${skewed.length} skewed` : 'consistent', hint: skewed.length ? skewed.join(', ') : Array.from(new Set(ctrls.map((c) => `${c.controller} ${c.version}`))).join(' · '), tone: skewed.length ? 'warning' : undefined };
        break;
      }
      default:
        v = { value: '—', hint: '' };
    }
    out[k.id] = { id: k.id, label: k.label, collected: true, ...v };
  }
  return out;
}
