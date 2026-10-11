// ⌘K: go to a kind, page, cluster, namespace or object; k9s commands typed directly (`:po`,
// `:deploy payments`, `:ns kube-system`, `:ctx ocm-hub`, `:logs`, `:helm`, `:ocm`). And the app's
// global keys, with `?` for the cheat sheet.
import React, { useEffect, useMemo, useState } from 'react';
import { EuiFieldText, EuiModal, EuiModalBody, EuiModalHeader, EuiModalHeaderTitle } from '@elastic/eui';
import { refKey } from '../../common';
import { get } from '../lib/api';
import { useCatalog } from '../lib/catalog';
import { MONO, clusterColor, theme } from '../lib/format';
import { useDebounced } from '../lib/hooks';
import { useFleet } from '../lib/state';

interface Option {
  key: string;
  group: string;
  label: string;
  hint?: string;
  run: () => void;
}

const PAGES: Array<{ path: string; label: string; aliases: string[] }> = [
  { path: '/', label: 'Home', aliases: ['home', 'fleet'] },
  { path: '/attention', label: 'Needs attention', aliases: ['attention', 'problems', 'pulses'] },
  { path: '/logs', label: 'Logs', aliases: ['logs', 'log'] },
  { path: '/events', label: 'Events', aliases: ['events', 'ev'] },
  { path: '/compare', label: 'Compare', aliases: ['compare', 'diff'] },
  { path: '/metrics', label: 'Metrics', aliases: ['metrics', 'top'] },
  { path: '/helm', label: 'Helm releases', aliases: ['helm'] },
  { path: '/flux', label: 'Flux', aliases: ['flux'] },
  { path: '/policies', label: 'Policies', aliases: ['policies', 'pol', 'violations'] },
  { path: '/otel', label: 'OpenTelemetry', aliases: ['otel', 'opentelemetry', 'collectors'] },
  { path: '/ocm', label: 'OCM', aliases: ['ocm'] },
  { path: '/settings', label: 'Settings', aliases: ['settings', 'prefs'] },
];

function score(text: string, q: string) {
  const t = text.toLowerCase();
  if (!q) return 1;
  if (t === q) return 100;
  if (t.startsWith(q)) return 50;
  if (t.includes(q)) return 20;
  // Fuzzy: every letter in order.
  let i = 0;
  for (const ch of t) if (ch === q[i]) i++;
  return i === q.length ? 5 : 0;
}

