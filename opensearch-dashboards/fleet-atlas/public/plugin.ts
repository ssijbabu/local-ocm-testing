import { AppMountParameters, CoreSetup, CoreStart, Plugin, PluginInitializerContext } from '../../../src/core/public';
import { PLUGIN_ID, PLUGIN_NAME } from '../common';

export class FleetAtlasPlugin implements Plugin<{}, {}> {
  constructor(private readonly initializerContext: PluginInitializerContext) {}

  public setup(core: CoreSetup) {
    const config = this.initializerContext.config.get<{ hubCluster: string; consoleApp: string }>();
    core.application.register({
      id: PLUGIN_ID,
      title: PLUGIN_NAME,
      category: { id: 'caas', label: 'CaaS', order: 100, euiIconType: 'logoKubernetes' },
      order: 3,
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
