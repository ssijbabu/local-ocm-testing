import { SceneAppPage } from '@grafana/scenes';
import { overviewScene } from './overviewScene';
import { prefixRoute } from '../../utils/utils.routing';
import { ROUTES } from '../../constants';

export const overviewPage = new SceneAppPage({
  title: 'Fleet',
  url: prefixRoute(ROUTES.Overview),
  routePath: ROUTES.Overview,
  subTitle: 'Top-down cluster health across the real cluster and simulated fleet, at a glance.',
  getScene: () => overviewScene(),
});
