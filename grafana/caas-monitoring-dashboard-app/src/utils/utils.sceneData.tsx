// Bridges Scenes' proven data-fetching (SceneQueryRunner, attached via
// $data on an ancestor exactly like every other page in this plugin) to
// plain custom React rendering — for the Fleet/Alerts pages, which need a
// bespoke layout (cards, severity dots, grouped rows) rather than a stock
// Grafana panel type. This avoids hand-rolling a raw datasource query
// call and manually parsing the response — sceneGraph.getData already
// does that, correctly, for every panel in this plugin today.
import React from 'react';
import { DataFrame, FieldType, PanelData } from '@grafana/data';
import { SceneObjectBase, SceneObjectState, SceneComponentProps, sceneGraph } from '@grafana/scenes';

// Grafana's Prometheus backend names the numeric field after the metric's
// __name__ label when it's present (i.e. for raw/unaggregated queries) and
// only falls back to calling it "Value" once an aggregation (sum/avg/count/…)
// has stripped __name__. So the value field can't be found by name — find
// the one field that isn't the Time field instead.
function valueField(frame: DataFrame | undefined) {
  return frame?.fields.find((f) => f.type !== FieldType.time);
}

interface DataConsumerState extends SceneObjectState {
  render: (data: PanelData | undefined) => React.ReactNode;
}

export class DataConsumer extends SceneObjectBase<DataConsumerState> {
  public static Component = DataConsumerRenderer;
}

function DataConsumerRenderer({ model }: SceneComponentProps<DataConsumer>) {
  const { render } = model.useState();
  const dataProvider = sceneGraph.getData(model);
  const { data } = dataProvider.useState();
  return <>{render(data)}</>;
}

// For a SceneQueryRunner issuing several differently-refId'd queries in one
// go — looks up the single-series result for one specific query by refId.
export function valueForRefId(data: PanelData | undefined, refId: string): number | undefined {
  const frame = data?.series?.find((f) => f.refId === refId);
  const field = valueField(frame);
  return field?.values?.[field.values.length - 1];
}

export function labelsForRefId(data: PanelData | undefined, refId: string): Record<string, string> {
  const frame = data?.series?.find((f) => f.refId === refId);
  const field = valueField(frame);
  return field?.labels ?? {};
}

// For a refId whose query returns multiple series (one per node/pod/object,
// not aggregated down to a single value) — every row's labels + last value.
//
// A PromQL query that matches zero series still comes back as ONE frame for
// that refId with `fields: []` (confirmed live via /api/ds/query — Grafana's
// Prometheus backend does this instead of returning zero frames). Without
// filtering that out, a genuinely-empty result produces one phantom row
// with empty labels and an undefined value, instead of an empty array —
// e.g. rendered as a garbage "unknown/undefined" entry rather than the
// correct empty state. Only keep frames that actually have a value field.
export function rowsForRefId(
  data: PanelData | undefined,
  refId: string
): Array<{ labels: Record<string, string>; value: number | undefined }> {
  return (data?.series ?? [])
    .filter((f) => f.refId === refId)
    .map((frame) => ({ field: valueField(frame) }))
    .filter((r): r is { field: NonNullable<ReturnType<typeof valueField>> } => r.field !== undefined)
    .map(({ field }) => ({ labels: field.labels ?? {}, value: field.values?.[field.values.length - 1] }));
}
