import React, { useEffect, useState } from 'react';
import { useTheme2 } from '../shim/theme';
import { useSeverityColors, Switch, fonts } from './kubefleetStyle';
import { useGlobalControls } from '../utils/globalControls';

// Kept for the pages that still pass these to ShellLayout; the bar itself reads the global state.
export interface TopbarProps {
  autoRefreshEnabled?: boolean;
  onAutoRefreshChange?: (enabled: boolean) => void;
  rightControl?: { label: string; checked: boolean; onChange: (checked: boolean) => void };
}

// The app-wide bar above the page tabs (components/App.tsx): live badge, the global Show all and
// Autorefresh switches (utils/globalControls.tsx), and the clock.
export function Topbar() {
  const theme = useTheme2();
  const sev = useSeverityColors();
  const { autoRefresh, setAutoRefresh, showAll, setShowAll, showAllUsers } = useGlobalControls();
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '12px 28px',
        borderBottom: `1px solid ${theme.colors.border.weak}`,
        background: theme.colors.background.primary,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: theme.colors.text.secondary }}>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '3px 8px',
            borderRadius: theme.shape.radius.sm,
            background: sev.healthy.bg,
            color: sev.healthy.fg,
            fontWeight: 500,
          }}
        >
          <span style={{ width: 6, height: 6, borderRadius: '50%', background: sev.healthy.dot }} />
          live · OpenSearch + OpenTelemetry
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <Switch
          checked={showAll}
          onChange={setShowAll}
          label="Show all"
          disabled={showAllUsers === 0}
          title={showAllUsers === 0 ? 'This page always shows everything' : 'Also show healthy items (default: only problems)'}
        />
        <Switch checked={autoRefresh} onChange={setAutoRefresh} label="Autorefresh" title="Refresh the page's data every 30 seconds" />
        <span
          style={{
            fontFamily: fonts.mono,
            fontSize: 12,
            color: theme.colors.text.secondary,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {now.toLocaleString([], { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })}
        </span>
      </div>
    </div>
  );
}
