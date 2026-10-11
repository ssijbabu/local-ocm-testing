// Settings → OCM: the OCM page's components and KPIs.
import React, { useCallback } from 'react';
import { DEFAULT_OCM_SETTINGS, OCM_CONTROLLERS, OCM_KPIS } from '../../common/ocm';
import { useApi } from '../lib/api';
import { OcmResponse, ocmKpis, useOcmSettings } from '../lib/ocm';
import { SettingsEditor } from './SettingsEditor';

export function OcmSettingsEditor() {
  const store = useOcmSettings();
  const { data } = useApi<OcmResponse>('ocm');
  const values = useCallback((enabled: string[]) => (data ? ocmKpis(data, enabled) : {}), [data]);
  return (
    <SettingsEditor
      page="OCM"
      controllers={OCM_CONTROLLERS}
      kpis={OCM_KPIS}
      defaults={DEFAULT_OCM_SETTINGS}
      store={store}
      pods={data?.controllers ?? []}
      values={values}
      defaultsText="the standard hub and klusterlet components and the main KPIs."
    />
  );
}
