// Settings → OpenTelemetry: the OpenTelemetry page's collectors and KPIs.
import React, { useCallback } from 'react';
import { DEFAULT_OTEL_SETTINGS, OTEL_CONTROLLERS, OTEL_KPIS } from '../../common/otel';
import { useApi } from '../lib/api';
import { OtelResponse, otelKpis, useOtelSettings } from '../lib/otel';
import { SettingsEditor } from './SettingsEditor';

export function OtelSettingsEditor() {
  const store = useOtelSettings();
  const { data } = useApi<OtelResponse>('otel');
  const values = useCallback((enabled: string[]) => (data ? otelKpis(data, enabled) : {}), [data]);
  return (
    <SettingsEditor
      page="OpenTelemetry"
      controllers={OTEL_CONTROLLERS}
      kpis={OTEL_KPIS}
      defaults={DEFAULT_OTEL_SETTINGS}
      store={store}
      pods={data?.controllers ?? []}
      values={values}
      defaultsText="the agent, cluster collector and gateway, and the main KPIs."
    />
  );
}
