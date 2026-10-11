// kubectl-style YAML for display (read-only), without a YAML library.
const PLAIN = /^[A-Za-z_./][\w ./:@-]*$/;
const RESERVED = /^(true|false|yes|no|on|off|null|~|y|n)$/i;

function scalar(v: any): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  const s = String(v);
  if (s === '') return '""';
  if (s.includes('\n')) return s; // handled by the caller (block scalar)
  if (PLAIN.test(s) && !RESERVED.test(s) && !/^[\d.+-]/.test(s) && !s.endsWith(':') && !s.includes(': ') && !s.includes(' #') && !/\s$/.test(s)) return s;
  return JSON.stringify(s);
}

function block(s: string, indent: string) {
  return `|${s.endsWith('\n') ? '' : '-'}\n${s.replace(/\n$/, '').split('\n').map((l) => `${indent}${l}`).join('\n')}`;
}

function emit(v: any, indent: string, out: string[], key?: string, inList = false) {
  const lead = inList ? '' : indent;
  const k = key !== undefined ? `${/^[\w./-]+$/.test(key) ? key : JSON.stringify(key)}:` : '';
  if (Array.isArray(v)) {
    if (v.length === 0) return out.push(`${lead}${k}${k ? ' ' : ''}[]`);
    if (k) out.push(`${lead}${k}`);
    const childIndent = key !== undefined ? indent : indent;
    for (const item of v) {
      if (item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).length > 0) {
        const lines: string[] = [];
        emit(item, `${childIndent}  `, lines);
        lines[0] = `${childIndent}- ${lines[0].trimStart()}`;
        out.push(...lines);
      } else if (Array.isArray(item)) {
        const lines: string[] = [];
        emit(item, `${childIndent}  `, lines);
        out.push(`${childIndent}-`, ...lines);
      } else {
        out.push(`${childIndent}- ${typeof item === 'string' && item.includes('\n') ? block(item, `${childIndent}  `) : item && typeof item === 'object' ? '{}' : scalar(item)}`);
      }
    }
    return;
  }
  if (v && typeof v === 'object') {
    const entries = Object.entries(v);
    if (entries.length === 0) return out.push(`${lead}${k}${k ? ' ' : ''}{}`);
    if (k) out.push(`${lead}${k}`);
    const childIndent = k ? `${indent}  ` : indent;
    for (const [ck, cv] of entries) emit(cv, childIndent, out, ck);
    return;
  }
  const s = typeof v === 'string' && v.includes('\n') ? block(v, `${indent}  `) : scalar(v);
  out.push(`${lead}${k}${k ? ' ' : ''}${s}`);
}

export function toYaml(obj: any): string {
  const out: string[] = [];
  emit(obj, '', out);
  return out.join('\n');
}
