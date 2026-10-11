import { first } from 'rxjs/operators';
import { CoreSetup, CoreStart, Logger, Plugin, PluginInitializerContext } from '../../../src/core/server';
import type { CaasConfig } from '.';
import { defineRoutes } from './routes';
import { provisionMonitors } from './alerts';

export class CaasMonitoringDashboardPlugin implements Plugin<{}, {}> {
  private readonly logger: Logger;
  private config?: CaasConfig;
  private stopped = false;

  constructor(private readonly initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
  }

  public async setup(core: CoreSetup) {
    this.config = await this.initializerContext.config.create<CaasConfig>().pipe(first()).toPromise();
    defineRoutes(core.http.createRouter(), this.config);
    return {};
  }

  public start(core: CoreStart) {
    if (this.config?.provisionMonitors) {
      // In the background, retrying until OpenSearch answers: it may still be starting.
      const client = core.opensearch.client.asInternalUser;
      const attempt = async (n: number): Promise<void> => {
        try {
          await provisionMonitors(client, this.config!, this.logger);
        } catch (e) {
          if (this.stopped) {
            return;
          }
          this.logger.warn(`Alert monitors not provisioned yet (attempt ${n}): ${(e as Error).message}`);
          await new Promise((r) => setTimeout(r, 30000));
          return attempt(n + 1);
        }
      };
      attempt(1);
    }
    return {};
  }

  public stop() {
    this.stopped = true;
  }
}
