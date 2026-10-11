// The Logs page's query language, parsed the same way on the server (to query OpenSearch and filter
// what it can't express) and in the browser (to highlight matches).
//
//   timeout "connection refused"     lines containing both (case-insensitive)
//   -healthz -"GET /ready"           lines not containing these
//   /err(or)?\s+\d+/                 a regular expression (JavaScript syntax, case-insensitive)
//   pod:api-*  ns:shop  container:app  cluster:ocm-member1  stream:stderr  node:…
//                                    where the line came from (* is a wildcard)
//   level:error                      the level detected in the line (error, warn, info, debug)
//   status>=500  user=alice  msg~retry  method!=GET
//                                    fields of JSON or logfmt lines
//
// Terms are ANDed.

export type SourceField = 'cluster' | 'namespace' | 'pod' | 'container' | 'stream' | 'node';

export interface FieldFilter {
  field: string;
  op: '=' | '!=' | '>' | '<' | '>=' | '<=' | '~';
  value: string;
}

export interface LogQuery {
  include: string[];
  exclude: string[];
  regex: RegExp[];
  sources: Array<{ field: SourceField; value: string; negate: boolean }>;
  levels: string[];
  fields: FieldFilter[];
  errors: string[];
}

const SOURCE_ALIASES: Record<string, SourceField> = {
  cluster: 'cluster',
  ns: 'namespace',
  namespace: 'namespace',
  pod: 'pod',
  po: 'pod',
  container: 'container',
  c: 'container',
  stream: 'stream',
  node: 'node',
};

function tokens(q: string): string[] {
  const out: string[] = [];
  const re = /(-?"(?:[^"\\]|\\.)*")|(-?\/(?:[^/\\]|\\.)+\/)|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) out.push(m[0]);
  return out;
}

const unquote = (s: string) => s.slice(1, -1).replace(/\\(.)/g, '$1');

export function parseLogQuery(q: string): LogQuery {
  const out: LogQuery = { include: [], exclude: [], regex: [], sources: [], levels: [], fields: [], errors: [] };
  for (const raw of tokens(q ?? '')) {
    const negate = raw.startsWith('-') && raw.length > 1;
    const tok = negate ? raw.slice(1) : raw;
    if (tok.startsWith('"')) {
      (negate ? out.exclude : out.include).push(unquote(tok).toLowerCase());
      continue;
    }
    if (tok.startsWith('/') && tok.endsWith('/') && tok.length > 2) {
      try {
        out.regex.push(new RegExp(tok.slice(1, -1), 'i'));
      } catch (e: any) {
        out.errors.push(`Bad regular expression ${tok}: ${e.message}`);
      }
      continue;
    }
    const src = tok.match(/^([a-z]+):(.+)$/);
    if (src && SOURCE_ALIASES[src[1]]) {
      out.sources.push({ field: SOURCE_ALIASES[src[1]], value: src[2], negate });
      continue;
    }
    if (src && src[1] === 'level') {
      out.levels.push(...src[2].toLowerCase().split(','));
      continue;
    }
    const f = tok.match(/^([A-Za-z_@][\w.@-]*)(>=|<=|!=|=|>|<|~)(.*)$/);
    if (f) {
      const value = f[3].startsWith('"') && f[3].endsWith('"') && f[3].length > 1 ? unquote(f[3]) : f[3];
      out.fields.push({ field: f[1], op: f[2] as FieldFilter['op'], value });
      continue;
    }
    (negate ? out.exclude : out.include).push(tok.toLowerCase());
  }
  return out;
}

// What OpenSearch can't answer, checked line by line.
export const needsLineFilter = (q: LogQuery) => q.regex.length > 0 || q.levels.length > 0 || q.fields.length > 0;

// ── Lines ──────────────────────────────────────────────────────────────────────────────────

// Fields of a JSON object line, or of a logfmt line (key=value key2="quoted value").
export function lineFields(line: string): Record<string, any> | undefined {
  const s = line.trim();
  if (s.startsWith('{') && s.endsWith('}')) {
    try {
      const o = JSON.parse(s);
      if (o && typeof o === 'object') return flattenFields(o);
    } catch {
      /* not JSON */
    }
  }
  const re = /([\w.@/-]+)=("(?:[^"\\]|\\.)*"|\S*)/g;
  const out: Record<string, any> = {};
  let n = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    out[m[1]] = m[2].startsWith('"') ? unquote(m[2]) : m[2];
    n++;
  }
  return n >= 2 ? out : undefined;
}

