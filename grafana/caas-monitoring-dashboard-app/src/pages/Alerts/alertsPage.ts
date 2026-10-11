import { SceneAppPage } from '@grafana/scenes';
import { alertsScene } from './alertsScene';
import { prefixRoute } from '../../utils/utils.routing';
import { ROUTES } from '../../constants';

export const alertsPage = new SceneAppPage({
  title: 'Alerts',
  url: prefixRoute(ROUTES.Alerts),
  routePath: ROUTES.Alerts,
  subTitle: 'Fleet-wide alerts firing right now, from Prometheus alerting rules.',
  getScene: () => alertsScene(),
});
