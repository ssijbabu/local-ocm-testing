// Logs: the containers' logs of the clusters and namespaces in view (or pods / a workload from the URL).
import React, { useEffect } from 'react';
import { setBreadcrumbs } from '../lib/api';
import { useFillHeight } from '../lib/hooks';
import { useFleet, useScopeQuery } from '../lib/state';
import { LogViewer } from '../components/LogViewer';
import { PageTitle } from '../components/ui';

export function LogsPage() {
  const { param } = useFleet();
  const scope = useScopeQuery();
  const { ref, height } = useFillHeight<HTMLDivElement>(10, 400);
  useEffect(() => setBreadcrumbs('Logs'), []);
  const pods = param('pods');
  const workloadKind = param('workloadKind');
  const workloadName = param('workloadName');
  const what = workloadName ? `${workloadKind} ${workloadName}` : pods ? `pods ${pods}` : 'every container in view';
  return (
    <>
      <PageTitle title="Logs" subtitle={`Container logs from fleet-logs-* (kept 3 days) · ${what}`} />
      <div ref={ref}>
        <LogViewer syncUrl height={height} scope={{ clusters: scope.clusters, namespaces: scope.namespaces, pods, workloadKind, workloadName }} />
      </div>
    </>
  );
}