export function CommandPalette() {
  const fleet = useFleet();
  const { paletteOpen, setPaletteOpen, navigate, setScope, openObject, pins } = fleet;
  const { kinds, clusters } = useCatalog();
  const [q, setQ] = useState('');
  const [cursor, setCursor] = useState(0);
  const [found, setFound] = useState<Array<{ key: string; kind: string; ref: any }>>([]);
  const [namespaces, setNamespaces] = useState<string[]>([]);
  const debounced = useDebounced(q, 200);

  useEffect(() => {
    if (!paletteOpen) return;
    setQ((window as any).__fleetPalettePrefill ?? '');
    (window as any).__fleetPalettePrefill = undefined;
    setCursor(0);
    get<{ namespaces: Array<{ name: string }> }>('namespaces')
      .then((r) => setNamespaces(r.namespaces.map((n) => n.name)))
      .catch(() => undefined);
  }, [paletteOpen]);

  useEffect(() => {
    const term = debounced.trim();
    if (!paletteOpen || term.startsWith(':') || term.length < 2) {
      setFound([]);
      return;
    }
    let live = true;
    get<{ results: any[] }>('search', { q: term, clusters: fleet.clusters.join(',') })
      .then((r) => live && setFound(r.results))
      .catch(() => live && setFound([]));
    return () => {
      live = false;
    };
  }, [debounced, paletteOpen]);

  const close = () => setPaletteOpen(false);
  const kindByAlias = useMemo(() => {
    const m = new Map<string, string>();
    kinds.forEach((k) => {
      m.set(k.resource, k.resource);
      m.set(k.kind.toLowerCase(), k.resource);
      (k.aliases ?? []).forEach((a) => m.set(a, k.resource));
    });
    return m;
  }, [kinds]);

  // `:cmd arg`
  const command = (text: string): Option | undefined => {
    const [cmd, ...args] = text.slice(1).trim().split(/\s+/);
    const arg = args.join(' ');
    if (!cmd) return undefined;
    if (cmd === 'ns') return { key: 'cmd', group: 'Command', label: arg ? `Namespace ${arg}` : 'All namespaces', run: () => setScope({ namespaces: arg ? arg.split(',') : [] }) };
    if (cmd === 'ctx' || cmd === 'cluster') return { key: 'cmd', group: 'Command', label: arg ? `Cluster ${arg}` : 'All clusters', run: () => setScope({ clusters: arg ? arg.split(',') : [] }) };
    const page = PAGES.find((p) => p.aliases.includes(cmd));
    if (page) return { key: 'cmd', group: 'Command', label: page.label, run: () => navigate(page.path) };
    const resource = kindByAlias.get(cmd.toLowerCase());
    if (resource) {
      return {
        key: 'cmd',
        group: 'Command',
        label: `${kinds.find((k) => k.resource === resource)?.label ?? resource}${arg ? ` in ${arg}` : ''}`,
        run: () => {
          if (arg) setScope({ namespaces: arg.split(',') });
          navigate(`/r/${resource}`, arg ? { ns: arg } : {});
        },
      };
    }
    return undefined;
  };

  const options: Option[] = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (term.startsWith(':')) {
      const c = command(term);
      if (c) return [c];
      // Not a full command yet: the commands it could become.
      const typed = term.slice(1).split(/\s+/)[0];
      const all: Array<[string, string]> = [
        ['ns', 'namespace (:ns kube-system, :ns a,b; :ns alone = all)'],
        ['ctx', 'cluster (:ctx ocm-hub; :ctx alone = all)'],
        ...PAGES.map((p): [string, string] => [p.aliases[0], p.label]),
        ...kinds.filter((k) => k.aliases?.length).map((k): [string, string] => [k.aliases![0], `${k.label} (add a namespace: :${k.aliases![0]} payments)`]),
      ];
      return all
        .filter(([cmd]) => cmd.startsWith(typed))
        .slice(0, 30)
        .map(([cmd, hint]) => ({ key: `hint:${cmd}`, group: 'Commands', label: `:${cmd}`, hint, run: () => command(`:${cmd}`)?.run() }));
    }
    const out: Array<Option & { s: number }> = [];
    for (const p of PAGES) {
      const s = Math.max(score(p.label, term), ...p.aliases.map((a) => score(a, term)));
      if (s) out.push({ key: `page:${p.path}`, group: 'Pages', label: p.label, s: s + 1, run: () => navigate(p.path) });
    }
    for (const k of kinds) {
      const s = Math.max(score(k.label, term), score(k.kind, term), ...(k.aliases ?? []).map((a) => score(a, term) * 1.5));
      if (s) out.push({ key: `kind:${k.resource}`, group: 'Kinds', label: k.label, hint: `${k.group || 'core'}${k.aliases?.length ? ` · :${k.aliases[0]}` : ''}`, s, run: () => navigate(`/r/${k.resource}`) });
    }
    for (const c of clusters) {
      const s = score(c.name, term);
      if (s && term) out.push({ key: `cluster:${c.name}`, group: 'Clusters', label: c.name, hint: `only this cluster · ${c.group}`, s: s - 1, run: () => setScope({ clusters: [c.name] }) });
    }
    for (const n of namespaces) {
      const s = score(n, term);
      if (s && term) out.push({ key: `ns:${n}`, group: 'Namespaces', label: n, hint: 'only this namespace', s: s - 2, run: () => setScope({ namespaces: [n] }) });
    }
    if (!term)
      pins.forEach((p) => out.push({ key: `pin:${refKey(p)}`, group: 'Pinned', label: `${p.namespace ? `${p.namespace}/` : ''}${p.name}`, hint: `${p.resource} · ${p.cluster}`, s: 0.5, run: () => openObject(p) }));
    const sorted = out.sort((a, b) => b.s - a.s).slice(0, term ? 30 : 40);
    const objs: Option[] = found.slice(0, 30).map((f) => ({
      key: `obj:${f.key}`,
      group: 'Objects',
      label: `${f.ref.namespace ? `${f.ref.namespace}/` : ''}${f.ref.name}`,
      hint: `${f.kind} · ${f.ref.cluster}`,
      run: () => openObject(f.ref),
    }));
    return [...sorted, ...objs];
  }, [q, kinds, clusters, namespaces, found, pins]);

  if (!paletteOpen) return null;
  const choose = (o?: Option) => {
    if (!o) return;
    close();
    o.run();
  };
  let lastGroup = '';
  return (
    <EuiModal onClose={close} style={{ width: 640, maxWidth: '90vw' }} initialFocus="[data-test-subj=fleetPaletteInput]">
      <EuiModalBody>
        <div style={{ height: 16 }} />
        <EuiFieldText
          fullWidth
          autoFocus
          placeholder="Kinds, pages, clusters, namespaces, objects… or :po · :deploy payments · :ns kube-system · :ctx ocm-hub"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setCursor(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setCursor((c) => Math.min(options.length - 1, c + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setCursor((c) => Math.max(0, c - 1));
            } else if (e.key === 'Tab' && options[cursor]?.key.startsWith('hint:')) {
              e.preventDefault();
              setQ(`${options[cursor].label} `);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              choose(options[cursor]);
            }
          }}
          data-test-subj="fleetPaletteInput"
        />
        <div style={{ maxHeight: 420, overflowY: 'auto', marginTop: 8 }}>
          {options.length === 0 && <div style={{ padding: 12, color: theme.euiTextSubduedColor, fontSize: 13 }}>{q.startsWith(':') ? 'No such command — try :po, :deploy, :ns, :ctx, :logs' : 'Nothing matches'}</div>}
          {options.map((o, i) => {
            const header = o.group !== lastGroup ? o.group : undefined;
            lastGroup = o.group;
            return (
              <React.Fragment key={o.key}>
                {header && <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, color: theme.euiTextSubduedColor, padding: '8px 8px 2px' }}>{header}</div>}
                <div
                  onMouseEnter={() => setCursor(i)}
                  onClick={() => choose(o)}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 4, cursor: 'pointer', background: i === cursor ? theme.euiFocusBackgroundColor ?? theme.euiColorLightShade : undefined }}
                >
                  {o.group === 'Clusters' && <span style={{ width: 3, height: 14, background: clusterColor(o.label) }} />}
                  <span style={{ fontFamily: o.group === 'Objects' || o.group === 'Namespaces' || o.group === 'Pinned' ? MONO : undefined, fontSize: 13 }}>{o.label}</span>
                  <span style={{ flex: 1 }} />
                  {o.hint && <span style={{ fontSize: 11, color: theme.euiTextSubduedColor }}>{o.hint}</span>}
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </EuiModalBody>
    </EuiModal>
  );
}

