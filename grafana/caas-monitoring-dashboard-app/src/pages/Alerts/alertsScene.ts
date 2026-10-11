import React from 'react';
import { EmbeddedScene, SceneFlexItem, SceneFlexLayout, SceneQueryRunner, SceneTimeRange, sceneGraph } from '@grafana/scenes';
import { PROMETHEUS_DATASOURCE_REF } from '../../constants';
import { DataConsumer, rowsForRefId } from '../../utils/utils.sceneData';
import { AlertsBody } from './AlertsBody';

export function alertsScene() {
  const data = new SceneQueryRunner({
    datasource: PROMETHEUS_DATASOURCE_REF,
    queries: [
      {
        refId: 'firing',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'ALERTS{alertstate="firing"}',
        instant: true,
      },
      {
        refId: 'since',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'time() - ALERTS_FOR_STATE',
        instant: true,
      },
    ],
  });

  return new EmbeddedScene({
    $timeRange: new SceneTimeRange({ from: 'now-3h', to: 'now' }),
    $data: data,
    body: new SceneFlexLayout({
      children: [
        new SceneFlexItem({
          body: new DataConsumer({
            render: (d) =>
              React.createElement(AlertsBody, {
                firing: rowsForRefId(d, 'firing'),
                since: rowsForRefId(d, 'since'),
                loading: d?.state === 'Loading' || d === undefined,
                // See the comment in overviewScene.ts — timeRange.onRefresh()
                // re-resolves "now" first; the already-subscribed query
                // runner re-queries automatically once it does.
                onRefresh: () => sceneGraph.getTimeRange(data).onRefresh(),
              }),
          }),
        }),
      ],
    }),
  });
}
