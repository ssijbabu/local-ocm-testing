import { schema, TypeOf } from '@osd/config-schema';
import { PluginConfigDescriptor, PluginInitializerContext } from '../../../src/core/server';
import { CaasMonitoringDashboardPlugin } from './plugin';

// opensearch_dashboards.yml keys under `caas_monitoring_dashboard.` (the snake_case plugin id).
export const configSchema = schema.object({
  enabled: schema.boolean({ defaultValue: true }),
  // Where the OpenTelemetry gateway's opensearch exporter writes (flux/opentelemetry/gateway).
  metricsIndex: schema.string({ defaultValue: 'ss4o_metrics-*' }),
  logsIndex: schema.string({ defaultValue: 'ss4o_logs-*' }),
  // The OCM hub: its cluster group is "hub", every other cluster's is "member".
  hubCluster: schema.string({ defaultValue: 'ocm-hub' }),
  // A cluster's environment comes from the deployment.environment.name resource attribute its
  // collectors set (flux/opentelemetry/<cluster>/values.yaml); this is only for clusters without it.
  environment: schema.string({ defaultValue: 'Development' }),
  // Create/update the alert monitors (server/alerts.ts) in OpenSearch Alerting at startup.
  provisionMonitors: schema.boolean({ defaultValue: true }),
});

export type CaasConfig = TypeOf<typeof configSchema>;

export const config: PluginConfigDescriptor<CaasConfig> = {
  schema: configSchema,
};

export function plugin(initializerContext: PluginInitializerContext) {
  return new CaasMonitoringDashboardPlugin(initializerContext);
}
