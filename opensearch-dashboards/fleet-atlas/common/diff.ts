// Field-level comparison of Kubernetes objects, for Compare (copies across clusters) and History
// (versions of one object over time). Objects are flattened into dotted paths; lists of objects with a
// `name` (containers, env, ports, volumes, conditions by `type`) are keyed by it, so one inserted item
// doesn't make every item after it look changed.

export type Flat = Map<string, string>;

const KEYS = ['name', 'type', 'mountPath', 'containerPort', 'key'];

// The field that identifies an item of this list, if every item has one (and they are unique).
function listKey(items: any[]): string | undefined {
  for (const k of KEYS) {
    if (items.length > 0 && items.every((i) => i && typeof i === 'object' && i[k] !== undefined)) {
      const values = new Set(items.map((i) => String(i[k])));
      if (values.size === items.length) return k;
    }
  }
  return undefined;
}

function walk(value: any, path: string, out: Flat) {
  if (value === null || value === undefined) {
    out.set(path, String(value));
  } else if (Array.isArray(value)) {
    if (value.length === 0) {
      out.set(path, '[]');
      return;
    }
    const key = listKey(value);
    value.forEach((item, i) => walk(item, key ? `${path}[${String(item[key])}]` : `${path}[${i}]`, out));
  } else if (typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      out.set(path, '{}');
      return;
    }
    for (const [k, v] of entries) walk(v, path ? `${path}.${k}` : k, out);
  } else {
    out.set(path, String(value));
  }
}

export function flatten(obj: any): Flat {
  const out: Flat = new Map();
  walk(obj, '', out);
  return out;
}

// Fields that always differ between copies or versions, hidden unless asked for.
const NOISY = [
  /^metadata\.(uid|resourceVersion|generation|creationTimestamp|selfLink|managedFields|ownerReferences\[.*\]\.uid)/,
  /^metadata\.annotations\.(kubectl\.kubernetes\.io\/last-applied-configuration|deployment\.kubernetes\.io\/revision)/,
  /^metadata\.labels\.(pod-template-hash|controller-revision-hash)/,
  /\.(lastTransitionTime|lastUpdateTime|lastProbeTime|lastHeartbeatTime|observedGeneration|startedAt|finishedAt|startTime)$/,
  /^spec\.template\.metadata\.annotations\.kubectl\.kubernetes\.io\/restartedAt/,
];

export const isNoisy = (path: string) => NOISY.some((re) => re.test(path));
export const isStatus = (path: string) => path === 'status' || path.startsWith('status.');

export interface DiffRow {
  path: string;
  // One value per object; undefined when the object doesn't have the field.
  values: Array<string | undefined>;
  // The index of each value's object whose value differs from the majority.
  odd: number[];
  noisy: boolean;
  status: boolean;
}

// The fields whose values differ between the objects (all fields with `all`).
export function compareObjects(objects: any[], opts: { all?: boolean } = {}): DiffRow[] {
  const flats = objects.map((o) => flatten(o));
  const paths = new Set<string>();
  flats.forEach((f) => f.forEach((_, p) => paths.add(p)));
  const rows: DiffRow[] = [];
  for (const path of Array.from(paths).sort()) {
    const values = flats.map((f) => f.get(path));
    const distinct = new Set(values.map((v) => v ?? '\u0000absent'));
    if (!opts.all && distinct.size <= 1) continue;
    // The majority value; objects with another value are the odd ones out.
    const counts = new Map<string, number>();
    values.forEach((v) => counts.set(v ?? '\u0000absent', (counts.get(v ?? '\u0000absent') ?? 0) + 1));
    const majority = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
    const tie = Array.from(counts.values()).filter((n) => n === counts.get(majority!)).length > 1;
    const odd = distinct.size <= 1 || tie ? [] : values.map((v, i) => ((v ?? '\u0000absent') !== majority ? i : -1)).filter((i) => i >= 0);
    rows.push({ path, values, odd, noisy: isNoisy(path), status: isStatus(path) });
  }
  return rows;
}

export interface Change {
  path: string;
  before?: string;
  after?: string;
}

// What changed from one version of an object to the next (noise left out).
export function changes(before: any, after: any): Change[] {
  return compareObjects([before, after])
    .filter((r) => !r.noisy)
    .map((r) => ({ path: r.path, before: r.values[0], after: r.values[1] }));
}

// Secret-like values are never shown: environment values taken from secrets are references only, and
// Secrets are not collected at all. This masks values of keys that look like credentials.
const SECRETISH = /(password|passwd|secret|token|apikey|api_key|private[_-]?key|credential)/i;
export const maskValue = (path: string, value: string | undefined) => (value !== undefined && SECRETISH.test(path) ? '•••' : value);
