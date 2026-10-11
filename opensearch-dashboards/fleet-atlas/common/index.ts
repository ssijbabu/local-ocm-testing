// Fleet Atlas: the fleet as an isometric map — one platform per cluster, one block per node — drawn
// from what the OpenTelemetry collectors write to OpenSearch.
export const PLUGIN_ID = 'fleetAtlas';
export const PLUGIN_NAME = 'Fleet Atlas';
export const API_BASE = '/api/fleet_atlas';

export type Tone = 'healthy' | 'warning' | 'critical' | 'neutral';

export interface AtlasNode {
  name: string;
  pool: string;
  ready: 'True' | 'False' | 'Unknown';
  controlPlane: boolean;
  cordoned: boolean;
  // Share of allocatable CPU in use, 0–1 (undefined: no metric yet).
  cpu?: number;
  memory?: number;
  kubelet: string;
  instanceType?: string;
  zone?: string;
  // Conditions that are not as they should be (Ready≠True, *Pressure≠False).
  badConditions: string[];
  readySince?: string;
}

export interface AtlasCluster {
  name: string;
  role: 'hub' | 'member';
  environment: string;
  region?: string;
  kubernetes: string;
  lastSeen: number;
  reporting: boolean;
  nodes: AtlasNode[];
  pools: Array<{ name: string; nodes: number; ready: number; instanceType?: string }>;
  ocm?: { accepted: boolean; joined: string; available: string; ocmVersion?: string };
  policy: { gatekeeper: number; kyverno: number; dryrunOnly: boolean };
  telemetry: { recordsPerSec: number; logsPerSec: number; metricsPerSec: number };
  lifecycle: { behind: boolean; newest: string; skew: string[] };
  changes?: number;
}

export interface Attention {
  cluster: string;
  kind: 'node' | 'policy' | 'lifecycle' | 'telemetry' | 'ocm';
  tone: Tone;
  title: string;
  detail: string;
  since?: string;
  node?: string;
}

export interface FleetResponse {
  hub: string;
  generatedAt: number;
  clusters: AtlasCluster[];
  attention: Attention[];
  pipeline: { recordsPerSec: number; dropped: number; queue: number; queueCapacity: number; exporterSentPerSec: number };
}

export interface Change {
  time: string;
  cluster: string;
  kind: string;
  namespace: string;
  name: string;
  // 'change': fields of the object changed (before → after); 'event': a Kubernetes event.
  type: 'change' | 'event';
  tone: Tone;
  title: string;
  detail: string;
  fields?: Array<{ path: string; before?: string; after?: string }>;
}
