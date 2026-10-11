import React, { useEffect } from 'react';
import { Redirect, Route, Router, Switch } from 'react-router-dom';
import type { ScopedHistory } from '../../../../src/core/public';
import { FleetStateProvider, useFleet } from '../lib/state';
import { theme } from '../lib/format';
import { useFillHeight } from '../lib/hooks';
import { CatalogProvider } from '../lib/catalog';
import { TopBar } from './TopBar';
import { Sidebar } from './Sidebar';
import { DetailsFlyout } from '../details/DetailsFlyout';
import { CommandPalette, KeyboardHelp, useGlobalKeys } from './CommandPalette';
import { HomePage } from '../pages/HomePage';
import { ResourcePage } from '../pages/ResourcePage';
import { AttentionPage } from '../pages/AttentionPage';
import { ComparePage } from '../pages/ComparePage';
import { LogsPage } from '../pages/LogsPage';
import { EventsPage } from '../pages/EventsPage';
import { HelmPage } from '../pages/HelmPage';
import { FluxPage } from '../pages/FluxPage';
import { PoliciesPage } from '../pages/PoliciesPage';
import { OtelPage } from '../pages/OtelPage';
import { OcmPage } from '../pages/OcmPage';
import { MetricsPage } from '../pages/MetricsPage';
import { SettingsPage } from '../pages/SettingsPage';

function Shell() {
  const { open } = useFleet();
  // The OSD header is above the app; the app fills the rest of the window.
  const { ref, height } = useFillHeight<HTMLDivElement>(0, 400);
  useGlobalKeys();
  useEffect(() => {
    document.body.classList.add('fleetConsole');
    return () => document.body.classList.remove('fleetConsole');
  }, []);
  return (
    <div ref={ref} style={{ display: 'flex', flexDirection: 'column', height, background: theme.euiPageBackgroundColor, color: theme.euiTextColor }}>
      <TopBar />
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        <Sidebar />
        <main style={{ flex: 1, minWidth: 0, overflow: 'auto', padding: '16px 20px' }}>
          <Switch>
            <Route path="/" exact component={HomePage} />
            <Route path="/attention" component={AttentionPage} />
            <Route path="/r/:resource" component={ResourcePage} />
            <Route path="/compare" component={ComparePage} />
            <Route path="/logs" component={LogsPage} />
            <Route path="/events" component={EventsPage} />
            <Route path="/helm" component={HelmPage} />
            <Route path="/flux" component={FluxPage} />
            <Route path="/policies" component={PoliciesPage} />
            <Route path="/otel" component={OtelPage} />
            <Route path="/ocm" component={OcmPage} />
            <Route path="/metrics" component={MetricsPage} />
            <Route path="/settings" component={SettingsPage} />
            <Redirect to="/" />
          </Switch>
        </main>
      </div>
      {open && <DetailsFlyout key={open} />}
      <CommandPalette />
      <KeyboardHelp />
    </div>
  );
}

export function App({ history }: { history: ScopedHistory }) {
  return (
    <Router history={history}>
      <FleetStateProvider>
        <CatalogProvider>
          <Shell />
        </CatalogProvider>
      </FleetStateProvider>
    </Router>
  );
}