function flattenFields(o: any, prefix = '', out: Record<string, any> = {}) {
  for (const [k, v] of Object.entries(o)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flattenFields(v, key, out);
    else out[key] = v;
  }
  return out;
}

const LEVEL_FIELDS = ['level', 'lvl', 'severity', 'log.level', 'loglevel', 'levelname'];

// The level of a line: a level field, a klog prefix (E1010 07:49:09…), or a level word.
export function lineLevel(line: string, fields?: Record<string, any>): 'error' | 'warn' | 'info' | 'debug' | undefined {
  const norm = (v: string) => {
    const l = v.toLowerCase();
    if (/^(err|error|fatal|panic|crit|critical|alert|emerg|e)$/.test(l)) return 'error';
    if (/^(warn|warning|w)$/.test(l)) return 'warn';
    if (/^(info|notice|i|information)$/.test(l)) return 'info';
    if (/^(debug|trace|d|verbose)$/.test(l)) return 'debug';
    return undefined;
  };
  for (const f of LEVEL_FIELDS) if (fields?.[f] !== undefined) {
    const l = norm(String(fields[f]));
    if (l) return l;
  }
  const klog = line.match(/^([EWIDF])\d{4} \d\d:\d\d:\d\d/);
  if (klog) return klog[1] === 'F' ? 'error' : (norm(klog[1]) as any);
  const word = line.match(/\b(ERROR|FATAL|PANIC|WARN(?:ING)?|INFO|DEBUG|TRACE)\b/i);
  if (word) return norm(word[1].replace(/^warning$/i, 'warn'));
  if (/\b(exception|traceback|failed|failure)\b/i.test(line)) return 'error';
  return undefined;
}

function fieldMatches(fields: Record<string, any> | undefined, f: FieldFilter): boolean {
  const v = fields?.[f.field];
  if (f.op === '!=') return v === undefined || String(v) !== f.value;
  if (v === undefined) return false;
  const s = String(v);
  switch (f.op) {
    case '=':
      return s === f.value || (f.value.includes('*') && new RegExp(`^${f.value.split('*').map(escapeRe).join('.*')}$`, 'i').test(s));
    case '~':
      try {
        return new RegExp(f.value, 'i').test(s);
      } catch {
        return false;
      }
    default: {
      const a = Number(s);
      const b = Number(f.value);
      if (!isFinite(a) || !isFinite(b)) return false;
      return f.op === '>' ? a > b : f.op === '<' ? a < b : f.op === '>=' ? a >= b : a <= b;
    }
  }
}

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Whether a line passes the parts of the query OpenSearch didn't check (text terms are checked again
// here too: OpenSearch matches words, the query means substrings).
export function lineMatches(q: LogQuery, line: string): boolean {
  const lower = line.toLowerCase();
  if (q.include.some((t) => !lower.includes(t))) return false;
  if (q.exclude.some((t) => lower.includes(t))) return false;
  if (q.regex.some((r) => !r.test(line))) return false;
  if (q.levels.length || q.fields.length) {
    const fields = lineFields(line);
    if (q.levels.length && !q.levels.includes(lineLevel(line, fields) ?? 'none')) return false;
    if (q.fields.some((f) => !fieldMatches(fields, f))) return false;
  }
  return true;
}

// Where a line matches the query's text terms and expressions, for highlighting: [start, end) pairs.
export function highlights(q: LogQuery, line: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const lower = line.toLowerCase();
  for (const t of q.include) {
    if (!t) continue;
    let i = lower.indexOf(t);
    while (i >= 0) {
      out.push([i, i + t.length]);
      i = lower.indexOf(t, i + t.length);
    }
  }
  for (const r of q.regex) {
    const g = new RegExp(r.source, 'gi');
    let m: RegExpExecArray | null;
    while ((m = g.exec(line)) && m[0].length > 0) out.push([m.index, m.index + m[0].length]);
  }
  out.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const h of out) {
    const last = merged[merged.length - 1];
    if (last && h[0] <= last[1]) last[1] = Math.max(last[1], h[1]);
    else merged.push([...h] as [number, number]);
  }
  return merged;
}
