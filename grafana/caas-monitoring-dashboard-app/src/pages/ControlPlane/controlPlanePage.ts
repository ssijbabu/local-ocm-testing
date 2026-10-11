import { SceneAppPage } from '@grafana/scenes';
import { controlPlaneScene } from './controlPlaneScene';
import { prefixRoute } from '../../utils/utils.routing';
import { ROUTES } from '../../constants';

export const controlPlanePage = new SceneAppPage({
  title: 'Control Plane',
  url: prefixRoute(ROUTES.ControlPlane),
  routePath: ROUTES.ControlPlane,
  subTitle:
    'API server request rate, error rate, and latency are real. etcd and scheduler metrics are not scraped in this environment — shown simulated and clearly tagged below.',
  getScene: () => controlPlaneScene(),
});
