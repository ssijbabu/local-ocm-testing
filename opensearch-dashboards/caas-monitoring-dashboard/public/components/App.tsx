import React, { useEffect, useState } from 'react';
import { Redirect, Route, Router, Switch, useLocation } from 'react-router-dom';
import type { ScopedHistory } from '../../../../src/core/public';
import { PAGES, ROUTES } from '../constants';
import { useTheme2 } from '../shim/theme';
import { getAppBaseUrl } from '../utils/utils.routing';
import { setBreadcrumbs } from '../utils/chrome';
import { fonts, PulseKeyframes } from './kubefleetStyle';
import { Topbar } from './Topbar';
import { GlobalControlsProvider } from '../utils/globalControls';
import {
  AlertsPage,
  ClustersPage,
  ControlPlanePage,
  EventsPage,
  FluxPage,
  OpenTelemetryPage,
  PoliciesPage,
  NodesPage,
  OverviewPage,
  PlatformComponentsPage,
  StoragePage,
  WorkloadsPage,
} from '../pages';

const PAGE_COMPONENTS: Record<ROUTES, React.ComponentType> = {
  [ROUTES.Overview]: OverviewPage,
  [ROUTES.Clusters]: ClustersPage,
  [ROUTES.Nodes]: NodesPage,
  [ROUTES.Workloads]: WorkloadsPage,
  [ROUTES.Flux]: FluxPage,
  [ROUTES.OpenTelemetry]: OpenTelemetryPage,
  [ROUTES.Policies]: PoliciesPage,
  [ROUTES.ControlPlane]: ControlPlanePage,
  [ROUTES.Storage]: StoragePage,
  [ROUTES.PlatformComponents]: PlatformComponentsPage,
  [ROUTES.Alerts]: AlertsPage,
  [ROUTES.Events]: EventsPage,
};

// Page title, subtitle and one tab per page — the navigation Grafana gave the plugin's pages.
function Header({ onNavigate }: { onNavigate: (route: string) => void }) {
  const theme = useTheme2();
  const location = useLocation();
  const current = PAGES.find((p) => location.pathname.startsWith(`/${p.route}`)) ?? PAGES[0];
  useEffect(() => setBreadcrumbs(current.title), [current.title]);
  return (
    <div style={{ background: theme.colors.background.primary, borderBottom: `1px solid ${theme.colors.border.weak}`, padding: '16px 28px 0' }}>
      <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600, color: theme.colors.text.primary }}>{current.title}</h1>
      <div style={{ fontSize: 13, color: theme.colors.text.secondary, marginTop: 4 }}>{current.subTitle}</div>
      <nav style={{ display: 'flex', gap: 2, marginTop: 14, overflowX: 'auto' }}>
        {PAGES.map((p) => {
          const active = p.route === current.route;
          return (
            <a
              key={p.route}
              href={`${getAppBaseUrl()}/${p.route}`}
              onClick={(e) => {
                e.preventDefault();
                onNavigate(`/${p.route}`);
              }}
              style={{
                padding: '8px 12px',
                fontSize: 13,
                fontFamily: fonts.sans,
                whiteSpace: 'nowrap',
                textDecoration: 'none',
                color: active ? theme.colors.text.primary : theme.colors.text.secondary,
                fontWeight: active ? 600 : 400,
                borderBottom: `2px solid ${active ? theme.colors.primary.main : 'transparent'}`,
              }}
            >
              {p.title}
            </a>
          );
        })}
      </nav>
    </div>
  );
}

export function App({ history }: { history: ScopedHistory }) {
  const theme = useTheme2();
  // Bumped on every in-app link navigation so the target page remounts and reads its filters
  // from the new query string (pages only read it on mount; their own filter edits replace the
  // query string without remounting).
  const [navigation, setNavigation] = useState(0);
  const navigate = (path: string) => {
    history.push(path);
    setNavigation((n) => n + 1);
  };

  // The page bodies link between pages with plain hrefs (e.g. a node to the Nodes page filtered
  // to it): route those through the app's history instead of reloading the page.
  const onClick = (e: React.MouseEvent) => {
    const anchor = (e.target as HTMLElement).closest('a');
    if (!anchor || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || anchor.target === '_blank') {
      return;
    }
    const href = anchor.getAttribute('href') ?? '';
    const base = getAppBaseUrl();
    if (href.startsWith(`${base}/`)) {
      e.preventDefault();
      navigate(href.slice(base.length));
    }
  };

  return (
    <GlobalControlsProvider>
    <Router history={history}>
      <div onClick={onClick} style={{ minHeight: '100%', background: theme.colors.background.canvas, fontFamily: fonts.sans }}>
        <PulseKeyframes />
        {/* App-wide: live badge, Show all, Autorefresh, clock — above the page title and tabs. */}
        <Topbar />
        <Header onNavigate={navigate} />
        <Switch>
          {PAGES.map((p) => {
            const Page = PAGE_COMPONENTS[p.route];
            return (
              <Route key={p.route} path={`/${p.route}`}>
                <Page key={navigation} />
              </Route>
            );
          })}
          <Redirect to={`/${ROUTES.Overview}`} />
        </Switch>
      </div>
    </Router>
    </GlobalControlsProvider>
  );
}
