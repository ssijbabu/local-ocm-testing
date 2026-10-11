import React from 'react';
import { useTheme2 } from '../shim/theme';
import type { TopbarProps } from './Topbar';
import { PulseKeyframes, fonts } from './kubefleetStyle';

// The page's full-width content area. The bar with the live badge, Show all, Autorefresh and the
// clock is app-wide now (components/App.tsx, above the page tabs); the Topbar props pages still
// pass are ignored — useAutoRefresh and useShowAll read the global switches.
export function ShellLayout({ children }: { children: React.ReactNode } & TopbarProps) {
  const theme = useTheme2();
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        minHeight: '100%',
        boxSizing: 'border-box',
        background: theme.colors.background.canvas,
        fontFamily: fonts.sans,
        color: theme.colors.text.primary,
      }}
    >
      <PulseKeyframes />
      {children}
    </div>
  );
}
