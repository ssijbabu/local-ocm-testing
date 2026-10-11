import { SceneAppPage } from '@grafana/scenes';
import { storageScene } from './storageScene';
import { prefixRoute } from '../../utils/utils.routing';
import { ROUTES } from '../../constants';

export const storagePage = new SceneAppPage({
  title: 'Storage & Quotas',
  url: prefixRoute(ROUTES.Storage),
  routePath: ROUTES.Storage,
  subTitle: 'PVC status, PV capacity, and ResourceQuota/LimitRange coverage per namespace.',
  getScene: () => storageScene(),
});
