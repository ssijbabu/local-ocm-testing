// The shell: header (logo, tabs, data badge, live clock, search) and the pages.
import React, { useEffect, useState } from 'react';
import { Redirect, Route, Router, Switch, useHistory, useLocation } from 'react-router-dom';
import type { ScopedHistory } from '../../../../src/core/public';
import type { FleetResponse } from '../../common';
import { get, useLive } from '../lib/api';
import { C, MONO, SANS } from '../lib/theme';
import { FleetPage } from '../pages/FleetPage';
import { ClusterPage } from '../pages/ClusterPage';
import { ClustersPage } from '../pages/ClustersPage';
import { PoliciesPage } from '../pages/PoliciesPage';
import { ChangesPage } from '../pages/ChangesPage';
import { KeyPage } from '../pages/KeyPage';

export const FleetContext = React.createContext<{ fleet?: FleetResponse; error?: string }>({});

function Logo() {
  return (
    <svg width={28} height={28} viewBox="0 0 32 32">
      <polygon points="16,3 28,9.5 16,16 4,9.5" fill="#7d9be3" />
      <polygon points="4,9.5 16,16 16,29 4,22.5" fill="#4a6cc4" />
      <polygon points="28,9.5 16,16 16,29 28,22.5" fill="#33539f" />
    </svg>
  );
}

function Clock({ fresh }: { fresh: boolean }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontFamily: MONO, fontSize: 13, color: C.text, whiteSpace: 'nowrap' }}>
      <span style={{ width: 8, height: 8, borderRadius: '50%', background: fresh ? C.ok : C.nodeNotReady }} />
      {fresh ? 'Live' : 'Stale'} · {now.toISOString().slice(11, 16)} UTC
    </span>
  );
}

type Hit = { kind: string; label: string; detail: string; go: string };

