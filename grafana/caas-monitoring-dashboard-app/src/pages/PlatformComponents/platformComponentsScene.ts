import React from 'react';
import { EmbeddedScene, SceneFlexItem, SceneFlexLayout, SceneQueryRunner, SceneTimeRange, sceneGraph } from '@grafana/scenes';
import { PROMETHEUS_DATASOURCE_REF } from '../../constants';
import { DataConsumer, labelsForRefId } from '../../utils/utils.sceneData';
import { PlatformComponentsBody } from './PlatformComponentsBody';

export function platformComponentsScene() {
  // All 4 confirmed live on this cluster (checked directly, not assumed):
  // grafana_build_info and loki_build_info needed scrape annotations added
  // to K8s/grafana/values.yaml and K8s/loki/values.yaml first (same pattern
  // already used for ingress-nginx) — prometheus_build_info and
  // nginx_ingress_controller_build_info were already being scraped.
  const data = new SceneQueryRunner({
    datasource: PROMETHEUS_DATASOURCE_REF,
    queries: [
      { refId: 'prometheus', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'prometheus_build_info', instant: true },
      { refId: 'loki', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'loki_build_info', instant: true },
      { refId: 'grafana', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'grafana_build_info', instant: true },
      {
        refId: 'ingress',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'nginx_ingress_controller_build_info',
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
            render: (d) => {
              return React.createElement(PlatformComponentsBody, {
                real: {
                  prometheusVersion: labelsForRefId(d, 'prometheus').version ?? '—',
                  lokiVersion: labelsForRefId(d, 'loki').version ?? '—',
                  grafanaVersion: labelsForRefId(d, 'grafana').version ?? '—',
                  ingressVersion: labelsForRefId(d, 'ingress').app_kubernetes_io_version ?? '—',
                },
                loading: d?.state === 'Loading' || d === undefined,
                onRefresh: () => sceneGraph.getTimeRange(data).onRefresh(),
              });
            },
          }),
        }),
      ],
    }),
  });
}
