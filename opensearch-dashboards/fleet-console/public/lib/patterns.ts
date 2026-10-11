// Log lines grouped by template: variable parts (numbers, ids, addresses, quoted strings, times)
// replaced by <*>, so "the same message with different values" counts as one pattern.
const RULES: Array<[RegExp, string]> = [
  [/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g, '<time>'],
  [/\b[EWIDF]\d{4} \d{2}:\d{2}:\d{2}\.\d+\b/g, '<klog>'],
  [/\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g, '<time>'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>'],
  [/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, '<ip>'],
  [/\b[0-9a-f]{12,}\b/gi, '<hex>'],
  [/"(?:[^"\\]|\\.){0,200}"/g, '"<*>"'],
  [/'(?:[^'\\]|\\.){0,200}'/g, "'<*>'"],
  [/\b[a-z0-9]+(?:-[a-z0-9]+)*-[a-z0-9]{5,10}-[a-z0-9]{5}\b/g, '<pod>'],
  [/\b\d+(?:\.\d+)?(?:ms|s|m|h|µs|us|ns|Ki|Mi|Gi|KB|MB|GB|%)?\b/g, '<n>'],
];

export function template(line: string): string {
  let s = line.length > 600 ? line.slice(0, 600) : line;
  for (const [re, rep] of RULES) s = s.replace(re, rep);
  return s.replace(/\s+/g, ' ').trim();
}

export interface Pattern<T> {
  template: string;
  count: number;
  sample: T;
  byCluster: Record<string, number>;
  first: string;
  last: string;
  errors: number;
}

export function patterns<T extends { line: string; cluster: string; time: string; level?: string }>(lines: T[]): Array<Pattern<T>> {
  const map = new Map<string, Pattern<T>>();
  for (const l of lines) {
    const t = template(l.line);
    let p = map.get(t);
    if (!p) {
      p = { template: t, count: 0, sample: l, byCluster: {}, first: l.time, last: l.time, errors: 0 };
      map.set(t, p);
    }
    p.count++;
    p.byCluster[l.cluster] = (p.byCluster[l.cluster] ?? 0) + 1;
    if (l.time < p.first) p.first = l.time;
    if (l.time > p.last) p.last = l.time;
    if (l.level === 'error') p.errors++;
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count);
}
