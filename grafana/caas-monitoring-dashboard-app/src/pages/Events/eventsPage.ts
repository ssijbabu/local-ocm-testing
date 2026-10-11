import { SceneAppPage } from '@grafana/scenes';
import { eventsScene } from './eventsScene';
import { prefixRoute } from '../../utils/utils.routing';
import { ROUTES } from '../../constants';

export const eventsPage = new SceneAppPage({
  title: 'Events',
  url: prefixRoute(ROUTES.Events),
  routePath: ROUTES.Events,
  subTitle: 'Real Kubernetes Events (Warning/Normal) — scheduling, image pulls, restarts, and more.',
  getScene: () => eventsScene(),
});