function Search() {
  const { fleet } = React.useContext(FleetContext);
  const history = useHistory();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const term = q.trim().toLowerCase();
    if (term.length < 2) return setHits([]);
    const local: Hit[] = [];
    for (const c of fleet?.clusters ?? []) {
      if (c.name.toLowerCase().includes(term)) local.push({ kind: 'Cluster', label: c.name, detail: `${c.role} · ${c.kubernetes} · ${c.nodes.length} nodes`, go: `/cluster/${c.name}` });
    }
    setHits(local);
    let live = true;
    const t = window.setTimeout(() => {
      get<{ results: Array<{ cluster: string; kind: string; namespace: string; name: string; node?: string }> }>('search', { q: term }).then((r) => {
        if (!live) return;
        setHits([
          ...local,
          ...r.results.map((x) => ({
            kind: x.kind,
            label: `${x.namespace ? `${x.namespace}/` : ''}${x.name}`,
            detail: `${x.cluster}${x.node && x.kind !== 'Node' ? ` · on ${x.node}` : ''}`,
            go: `/cluster/${x.cluster}${x.node ? `?node=${encodeURIComponent(x.node)}` : ''}`,
          })),
        ]);
      });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [q, fleet]);
  return (
    <div style={{ position: 'relative' }}>
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 200)}
        placeholder="Search clusters, nodes, workloads"
        data-test-subj="atlasSearch"
        style={{ width: 260, height: 38, padding: '0 12px', borderRadius: 10, border: `1px solid ${C.border}`, background: C.card, color: C.text, fontSize: 13.5, fontFamily: SANS, outline: 'none' }}
      />
      {open && hits.length > 0 && (
        <div style={{ position: 'absolute', right: 0, top: 44, width: 380, maxHeight: 420, overflowY: 'auto', background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, boxShadow: '0 8px 24px rgba(15,23,42,.16)', zIndex: 20 }}>
          {hits.map((h, i) => (
            <div
              key={i}
              onMouseDown={() => {
                history.push(h.go);
                setOpen(false);
                setQ('');
              }}
              style={{ padding: '9px 14px', cursor: 'pointer', borderBottom: `1px solid ${C.border}` }}
            >
              <div style={{ fontSize: 13.5 }}>
                <span style={{ fontSize: 11, color: C.subdued, marginRight: 8 }}>{h.kind}</span>
                <span style={{ fontFamily: MONO }}>{h.label}</span>
              </div>
              <div style={{ fontSize: 12, color: C.subdued }}>{h.detail}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const TABS = [
  { path: '/', label: 'Fleet' },
  { path: '/clusters', label: 'Clusters' },
  { path: '/policies', label: 'Policies' },
  { path: '/changes', label: 'Changes' },
  { path: '/key', label: 'Key' },
];

function Header() {
  const history = useHistory();
  const location = useLocation();
  const { fleet } = React.useContext(FleetContext);
  const fresh = !!fleet && fleet.clusters.some((c) => c.reporting);
  const inCluster = location.pathname.startsWith('/cluster/');
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 24, height: 68, padding: '0 24px', background: C.card, borderBottom: `1px solid ${C.border}` }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }} onClick={() => history.push('/')}>
        <Logo />
        <span style={{ fontSize: 20, fontWeight: 700, letterSpacing: -0.2 }}>Fleet Atlas</span>
      </div>
      {inCluster ? (
        <div style={{ fontSize: 15 }}>
          <a onClick={() => history.push('/')} style={{ cursor: 'pointer', color: C.textLink }}>
            Fleet
          </a>
          <span style={{ color: C.subdued, margin: '0 8px' }}>/</span>
          <b>{decodeURIComponent(location.pathname.split('/')[2] ?? '')}</b>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 6 }}>
          {TABS.map((t) => {
            const active = t.path === '/' ? location.pathname === '/' : location.pathname.startsWith(t.path);
            return (
              <div
                key={t.path}
                onClick={() => history.push(t.path)}
                data-test-subj={`atlasTab-${t.label}`}
                style={{ padding: '8px 14px', borderRadius: 8, cursor: 'pointer', fontSize: 15, fontWeight: active ? 600 : 400, background: active ? '#e1e8fa' : undefined, color: active ? '#1d3f99' : C.text }}
              >
                {t.label}
              </div>
            );
          })}
        </div>
      )}
      <div style={{ flex: 1 }} />
      <span title="Everything on the map comes from the OpenTelemetry collectors' data in OpenSearch" style={{ fontFamily: MONO, fontSize: 12.5, padding: '4px 9px', borderRadius: 6, background: '#e6f0ff', color: '#1d3f99' }}>
        OpenTelemetry data
      </span>
      <Clock fresh={fresh} />
      {!inCluster && <Search />}
    </div>
  );
}

function Shell() {
  // The fleet, shared by every page and refreshed every 30 s.
  const { data, error } = useLive<FleetResponse>('fleet', {}, 30);
  useEffect(() => {
    document.body.classList.add('fleetAtlas');
    return () => document.body.classList.remove('fleetAtlas');
  }, []);
  return (
    <FleetContext.Provider value={{ fleet: data, error }}>
      <div style={{ minHeight: 'calc(100vh - 100px)', background: C.page, color: C.text, fontFamily: SANS, lineHeight: 1.45, fontSize: 14 }}>
        <Header />
        <div style={{ padding: 24 }}>
          <Switch>
            <Route path="/" exact component={FleetPage} />
            <Route path="/cluster/:name" component={ClusterPage} />
            <Route path="/clusters" component={ClustersPage} />
            <Route path="/policies" component={PoliciesPage} />
            <Route path="/changes" component={ChangesPage} />
            <Route path="/key" component={KeyPage} />
            <Redirect to="/" />
          </Switch>
        </div>
      </div>
    </FleetContext.Provider>
  );
}

export function App({ history }: { history: ScopedHistory }) {
  return (
    <Router history={history}>
      <Shell />
    </Router>
  );
}
