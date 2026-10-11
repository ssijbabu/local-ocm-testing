import { first } from 'rxjs/operators';
import { CoreSetup, CoreStart, Logger, Plugin, PluginInitializerContext } from '../../../src/core/server';
import type { FleetConfig } from '.';
import { LAYOUT_TYPE, defineGroupSettingsRoutes, defineLayoutRoutes, defineRoutes, defineSettingsRoutes } from './routes';

export class FleetConsolePlugin implements Plugin<{}, {}> {
  private readonly logger: Logger;

  constructor(private readonly initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
  }

  public async setup(core: CoreSetup) {
    const config = await this.initializerContext.config.create<FleetConfig>().pipe(first()).toPromise();
    // The sidebar layout, shared by everyone: one saved object (stored in the OSD index, per tenant).
    core.savedObjects.registerType({
      name: LAYOUT_TYPE,
      hidden: false,
      namespaceType: 'single',
      mappings: { dynamic: false, properties: { title: { type: 'text' } } },
    });
    const router = core.http.createRouter();
    defineRoutes(router, config, this.logger);
    defineLayoutRoutes(router, this.logger);
    defineSettingsRoutes(router, this.logger);
    defineGroupSettingsRoutes(router, this.logger);
    return {};
  }

  public start(_core: CoreStart) {
    return {};
  }

  public stop() {}
}
