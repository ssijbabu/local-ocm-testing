# Fleet Map

An OpenSearch Dashboards plugin that draws the fleet's Kubernetes objects and how they connect, as an
interactive graph — after Headlamp's Map, built with [React Flow](https://reactflow.dev) (`@xyflow/react`)
and laid out with [ELK](https://eclipse.dev/elk/) (elkjs): groups and their contents in one pass, every edge
routed orthogonally around the boxes, room kept for labels; a group's unconnected objects are packed in a
block beside the rest. Maps over 1,500 objects fall back to dagre (curved edges). *Rearrange* lays it out again. Read-only; everything comes from the OpenTelemetry collectors' `k8sobjects`
pulls in OpenSearch (`ss4o_logs-*`), the same data Fleet Console and Fleet Atlas use.

- **Toolbar** — clusters, namespaces, *Group* (namespace, instance, node, cluster, none), search
  (name, kind, namespace or a label `k=v`), *Only problems*, and *Sources*: which kinds are drawn,
  by group (Workloads, Network, Storage, Configuration, Scaling, Security, Flux, Cluster).
- **Edges** — owners (Deployment → ReplicaSet → Pod), Service → Pods (selector), Ingress → Service,
  HPA → target, PDB / NetworkPolicy → Pods, workload → ConfigMap / Secret / PVC / ServiceAccount
  (from the pod template, drawn once from the top of the chain), PVC → PV → StorageClass,
  Pod → Node, RoleBinding → Role / ServiceAccount, HelmRelease / Kustomization → what they installed
  and their sources.
- **Groups** — framed and collapsible; groups over 60 objects start collapsed into a summary.
  Cluster-scoped objects take their neighbours' group where that makes sense (a PV goes with its claim).
- **Details** — click an object: its state, a few facts, labels, every connection (click one to go
  there), and *Open in Fleet Console*.
- Secrets are never collected: a referenced Secret is a dashed box. ConfigMap values are never
  collected: only key names show.

## Network

The second map (**Network**, `/network`) shows how traffic gets in and where it may go, left to right:
outside the cluster → LoadBalancer / NodePort Services and the ingress controller for each Ingress class
→ Ingresses (host / path → port) → Services (port → targetPort, endpoints ready) → workloads (pods folded
into their Deployment / StatefulSet / DaemonSet / Job; *Individual pods* shows them one by one). Service
→ workload comes from the EndpointSlices (the selector when there are none); ExternalName Services point at
their DNS name. Dashed green edges are NetworkPolicy rules: who may reach a workload and on which ports
(`allows 8080/tcp`), and where it may go (`egress 53/udp`). Peers are workloads, whole namespaces, IP blocks
or *Anyone*; a policy on every pod is drawn from its namespace. Workloads show *ingress restricted* / *denied*
(and egress) from the policies that select them. *Layers* turns entry points, policies, EndpointSlices,
individual pods and *Only connected objects* on and off.

Every choice is in the URL (`?clusters=&ns=&group=&kinds=&q=&problems=&sel=`), so a view can be shared.

API: `GET /api/fleet_map/scope` (clusters and namespaces), `GET /api/fleet_map/map?clusters=&namespaces=&kinds=`,
`GET /api/fleet_map/network?clusters=&namespaces=&layers=`.
Built by `scripts/build-opensearch-dashboards-image.sh` (Dockerfile stage `build-map`); React Flow and dagre
come from the OSD source tree, which already ships them.
