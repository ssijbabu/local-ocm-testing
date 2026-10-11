# Fleet Console (OpenSearch Dashboards plugin)

A read-only, k10s-style console for the whole fleet, in OpenSearch Dashboards: every Kubernetes kind across every
cluster in one table, a details flyout per object (Overview, YAML, Events, Relations, Logs, Usage, Policies, Compare,
History), Needs attention, cross-cluster Compare, Logs with a query language, Events, Helm (Flux) releases, OCM and
Metrics, with a ⌘K palette and k9s-style keys. The design is in [../design/fleet-console.md](../design/fleet-console.md)
(§0 lists what the read-only build leaves out).

It never talks to a cluster. Everything comes from OpenSearch, written by the OpenTelemetry collectors
(`flux/opentelemetry/`):

| Data | Collected by | Index |
|---|---|---|
| Kubernetes objects (47 kinds, every 1–2 min; Secrets never; ConfigMap values dropped, key names kept) | cluster collector, `k8sobjects` (+ `k8sobjects/local` for OCM / Flux / policy CRDs) | `ss4o_logs-*` |
| Events (watched) | cluster collector, `k8sobjects` watch | `ss4o_logs-*` |
| CPU, memory, filesystem, network | agent `kubeletstats`, cluster `k8s_cluster` | `ss4o_metrics-*` |
| Container logs | agent `filelog` (preset `logsCollection`), routed by the gateway | `fleet-logs-YYYY.MM.DD` (ISM: deleted after 3 days) |

"Current" objects are those in each cluster's newest pull of a kind; a cluster whose newest pull is older than three
pull intervals is shown as stale (its rows are what it last reported).

## Layout

| Path | What |
|---|---|
| `common/index.ts` | ids, the kind catalog (resource, kind, category, pull interval, k9s aliases), shared types |
| `common/diff.ts` | field-level compare (lists keyed by name), noise and status paths, masking |
| `common/logquery.ts` | the Logs query language, line levels, JSON / logfmt fields |
| `server/store.ts` | OpenSearch reads: current objects, one object, its versions, reported kinds, latest metrics |
| `server/render.ts` | kubectl-style columns and a health tone per kind |
| `server/objects.ts` | tables, events, clusters, catalog |
| `server/details.ts` | one object: relations graph, policy results, history, compare |
| `server/logs.ts`, `server/views.ts` | logs; usage, metrics explorer, Helm, OCM, attention, palette search |
| `server/routes.ts` | `GET /api/fleet_console/*` (read-only, `asCurrentUser`) |
| `public/` | the app: shell (top bar, sidebar), grid, flyout and tabs, pages, palette |

## Configuration (`opensearch_dashboards.yml`)

```yaml
fleet_console.logsIndex: ss4o_logs-*
fleet_console.metricsIndex: ss4o_metrics-*
fleet_console.containerLogsIndex: fleet-logs-*
fleet_console.hubCluster: ocm-hub
fleet_console.caasApp: caasMonitoringDashboard   # for links into CaaS Monitoring
```

## Build

Built into the same image as CaaS Monitoring (`opensearch-dashboards/Dockerfile`):

```bash
./scripts/build-opensearch-dashboards-image.sh
kubectl --context kind-ocm-hub -n observability rollout restart deploy/opensearch-dashboards
```

Then open **CaaS → Fleet Console** in the OSD menu (`/app/fleetConsole`).

## Keys

`⌘K` palette · `:` command line (`:po`, `:deploy payments`, `:ns kube-system`, `:ctx ocm-hub`, `:logs`, `:helm`,
`:ocm`) · `j`/`k` move · `⏎` open · `space`/`a` mark · `⌥`-click copy · `c` copy names · `/` filter · `=` compare
across clusters · `+` pin · `f` full-screen details · `y`/`l` YAML/Logs tab · `1`–`9`/`0` favourite namespaces ·
`[` sidebar · `?` cheat sheet.
