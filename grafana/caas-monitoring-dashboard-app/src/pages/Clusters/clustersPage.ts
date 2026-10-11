import { SceneAppPage } from '@grafana/scenes';
import { clustersScene } from './clustersScene';
import { prefixRoute } from '../../utils/utils.routing';
import { ROUTES } from '../../constants';

export const clustersPage = new SceneAppPage({
  title: 'Clusters',
  url: prefixRoute(ROUTES.Clusters),
  routePath: ROUTES.Clusters,
  subTitle: 'Cluster status across the real cluster and simulated fleet — click a hexagon for detail.',
  getScene: () => clustersScene(),
});
