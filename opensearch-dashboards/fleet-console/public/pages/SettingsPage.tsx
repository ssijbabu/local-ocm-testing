// Settings: the sidebar's categories (shared by everyone), and this browser's preferences (table
// density, refresh interval, log lines, favourite namespaces).
import React, { useEffect, useState } from 'react';
import { EuiButton, EuiButtonGroup, EuiComboBox, EuiDescribedFormGroup, EuiFieldNumber, EuiForm, EuiFormRow } from '@elastic/eui';
import { setBreadcrumbs, toast, useApi } from '../lib/api';
import { theme } from '../lib/format';
import { useFleet } from '../lib/state';
import { Card, PageTabs, PageTitle } from '../components/ui';
import { LayoutEditor } from '../components/LayoutEditor';
import { GroupsEditor } from '../components/GroupsEditor';
import { FluxSettingsEditor } from '../components/FluxSettingsEditor';
import { PoliciesSettingsEditor } from '../components/PoliciesSettingsEditor';
import { HelmSettingsEditor } from '../components/HelmSettingsEditor';
import { OcmSettingsEditor } from '../components/OcmSettingsEditor';
import { OtelSettingsEditor } from '../components/OtelSettingsEditor';

export function SettingsPage() {
  const { prefs, setPrefs, clearPins, param, setParams } = useFleet();
  // The open tab is in the URL (?tab2=…), so a link can open either one.
  const tab = ['sidebar', 'groups', 'flux', 'policies', 'helm', 'ocm', 'otel'].includes(param('tab2') ?? '') ? (param('tab2') as string) : 'preferences';
  const { data } = useApi<{ namespaces: Array<{ name: string }> }>('namespaces');
  const [refresh, setRefresh] = useState(prefs.refreshSeconds);
  const [logLimit, setLogLimit] = useState(prefs.logLimit);
  useEffect(() => setBreadcrumbs('Settings'), []);
  return (
    <>
      <PageTitle title="Settings" subtitle="The theme follows OpenSearch Dashboards (Advanced settings → Dark mode)." />
      <PageTabs
        testPrefix="settingsTab"
        selected={tab}
        onChange={(id) => setParams({ tab2: id === 'preferences' ? undefined : id }, true)}
        tabs={[
          { id: 'preferences', label: 'Preferences' },
          { id: 'sidebar', label: 'Sidebar categories' },
          { id: 'groups', label: 'Cluster groups' },
          { id: 'flux', label: 'Flux' },
          { id: 'policies', label: 'Policies' },
          { id: 'helm', label: 'Helm releases' },
          { id: 'ocm', label: 'OCM' },
          { id: 'otel', label: 'OpenTelemetry' },
        ]}
      />
      {tab === 'sidebar' && <LayoutEditor />}
      {tab === 'groups' && <GroupsEditor />}
      {tab === 'flux' && <FluxSettingsEditor />}
      {tab === 'policies' && <PoliciesSettingsEditor />}
      {tab === 'helm' && <HelmSettingsEditor />}
      {tab === 'ocm' && <OcmSettingsEditor />}
      {tab === 'otel' && <OtelSettingsEditor />}
      {tab === 'preferences' && (
        <>
          <Card title="Preferences" hint="Kept in this browser.">
            <EuiForm>
              <EuiDescribedFormGroup title={<h3>Tables</h3>} description="Row height of every table.">
                <EuiFormRow label="Density">
                  <EuiButtonGroup
                    legend="Density"
                    idSelected={prefs.density}
                    onChange={(id) => setPrefs({ density: id as any })}
                    options={[
                      { id: 'compact', label: 'Compact' },
                      { id: 'comfortable', label: 'Comfortable' },
                    ]}
                  />
                </EuiFormRow>
              </EuiDescribedFormGroup>
              <EuiDescribedFormGroup title={<h3>Sidebar</h3>} description="Spacing of the kinds and pages in the sidebar.">
                <EuiFormRow label="Density">
                  <EuiButtonGroup
                    legend="Sidebar density"
                    // Own option ids: the table density switch above uses compact / comfortable.
                    idSelected={`sidebar-${prefs.sidebarDensity}`}
                    onChange={(id) => setPrefs({ sidebarDensity: id.replace('sidebar-', '') as any })}
                    options={[
                      { id: 'sidebar-compact', label: 'Compact' },
                      { id: 'sidebar-comfortable', label: 'Comfortable' },
                    ]}
                    data-test-subj="sidebarDensity"
                  />
                </EuiFormRow>
              </EuiDescribedFormGroup>
              <EuiDescribedFormGroup
                title={<h3>Autorefresh</h3>}
                description="How often views reload while Autorefresh is on. The collectors pull objects every 1–2 minutes, so less than 30 s rarely shows anything new."
              >
                <EuiFormRow label="Every (seconds)">
                  <EuiFieldNumber
                    min={10}
                    max={600}
                    value={refresh}
                    onChange={(e) => setRefresh(Number(e.target.value))}
                    onBlur={() => setPrefs({ refreshSeconds: Math.max(10, refresh || 30) })}
                  />
                </EuiFormRow>
              </EuiDescribedFormGroup>
              <EuiDescribedFormGroup title={<h3>Logs</h3>} description="Spacing of log lines (the Logs page and the Logs tab), and the lines shown at most (newest first).">
                <EuiFormRow label="Density">
                  <EuiButtonGroup
                    legend="Logs density"
                    idSelected={`logs-${prefs.logDensity ?? 'comfortable'}`}
                    onChange={(id) => setPrefs({ logDensity: id.replace('logs-', '') as any })}
                    options={[
                      { id: 'logs-compact', label: 'Compact' },
                      { id: 'logs-comfortable', label: 'Comfortable' },
                    ]}
                    data-test-subj="logDensity"
                  />
                </EuiFormRow>
                <EuiFormRow label="Lines">
                  <EuiFieldNumber
                    min={100}
                    max={5000}
                    step={100}
                    value={logLimit}
                    onChange={(e) => setLogLimit(Number(e.target.value))}
                    onBlur={() => setPrefs({ logLimit: Math.min(5000, Math.max(100, logLimit || 1000)) })}
                  />
                </EuiFormRow>
              </EuiDescribedFormGroup>
              <EuiDescribedFormGroup title={<h3>Favourite namespaces</h3>} description="Keys 1–9 select them; 0 selects all namespaces.">
                <EuiFormRow label="Favourites (in order)">
                  <EuiComboBox
                    options={(data?.namespaces ?? []).map((n) => ({ label: n.name }))}
                    selectedOptions={prefs.favourites.map((f) => ({ label: f }))}
                    onChange={(s) => setPrefs({ favourites: s.map((x) => x.label).slice(0, 9) })}
                  />
                </EuiFormRow>
              </EuiDescribedFormGroup>
              <EuiDescribedFormGroup title={<h3>Pins</h3>} description="Objects pinned for Compare.">
                <EuiFormRow>
                  <EuiButton
                    size="s"
                    color="danger"
                    onClick={() => {
                      clearPins();
                      toast('Pins cleared');
                    }}
                  >
                    Clear pins
                  </EuiButton>
                </EuiFormRow>
              </EuiDescribedFormGroup>
            </EuiForm>
          </Card>
          <Card title="Where the data comes from">
            <div style={{ fontSize: 13, lineHeight: 1.6, color: theme.euiTextColor }}>
              Fleet Console is read-only. Everything comes from OpenSearch, written by the OpenTelemetry collectors on each cluster:
              <ul style={{ margin: '6px 0 0 18px', listStyle: 'disc' }}>
                <li>
                  Kubernetes objects: the cluster collector's <code>k8sobjects</code> receiver pulls each kind every 1–2 minutes (Secrets are never pulled;
                  ConfigMap values are dropped, their key names kept).
                </li>
                <li>Events: watched as they happen.</li>
                <li>
                  Usage: <code>kubeletstats</code> and <code>k8s_cluster</code> metrics every 30 s.
                </li>
                <li>
                  Container logs: the agent's <code>filelog</code> receiver, into <code>fleet-logs-*</code> (kept 3 days).
                </li>
              </ul>
              So what you see is at most a couple of minutes old, and works the same for every cluster that reports — no connection from here to any cluster.
            </div>
          </Card>
        </>
      )}
    </>
  );
}
