// Metrics: any metric the collectors send, as top-N series by a label; plus quick views of CPU and
// memory by namespace / pod / node.
import React, { useEffect, useMemo, useState } from 'react';
import { EuiButtonGroup, EuiComboBox, EuiFlexGroup, EuiFlexItem, EuiFormRow, EuiSelect } from '@elastic/eui';
import { setBreadcrumbs, useApi } from '../lib/api';
import { theme } from '../lib/format';
import { useFleet } from '../lib/state';
import { TimeChart, Unit, formatUnit } from '../components/Charts';
import { Card, ErrorBox, Loading, MiniTable, PageTitle } from '../components/ui';

const PRESETS: Array<{ id: string; label: string; metric: string; by: string; unit: Unit; agg: string }> = [
  { id: 'cpu-ns', label: 'CPU by namespace', metric: 'k8s.pod.cpu.usage', by: 'resource.k8s.namespace.name', unit: 'cores', agg: 'sum' },
  { id: 'mem-ns', label: 'Memory by namespace', metric: 'k8s.pod.memory.working_set', by: 'resource.k8s.namespace.name', unit: 'bytes', agg: 'sum' },
  { id: 'cpu-pod', label: 'CPU by pod', metric: 'k8s.pod.cpu.usage', by: 'resource.k8s.pod.name', unit: 'cores', agg: 'avg' },
  { id: 'mem-pod', label: 'Memory by pod', metric: 'k8s.pod.memory.working_set', by: 'resource.k8s.pod.name', unit: 'bytes', agg: 'avg' },
  { id: 'cpu-node', label: 'CPU by node', metric: 'k8s.node.cpu.usage', by: 'resource.k8s.node.name', unit: 'cores', agg: 'avg' },
  { id: 'mem-node', label: 'Memory by node', metric: 'k8s.node.memory.working_set', by: 'resource.k8s.node.name', unit: 'bytes', agg: 'avg' },
  { id: 'restarts', label: 'Restarts by pod', metric: 'k8s.container.restarts', by: 'resource.k8s.pod.name', unit: 'count', agg: 'max' },
  { id: 'custom', label: 'Any metric…', metric: '', by: '', unit: 'none', agg: 'avg' },
];

const unitOf = (unit: string, metric: string): Unit => {
  if (/cpu/.test(metric) && !/time/.test(metric)) return 'cores';
  if (unit === 'By' || /memory|filesystem|bytes/.test(metric)) return 'bytes';
  if (unit === '%' || unit === '1') return 'none';
  return 'count';
};