const KEYS: Array<[string, string]> = [
  ['⌘K / Ctrl+K', 'Go to (palette)'],
  [':', 'Command line (:po, :deploy ns, :ns name, :ctx cluster, :logs, :helm, :ocm)'],
  ['j k / ↑ ↓', 'Move in a table'],
  ['g / G', 'First / last row'],
  ['⏎', 'Open details'],
  ['space / a', 'Mark the row / mark all'],
  ['⇧-click', 'Mark a row'],
  ['⌥-click', 'Copy a cell'],
  ['c', 'Copy names (marked, or the row)'],
  ['/', 'Filter the table'],
  ['=', 'Compare with its copies in other clusters'],
  ['+', 'Pin for Compare'],
  ['f', 'Full-screen details'],
  ['y / l', 'Details: YAML / Logs tab'],
  ['Esc', 'Close'],
  ['1–9 / 0', 'Favourite namespace / all namespaces'],
  ['[', 'Hide or show the sidebar'],
  ['?', 'This cheat sheet'],
];

export function KeyboardHelp() {
  const { helpOpen, setHelpOpen } = useFleet();
  if (!helpOpen) return null;
  return (
    <EuiModal onClose={() => setHelpOpen(false)} style={{ width: 560 }}>
      <EuiModalHeader>
        <EuiModalHeaderTitle>
          <span style={{ fontSize: 15 }}>Keyboard</span>
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 13 }}>
          <tbody>
            {KEYS.map(([k, v]) => (
              <tr key={k} style={{ borderBottom: `1px solid ${theme.euiBorderColor}` }}>
                <td style={{ padding: '5px 12px 5px 0', fontFamily: MONO, whiteSpace: 'nowrap' }}>{k}</td>
                <td style={{ padding: '5px 0' }}>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ fontSize: 12, color: theme.euiTextSubduedColor, marginTop: 10 }}>Keys never fire while typing in a field.</div>
      </EuiModalBody>
    </EuiModal>
  );
}

export function useGlobalKeys() {
  const { setPaletteOpen, setHelpOpen, prefs, setScope } = useFleet();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.code === 'KeyK') {
        e.preventDefault();
        setPaletteOpen(true);
        return;
      }
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ':') {
        e.preventDefault();
        (window as any).__fleetPalettePrefill = ':';
        setPaletteOpen(true);
      } else if (e.key === '?') {
        setHelpOpen(true);
      } else if (/^Digit[0-9]$/.test(e.code) && !e.shiftKey) {
        const n = Number(e.code.slice(5));
        if (n === 0) setScope({ namespaces: [] });
        else if (prefs.favourites[n - 1]) setScope({ namespaces: [prefs.favourites[n - 1]] });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prefs.favourites, setScope]);
}
