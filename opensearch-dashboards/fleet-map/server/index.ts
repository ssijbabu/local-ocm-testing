import { schema, TypeOf } from '@osd/config-schema';
import { PluginConfigDescriptor, PluginInitializerContext } from '../../../src/core/server';
import { FleetMapPlugin } from './plugin';

// opensearch_dashboards.yml keys under `fleet_map.`.
export const configSchema = schema.object({
  enabled: schema.boolean({ defaultValue: true }),
  // Where the OpenTelemetry gateway writes the Kubernetes objects (k8sobjects receiver).
  logsIndex: schema.string({ defaultValue: 'ss4o_logs-*' }),
  hubCluster: schema.string({ defaultValue: 'ocm-hub' }),
  // Where Fleet Console is, for "Open in Fleet Console" links.
  consoleApp: schema.string({ defaultValue: 'fleetConsole' }),
});

export type MapConfig = TypeOf<typeof configSchema>;

export const config: PluginConfigDescriptor<MapConfig> = {
  schema: configSchema,
  exposeToBrowser: { hubCluster: true, consoleApp: true },
};

export function plugin(initializerContext: PluginInitializerContext) {
  return new FleetMapPlugin(initializerContext);
}
