import React from 'react';
import {
  EmbeddedScene,
  PanelBuilders,
  SceneFlexItem,
  SceneFlexLayout,
  SceneQueryRunner,
  SceneReactObject,
  SceneRefreshPicker,
  SceneTimePicker,
  SceneTimeRange,
} from '@grafana/scenes';
import { PROMETHEUS_DATASOURCE_REF } from '../../constants';
import { withoutTimeColumn } from '../../utils/utils.panels';
import { SimulatedControlPlane } from './SimulatedControlPlane';

export function controlPlaneScene() {
  const requestRate = new SceneQueryRunner({
    datasource: PROMETHEUS_DATASOURCE_REF,
    queries: [
      {
        refId: 'A',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (verb) (rate(apiserver_request_total[5m]))',
        legendFormat: '{{verb}}',
      },
    ],
  });

  const errorRate = new SceneQueryRunner({
    datasource: PROMETHEUS_DATASOURCE_REF,
    queries: [
      {
        refId: 'A',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum by (code) (rate(apiserver_request_total{code=~"429|503|504"}[5m]))',
        legendFormat: 'HTTP {{code}}',
      },
    ],
  });

  const latency = new SceneQueryRunner({
    datasource: PROMETHEUS_DATASOURCE_REF,
    queries: [
      {
        refId: 'A',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'histogram_quantile(0.99, sum by (verb, le) (rate(apiserver_request_duration_seconds_bucket[5m])))',
        legendFormat: '{{verb}}',
      },
    ],
  });

  const workqueue = new SceneQueryRunner({
    datasource: PROMETHEUS_DATASOURCE_REF,
    queries: [
      {
        refId: 'A',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'topk(10, workqueue_depth{job="kubernetes-api-servers"})',
        instant: true,
        format: 'table',
      },
    ],
  });

  return new EmbeddedScene({
    $timeRange: new SceneTimeRange({ from: 'now-3h', to: 'now' }),
    body: new SceneFlexLayout({
      direction: 'column',
      children: [
        new SceneFlexLayout({
          direction: 'row',
          children: [
            new SceneFlexItem({
              minHeight: 280,
              $data: requestRate,
              body: PanelBuilders.timeseries().setTitle('API server request rate by verb').setUnit('reqps').build(),
            }),
            new SceneFlexItem({
              minHeight: 280,
              $data: errorRate,
              body: PanelBuilders.timeseries()
                .setTitle('API server error rate (429/503/504)')
                .setUnit('reqps')
                .build(),
            }),
          ],
        }),
        new SceneFlexLayout({
          direction: 'row',
          children: [
            new SceneFlexItem({
              minHeight: 280,
              $data: latency,
              body: PanelBuilders.timeseries().setTitle('API server p99 latency by verb').setUnit('s').build(),
            }),
            new SceneFlexItem({
              minHeight: 280,
              $data: withoutTimeColumn(workqueue),
              body: PanelBuilders.table().setTitle('API server internal workqueue depth (top 10)').build(),
            }),
          ],
        }),
        new SceneFlexItem({
          ySizing: 'content',
          body: new SceneReactObject({ reactNode: React.createElement(SimulatedControlPlane) }),
        }),
      ],
    }),
    controls: [new SceneTimePicker({ isOnCanvas: true }), new SceneRefreshPicker({ isOnCanvas: true })],
  });
}
