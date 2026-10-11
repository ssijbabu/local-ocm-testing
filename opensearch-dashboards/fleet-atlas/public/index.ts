import type { PluginInitializerContext } from '../../../src/core/public';
import { FleetAtlasPlugin } from './plugin';

export function plugin(initializerContext: PluginInitializerContext) {
  return new FleetAtlasPlugin(initializerContext);
}
