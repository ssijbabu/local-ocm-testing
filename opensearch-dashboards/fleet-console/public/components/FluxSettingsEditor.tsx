// Settings → Flux: the Flux page's controllers and KPIs.
import React, { useCallback } from 'react';
import { DEFAULT_FLUX_SETTINGS, FLUX_CONTROLLERS, FLUX_KPIS } from '../../common/flux';
import { useApi } from '../lib/api';
import { FluxResponse, controllerOf, fluxKpis, useFluxSettings } from '../lib/flux';
import { SettingsEditor } from './SettingsEditor';

export function FluxSettingsEditor() {
  const store = useFluxSettings();
  const { data } = useApi<FluxResponse>('flux');
  const values = useCallback((enabled: string[]) => (data ? fluxKpis(data, enabled) : {}), [data]);
  return (
    <SettingsEditor
      page="Flux"
      controllers={FLUX_CONTROLLERS}
      kpis={FLUX_KPIS}
      defaults={DEFAULT_FLUX_SETTINGS}
      store={store}
      pods={(data?.controllers ?? []).map((c) => ({ ...c, controller: controllerOf(c) }))}
      values={values}
      defaultsText="the four standard controllers and the main KPIs."
    />
  );
}
