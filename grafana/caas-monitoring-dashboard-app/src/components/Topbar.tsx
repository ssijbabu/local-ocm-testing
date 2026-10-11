import React, { useEffect, useState } from 'react';
import { useTheme2 } from '@grafana/ui';
import { useSeverityColors, Switch, fonts } from './kubefleetStyle';

export interface TopbarRightControl {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export interface TopbarProps {
  // Most pages use the default Autorefresh switch. A page can instead pass
  // `rightControl` to swap it for a different toggle entirely (e.g. Nodes'
  // "Show all") — only one switch is ever shown in this slot.
  autoRefreshEnabled?: boolean;
  onAutoRefreshChange?: (enabled: boolean) => void;
  rightControl?: TopbarRightControl;
}

export function Topbar({ autoRefreshEnabled, onAutoRefreshChange, rightControl }: TopbarProps) {
  const theme = useTheme2();
  const sev = useSeverityColors();
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const control: TopbarRightControl | null =
    rightControl ?? (onAutoRefreshChange ? { label: 'Autorefresh', checked: !!autoRefreshEnabled, onChange: onAutoRefreshChange } : null);

  return (
    <header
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
          live · prometheus + kube-state-metrics
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        {control && <Switch checked={control.checked} onChange={control.onChange} label={control.label} />}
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
    </header>
  );
}
