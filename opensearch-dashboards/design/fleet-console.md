# Fleet Console — design

A k10s-class Kubernetes fleet client, built as a **new OpenSearch Dashboards plugin** (`fleetConsole`) on the
OpenSearch UI framework (OUI). Status: **built as a read-only console** (see §0 below; code in
`opensearch-dashboards/fleet-console/`). The existing CaaS Monitoring
plugin (`opensearch-dashboards/caas-monitoring-dashboard`) is **not changed**; Fleet Console reuses and extends its
visual language, and links into it.

Reference: [k10s](https://github.com/ssijbabu/k10s) (fork of `dumkin/k10s`, v0.2.0) — a Rust/Tauri desktop client.
This design brings its features to a shared, browser-based console that sits next to the fleet's monitoring data.

---

## 0. As built: read-only, fed by OpenTelemetry

The first build is a **read-only dashboard**: no engine, no connection from OSD to any cluster. Every page reads
OpenSearch, which the OpenTelemetry collectors fill (cluster collector `k8sobjects` for 47 kinds incl. OCM, Flux,
Kyverno and Gatekeeper CRDs; watched events; `kubeletstats` / `k8s_cluster` metrics; the agent's `filelog` for
container logs into `fleet-logs-*`, kept 3 days).

| Design section | In the read-only build |
|---|---|
| §3 engine, feeds, watches (§3.2–3.3) | replaced by OpenSearch reads: "current" = each cluster's newest pull of a kind (1–2 min old); stale clusters marked |
| §4 identity, impersonation, read-only lock | OSD's own sign-in; OpenSearch queries `asCurrentUser`; the top bar shows **Read-only · OpenTelemetry** |
| §6 shell, pickers, URLs | as designed (cluster groups: hub / members / environment) |
| §7.1–7.6, 7.9–7.12, 7.14 | as designed, from OpenSearch; Helm = Flux HelmReleases (Helm's own Secrets aren't collected); Logs = `fleet-logs-*` (no live stream — Follow polls every 5 s) |
| §7.7 My permissions, §7.8 Port-forwards, §7.13 Audit | **left out** (nothing to act with) |
| §8 details | all tabs except Helm-specific ones; Secrets' and ConfigMaps' values are never shown (not collected) |
| §9 dock, §10 actions | **left out**; the flyout offers *Copy kubectl* instead |
| §11 palette and keys | as designed, minus action keys (`r`, `S`, `⌫`, `s`, `p`) |

---

## Contents

1. [Goals, scope and non-goals](#1-goals-scope-and-non-goals)
2. [Feature parity with k10s](#2-feature-parity-with-k10s)
3. [Architecture](#3-architecture)
4. [Identity, permissions and safety](#4-identity-permissions-and-safety)
5. [Design system — extending CaaS Monitoring](#5-design-system--extending-caas-monitoring)
6. [App shell and navigation](#6-app-shell-and-navigation)
7. [Pages](#7-pages)
   - 7.1 [Fleet home](#71-fleet-home)
   - 7.2 [Resource table](#72-resource-table-any-kind-crds-included)
   - 7.3 [Needs attention](#73-needs-attention)
   - 7.4 [Compare (drift)](#74-compare-drift)
   - 7.5 [Logs](#75-logs)
   - 7.6 [Helm releases](#76-helm-releases)
   - 7.7 [My permissions](#77-my-permissions)
   - 7.8 [Port-forwards](#78-port-forwards)
   - 7.9 [Metrics](#79-metrics)
   - 7.10 [Events](#710-events)
   - 7.11 [OCM — managed clusters, placements, ManifestWorks](#711-ocm--managed-clusters-placements-manifestworks)
   - 7.12 [Policies (Kyverno and Gatekeeper)](#712-policies-kyverno-and-gatekeeper)
   - 7.13 [Audit log](#713-audit-log)
   - 7.14 [Settings](#714-settings)
8. [Details view](#8-details-view)
   - 8.1 [Layout and header](#81-layout-and-header)
   - 8.2 [Tabs](#82-tabs)
   - 8.3 [Per-kind Overview sections](#83-per-kind-overview-sections)
9. [The dock — terminals, logs, port-forwards](#9-the-dock--terminals-logs-port-forwards)
10. [Actions and confirmations](#10-actions-and-confirmations)
11. [Command palette and keyboard](#11-command-palette-and-keyboard)
12. [States: loading, empty, errors, partial fleets](#12-states-loading-empty-errors-partial-fleets)
13. [Links with CaaS Monitoring](#13-links-with-caas-monitoring)
14. [Performance budget](#14-performance-budget)
15. [Phasing](#15-phasing)
16. [Open decisions](#16-open-decisions)

---

## 1. Goals, scope and non-goals

**Goal.** One console where an operator browses and acts on every cluster of the fleet at once — live tables across
clusters, drift between zones, what is broken everywhere, merged logs, shells and port-forwards — for people
**without cluster-admin**, safe by default, and driven from the keyboard. It lives in OpenSearch Dashboards next to
the fleet's monitoring (CaaS Monitoring), so "see a problem" and "look closer / act" are one click apart.

**Who.** Platform and application operators of the OCM fleet: the hub, its member clusters (kind today; AKS and
others later), each person with their own RBAC.

**Different from k10s, by design:**

| | k10s (desktop) | Fleet Console (OpenSearch Dashboards) |
|---|---|---|
| Where it runs | the user's laptop, the user's kubeconfig | a server in the hub; everyone uses the same console |
| Who it acts as | the user's own credentials | the signed-in user, forwarded to each cluster (§4) |
| Reach | every context in the kubeconfig | every OCM managed cluster (through the hub), plus registered non-OCM clusters |
| History | memory only (10 min of metrics, a 100k-line log buffer) | live **plus** OpenSearch history: metrics, events, object state, logs, audit |
| Sharing | none | links: a filtered table, a comparison, a log query or a details view are URLs |
| Audit | a local file | an OpenSearch index, searchable by everyone allowed |

**Non-goals (same as k10s):** editing, applying or creating YAML; `set image`, drain, Deployment rollback; Helm
install/upgrade; plugins and custom actions; an AI assistant.

---

## 2. Feature parity with k10s

Every k10s feature, where it lands, and what the console adds.

| k10s feature | Fleet Console | Adds |
|---|---|---|
| Many clusters in one live table, cluster column, status strip | Resource table (§7.2), cluster strip in the shell (§6) | cluster **groups** from OCM `ManagedClusterSet`s and labels, besides zone suffixes |
| Zone groups (`prod-eu-z1/z2/z3` fold into one) | Cluster picker (§6.2) | groups by OCM labels (`region`, `env`) |
| Columns merged by name across clusters | Resource table | — |
| Works without listing namespaces; remembered per cluster | Namespace picker (§6.3) | remembered per user on the server, not per laptop |
| Permissions checked before acting, greyed out with the reason | every action (§10) | — |
| **My permissions** (`:can`) matrix | §7.7 | export, share a link |
| Compare (`=`), pin with `+`, secrets hidden, list items matched by name | §7.4, details tab (§8.2) | compare against **history** ("this deployment now vs. yesterday", from OpenSearch) |
| Needs attention, one row per problem, "only in z2" / "all 4 zones" | §7.3 | trend (new / resolved in the last hour), links to CaaS alerts |
| Logs: pod, workload, marked rows, across clusters; query language; JSON/logfmt columns; trace following; patterns; crash markers; Sources lag | §7.5, dock (§9) | **historical logs from OpenSearch** (when collected, §3.4) beside the live stream |
| Shells, attach, debug containers, node shells | dock terminals (§9) | — |
| Port-forwards that survive reloads and move to a ready pod | §7.8 | reachable through the console's own URL (§3.3), not only `localhost` |
| Exec auth plugins once per cluster, token renewal | server-side connections (§3.2) | users never handle cluster credentials |
| Read-only mode enforced by the engine; native confirmation to turn off | §4.3 | per-user, per-cluster-group policy; read-only can be forced by an admin |
| Typed confirmations, uid-pinned changes, never retried, audit log | §10, §7.13 | audit in OpenSearch |
| Rows rendered server-side, batched (33 ms), virtualized UI, warm shared watches | §3.2, §14 | watches shared **between users** |
| Every resource incl. CRDs, kubectl columns, label filters, recent filters on ↑ | §7.2 | — |
| Details: Overview, YAML, Events, Relations graph, full screen | §8 | Metrics and History tabs |
| Actions: restart, scale, delete (force), cordon/uncordon, suspend/resume, trigger CronJob, copy | §10 | — |
| Helm: releases from Secrets, values, manifest, history, revision diff, rollback, uninstall, drift across clusters | §7.6 | — |
| Metrics from metrics-server, 10 minutes | §7.9, Usage tab | **OpenSearch history** (kubeletstats, already collected) |
| Command palette (⌘K), k9s commands (`:po`, `:ns`, `:ctx`), `1`–`9` namespaces, `?` cheat sheet, hold ⌘ for hints | §11 | — |
| Settings in one window / one file | §7.14 | per-user preferences on the server |
| Dark, light, system theme; zoom | follows OpenSearch Dashboards' theme | — |
| — | **OCM pages** (§7.11) | managed clusters, placements, ManifestWorks and their per-cluster status |
| — | **Policies** (§7.12) | Kyverno and Gatekeeper, live, with the CaaS engine badges |

---

## 3. Architecture

### 3.1 Components

```
 Browser ─────────────────────────────────────────────────────────────────────────────────────────────
   fleetConsole public app (React + OUI)              CaaS Monitoring app (unchanged)
        │  HTTP (REST)   │ SSE (table/log streams)   │ WebSocket (terminals)
 ───────┼────────────────┼───────────────────────────┼───────────────────────────────────────────────────
 OpenSearch Dashboards server (hub)
   fleetConsole server plugin — authenticates the user (OSD security), issues short-lived stream tickets,
                                 proxies REST/SSE to the engine; reads OpenSearch for history
        │                                                       │
 fleet-engine (new service, next to OSD, namespace observability) │  OpenSearch (existing)
   connections, shared watches, row rendering, view batching,    │   ss4o_metrics-*, ss4o_logs-*,
   logs, terminals, port-forwards, Helm, access reviews,          │   fleet-audit-*, fleet-logs-* (§3.4)
   read-only guard, audit                                         │
        │ per cluster, as the user (impersonation, §4.2)
 ───────┼──────────────────────────────────────────────────────────────────────────────────────────────
   OCM cluster-proxy (konnectivity, member-initiated)     direct API endpoint (non-OCM clusters, e.g. AKS)
        │                                                          │
   member API servers                                       registered API servers
```

**Why a separate engine.** k10s's speed comes from a long-running engine that keeps shared watches, renders rows
and coalesces deltas. The OpenSearch Dashboards Node server is the wrong place for thousands of watches and
terminal sockets (one process serving every user, restarted with OSD). The engine is a separate Deployment; the OSD
plugin stays thin — authentication, tickets, proxying, and OpenSearch queries.

**Engine language.** Two viable options (decision in §16): **Rust, reusing `k10s-core`** (AGPL-3.0: the whole
service must be AGPL, and its source offered to users), or **Go** with client-go informers (licence-free reuse of
nothing, more code to write). The design is the same either way.

### 3.2 The engine (what k10s-core does, server-side)

| Part | Behaviour |
|---|---|
| Connections | one per (cluster, user identity); lazy, independent, a slow cluster never holds the rest |
| Discovery | aggregated discovery (2 requests per cluster), cached per cluster, shared by all users |
| Feeds | shared list+watch per (cluster, resource, namespace scope, identity class) — see §4.2 for when feeds can be shared between users |
| Rendering | rows rendered in the engine (kubectl's columns per kind; CRD printer columns; server-side table printing for the rest) |
| Views | a view = resource × clusters × namespaces → one stream; changes coalesced; one batch at most every 33 ms; big snapshots split (5,000 rows / 2 MB) |
| Warm feeds | kept 3 minutes after the last view leaves (configurable), so navigation is instant |
| Logs | merged, reconnecting streams per container; earlier history on scroll-up |
| Terminals | exec / attach / debug containers / node shells over the API's websocket; flow control |
| Port-forwards | listeners in the engine; a stream per connection; re-pick a ready pod when it goes away |
| Access | SelfSubjectAccessReview-equivalents per user (SubjectAccessReview for the impersonated user), cached 5 min allowed / 1 min denied |
| Mutations | behind the read-only guard; uid preconditions; never retried; audited |

### 3.3 Streams through OpenSearch Dashboards

- **Tables, logs, events, relations, metrics polls** — Server-Sent Events, proxied by the fleetConsole server route
  (one long GET per open stream), carrying the same `{"t":"batch","m":[…]}` messages k10s sends over its Tauri
  channel. Fallback: long-poll with a cursor.
- **Terminals** — WebSockets need a direct path: the OSD route issues a **ticket** (60 s, single use, bound to the
  user, the pod and the command); the browser opens `wss://<console>/fleet-engine/term?ticket=…` through the ingress
  straight to the engine.
- **Port-forwards** — each forward gets a URL on the console (`/fleet-engine/pf/<id>/`), reachable by its owner only,
  with a "copy kubectl command" for a real local port.

### 3.4 Data in OpenSearch (history plane)

Already collected (CaaS pipeline): object snapshots every minute (`ss4o_logs-*`: pods, nodes, DaemonSets, Jobs,
Flux, Kyverno, Gatekeeper), metrics (`ss4o_metrics-*`: kubeletstats, k8s_cluster, collector telemetry), events.

New, needed for the console:

| Index | Content | Source |
|---|---|---|
| `fleet-audit-*` | one document per action and target: who, cluster, resource, uid, verb, parameters, result | the engine |
| `fleet-logs-*` (optional) | container logs, for history behind the live stream | OTel `filelog` receiver on the agents (a pipeline change — not part of this design's first phase) |

---

## 4. Identity, permissions and safety

### 4.1 Signing in

OpenSearch Dashboards with its security plugin and OIDC (Entra ID, the fleet's identity provider). The console knows
the user's name and groups; it never sees cluster credentials.

### 4.2 Acting as the user on every cluster

The engine holds **one hub credential per cluster** (an OCM `ManagedServiceAccount`, or a registered credential for a
non-OCM cluster) that may only **impersonate** users and groups. Every request carries `Impersonate-User` and
`Impersonate-Group` for the signed-in user, so **each cluster's own RBAC decides** — exactly what k10s gets from
the user's kubeconfig. Without cluster-admin, the user sees and does only what they may.

- **Shared feeds.** A watch is shared only between users whose identity class (same groups, no per-user RBAC
  bindings for that resource) gives the same result; otherwise feeds are per user. Default: per user, shared for
  cluster-scoped read-only kinds (nodes, namespaces they may list).
- **Guard rails on the impersonator.** Its RBAC allows `impersonate` on users and on a list of groups only (no
  `system:masters`); requests without an impersonation header are refused by the engine.
- **AKS and Entra-integrated clusters** may instead accept the user's own Entra token (token passthrough) — no
  impersonator needed there (§16).

### 4.3 Read-only by default

- Read-only is **enforced by the engine** on every mutating request, terminal and attach, as in k10s; the UI greys
  out what the engine would refuse.
- States: **Locked** (an admin policy: this cluster group is read-only for this user), **Read-only** (the user's
  default), **Writable** (the user turned it off, for this browser session, after a confirmation that names the
  clusters in scope). Writable expires after 30 minutes of inactivity.
- Shown in the shell's top bar on every page (§6.1).

### 4.4 Never guessing production

Like k10s: no "is this prod?" heuristics. Every change gets the same care (§10). Optional cluster labels from OCM
(`env=production`) only **add** a coloured cluster tag; they never relax a confirmation.

---

## 5. Design system — extending CaaS Monitoring

Fleet Console uses **OUI** (`@opensearch-project/oui`) components throughout, styled to match the CaaS Monitoring
look built over the last days — so the two apps read as one product. The CaaS plugin's components are not imported
(it stays untouched); their **patterns** become OUI-based components in the new plugin.

### 5.1 Inherited from CaaS Monitoring

| CaaS Monitoring pattern | In Fleet Console (OUI) | Use |
|---|---|---|
| Global top bar: live badge, **Show all**, **Autorefresh**, clock (above the tabs, app-wide) | `FleetTopBar` on `OuiHeader`-like flex row | same position and behaviour; extended in §6.1 |
| `StatTile` / `StatRow` (KPI tiles with tone and hint) | `OuiStat` inside a hairline-separated `OuiFlexGrid` | page headers |
| `Chip` (tones healthy / warning / critical / neutral / accent) | `OuiBadge` with the same five tones | status, counts |
| **Engine badges** (Kyverno purple, Gatekeeper blue) | `OuiBadge` with custom colours | policies, admission results |
| `StatusDot` (pulse when critical) | `OuiHealth` | row status |
| `SectionHead` (title + hint + right slot) | `OuiTitle` + `OuiText` size s | every card |
| `HexGrid` (one hexagon per cluster/node/pod, tone-coloured) | `FleetHexGrid` (SVG) | Fleet home, Needs attention |
| `SidePanel` (720 px flyout under the OSD header) | `OuiFlyout` (size m/l, `outsideClickCloses`) | details view (§8) |
| `DataTable` (sticky header, virtual rows, fit-to-screen height) | `OuiDataGrid` (virtualized, resizable, sortable columns) | every table |
| `TimeSeriesChart` (breaks at gaps) | `@elastic/charts` (bundled with OSD) | metrics, histograms |
| `useFitHeight` (tables end at the window's bottom) | same rule, on `OuiDataGrid`'s height | every table |
| Show all → only problems when off | same switch, same meaning | every list |

### 5.2 New components

| Component | Built on | What it is |
|---|---|---|
| `ClusterStrip` | `OuiFlexGroup` of `OuiBadge`s | the clusters in view, each with its state (connected / connecting / forbidden / error) — click to retry or open the error |
| `ClusterPicker` | `OuiSelectable` with groups | contexts, zone groups, OCM cluster sets, labels |
| `NamespacePicker` | `OuiComboBox` + favourites row | many namespaces per cluster, favourites on `1`–`9` |
| `ResourceGrid` | `OuiDataGrid` | the multi-cluster table (§7.2): cluster column, merged columns, row marks, ⌥-click copy |
| `PermissionGate` | wrapper + `OuiToolTip` | greys an action out with the engine's reason ("you may not patch deployments in payments on z3") |
| `ActionBar` | `OuiButtonGroup` + `OuiContextMenu` | actions for the marked rows, each gated |
| `ConfirmChange` | `OuiConfirmModal` + `OuiFieldText` | lists every target with its cluster; typed confirmation when required (§10) |
| `DiffGrid` | custom grid | compare view: one column per object, only differing fields (§7.4) |
| `YamlView` | `OuiCodeBlock` (read-only) + search | YAML with search, secret masking |
| `RelationsGraph` | SVG (layered layout) | ingress → service → workload → pods → volumes, missing links dashed |
| `LogViewer` | virtualized list + `OuiFieldSearch` with completion | the log stream (§7.5) |
| `Terminal` | xterm.js in a dock tab | shells, attach, debug, node shell |
| `Dock` | resizable bottom panel with `OuiTabs` | terminals, log streams, port-forwards (§9) |
| `CommandPalette` | `OuiModal` + `OuiSelectable` | ⌘K (§11) |
| `KeyHints` | overlay | hold ⌘ to see every shortcut that works here |
| `ReadOnlyLock` | `OuiButtonEmpty` + `OuiBadge` | Locked / Read-only / Writable (§4.3) |

### 5.3 Tokens

| Token | Value | Use |
|---|---|---|
| Severity tones | healthy (green), warning (amber), critical (red), neutral (grey), accent (teal) | as CaaS Monitoring |
| Engine colours | Kyverno `#6d28d9` on `rgba(124,58,237,.10)`; Gatekeeper `#1d4ed8` on `rgba(37,99,235,.10)` | as CaaS Monitoring |
| Cluster tags | one stable colour per cluster (hash of its name into an 8-colour palette, colour-blind safe), shown as a 3 px left bar on its rows | multi-cluster tables, merged logs |
| Mode colours | Read-only grey, Writable amber, Locked grey with a lock icon | top bar |
| Type | sans for UI; mono (`ui-monospace`) for names, YAML, logs, values | as CaaS Monitoring |
| Density | rows 28 px (compact) / 36 px (comfortable), set in Settings | tables |
| Dark mode | follows OSD's theme (OUI dark/light); all custom colours defined in both | — |

### 5.4 Interaction rules (from both apps)

- Lists show **only problems** when Show all is off; on by default.
- Details open in a **flyout** on row click; **full screen** with `f` or the expand button.
- Every filter is in the **URL**, so every view can be shared.
- Selections don't open watches until they settle (180 ms), so holding `j` doesn't open anything on the way.
- Long lists are virtualized; nothing renders a whole list.

---

## 6. App shell and navigation

### 6.1 Layout

```
┌──────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ OpenSearch Dashboards header (breadcrumbs: Fleet Console / Pods)                                          │
├──────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ ● live   [ocm-hub ✓] [ocm-member1 ✓] [aks-spoke ⚠ 403] +2   ns: payments, web ▾   ⌘K   🔒 Read-only     │  ← FleetTopBar
│                                                          Show all ⬤  Autorefresh ◯  Oct 10, 14:02:11      │
├────────────────┬─────────────────────────────────────────────────────────────────────────────────────────┤
│ ⌕ filter kinds │  Pods                                     ┌ KPI tiles (optional per page) ─────────────┐ │
│ Fleet          │  across 4 clusters · 3 namespaces          └────────────────────────────────────────────┘ │
│  Home          │  [search / label filter ………………]  [Cluster ▾] [Status ▾]  [columns ⚙]      1,284 rows │
│  Needs attent. │ ┌──┬────────────┬─────────────┬──────────────┬───────┬────────┬──────┬───────┬───────┐ │
│ Workloads      │ │☐ │ CLUSTER    │ NAMESPACE   │ NAME         │ READY │ STATUS │ RSTS │ CPU   │ AGE   │ │
│  Pods          │ ├──┼────────────┼─────────────┼──────────────┼───────┼────────┼──────┼───────┼───────┤ │
│  Deployments   │ │☐ │▌ocm-member1│ payments    │ api-7d9…     │ 2/2   │Running │ 0    │ 12m   │ 3d    │ │
│  …             │ │  │            │             │              │       │        │      │       │       │ │
│ Network        │ └──┴────────────┴─────────────┴──────────────┴───────┴────────┴──────┴───────┴───────┘ │
│ Config, Storage│                                                                                         │
│ Cluster        │                                                                     ┌─ details flyout ─┐│
│ OCM            │                                                                     │ (§8)             ││
│ Policies       │                                                                     │                  ││
│ Helm, Flux     │                                                                     └──────────────────┘│
│ CRDs (by group)├─────────────────────────────────────────────────────────────────────────────────────────┤
│ Tools          │ Dock: [▣ shell api-7d9… (member1)] [≡ logs deploy/api ×4] [⇄ pf 8080→api:80]   ▁ ▔ ✕      │
│  Logs, Compare │ $ _                                                                                     │
│  Permissions   │                                                                                         │
│  Port-forwards │                                                                                         │
│  Audit         │                                                                                         │
└────────────────┴─────────────────────────────────────────────────────────────────────────────────────────┘
```

**FleetTopBar** (extends the CaaS global bar, same row and order on the right):

- left: live badge; `ClusterStrip` (each cluster's state; overflow `+N`); namespace summary (opens the picker);
  ⌘K button;
- right: `ReadOnlyLock`; **Show all** and **Autorefresh** (same switches and meaning as in CaaS Monitoring); clock.

**Sidebar** — the resource catalog (k10s's catalog, plus Fleet, OCM, Policies, Tools): kinds the user may list on at
least one selected cluster; others are hidden behind "Show forbidden kinds" (greyed, with the reason). CRDs appear by
group automatically. Filter box on top. Collapsible (`[`).

### 6.2 Cluster picker

```
┌ Clusters ─────────────────────────────────────────────── [Esc] ┐
│ ⌕ search contexts, groups, labels                                │
│ GROUPS                                                           │
│  ☑ prod-eu  (z1 z2 z3)          3 clusters   ✓ ✓ ⚠              │
│  ☐ staging                       2 clusters   ✓ ✓                │
│ OCM CLUSTER SETS                                                 │
│  ☑ default                       2 clusters                      │
│ CLUSTERS                                                         │
│  ☑ ocm-hub        hub   kind   v1.35   ✓ connected               │
│  ☑ ocm-member1    member kind  v1.35   ✓ connected               │
│  ☐ ocm-spoke-aks  —     AKS    v1.35   ○ not connected           │
│                                                                  │
│ [Select group] [Only this] [All]          4 selected · ⏎ apply   │
└──────────────────────────────────────────────────────────────────┘
```

Zone groups fold contexts that differ only by a zone suffix; OCM cluster sets and labels (`region`, `env`) are groups
too. Each cluster shows its connection state; selecting a broken one shows its error inline.

### 6.3 Namespace picker

- Starts from what the user may list. If they may not list namespaces on a cluster, a prompt asks for the
  namespaces to watch there; the answer is remembered per user, per cluster and per zone group (§7.14).
- Favourites pinned to `1`–`9`, `0` = all; limits as in k10s (100 namespaces per cluster, 1,000 pairs per view),
  shown when reached.

### 6.4 URLs

Every state is a URL: `/app/fleetConsole/r/apps/deployments?clusters=prod-eu&ns=payments&q=app%3Dweb&sort=-age`,
details `…&open=ocm-member1/payments/deployments/api&tab=compare`. Shareable; the receiver sees it with **their**
permissions.

---

## 7. Pages

Each page: purpose, layout, data, interactions, states. All tables are `ResourceGrid`s with the shell's cluster and
namespace scope unless stated otherwise.

### 7.1 Fleet home

**Purpose.** Where am I connected, what is the fleet's state, where do I go next.

```
┌ KPI ─────────────────────────────────────────────────────────────────────────────────────────────┐
│ CLUSTERS 4/5 connected │ NODES 12/12 Ready │ PODS 1,284 · 3 failing │ ATTENTION 7 │ ACCESS 3 limited │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
┌ Clusters (hex grid, one per cluster; colour = worst problem) ┐ ┌ Needs attention (top 5) ───────────┐
│  ⬢ ⬢ ⬢ ⬢ ⬡                                                    │ │ ● CrashLoop api-…   only in z2      │
│  click → select it in the shell                               │ │ ● Rollout stalled web  all 3 zones  │
└──────────────────────────────────────────────────────────────┘ │ …              see all →           │
┌ Cluster table ─────────────────────────────────────────────────┐└────────────────────────────────────┘
│ CLUSTER   GROUP     KIND  VERSION  STATE      API LATENCY  MY ACCESS     OCM          ACTIONS     │
│ ocm-hub   hub       kind  1.35     ✓          18 ms        admin-like    hub          select ▸    │
│ member1   member    kind  1.35     ✓          22 ms        limited (ns)  Available    select ▸    │
│ aks-spoke staging   AKS   1.35     ⚠ 403      —            none          —            error ▸     │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
┌ Recent ──────────────────────────────┐ ┌ Your port-forwards / sessions ──────────────────────────┐
│ views, comparisons, log queries      │ │ 2 forwards · 1 shell open                                │
└──────────────────────────────────────┘ └─────────────────────────────────────────────────────────┘
```

Data: engine (connections, access summary, attention), OpenSearch (fallback node/pod counts while connecting).
"My access" summarises the permissions matrix (admin-like / limited / none). OCM column from `ManagedCluster`
conditions. Links: a cluster → CaaS Monitoring's Clusters page (§13).

### 7.2 Resource table (any kind, CRDs included)

**Purpose.** The core screen: one kind, live, across every selected cluster and namespace.

```
 Deployments · prod-eu (3 clusters) · ns payments
 [⌕ app=web tier!=db  ↑ recent]   [Cluster ▾] [Status ▾]   Columns ⚙   Group by: none ▾       42 rows
 ┌──┬─────────┬──────────┬──────────────┬──────┬────────┬──────────┬────────┬────────┬─────┐
 │☐ │CLUSTER  │NAMESPACE │NAME          │READY │UP-TO-D │AVAILABLE │CPU     │MEM     │AGE  │
 ├──┼─────────┼──────────┼──────────────┼──────┼────────┼──────────┼────────┼────────┼─────┤
 │☑ │▌z1      │payments  │api           │3/3   │3       │3         │210m    │512Mi   │12d  │
 │☑ │▌z2      │payments  │api           │1/3 ⚠ │1       │1         │ 70m    │180Mi   │12d  │
 │☐ │▌z3      │payments  │api           │3/3   │3       │3         │205m    │500Mi   │12d  │
 └──┴─────────┴──────────┴──────────────┴──────┴────────┴──────────┴────────┴────────┴─────┘
 2 marked · [Restart] [Scale] [Delete] [Logs] [Compare =] [Copy names] …     z2: you may not patch (why?)
```

- **Columns** per kind as kubectl prints them (engine-rendered); CRDs use their printer columns; kinds without
  either use server-side printing. Columns of the same name merge across clusters (a newer operator in one zone
  doesn't shift the table). Resize, hide, reorder; saved per kind and user.
- **Metrics columns** (CPU, memory, % of request/limit) from metrics-server when available, else from OpenSearch
  (kubeletstats, ≤ 30 s old) — labelled with their source on hover.
- **Filter**: text, labels (`app=web`, `tier!=db`, `env in (a,b)`), field shortcuts (`status:CrashLoop`),
  recent filters on ↑. **Group by**: none / cluster / namespace / label / status.
- **Marks**: `space` marks a row, `⇧`-click ranges, `a` marks all visible; actions apply to marks (§10).
- **Cell copy**: ⌥-click copies a cell; `c` copies names.
- **Status tone** per row (engine-computed, kubectl's logic); Show all off → only rows with a non-healthy tone.
- **Partial fleet**: clusters that failed show as a strip above the table ("aks-spoke: forbidden to list
  deployments in payments") — the rest stay live.
- **Not watched**: namespaces beyond the limit, or forbidden ones, listed under the table, never silently missing.

Kinds with a tailored default column set (and Overview, §8.3): Pods, Deployments, StatefulSets, DaemonSets,
ReplicaSets, Jobs, CronJobs, Services, Ingresses, Gateway API routes, ConfigMaps, Secrets, PVCs, PVs, StorageClasses,
Nodes, Namespaces, Events, ServiceAccounts, Roles/Bindings, NetworkPolicies, HPAs, PDBs, CRDs; OCM, Flux, Kyverno,
Gatekeeper kinds (§7.11, §7.12).

### 7.3 Needs attention

**Purpose.** Everything failing, everywhere, one screen; the same problem in several clusters is one row.

```
 ┌ KPI ─────────────────────────────────────────────────────────────────────────────────────────┐
 │ PROBLEMS 7 │ NEW (1h) 2 │ RESOLVED (1h) 3 │ CLUSTERS AFFECTED 2/4 │ ONLY-IN-ONE-ZONE 4        │
 └──────────────────────────────────────────────────────────────────────────────────────────────┘
 [Category ▾ pods · rollouts · jobs · nodes · volumes · autoscalers · helm · certificates · argocd · events]
 ┌────┬──────────────────────────┬──────────────────────┬─────────────────┬────────────┬────────┐
 │SEV │ PROBLEM                  │ OBJECT               │ WHERE           │ SINCE      │        │
 ├────┼──────────────────────────┼──────────────────────┼─────────────────┼────────────┼────────┤
 │ ●  │ CrashLoopBackOff (173×)  │ falco/falco-k8s…     │ only in member1 │ 3d         │ logs ▸ │
 │ ●  │ Rollout stalled 1/3      │ payments/api         │ only in z2      │ 14m  NEW   │ ▸      │
 │ ▲  │ HPA at max (10/10)       │ web/frontend         │ all 3 zones     │ 2h         │ ▸      │
 │ ▲  │ PVC Pending              │ data/pg-0            │ z1, z3          │ 6m         │ ▸      │
 └────┴──────────────────────────┴──────────────────────┴─────────────────┴────────────┴────────┘
```

- Categories as in k10s: crash-looping and stuck pods, stalled rollouts, failed jobs, NotReady nodes, pending
  volumes, autoscalers at their limit, failed Helm releases, certificates and Argo CD apps not ready, recent warning
  events — plus **policy violations newly appearing** and **OCM ManifestWorks not applied** (§7.11).
- **WHERE**: "only in z2" (something is wrong with that zone) vs "all 3 zones" (something is wrong with the release);
  click → filters the shell to those clusters.
- **NEW / RESOLVED**: compared with an hour ago (OpenSearch snapshots); resolved rows list under a fold.
- Row → details flyout of the object, opened on the most relevant tab (Logs for crashes, Events for pending).
- The engine sends only unhealthy objects: thousands of healthy pods cost the UI nothing.

### 7.4 Compare (drift)

**Purpose.** Show only what differs between copies of an object.

Opened with `=` on a row (compares it with same-named objects in every cluster of the table), from pins (`+` adds
the object to the compare tray; any kinds, namespaces, clusters), or from **History** (this object now vs. a time in
OpenSearch).

```
 Compare · Deployment payments/api · 4 copies            [◉ differences only] [☐ status] [☐ noisy fields]
 ┌──────────────────────────────┬──────────────┬──────────────┬──────────────┬──────────────┐
 │ FIELD                        │ z1           │ z2           │ z3           │ z4           │
 ├──────────────────────────────┼──────────────┼──────────────┼──────────────┼──────────────┤
 │ spec.replicas                │ 3            │ 1  ◆         │ 3            │ 3            │
 │ containers[api].image        │ api:1.8.2    │ api:1.9.0-rc ◆│ api:1.8.2   │ api:1.8.2    │
 │ containers[api].env.LOG_LVL  │ info         │ debug ◆      │ info         │ info         │
 │ containers[api].env.DB_PASS  │ ••• (secret) │ ••• differs ◆│ •••          │ •••          │
 │ volumes[cache].emptyDir      │ —            │ {} ◆ added   │ —            │ —            │
 └──────────────────────────────┴──────────────┴──────────────┴──────────────┴──────────────┘
 [Side-by-side YAML]  [Copy as table]  [Share link]
```

- Containers, env, ports, volumes matched **by name** (one inserted item doesn't make everything after it look
  changed). `◆` marks the odd one out (the minority value).
- Hidden until asked: status, and fields that always differ (uid, resourceVersion, managedFields, timestamps).
- Secrets: values never shown; "differs" still shown.
- **Side-by-side YAML** (Myers diff) for two copies.
- Helm releases compare chart versions and values (§7.6).

### 7.5 Logs

**Purpose.** Stream and query logs of a pod, a workload, or any marked set, merged across clusters by time.

```
 Logs · deploy/api in payments · 4 clusters, 12 pods                 [▶ live] [⏸] [Since: 15m ▾] [⤓ export]
 ┌ histogram (lines per interval, stacked by level; drag to zoom; click a bar to jump) ─────────────────────┐
 │ ▁▂▃▂▂▇█▆▃▂▁                                                                                              │
 └─────────────────────────────────────────────────────────────────────────────────────────────────────────┘
 [⌕ level>=warn status>=500 !healthz /timeout/ user=bob ……]  ↑ recent   [Lines | Table | Patterns | Sources]
 ┌─────────┬──────────┬────────────────────┬─────┬───────────────────────────────────────────────────────┐
 │ TIME    │ CLUSTER  │ POD / CONTAINER     │ LVL │ MESSAGE                                               │
 ├─────────┼──────────┼────────────────────┼─────┼───────────────────────────────────────────────────────┤
 │14:02:01 │▌z2       │ api-7d9…/api       │ERR  │ upstream timeout  status=504 trace_id=9f2c… ⟶         │
 │14:02:01 │▌z1       │ api-55c…/api       │INFO │ GET /orders 200 12ms                                  │
 │ ─ ─ ─ ─ ─ ─ ─ api-7d9… restarted (OOMKilled) ─ ─ ─ ─ ─ ─ ─                                              │
 └─────────┴──────────┴────────────────────┴─────┴───────────────────────────────────────────────────────┘
 100,000 lines kept · 2,980 lines/s · following
```

- **Query language** (k10s's): words, `"phrases"`, `!exclusions`, `/regex/`, JSON/logfmt fields with comparisons
  (`status>=500`, `level>=warn`, `user=bob`); completion of fields and values as you type; recent queries on ↑.
- **Views**: Lines (raw); **Table** (JSON/logfmt fields as columns, chosen from the most frequent); **Patterns**
  (lines grouped by template, broken down by cluster — an error only in z2 shows itself); **Sources** (each pod's lag,
  lines late and how late).
- **Trace following**: click a `trace_id` → filter across every pod and cluster.
- **Markers**: crashes, OOM kills, restarts drawn in the stream.
- **History**: scroll up loads earlier lines (API `sinceTime`); with `fleet-logs-*` collected, a **"History"** toggle
  queries OpenSearch for any time range beyond what pods still hold.
- **Performance**: 100,000 lines in memory, at most ten redraws a second, only visible rows drawn (§14).
- Opens as a page (Tools → Logs), as a details tab, or in the dock (§9).

### 7.6 Helm releases

```
 Helm releases · 4 clusters
 ┌──┬─────────┬──────────┬─────────────┬────────────┬─────────┬──────────┬─────────┬────────┐
 │☐ │CLUSTER  │NAMESPACE │NAME         │CHART       │APP VER  │REVISION  │STATUS   │UPDATED │
 ├──┼─────────┼──────────┼─────────────┼────────────┼─────────┼──────────┼─────────┼────────┤
 │  │▌z1      │web       │frontend     │web-2.4.0   │1.8.2    │14        │deployed │2d      │
 │  │▌z2      │web       │frontend     │web-2.5.0 ◆ │1.9.0-rc │15        │deployed │3h      │
 └──┴─────────┴──────────┴─────────────┴────────────┴─────────┴──────────┴─────────┴────────┘
 Columns: CHART VERSION DRIFT (◆ when copies differ) · [Rollback…] [Uninstall…] [Compare =]
```

Release details (flyout, tabs): **Release** (chart, status, notes, resources it owns with live status), **Values**
(user-supplied / computed, YAML with search), **Manifest**, **History** (revisions; pick two → unified **diff** of
values or manifest), and actions **Rollback to revision…** and **Uninstall** (through the engine's Helm, confirmed
and audited). Read from Helm's Secrets (no helm binary needed to view); without access to Secrets, the page says so.

### 7.7 My permissions

**Purpose.** What may I do, where. (`:can`)

```
 My permissions · ns payments · 4 clusters                     [Namespace ▾] [Only differences ◯] [Export]
 ┌───────────────────┬─────────┬─────────┬─────────┬─────────┬─────────┬─────────┬─────────┐
 │ RESOURCE          │ get     │ list    │ watch   │ create  │ patch   │ delete  │ exec    │
 ├───────────────────┼─────────┼─────────┼─────────┼─────────┼─────────┼─────────┼─────────┤
 │ pods              │ ■■■■    │ ■■■■    │ ■■■■    │ □□□□    │ □□□□    │ ■■■□    │ ■■□□    │
 │ deployments       │ ■■■■    │ ■■■■    │ ■■■■    │ □□□□    │ ■■□■    │ □□□□    │  —      │
 │ secrets           │ □□□□    │ □□□□    │ □□□□    │ □□□□    │ □□□□    │ □□□□    │  —      │
 └───────────────────┴─────────┴─────────┴─────────┴─────────┴─────────┴─────────┴─────────┘
   one square per cluster (z1 z2 z3 z4): ■ allowed  □ denied  ◌ unknown · hover a square for the rule that allows it
```

Data: SelfSubjectRulesReview-equivalent per cluster and namespace (for the impersonated user). "Only differences"
shows rows where clusters disagree — usually the interesting ones.

### 7.8 Port-forwards

```
 Port-forwards (yours)
 ┌──────────┬───────────────────────┬───────────┬──────────────┬─────────────┬───────────┬────────────────┐
 │ CLUSTER  │ TARGET                │ REMOTE    │ URL          │ POD NOW     │ STATE     │                │
 ├──────────┼───────────────────────┼───────────┼──────────────┼─────────────┼───────────┼────────────────┤
 │ member1  │ svc/payments/api      │ 80        │ /pf/7/ ⧉     │ api-55c…    │ ● active  │ open · stop    │
 │ z2       │ pod/web/redis-0       │ 6379      │ /pf/8/ ⧉     │ redis-0     │ ↻ moved   │ open · stop    │
 └──────────┴───────────────────────┴───────────┴──────────────┴─────────────┴───────────┴────────────────┘
 [+ New forward] target picker (pod, service or workload) · remote port · "copy kubectl command" for a local port
```

Forwards live in the engine: they survive page reloads and token renewals, and move to another ready pod when theirs
is replaced (state "moved", with the pod it moved to). HTTP targets open in a new tab through the console's URL.

### 7.9 Metrics

**Purpose.** Usage against requests and limits, for pods, workloads and nodes, with history.

- Page: pick a scope (cluster / namespace / workload / node); **charts** of CPU and memory (usage, request, limit
  lines), restarts; **top-N** tables (highest usage, highest % of limit, most throttled).
- Source: metrics-server for "now" (when present), **OpenSearch** (kubeletstats, k8s_cluster) for history — any
  range, not just 10 minutes. Time picker: `OuiSuperDatePicker`.
- In details: the **Usage** tab (§8.2).

### 7.10 Events

Live events of the selected scope (watch), merged across clusters, plus **history** from OpenSearch beyond the API
server's retention. Columns: last seen, cluster, type (Warning / Normal), reason, object (→ details), count, message.
Show all off → Warnings only (as in CaaS Monitoring). Group by object or reason.

### 7.11 OCM — managed clusters, placements, ManifestWorks

Fleet-specific pages k10s doesn't have — the fleet is an OCM fleet.

**Managed clusters** (hub): name, cluster sets, labels and claims (version, platform, region), conditions (Joined,
Available, HubAcceptedClient), lease renew time, add-ons, registration driver (gRPC/CSR), "Open in shell" (selects the
cluster) and → CaaS Clusters page.

**Placements**: placement → decisions (selected clusters, with why: predicates, prioritizers, tolerations) → which
ManifestWorkReplicaSets use it.

**ManifestWorks**: per work, a **cluster × manifest** grid of status (Applied, Available, Degraded) with feedback
values (e.g. a Deployment's replicas):

```
 ManifestWorkReplicaSet demo-apps/hello → placement all-members
 ┌─────────────────────────┬──────────────┬──────────────┐
 │ MANIFEST                │ ocm-member1  │ ocm-member2  │
 ├─────────────────────────┼──────────────┼──────────────┤
 │ Namespace hello         │ ✓ Applied    │ ✓ Applied    │
 │ Deployment hello/hello  │ ✓ 2/2 ready  │ ⚠ 1/2        │
 │ AssignMetadata hello-…  │ ✓ Applied    │ ✓ Applied    │
 └─────────────────────────┴──────────────┴──────────────┘
```

Details of a ManifestWork: its manifests (YAML), conditions, executor (§doc 4), and the objects on the member
(cross-cluster link: open `ocm-member1/hello/deployments/hello`).

### 7.12 Policies (Kyverno and Gatekeeper)

Live counterpart of CaaS Monitoring's Policies page (which shows minute-old data from OpenSearch): policies,
constraints and mutators per cluster with the **engine badges**; per object, the policies it fails (in details,
§8.2 "Policies" tab); admission results for an action before it is sent (dry-run, when the user may — "this restart
would be denied by restrict-seccomp on z2"). Detailed analytics stay in CaaS Monitoring (link).

### 7.13 Audit log

Every action through the console: time, user, cluster, kind, namespace, name, uid, action, parameters, result
(ok / refused (read-only) / denied (RBAC) / failed / ok after timeout). From `fleet-audit-*`; filters by user,
cluster, action, result; the user sees their own entries, auditors everything (OSD security roles).

### 7.14 Settings

Per user, stored on the server: theme follows OSD; table density; warm-feed time (1–10 min); log buffer size;
namespaces remembered per cluster and zone group (list, edit, forget); favourite namespaces `1`–`9`; keyboard
overrides; default Show all; read-only default (cannot be weaker than the admin policy). Admin settings (separate
section, admins only): read-only policy per cluster group, impersonation groups allowed, limits (namespaces per
view, feeds per user), audit retention.

---

## 8. Details view

### 8.1 Layout and header

Opens as an `OuiFlyout` on the right (width: 45 % of the window, resizable; `f` = full screen; `Esc` closes).
Selection changes (`j`/`k`) replace it after 180 ms.

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ ● Deployment  payments/api                                    ⤢  ✕            │
│ ▌ocm-member1 · uid 7f3c…  · created 12d ago · owned by — · Helm: frontend     │
│ [Ready 3/3] [Kyverno ✓ 11 / ✕ 2] [Gatekeeper ✕ 1]   labels: app=api tier=be … │
│ ─────────────────────────────────────────────────────────────────────────────  │
│ [Restart] [Scale…] [Logs] [Shell ▾] [Port-forward…] [Compare =] [⋯ Delete…]   │  ← gated by permissions
│ ─────────────────────────────────────────────────────────────────────────────  │
│ Overview | YAML | Events | Relations | Logs | Usage | Policies | Compare | History │
│                                                                               │
│ (tab content)                                                                 │
└───────────────────────────────────────────────────────────────────────────────┘
```

Header: kind icon and tone, namespace/name (copy on click), cluster tag, uid, age, owner chain (→ opens owner), Helm
release (→ §7.6), status summary, policy badges per engine, labels and annotations (expandable). Action bar: the
kind's actions, each behind `PermissionGate`.

### 8.2 Tabs

| Tab | Content | Data |
|---|---|---|
| **Overview** | the kind's sections (§8.3) | engine (live object) |
| **YAML** | kubectl-style YAML, search (`/`), fold, copy; `managedFields` hidden (toggle); Secrets' data masked (reveal per key if allowed, audited) | engine |
| **Events** | live events of this object (and its pods for workloads), history from OpenSearch below a fold | engine + OpenSearch |
| **Relations** | graph: ingress → service → workload → ReplicaSet → pods → PVCs / ConfigMaps / Secrets / ServiceAccount / NetworkPolicies / PDB / HPA; missing targets dashed red ("service selects nothing") | engine (namespace feeds) |
| **Logs** | the log viewer (§7.5) scoped to this object; "open in dock" | engine |
| **Usage** | CPU / memory vs requests and limits per container, restarts; 10 min live + OpenSearch history (time picker) | metrics-server + OpenSearch |
| **Policies** | Kyverno results and Gatekeeper violations for this object (engine badges), with messages and the policy's description | engine (PolicyReports, constraint status) |
| **Compare** | this object vs its copies in the selected clusters (§7.4) | engine |
| **History** | object snapshots from OpenSearch over time: a timeline of changes (image, replicas, labels), each a diff against the previous | OpenSearch |
| **Helm** (release objects) | Release, Values, Manifest, History (§7.6) | engine |

### 8.3 Per-kind Overview sections

| Kind | Overview sections |
|---|---|
| **Pod** | status and conditions; containers (image, state, restarts, last termination reason and exit code, ports); **environment resolved to values and their sources** (`from ConfigMap app-cfg key LOG_LEVEL`, secret values masked); **probes in plain words** ("HTTP GET :8080/healthz every 10 s, fails after 3"); resources (requests/limits with usage bars); volumes and mounts; scheduling (node, tolerations, affinity, topology spread, priority, QoS); service account; security context summary |
| **Deployment / StatefulSet / DaemonSet** | rollout (desired, updated, ready, available; strategy; stalled reason); pod template summary (containers, env, probes as above); ReplicaSets/revisions (for Deployments); selector and the pods it matches (mini table); HPA and PDB if any |
| **ReplicaSet** | owner, pods, template hash |
| **Job / CronJob** | schedule in words, last runs (success/failure, duration), suspended; actions Trigger / Suspend / Resume |
| **Service** | type, ports (→ target), selector and **endpoints** (ready / not ready pods), external IPs / load balancer |
| **Ingress / HTTPRoute** | rules and paths → backends with their health; TLS secrets and certificate expiry |
| **ConfigMap / Secret** | keys (sizes; values for ConfigMaps; masked for Secrets), consumers (pods using it) |
| **PVC / PV / StorageClass** | capacity, phase, access modes, bound volume, pods using it |
| **Node** | conditions, capacity/allocatable with usage bars, kubelet/OS/runtime versions, taints, labels, pods on it (mini table); actions Cordon / Uncordon / Node shell |
| **Namespace** | quotas and limit ranges, objects by kind (counts), my permissions here (→ §7.7) |
| **HPA** | current / desired / min / max replicas, metrics and targets, at-limit warning |
| **NetworkPolicy** | pod selector, ingress/egress rules in words, pods it selects |
| **Role / Binding** | rules as a table, subjects |
| **CRD / custom resource** | printer columns, conditions (if any), spec summary |
| **OCM ManagedCluster** | conditions, claims, lease, add-ons, cluster sets |
| **OCM ManifestWork** | manifests × status grid, feedback, executor |
| **Flux HelmRelease / source** | Ready/Stalled conditions in words, revision, interval, suspended, source chain |
| **Kyverno policy / Gatekeeper constraint** | mode (Audit/Deny), match scope, parameters, last audit, results (top failing resources) |

---

## 9. The dock — terminals, logs, port-forwards

A bottom panel (resizable, collapsible with `` ` ``), shared by every page; tabs persist across navigation and page
reloads (the engine keeps the sessions).

```
├────────────────────────────────────────────────────────────────────────────────────────────────┤
│ [▣ sh api-55c… member1 ✕] [▣ debug redis-0 (busybox) ✕] [≡ logs deploy/api ×12 ✕] [⇄ 2 pf]  ▁ ▔ │
│ / $ ls                                                                                          │
│ bin  etc  …                                                                                     │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

| Session | How |
|---|---|
| **Shell** | exec into a container (`/bin/sh` → `bash` if present), xterm.js; container picker |
| **Attach** | attach to the container's process |
| **Debug container** | ephemeral container with an image picker (busybox, netshoot, distroless-debug), targeting a container's process namespace |
| **Node shell** | privileged pod on the node (only where the user may create one), cleaned up on close |
| **Logs** | the log viewer, detached |
| **Port-forwards** | the list of §7.8 |

Rules: shells and attach are refused in read-only mode (engine); every session start and end is audited; idle
sessions close after a configurable time; a dock tab that is not shown draws nothing.

---

## 10. Actions and confirmations

| Action | Kinds | Confirmation |
|---|---|---|
| Restart (rollout restart) | Deployment, StatefulSet, DaemonSet | list of targets |
| Scale | Deployment, StatefulSet, ReplicaSet | number field; typed when scaling to 0 |
| Delete (with force) | any | list; **typed** for bulk, for several clusters, or dangerous kinds (Namespace, CRD, Node, PV/PVC) |
| Cordon / Uncordon | Node | list |
| Suspend / Resume | CronJob, Flux objects | list |
| Trigger | CronJob | list |
| Helm rollback / uninstall | Helm release | revision picker / typed for uninstall |
| Port-forward, shell, attach, debug, node shell | pods, services, workloads, nodes | none (read-only refuses shells) |
| Copy names / YAML | any | none |

Flow:

```
 [Restart] on 3 marked rows (z1, z2, z3)
   ├─ engine access check per target ──► z2: denied ("you may not patch deployments in payments on z2")
   ├─ ConfirmChange modal:
   │     Restart 2 deployments in 2 clusters — 1 skipped (no permission)
   │     ▌z1  payments/api   uid 7f3c…
   │     ▌z3  payments/api   uid 91aa…
   │     ⓘ z2 skipped: you may not patch deployments in payments on z2
   │     [type "restart 2" to confirm]   (typed: several clusters)        [Cancel] [Restart]
   └─ results per target (toast + panel): z1 ✓ · z3 ✓   → each written to the audit log
```

Rules (k10s's): access checked before confirming; changes carry the object's uid (a recreated namesake is never hit);
never retried; results per target and cluster; read-only refuses in the engine; nothing is assumed about which
cluster is production.

---

## 11. Command palette and keyboard

**Palette (⌘K)**: resources (`pods`, `deploy`, CRDs), clusters and groups, namespaces, actions on the selection,
pages, recent views; fuzzy; k9s commands typed directly: `:po`, `:deploy payments`, `:ns kube-system`, `:ctx prod`,
`:can`, `:logs`, `:pf`, `:helm`, `:ocm`.

| Key | Action |
|---|---|
| `⌘K` / `:` | palette / command line |
| `j` `k`, `↑` `↓` | move selection |
| `⏎` | open details |
| `f` | full-screen details |
| `space`, `a` | mark, mark all |
| `/` | filter (table), search (YAML, logs) |
| `=` | compare |
| `+` | pin for compare |
| `l` | logs |
| `s` | shell |
| `p` | port-forward |
| `r` | restart · `S` scale · `⌫` delete (all confirmed) |
| `1`–`9`, `0` | favourite namespaces, all namespaces |
| `[` | collapse sidebar · `` ` `` dock |
| `?` | cheat sheet · hold `⌘`: hints on screen |

Shortcuts work in non-Latin layouts (key codes, not characters), and never fire while typing in a field.

---

## 12. States: loading, empty, errors, partial fleets

| State | Shown as |
|---|---|
| Connecting | cluster badge "connecting…" in the strip; table rows appear per cluster as each arrives (first data painted at once) |
| Cluster down / unreachable | badge ⚠ with the error; its rows greyed with "last seen 2m ago"; retry |
| Forbidden to list | strip above the table: "you may not list deployments in payments on z3" — never a wall of 403s |
| Not watched (limits) | under the table: namespaces not watched and why |
| Read-only refused | toast "read-only mode — nothing was sent", the action stays greyed |
| Empty (Show all off) | green "✓ Nothing failing — turn on Show all to list everything" (as in CaaS Monitoring) |
| Engine down | full-page banner; history pages (OpenSearch) keep working |
| Session expired | re-authentication through OSD; streams resume |

---

## 13. Links with CaaS Monitoring

Both apps stay separate plugins; links go both ways **through URLs only**.

| From Fleet Console | To CaaS Monitoring |
|---|---|
| cluster (home, picker, details header) | Clusters page filtered to it |
| node, pod (details header) | Nodes / Workloads pages filtered |
| Flux object | Flux page, object open |
| policy / constraint | Policies page, filtered (engine) |
| collector pod (namespace observability) | OpenTelemetry page, collector panel |
| Metrics (§7.9) | the fleet-level charts |

| From CaaS Monitoring (later, optional — changes the existing plugin, so only with approval) | To Fleet Console |
|---|---|
| any pod / node / workload / policy row | its details flyout |
| an alert | the object, on the relevant tab |
| Needs attention-like lists | the live Needs attention page |

Shared look (§5): the same top bar position and switches, tiles, badges, engine colours, flyouts and empty states, so
moving between the apps feels like one product.

---

## 14. Performance budget

| Measure | Target |
|---|---|
| First rows of a table | < 1 s after selecting the kind (warm discovery) |
| 10,000 rows across 4 clusters | scrolls at 60 fps; UI memory < 300 MB |
| Update latency | ≤ 33 ms batching + network |
| Log stream | 3,000 lines/s from 16 pods without dropped frames; 100,000 lines kept |
| Initial list of 100,000 objects | a few parallel pages, streamed and rendered as they arrive |
| Engine | one feed per (cluster, resource, scope, identity class); idle feeds evicted after 3 min; caps per user |
| Browser | virtualized grids and log list; adaptive recompute for big tables (≤ 4×/s above 5,000 rows) |

OUI's `OuiDataGrid` is virtualized; anything it can't do at this scale (row DOM reuse, adaptive recompute) is done in
`ResourceGrid` around it.

---

## 15. Phasing

| Phase | Scope |
|---|---|
| **1 — Read-only fleet browser** | engine (connections via OCM cluster-proxy, impersonation, feeds, views), shell, cluster/namespace pickers, resource tables for all kinds, details (Overview, YAML, Events, Relations), Needs attention, palette and keyboard, Fleet home |
| **2 — Logs, compare, permissions** | live logs with the query language, patterns, sources; Compare and pins; My permissions; History tab (OpenSearch) |
| **3 — Sessions and actions** | dock: shells, attach, debug, node shells; port-forwards; actions with confirmations; audit index and page; read-only policy |
| **4 — Fleet extras** | Helm; OCM pages; live Policies; Metrics page with OpenSearch history; historical logs (`fleet-logs-*`); links from CaaS Monitoring (with approval) |

---

## 16. Open decisions

| # | Decision | Options | Recommendation |
|---|---|---|---|
| 1 | Engine implementation | **Rust, reuse `k10s-core`** (fastest path, proven; AGPL-3.0 applies to the service) · Go + client-go (own code, permissive licences) | Rust/k10s-core if AGPL is acceptable for an internal service; else Go |
| 2 | Reaching member clusters | **OCM cluster-proxy** add-on (member-initiated tunnel, no inbound ports, fits the gRPC hardening) · direct API endpoints · both | cluster-proxy for OCM members, direct for non-OCM clusters |
| 3 | Acting as the user | **impersonation** from a hub credential per cluster · Entra token passthrough (AKS) | impersonation everywhere, passthrough where clusters trust Entra |
| 4 | Sign-in | OSD security plugin + OIDC (Entra ID) | required — the console is multi-user |
| 5 | Terminal transport | WebSocket straight to the engine with OSD-issued tickets · tunnelled through OSD | tickets (OSD's server isn't built for long-lived sockets) |
| 6 | Historical logs | add OTel `filelog` → `fleet-logs-*` · live only | live only first; history in phase 4 |
| 7 | Shared feeds between users | per user · per identity class | per user, shared only for cluster-scoped read-only kinds, until measured |
| 8 | Plugin name / location | `fleetConsole`, `opensearch-dashboards/fleet-console/` | as proposed |
