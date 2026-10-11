import { AppMountParameters, CoreSetup, CoreStart, Plugin } from '../../../src/core/public';
import { PLUGIN_ID, PLUGIN_NAME } from '../common';

export class CaasMonitoringDashboardPlugin implements Plugin<{}, {}> {
  public setup(core: CoreSetup) {
    core.application.register({
      id: PLUGIN_ID,
      title: PLUGIN_NAME,
      // Its own section of the side navigation.
      category: { id: 'caas', label: 'CaaS', order: 100, euiIconType: 'logoKubernetes' },
      order: 1,
      async mount(params: AppMountParameters) {
        const { renderApp } = await import('./application');
        const [coreStart] = await core.getStartServices();
        return renderApp(coreStart, params);
      },
    });
    return {};
  }

  public start(core: CoreStart) {
    return {};
  }

  public stop() {}
}
