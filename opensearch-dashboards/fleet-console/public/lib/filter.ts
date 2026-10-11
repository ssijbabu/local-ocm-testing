// The table filter. Terms are ANDed:
//   app=web  tier!=db  env in (a,b)  env notin (a,b)  !label   labels, as kubectl -l
//   status:CrashLoop  node:worker-2                           a column contains the text
//   -status:Running  !status:Running                          a column does not contain it
//   nginx   -kube-system                                      any column or label contains / doesn't
import type { Row } from '../../common';

type Test = (r: Row) => boolean;

function tokens(q: string): string[] {
  const out: string[] = [];
  const re = /(\S+\s+(?:notin|in)\s+\([^)]*\))|("[^"]*")|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) out.push(m[0]);
  return out;
}

export function rowFilter(q: string): Test {
  const tests: Test[] = [];
  for (const raw of tokens(q.trim())) {
    const set = raw.match(/^([\w./-]+)\s+(in|notin)\s+\(([^)]*)\)$/);
    if (set) {
      const values = set[3].split(',').map((s) => s.trim());
      tests.push((r) => (set[2] === 'in' ? values.includes(r.labels[set[1]]) : !values.includes(r.labels[set[1]])));
      continue;
    }
    const sel = raw.match(/^([\w./-]+)(!=|==|=)(.*)$/);
    if (sel) {
      const [, k, op, v] = sel;
      tests.push((r) => (op === '!=' ? r.labels[k] !== v : r.labels[k] === v));
      continue;
    }
    const col = raw.match(/^([-!]?)([a-z]+):(.+)$/);
    if (col) {
      const [, not, name, value] = col;
      const v = value.replace(/^"|"$/g, '').toLowerCase();
      const has = (r: Row) => (r.cells[name]?.text ?? '').toLowerCase().includes(v);
      tests.push(not ? (r) => !has(r) : has);
      continue;
    }
    if (raw.startsWith('!') && raw.length > 1) {
      const k = raw.slice(1);
      tests.push((r) => !(k in r.labels));
      continue;
    }
    const negate = raw.startsWith('-') && raw.length > 1;
    const word = (negate ? raw.slice(1) : raw).replace(/^"|"$/g, '').toLowerCase();
    const has = (r: Row) => Object.values(r.cells).some((c) => c.text.toLowerCase().includes(word)) || Object.entries(r.labels).some(([k, v]) => `${k}=${v}`.toLowerCase().includes(word));
    tests.push(negate ? (r) => !has(r) : has);
  }
  return (r) => tests.every((t) => t(r));
}
