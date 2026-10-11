import { schema, TypeOf } from '@osd/config-schema';
import { PluginConfigDescriptor, PluginInitializerContext } from '../../../src/core/server';
import { FleetConsolePlugin } from './plugin';

// opensearch_dashboards.yml keys under `fleet_console.`.
export const configSchema = schema.object({
  enabled: schema.boolean({ defaultValue: true }),
  // Where the OpenTelemetry gateway writes (flux/opentelemetry/gateway): Kubernetes objects and events,
  // metrics, and the containers' logs.
  logsIndex: schema.string({ defaultValue: 'ss4o_logs-*' }),
  metricsIndex: schema.string({ defaultValue: 'ss4o_metrics-*' }),
  containerLogsIndex: schema.string({ defaultValue: 'fleet-logs-*' }),
  // The OCM hub: its cluster group is "hub", every other cluster's is "member".
  hubCluster: schema.string({ defaultValue: 'ocm-hub' }),
  // Where the CaaS Monitoring app is, for links to it.
  caasApp: schema.string({ defaultValue: 'caasMonitoringDashboard' }),
});

export type FleetConfig = TypeOf<typeof configSchema>;

export const config: PluginConfigDescriptor<FleetConfig> = {
  schema: configSchema,
  exposeToBrowser: { hubCluster: true, caasApp: true },
};

export function plugin(initializerContext: PluginInitializerContext) {
  return new FleetConsolePlugin(initializerContext);
}
