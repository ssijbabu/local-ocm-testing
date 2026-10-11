import React from 'react';
import { SceneApp, useSceneApp } from '@grafana/scenes';
import { AppRootProps } from '@grafana/data';
import { config } from '@grafana/runtime';
import { Alert } from '@grafana/ui';
import { PROMETHEUS_DATASOURCE_REF, LOKI_DATASOURCE_REF } from '../../constants';
import { PluginPropsContext } from '../../utils/utils.plugin';
import { overviewPage } from '../../pages/Overview/overviewPage';
import { clustersPage } from '../../pages/Clusters/clustersPage';
import { nodesPage } from '../../pages/Nodes/nodesPage';
import { workloadsPage } from '../../pages/Workloads/workloadsPage';
import { controlPlanePage } from '../../pages/ControlPlane/controlPlanePage';
import { storagePage } from '../../pages/Storage/storagePage';
import { platformComponentsPage } from '../../pages/PlatformComponents/platformComponentsPage';
import { alertsPage } from '../../pages/Alerts/alertsPage';
import { eventsPage } from '../../pages/Events/eventsPage';

function getSceneApp() {
  return new SceneApp({
    pages: [overviewPage, clustersPage, nodesPage, workloadsPage, controlPlanePage, storagePage, platformComponentsPage, alertsPage, eventsPage],
    urlSyncOptions: {
      updateUrlOnInit: true,
      createBrowserHistorySteps: true,
    },
  });
}

function AppWithScenes() {
  const scene = useSceneApp(getSceneApp);
  // config.datasources is keyed by datasource NAME ("Prometheus"), not uid
  // ("prometheus") — match on the .uid field of each entry instead of
  // using the uid as a lookup key, which would always miss.
  const known = Object.values(config.datasources).map((ds) => ds.uid);
  const missing = [PROMETHEUS_DATASOURCE_REF, LOKI_DATASOURCE_REF].filter((ds) => !known.includes(ds.uid));

  return (
    <>
      {missing.length > 0 && (
        <Alert title="Missing datasource(s)">
          This dashboard needs datasources with fixed uids <code>prometheus</code> and <code>loki</code> (set via
          K8s/grafana/values.yaml). Missing: <code>{missing.map((ds) => ds.uid).join(', ')}</code>.
        </Alert>
      )}

      <scene.Component model={scene} />
    </>
  );
}

function App(props: AppRootProps) {
  return (
    <PluginPropsContext.Provider value={props}>
      <AppWithScenes />
    </PluginPropsContext.Provider>
  );
}

export default App;
