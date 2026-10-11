import { SceneAppPage } from '@grafana/scenes';
import { platformComponentsScene } from './platformComponentsScene';
import { prefixRoute } from '../../utils/utils.routing';
import { ROUTES } from '../../constants';

export const platformComponentsPage = new SceneAppPage({
  title: 'Platform Components',
  url: prefixRoute(ROUTES.PlatformComponents),
  routePath: ROUTES.PlatformComponents,
  subTitle:
    'Component versions for this cluster are real. Fleet drift comparison, certs, service mesh, CNI, autoscaler, and backup/DR are simulated — this cluster has none of that infrastructure installed.',
  getScene: () => platformComponentsScene(),
});
