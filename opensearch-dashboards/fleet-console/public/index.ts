import type { PluginInitializerContext } from '../../../src/core/public';
import { FleetConsolePlugin } from './plugin';

export function plugin(initializerContext: PluginInitializerContext) {
  return new FleetConsolePlugin(initializerContext);
}
