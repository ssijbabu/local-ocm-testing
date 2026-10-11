import React from 'react';
import { useTheme2 } from '@grafana/ui';
import { Topbar, TopbarProps } from './Topbar';
import { PulseKeyframes, fonts } from './kubefleetStyle';

// No custom left sidebar here — Grafana's own plugin nav already provides
// Fleet/Alerts navigation, so a second, custom nav rail was pure
// duplication. This is just the top bar + full-width content.
export function ShellLayout({ children, ...topbarProps }: { children: React.ReactNode } & TopbarProps) {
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
      <Topbar {...topbarProps} />
      {children}
    </div>
  );
}
