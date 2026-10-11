import { AppMountParameters, CoreSetup, CoreStart, Plugin, PluginInitializerContext } from '../../../src/core/public';
import { PLUGIN_ID, PLUGIN_NAME } from '../common';

export interface BrowserConfig {
  hubCluster: string;
  caasApp: string;
}

export class FleetConsolePlugin implements Plugin<{}, {}> {
  constructor(private readonly initializerContext: PluginInitializerContext) {}

  public setup(core: CoreSetup) {
    const config = this.initializerContext.config.get<BrowserConfig>();
    core.application.register({
      id: PLUGIN_ID,
      title: PLUGIN_NAME,
      // Next to CaaS Monitoring in the side navigation.
      category: { id: 'caas', label: 'CaaS', order: 100, euiIconType: 'logoKubernetes' },
      order: 2,
      async mount(params: AppMountParameters) {
        const { renderApp } = await import('./application');
        const [coreStart] = await core.getStartServices();
        return renderApp(coreStart, params, config);
      },
    });
    return {};
  }

  public start(_core: CoreStart) {
    return {};
  }

  public stop() {}
}