export function MetricsPage() {
  const fleet = useFleet();
  const [preset, setPreset] = useState(fleet.param('preset') ?? 'cpu-ns');
  const [metric, setMetric] = useState(fleet.param('metric') ?? '');
  const [by, setBy] = useState(fleet.param('by') ?? '');
  const [agg, setAgg] = useState('avg');
  const [minutes, setMinutes] = useState('60');
  const [top, setTop] = useState('10');
  useEffect(() => setBreadcrumbs('Metrics'), []);
  const p = PRESETS.find((x) => x.id === preset)!;
  const m = preset === 'custom' ? metric : p.metric;
  const b = preset === 'custom' ? by : p.by;
  const a = preset === 'custom' ? agg : p.agg;
  const names = useApi<{ metrics: Array<{ name: string; unit: string; clusters: number }> }>(preset === 'custom' ? 'metricnames' : undefined);
  const labels = useApi<{ labels: string[]; unit: string; description: string }>(preset === 'custom' && metric ? 'metriclabels' : undefined, { metric });
  const series = useApi<{ series: Array<{ name: string; points: Array<[number, number]> }>; interval: number }>(m ? 'metric' : undefined, { metric: m, by: b, agg: a, minutes, top, clusters: fleet.clusters.join(',') }, fleet.tick);
  const unit: Unit = preset === 'custom' ? unitOf(labels.data?.unit ?? '', metric) : p.unit;
  // Namespace scope for presets that group by pod.
  const shown = useMemo(() => series.data?.series ?? [], [series.data]);
  const latest = shown.map((s) => ({ name: s.name, last: s.points[s.points.length - 1]?.[1], max: Math.max(...s.points.map((x) => x[1])) })).sort((x, y) => (y.last ?? 0) - (x.last ?? 0));

  return (
    <>
      <PageTitle title="Metrics" subtitle="From the OpenTelemetry metrics in OpenSearch (kubeletstats, k8s_cluster, and anything else the collectors send)." />
      <EuiFlexGroup gutterSize="s" alignItems="flexEnd" responsive={false} wrap style={{ marginBottom: 12 }}>
        <EuiFlexItem grow={false}>
          <EuiFormRow label="View" display="rowCompressed">
            <EuiSelect compressed options={PRESETS.map((x) => ({ value: x.id, text: x.label }))} value={preset} onChange={(e) => setPreset(e.target.value)} />
          </EuiFormRow>
        </EuiFlexItem>
        {preset === 'custom' && (
          <>
            <EuiFlexItem style={{ minWidth: 300 }}>
              <EuiFormRow label="Metric" display="rowCompressed" fullWidth>
                <EuiComboBox
                  compressed
                  fullWidth
                  singleSelection={{ asPlainText: true }}
                  isLoading={names.loading}
                  options={(names.data?.metrics ?? []).map((x) => ({ label: x.name }))}
                  selectedOptions={metric ? [{ label: metric }] : []}
                  onChange={(s) => {
                    setMetric(s[0]?.label ?? '');
                    setBy('');
                  }}
                />
              </EuiFormRow>
            </EuiFlexItem>
            <EuiFlexItem style={{ minWidth: 240 }}>
              <EuiFormRow label="Split by" display="rowCompressed" fullWidth>
                <EuiComboBox
                  compressed
                  fullWidth
                  singleSelection={{ asPlainText: true }}
                  options={(labels.data?.labels ?? []).map((x) => ({ label: x }))}
                  selectedOptions={by ? [{ label: by }] : []}
                  onChange={(s) => setBy(s[0]?.label ?? '')}
                  placeholder="(one series)"
                />
              </EuiFormRow>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiFormRow label="Aggregate" display="rowCompressed">
                <EuiButtonGroup legend="Aggregate" buttonSize="compressed" idSelected={agg} onChange={setAgg} options={[{ id: 'avg', label: 'avg' }, { id: 'max', label: 'max' }, { id: 'sum', label: 'sum' }]} />
              </EuiFormRow>
            </EuiFlexItem>
          </>
        )}
        <EuiFlexItem grow={false}>
          <EuiFormRow label="Top" display="rowCompressed">
            <EuiSelect compressed options={['5', '10', '20', '50'].map((v) => ({ value: v, text: v }))} value={top} onChange={(e) => setTop(e.target.value)} />
          </EuiFormRow>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiFormRow label="Range" display="rowCompressed">
            <EuiSelect
              compressed
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              options={[
                { value: '60', text: 'Last hour' },
                { value: '360', text: 'Last 6 hours' },
                { value: '1440', text: 'Last 24 hours' },
                { value: '10080', text: 'Last 7 days' },
              ]}
            />
          </EuiFormRow>
        </EuiFlexItem>
      </EuiFlexGroup>
      {labels.data?.description && <div style={{ fontSize: 12, color: theme.euiTextSubduedColor, marginBottom: 8 }}>{labels.data.description}</div>}
      <ErrorBox error={series.error} />
      {!m ? (
        <Card>
          <div style={{ fontSize: 13, color: theme.euiTextSubduedColor }}>Pick a metric.</div>
        </Card>
      ) : series.loading ? (
        <Loading what="Loading series" />
      ) : (
        <>
          <Card title={preset === 'custom' ? `${m}${b ? ` by ${b.replace(/^(resource|attributes)\./, '')}` : ''}` : p.label} hint={`${a} per ${series.data?.interval ?? '?'}s · top ${top} by peak`}>
            <TimeChart id="metric" series={shown} unit={unit} height={320} />
          </Card>
          <Card title="Latest values" pad={false}>
            <MiniTable
              columns={[b ? b.replace(/^(resource|attributes)\./, '') : 'Series', 'Latest', 'Peak in range']}
              rows={latest.map((s) => ({ key: s.name, cells: [s.name, s.last === undefined ? '—' : formatShort(s.last, unit), formatShort(s.max, unit)] }))}
            />
          </Card>
        </>
      )}
    </>
  );
}

const formatShort = (v: number, u: Unit) => formatUnit(v, u);
