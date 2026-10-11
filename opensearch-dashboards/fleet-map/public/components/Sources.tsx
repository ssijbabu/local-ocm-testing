// Which kinds the map shows, by group (Workloads, Network, ...), like Headlamp's Sources.
import React, { useState } from 'react';
import { EuiButtonEmpty, EuiCheckbox, EuiPopover, EuiSwitch } from '@elastic/eui';
import { DEFAULT_KINDS, DEFAULT_LAYERS, NETWORK_LAYERS, NetworkLayers, SOURCES } from '../../common';
import { C } from '../lib/theme';

export function Sources({ kinds, onChange, counts }: { kinds: string[]; onChange: (k: string[]) => void; counts: Map<string, number> }) {
  const [open, setOpen] = useState(false);
  const on = new Set(kinds);
  const total = SOURCES.reduce((n, g) => n + g.kinds.length, 0);
  const set = (resources: string[], value: boolean) => {
    const next = new Set(on);
    resources.forEach((r) => (value ? next.add(r) : next.delete(r)));
    onChange(SOURCES.flatMap((g) => g.kinds.map((k) => k.resource)).filter((r) => next.has(r)));
  };
  return (
    <EuiPopover
      display="inlineBlock"
      isOpen={open}
      closePopover={() => setOpen(false)}
      anchorPosition="downLeft"
      panelPaddingSize="s"
      button={
        <EuiButtonEmpty size="s" iconType="layers" onClick={() => setOpen(!open)} data-test-subj="mapSources">
          Sources {kinds.length}/{total}
        </EuiButtonEmpty>
      }
    >
      <div style={{ width: 300, maxHeight: '70vh', overflow: 'auto', padding: 4 }}>
        {SOURCES.map((g) => {
          const all = g.kinds.map((k) => k.resource);
          const n = all.filter((r) => on.has(r)).length;
          return (
            <div key={g.id} style={{ marginBottom: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 10, height: 10, borderRadius: 3, background: g.color, flex: 'none' }} />
                <EuiCheckbox
                  id={`src-${g.id}`}
                  label={<strong>{g.label}</strong>}
                  checked={n === all.length}
                  indeterminate={n > 0 && n < all.length}
                  onChange={() => set(all, n < all.length)}
                />
              </div>
              <div style={{ paddingLeft: 30 }}>
                {g.kinds.map((k) => (
                  <div key={k.resource} style={{ display: 'flex', alignItems: 'center' }}>
                    <EuiCheckbox id={`src-${k.resource}`} label={k.label} checked={on.has(k.resource)} onChange={(e) => set([k.resource], e.target.checked)} compressed />
                    <span style={{ flex: 1 }} />
                    {on.has(k.resource) && <span style={{ fontSize: 11.5, color: C.subdued }}>{counts.get(k.resource) ?? 0}</span>}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
        <EuiButtonEmpty size="xs" onClick={() => onChange(DEFAULT_KINDS)} data-test-subj="mapSourcesReset">
          Reset to defaults
        </EuiButtonEmpty>
      </div>
    </EuiPopover>
  );
}

// What the Network map draws besides Services and Ingresses.
export function Layers({ layers, onChange }: { layers: NetworkLayers; onChange: (l: NetworkLayers) => void }) {
  const [open, setOpen] = useState(false);
  const n = NETWORK_LAYERS.filter((l) => layers[l.id]).length;
  return (
    <EuiPopover
      display="inlineBlock"
      isOpen={open}
      closePopover={() => setOpen(false)}
      anchorPosition="downLeft"
      panelPaddingSize="m"
      button={
        <EuiButtonEmpty size="s" iconType="layers" onClick={() => setOpen(!open)} data-test-subj="mapLayers">
          Layers {n}/{NETWORK_LAYERS.length}
        </EuiButtonEmpty>
      }
    >
      <div style={{ width: 320 }}>
        {NETWORK_LAYERS.map((l) => (
          <div key={l.id} style={{ marginBottom: 10 }}>
            <EuiSwitch compressed label={<strong>{l.label}</strong>} checked={layers[l.id]} onChange={(e) => onChange({ ...layers, [l.id]: e.target.checked })} data-test-subj={`mapLayer-${l.id}`} />
            <div style={{ fontSize: 12, color: C.subdued, marginLeft: 36, marginTop: 2 }}>{l.help}</div>
          </div>
        ))}
        <EuiButtonEmpty size="xs" onClick={() => onChange(DEFAULT_LAYERS)}>
          Reset to defaults
        </EuiButtonEmpty>
      </div>
    </EuiPopover>
  );
}
