// Settings → Helm releases: the Helm releases page's controllers and KPIs.
import React, { useCallback } from 'react';
import { DEFAULT_HELM_SETTINGS, HELM_CONTROLLERS, HELM_KPIS } from '../../common/helm';
import { useApi } from '../lib/api';
import { HelmResponse, helmKpis, useHelmSettings } from '../lib/helm';
import { SettingsEditor } from './SettingsEditor';

export function HelmSettingsEditor() {
  const store = useHelmSettings();
  const { data } = useApi<HelmResponse>('helm');
  const values = useCallback((enabled: string[]) => (data ? helmKpis(data, enabled) : {}), [data]);
  return (
    <SettingsEditor
      page="Helm releases"
      controllers={HELM_CONTROLLERS}
      kpis={HELM_KPIS}
      defaults={DEFAULT_HELM_SETTINGS}
      store={store}
      pods={data?.controllers ?? []}
      values={values}
      defaultsText="the Flux controllers releases depend on and the main KPIs."
    />
  );
}
