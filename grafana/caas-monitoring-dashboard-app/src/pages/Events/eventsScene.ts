import {
  EmbeddedScene,
  PanelBuilders,
  SceneFlexItem,
  SceneFlexLayout,
  SceneQueryRunner,
  SceneRefreshPicker,
  SceneTimePicker,
  SceneTimeRange,
} from '@grafana/scenes';
import { LOKI_DATASOURCE_REF } from '../../constants';

// Real Kubernetes Events (Warning/Normal — FailedScheduling, BackOff,
// Pulled, Killing, etc.), forwarded to Loki by the OTel Collector's
// k8s_objects receiver (see K8s/opentelemetry/values.yaml) as one distinct
// stream ({service_name="kubernetes-events"}). The events.k8s.io/v1 object
// uses `note`/`regarding` (not the older core/v1 `message`/`involvedObject`
// field names) — confirmed by inspecting a real event's JSON body in Loki
// before writing this extraction, not assumed from the older API shape.
const EVENTS_LOGQL =
  '{service_name="kubernetes-events"} ' +
  '| json type="object.type", reason="object.reason", note="object.note", ' +
  'kind="object.regarding.kind", name="object.regarding.name", ns="object.regarding.namespace" ' +
  '| line_format "[{{.type}}] {{.reason}} — {{.kind}}/{{.ns}}/{{.name}}: {{.note}}"';

export function eventsScene() {
  const eventsData = new SceneQueryRunner({
    datasource: LOKI_DATASOURCE_REF,
    queries: [{ refId: 'events', datasource: LOKI_DATASOURCE_REF, expr: EVENTS_LOGQL, maxLines: 1000 }],
  });

  return new EmbeddedScene({
    $timeRange: new SceneTimeRange({ from: 'now-3h', to: 'now' }),
    $data: eventsData,
    body: new SceneFlexLayout({
      children: [
        new SceneFlexItem({
          body: PanelBuilders.logs().setTitle('Cluster events').setOption('showTime', true).build(),
        }),
      ],
    }),
    controls: [new SceneTimePicker({ isOnCanvas: true }), new SceneRefreshPicker({ isOnCanvas: true })],
  });
}
