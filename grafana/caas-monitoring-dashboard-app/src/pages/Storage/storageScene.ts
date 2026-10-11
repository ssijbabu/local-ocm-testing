import React from 'react';
import { EmbeddedScene, SceneFlexItem, SceneFlexLayout, SceneQueryRunner, SceneTimeRange, sceneGraph } from '@grafana/scenes';
import { PROMETHEUS_DATASOURCE_REF } from '../../constants';
import { DataConsumer, valueForRefId, rowsForRefId } from '../../utils/utils.sceneData';
import { StorageBody } from './StorageBody';

export function storageScene() {
  const data = new SceneQueryRunner({
    datasource: PROMETHEUS_DATASOURCE_REF,
    queries: [
      {
        refId: 'pvcBound',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'count(kube_persistentvolumeclaim_status_phase{phase="Bound"} == 1) or vector(0)',
        instant: true,
      },
      {
        refId: 'pvcPending',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'count(kube_persistentvolumeclaim_status_phase{phase="Pending"} == 1) or vector(0)',
        instant: true,
      },
      {
        refId: 'pvcLost',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'count(kube_persistentvolumeclaim_status_phase{phase="Lost"} == 1) or vector(0)',
        instant: true,
      },
      {
        refId: 'pvCapacity',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'sum(kube_persistentvolume_capacity_bytes) or vector(0)',
        instant: true,
      },
      // Real namespace inventory — the canonical list this page's quota/
      // limit-range coverage table is checked against.
      { refId: 'namespaces', datasource: PROMETHEUS_DATASOURCE_REF, expr: 'kube_namespace_created', instant: true },
      // Real, currently-empty on this cluster: 0 series means "no
      // ResourceQuota/LimitRange exists in any namespace" — an honest
      // finding (Requirements.md flags this exact gap), not missing data.
      {
        refId: 'quotaByNs',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'count by (namespace) (kube_resourcequota)',
        instant: true,
      },
      {
        refId: 'limitRangeByNs',
        datasource: PROMETHEUS_DATASOURCE_REF,
        expr: 'count by (namespace) (kube_limitrange)',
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
              const namespaces = rowsForRefId(d, 'namespaces')
                .map((row) => row.labels.namespace)
                .filter((n): n is string => Boolean(n))
                .sort();
              const hasQuota = new Set(rowsForRefId(d, 'quotaByNs').map((row) => row.labels.namespace));
              const hasLimitRange = new Set(rowsForRefId(d, 'limitRangeByNs').map((row) => row.labels.namespace));

              return React.createElement(StorageBody, {
                pvcBound: valueForRefId(d, 'pvcBound') ?? 0,
                pvcPending: valueForRefId(d, 'pvcPending') ?? 0,
                pvcLost: valueForRefId(d, 'pvcLost') ?? 0,
                pvCapacityBytes: valueForRefId(d, 'pvCapacity') ?? 0,
                namespaces: namespaces.map((ns) => ({
                  name: ns,
                  hasResourceQuota: hasQuota.has(ns),
                  hasLimitRange: hasLimitRange.has(ns),
                })),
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
