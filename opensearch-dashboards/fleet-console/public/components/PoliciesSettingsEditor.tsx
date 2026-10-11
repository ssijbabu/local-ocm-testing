// Settings → Policies: the Policies page's engine controllers and KPIs.
import React, { useCallback } from 'react';
import { DEFAULT_POLICY_SETTINGS, POLICY_CONTROLLERS, POLICY_KPIS } from '../../common/policies';
import { useApi } from '../lib/api';
import { PoliciesResponse, policyKpis, usePolicySettings } from '../lib/policies';
import { SettingsEditor } from './SettingsEditor';

export function PoliciesSettingsEditor() {
  const store = usePolicySettings();
  const { data } = useApi<PoliciesResponse>('policies');
  const values = useCallback((enabled: string[]) => (data ? policyKpis(data, enabled, data.reports) : {}), [data]);
  return (
    <SettingsEditor
      page="Policies"
      controllers={POLICY_CONTROLLERS}
      kpis={POLICY_KPIS}
      defaults={DEFAULT_POLICY_SETTINGS}
      store={store}
      pods={data?.controllers ?? []}
      values={values}
      defaultsText="the standard Kyverno and Gatekeeper controllers and the main KPIs."
    />
  );
}
