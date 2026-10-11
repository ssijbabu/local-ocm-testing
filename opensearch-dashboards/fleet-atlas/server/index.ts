import { schema, TypeOf } from '@osd/config-schema';
import { PluginConfigDescriptor, PluginInitializerContext } from '../../../src/core/server';
import { FleetAtlasPlugin } from './plugin';

// opensearch_dashboards.yml keys under `fleet_atlas.`.
export const configSchema = schema.object({
  enabled: schema.boolean({ defaultValue: true }),
  // Where the OpenTelemetry gateway writes: Kubernetes objects and events, metrics, container logs.
  logsIndex: schema.string({ defaultValue: 'ss4o_logs-*' }),
  metricsIndex: schema.string({ defaultValue: 'ss4o_metrics-*' }),
  containerLogsIndex: schema.string({ defaultValue: 'fleet-logs-*' }),
  hubCluster: schema.string({ defaultValue: 'ocm-hub' }),
  // Where Fleet Console is, for "Open in Fleet Console" links.
  consoleApp: schema.string({ defaultValue: 'fleetConsole' }),
});

export type AtlasConfig = TypeOf<typeof configSchema>;

export const config: PluginConfigDescriptor<AtlasConfig> = {
  schema: configSchema,
  exposeToBrowser: { hubCluster: true, consoleApp: true },
};

export function plugin(initializerContext: PluginInitializerContext) {
  return new FleetAtlasPlugin(initializerContext);
}
