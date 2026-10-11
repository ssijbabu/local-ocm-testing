// The resource catalog: the kinds the collectors report, by category, plus the fleet pages and tools.
import React, { useEffect, useMemo, useState } from 'react';
import { EuiFieldSearch, EuiIcon } from '@elastic/eui';
import { useLocation } from 'react-router-dom';
import { useCatalog } from '../lib/catalog';
import { theme } from '../lib/format';
import { usePersistent, useFleet } from '../lib/state';

interface Item {
  path: string;
  label: string;
  icon?: string;
  hint?: string;
  muted?: boolean;
  badge?: number;
}

// Row spacing per density (Settings → Preferences → Sidebar).
const SPACING = {
  compact: { item: '4px 10px 4px 14px', font: 13, section: '6px 10px', gap: 6 },
  comfortable: { item: '7px 12px 7px 16px', font: 14, section: '10px 12px 6px', gap: 10 },
};

function NavItem({ item, active, onClick, density }: { item: Item; active: boolean; onClick: () => void; density: keyof typeof SPACING }) {
  return (
    <div
      onClick={onClick}
      title={item.hint}
      data-test-subj={`fleetNav-${item.path}`}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: SPACING[density].item,
        fontSize: SPACING[density].font,
        cursor: 'pointer',
        borderLeft: `3px solid ${active ? theme.euiColorPrimary : 'transparent'}`,
        background: active ? theme.euiFocusBackgroundColor ?? theme.euiColorLightestShade : undefined,
        color: item.muted ? theme.euiTextSubduedColor : active ? theme.euiColorPrimaryText : theme.euiTextColor,
        fontWeight: active ? 600 : undefined,
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      }}
    >
      {item.icon && <EuiIcon type={item.icon} size="s" />}
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</span>
      {!!item.badge && <span style={{ fontSize: 11, padding: '0 6px', borderRadius: 8, background: theme.euiColorLightShade }}>{item.badge}</span>}
    </div>
  );
}

function Section({ title, children, collapsed, onToggle, density }: { title: string; children: React.ReactNode; collapsed: boolean; onToggle: () => void; density: keyof typeof SPACING }) {
  return (
    <div style={{ marginBottom: SPACING[density].gap }}>
      <div
        onClick={onToggle}
        style={{ display: 'flex', alignItems: 'center', gap: 4, padding: SPACING[density].section, fontSize: 11, letterSpacing: 0.5, textTransform: 'uppercase', fontWeight: 700, color: theme.euiTextSubduedColor, cursor: 'pointer', userSelect: 'none' }}
      >
        <EuiIcon type={collapsed ? 'arrowRight' : 'arrowDown'} size="s" />
        {title}
      </div>
      {!collapsed && children}
    </div>
  );
}

export function Sidebar() {
  const { categories } = useCatalog();
  const { navigate, clusters, pins, prefs } = useFleet();
  const density = prefs.sidebarDensity ?? 'comfortable';
  const location = useLocation();
  const [filter, setFilter] = useState('');
  const [hidden, setHidden] = usePersistent('sidebarHidden', false);
  const [collapsed, setCollapsed] = usePersistent<string[]>('sidebarCollapsed', []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.code === 'BracketLeft' && !e.metaKey && !e.ctrlKey) setHidden(!hidden);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hidden, setHidden]);

  const groups = useMemo(() => {
    const f = filter.toLowerCase();
    const inScope = (cs: string[]) => !clusters.length || cs.some((c) => clusters.includes(c));
    // Categories and their kinds as Settings → Sidebar categories arranges them.
    return categories.map((cat) => ({
      cat: cat.name,
      id: cat.id,
      items: cat.kinds
        .filter((k) => !f || k.label.toLowerCase().includes(f) || k.kind.toLowerCase().includes(f) || (k.aliases ?? []).includes(f) || k.resource.includes(f))
        .map(
          (k): Item => ({
            path: `/r/${k.resource}`,
            label: k.label,
            muted: !inScope(k.clusters),
            hint: k.clusters.length ? `${k.kind} (${k.group || 'core'}) · reported by ${k.clusters.join(', ')}` : `${k.kind}: no cluster reports it`,
          })
        )
        .filter((i) => !i.muted || f),
    })).filter((g) => g.items.length > 0);
  }, [categories, filter, clusters]);

  const fleet: Item[] = [
    { path: '/', label: 'Home', icon: 'home' },
    { path: '/attention', label: 'Needs attention', icon: 'alert' },
  ];
  const tools: Item[] = [
    { path: '/logs', label: 'Logs', icon: 'logsApp' },
    { path: '/events', label: 'Events', icon: 'bell' },
    { path: '/compare', label: 'Compare', icon: 'aggregate', badge: pins.length },
    { path: '/metrics', label: 'Metrics', icon: 'visLine' },
    { path: '/helm', label: 'Helm releases', icon: 'package' },
    { path: '/flux', label: 'Flux', icon: 'merge' },
    { path: '/policies', label: 'Policies', icon: 'securityApp' },
    { path: '/otel', label: 'OpenTelemetry', icon: 'apmTrace' },
    { path: '/ocm', label: 'OCM', icon: 'graphApp' },
    { path: '/settings', label: 'Settings', icon: 'gear' },
  ];

  const toggle = (s: string) => setCollapsed(collapsed.includes(s) ? collapsed.filter((x) => x !== s) : [...collapsed, s]);
  const isActive = (p: string) => (p === '/' ? location.pathname === '/' : location.pathname === p || location.pathname.startsWith(`${p}/`));

  if (hidden) {
    return (
      <div style={{ width: 28, borderRight: `1px solid ${theme.euiBorderColor}`, background: theme.euiColorEmptyShade, cursor: 'pointer', display: 'flex', justifyContent: 'center', paddingTop: 10 }} onClick={() => setHidden(false)} title="Show the sidebar ([)">
        <EuiIcon type="menuRight" />
      </div>
    );
  }

  return (
    <nav style={{ width: 230, flexShrink: 0, borderRight: `1px solid ${theme.euiBorderColor}`, background: theme.euiColorEmptyShade, overflowY: 'auto', paddingBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: 8 }}>
        <EuiFieldSearch compressed placeholder="Filter kinds" value={filter} onChange={(e) => setFilter(e.target.value)} isClearable data-test-subj="fleetKindFilter" />
        <span onClick={() => setHidden(true)} style={{ cursor: 'pointer', padding: 4 }} title="Hide the sidebar ([)">
          <EuiIcon type="menuLeft" />
        </span>
      </div>
      {!filter && (
        <Section density={density} title="Fleet" collapsed={collapsed.includes('Fleet')} onToggle={() => toggle('Fleet')}>
          {fleet.map((i) => (
            <NavItem key={i.path} item={i} active={isActive(i.path)} onClick={() => navigate(i.path)} density={density} />
          ))}
        </Section>
      )}
      {groups.map((g) => (
        <Section density={density} key={g.id} title={g.cat} collapsed={!filter && collapsed.includes(g.cat)} onToggle={() => toggle(g.cat)}>
          {g.items.map((i) => (
            <NavItem key={i.path} item={i} active={isActive(i.path)} onClick={() => navigate(i.path)} density={density} />
          ))}
        </Section>
      ))}
      {!filter && (
        <Section density={density} title="Tools" collapsed={collapsed.includes('Tools')} onToggle={() => toggle('Tools')}>
          {tools.map((i) => (
            <NavItem key={i.path} item={i} active={isActive(i.path)} onClick={() => navigate(i.path)} density={density} />
          ))}
        </Section>
      )}
    </nav>
  );
}
