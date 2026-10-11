// The OpenTelemetry page's data (the collectors' own metrics, their pods, signal freshness), its
// settings and every KPI's value.
import type { ObjectRef, Tone } from '../../common';
import { DEFAULT_OTEL_SETTINGS, OTEL_KPIS } from '../../common/otel';
import { bytes, cores } from './format';
import { ControllerPodLike, KpiValue, useSavedSettings } from './settings';

export interface Collector {
  key: string;
  cluster: string;
  // otel-agent, otel-cluster, otel-gateway (service.name).
  service: string;
  instance: string;
  pod?: string;
  version?: string;
  lastAt: string;
  stale: boolean;
  // Records per second.
  in: number;
  out: number;
  // Records in the last 5 minutes.
  refused: number;
  failed: number;
  sendFailed: number;
  queue: number;
  queueCapacity: number;
  cpu: number;
  memory: number;
  uptime: number;
  receivers: Array<{ name: string; accepted: number; refused: number; failed: number }>;
  exporters: Array<{ name: string; sent: number; failed: number; queue: number; capacity: number }>;
  processors: Array<{ name: string; in: number; out: number }>;
}

export interface Signal {
  last: number;
  perSec: number;
}

export interface SignalRow {
  cluster: string;
  objects?: Signal;
  events?: Signal;
  containerLogs?: Signal;
  metrics?: Signal;
}

export interface OtelResponse {
  hub: string;
  collectors: Collector[];
  controllers: Array<ControllerPodLike & { name: string; tone: Tone; ref: ObjectRef }>;
  signals: SignalRow[];
}

export const useOtelSettings = () => useSavedSettings('otel', DEFAULT_OTEL_SETTINGS);

export const STALE_MS = 5 * 60_000;
export const SIGNALS: Array<{ id: keyof Omit<SignalRow, 'cluster'>; label: string }> = [
  { id: 'objects', label: 'Kubernetes objects' },
  { id: 'events', label: 'Events' },
  { id: 'containerLogs', label: 'Container logs' },
  { id: 'metrics', label: 'Metrics' },
];
export const isStale = (s?: Signal) => !s || Date.now() - s.last > STALE_MS;

