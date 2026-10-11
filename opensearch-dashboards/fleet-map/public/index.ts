import type { PluginInitializerContext } from '../../../src/core/public';
import { FleetMapPlugin } from './plugin';

export function plugin(initializerContext: PluginInitializerContext) {
  return new FleetMapPlugin(initializerContext);
}
