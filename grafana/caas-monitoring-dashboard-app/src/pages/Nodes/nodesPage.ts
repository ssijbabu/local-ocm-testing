import { SceneAppPage } from '@grafana/scenes';
import { nodesScene } from './nodesScene';
import { prefixRoute } from '../../utils/utils.routing';
import { ROUTES } from '../../constants';

export const nodesPage = new SceneAppPage({
  title: 'Nodes',
  url: prefixRoute(ROUTES.Nodes),
  routePath: ROUTES.Nodes,
  subTitle: 'Node status and conditions across the real cluster and simulated fleet — click a hexagon for detail.',
  getScene: () => nodesScene(),
});
