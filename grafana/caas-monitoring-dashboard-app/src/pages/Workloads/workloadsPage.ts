import { SceneAppPage } from '@grafana/scenes';
import { workloadsScene } from './workloadsScene';
import { prefixRoute } from '../../utils/utils.routing';
import { ROUTES } from '../../constants';

export const workloadsPage = new SceneAppPage({
  title: 'Workloads',
  url: prefixRoute(ROUTES.Workloads),
  routePath: ROUTES.Workloads,
  subTitle: 'Pod status across the real cluster and simulated fleet — click a hexagon for detail.',
  getScene: () => workloadsScene(),
});
