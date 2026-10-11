import { first } from 'rxjs/operators';
import { CoreSetup, CoreStart, Logger, Plugin, PluginInitializerContext } from '../../../src/core/server';
import type { MapConfig } from '.';
import { defineRoutes } from './routes';

export class FleetMapPlugin implements Plugin<{}, {}> {
  private readonly logger: Logger;

  constructor(private readonly initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
  }

  public async setup(core: CoreSetup) {
    const config = await this.initializerContext.config.create<MapConfig>().pipe(first()).toPromise();
    defineRoutes(core.http.createRouter(), config, this.logger);
    return {};
  }

  public start(_core: CoreStart) {
    return {};
  }

  public stop() {}
}