export function rate(v: number) {
  if (!isFinite(v)) return '—';
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k/s`;
  return `${v >= 10 ? Math.round(v) : v.toFixed(1)}/s`;
}

export const queuePct = (c: { queue: number; queueCapacity?: number; capacity?: number }) => {
  const cap = c.queueCapacity ?? c.capacity ?? 0;
  return cap ? (c.queue / cap) * 100 : 0;
};

export function otelKpis(data: OtelResponse, enabled: string[]): Record<string, KpiValue> {
  const cols = data.collectors.filter((c) => enabled.includes(c.service));
  const pods = data.controllers.filter((c) => enabled.includes(c.controller));
  const gw = cols.filter((c) => c.service === 'otel-gateway');
  const sum = (xs: number[]) => xs.reduce((t, x) => t + x, 0);
  const out: Record<string, KpiValue> = {};
  for (const k of OTEL_KPIS) {
    let v: Omit<KpiValue, 'id' | 'label' | 'collected'>;
    let collected = true;
    switch (k.id) {
      case 'collectors': {
        const ready = pods.filter((p) => p.ready).length;
        v = { value: `${ready}/${pods.length}`, hint: `ready on ${new Set(pods.map((p) => p.cluster)).size} clusters`, tone: ready < pods.length ? 'critical' : undefined };
        break;
      }
      case 'reporting': {
        const ok = data.signals.filter((s) => !isStale(s.objects) && !isStale(s.metrics) && !isStale(s.containerLogs)).length;
        v = { value: `${ok}/${data.signals.length}`, hint: 'objects, metrics and logs fresh', tone: ok < data.signals.length ? 'critical' : undefined };
        break;
      }
      case 'recordsIn':
        v = { value: rate(sum(cols.map((c) => c.in))), hint: 'accepted by receivers' };
        break;
      case 'recordsOut':
        v = { value: rate(sum(cols.map((c) => c.out))), hint: 'sent by exporters' };
        break;
      case 'gatewayOut':
        v = { value: rate(sum(gw.map((c) => c.out))), hint: 'by the gateway' };
        collected = gw.length > 0;
        break;
      case 'gatewayIn':
        v = { value: rate(sum(gw.map((c) => c.in))), hint: 'from every cluster' };
        collected = gw.length > 0;
        break;
      case 'dropped': {
        const n = sum(cols.map((c) => c.refused + c.failed + c.sendFailed));
        v = { value: Math.round(n), hint: 'refused · failed · send failures (5 min)', tone: n ? 'critical' : undefined };
        break;
      }
      case 'refused': {
        const n = sum(cols.map((c) => c.refused));
        v = { value: Math.round(n), hint: 'by receivers (5 min)', tone: n ? 'warning' : undefined };
        break;
      }
      case 'sendFailed': {
        const n = sum(cols.map((c) => c.sendFailed));
        v = { value: Math.round(n), hint: 'by exporters (5 min)', tone: n ? 'critical' : undefined };
        break;
      }
      case 'queue': {
        const top = cols.reduce<Collector | undefined>((m, c) => (queuePct(c) > (m ? queuePct(m) : -1) ? c : m), undefined);
        const pct = top ? queuePct(top) : 0;
        v = { value: `${Math.round(pct)}%`, hint: top && top.queueCapacity ? `${top.service} on ${top.cluster}` : 'no queues', tone: pct > 80 ? 'critical' : pct > 50 ? 'warning' : undefined };
        break;
      }
      case 'gatewayQueue': {
        const q = sum(gw.map((c) => c.queue));
        const cap = sum(gw.map((c) => c.queueCapacity));
        const pct = cap ? (q / cap) * 100 : 0;
        v = { value: `${Math.round(pct)}%`, hint: `${Math.round(q)} / ${cap}`, tone: pct > 80 ? 'critical' : pct > 50 ? 'warning' : undefined };
        collected = gw.length > 0;
        break;
      }
      case 'objectsPerSec':
        v = { value: rate(sum(data.signals.map((s) => s.objects?.perSec ?? 0))), hint: 'stored' };
        break;
      case 'eventsPerSec':
        v = { value: rate(sum(data.signals.map((s) => s.events?.perSec ?? 0))), hint: 'stored' };
        break;
      case 'logsPerSec':
        v = { value: rate(sum(data.signals.map((s) => s.containerLogs?.perSec ?? 0))), hint: 'stored' };
        break;
      case 'metricsPerSec':
        v = { value: rate(sum(data.signals.map((s) => s.metrics?.perSec ?? 0))), hint: 'stored' };
        break;
      case 'stale': {
        // Events only arrive when something happens: not counted as stale.
        const n = sum(data.signals.map((s) => [s.objects, s.containerLogs, s.metrics].filter(isStale).length));
        v = { value: n, hint: 'cluster × signal, 5 min', tone: n ? 'critical' : undefined };
        break;
      }
      case 'cpu':
        v = { value: cores(sum(cols.map((c) => c.cpu))), hint: 'cores, all collectors' };
        break;
      case 'memory':
        v = { value: bytes(sum(cols.map((c) => c.memory))), hint: 'RSS, all collectors' };
        break;
      case 'restarts':
        v = { value: sum(pods.map((p) => p.restarts)), hint: 'enabled collectors, total' };
        break;
      case 'recentRestarts': {
        const n = cols.filter((c) => c.uptime > 0 && c.uptime < 3600).length;
        v = { value: n, hint: 'uptime under an hour', tone: n ? 'warning' : undefined };
        break;
      }
      case 'versions': {
        const vs = Array.from(new Set(cols.map((c) => c.version).filter(Boolean)));
        v = { value: vs.length > 1 ? `${vs.length} versions` : vs[0] ?? '—', hint: vs.length > 1 ? vs.join(', ') : 'consistent', tone: vs.length > 1 ? 'warning' : undefined };
        break;
      }
      default:
        v = { value: '—', hint: '' };
    }
    out[k.id] = { id: k.id, label: k.label, collected, ...v, hint: collected ? v.hint : 'not installed' };
  }
  return out;
}
