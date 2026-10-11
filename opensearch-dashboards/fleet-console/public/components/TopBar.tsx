// The app-wide bar (CaaS Monitoring's global bar, extended): live badge, the clusters in view with
// their state, the namespaces, ⌘K, the read-only badge, Show all, Autorefresh, refresh and the clock.
import React, { useEffect, useMemo, useState } from 'react';
import { EuiButtonEmpty, EuiButtonIcon, EuiComboBox, EuiIcon, EuiPopover, EuiSelectable, EuiSelectableOption, EuiSwitch, EuiToolTip } from '@elastic/eui';
import { useApi } from '../lib/api';
import { buildGroups, useGroupSettings, useOcmGroups } from '../lib/groups';
import { useCatalog } from '../lib/catalog';
import { MONO, age, clusterColor, theme } from '../lib/format';
import { useFleet } from '../lib/state';

// The label box on the left of the clusters and namespaces dropdowns.
const LABEL: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  padding: '0 8px',
  fontSize: 12,
  fontWeight: 500,
  color: theme.euiTextColor,
  background: theme.euiFormInputGroupLabelBackground ?? theme.euiColorLightShade,
  border: `1px solid ${theme.euiFormBorderColor ?? theme.euiBorderColor}`,
  borderRight: 'none',
  borderRadius: '3px 0 0 3px',
  whiteSpace: 'nowrap',
};

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <span style={{ fontFamily: MONO, fontSize: 12, color: theme.euiTextSubduedColor, whiteSpace: 'nowrap' }}>
      {now.toLocaleDateString([], { month: 'short', day: 'numeric' })}, {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
    </span>
  );
}

function Live() {
  const { clusters } = useCatalog();
  const newest = Math.max(0, ...clusters.map((c) => c.lastSeen || 0));
  const fresh = newest && Date.now() - newest < 3 * 60_000;
  return (
    <EuiToolTip content={newest ? `Newest data from the collectors: ${age(newest)} ago` : 'No data from the collectors yet'}>
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 12,
          fontWeight: 600,
          color: fresh ? theme.euiColorSuccessText : theme.euiColorWarningText,
        }}
      >
        <span style={{ width: 8, height: 8, borderRadius: '50%', background: fresh ? theme.euiColorSuccess : theme.euiColorWarning }} />
        {fresh ? 'Live' : 'Stale'}
      </span>
    </EuiToolTip>
  );
}

// Each cluster in view, with its state; click to open the picker.
function ClusterStrip() {
  const { clusters: selected, setScope, navigate } = useFleet();
  const { clusters } = useCatalog();
  const [open, setOpen] = useState(false);
  const inView = selected.length ? clusters.filter((c) => selected.includes(c.name)) : clusters;
  const shown = inView.slice(0, 5);

  const groupSettings = useGroupSettings();
  const ocmGroups = useOcmGroups();
  const groups = useMemo(() => buildGroups(clusters, ocmGroups.data, groupSettings.settings), [clusters, ocmGroups.data, groupSettings.settings]);

  const options: EuiSelectableOption[] = useMemo(() => {
    // The groups (Settings → Cluster groups), section by section; then every cluster.
    const sections: EuiSelectableOption[] = [];
    let last = '';
    for (const g of groups) {
      if (g.section !== last) {
        sections.push({ label: g.section, isGroupLabel: true });
        last = g.section;
      }
      const isAll = g.id === 'all';
      sections.push({
        label: g.label,
        key: `group:${g.id}`,
        data: { names: g.clusters },
        // A group with no reporting clusters can't be picked (it would mean "all").
        disabled: !isAll && g.clusters.length === 0,
        append: (
          <span style={{ fontSize: 11, color: theme.euiTextSubduedColor }}>
            {g.hint && !isAll ? `${g.hint} · ` : ''}
            {isAll ? clusters.length : g.clusters.length}
          </span>
        ),
        checked: isAll ? (selected.length === 0 ? 'on' : undefined) : g.clusters.length > 0 && g.clusters.every((n) => selected.includes(n)) && selected.length === g.clusters.length ? 'on' : undefined,
      } as any as EuiSelectableOption);
    }
    return [
      ...sections,
      { label: 'Clusters', isGroupLabel: true },
      ...clusters.map(
        (c): EuiSelectableOption => ({
          label: c.name,
          key: c.name,
          checked: selected.includes(c.name) ? 'on' : undefined,
          prepend: <span style={{ width: 3, height: 14, borderRadius: 2, background: clusterColor(c.name) }} />,
          append: (
            <span style={{ fontSize: 11, color: c.reporting ? theme.euiTextSubduedColor : theme.euiColorWarningText }}>
              {c.group} · {c.kubernetes || '—'} · {c.reporting ? '✓ reporting' : `⚠ last seen ${age(c.lastSeen)} ago`}
            </span>
          ),
        })
      ),
    ];
  }, [clusters, selected, groups]);

  return (
    <EuiPopover
      isOpen={open}
      closePopover={() => setOpen(false)}
      panelPaddingSize="none"
      anchorPosition="downLeft"
      button={
        // A dropdown like the namespace picker next to it: "clusters" label, the clusters in view (each
        // with its colour and whether it is reporting), and a caret.
        <div
          onClick={() => setOpen(!open)}
          data-test-subj="fleetClusterStrip"
          role="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          style={{
            display: 'inline-flex',
            alignItems: 'stretch',
            height: 32,
            minWidth: 240,
            maxWidth: 460,
            border: `1px solid ${open ? theme.euiColorPrimary : theme.euiFormBorderColor ?? theme.euiBorderColor}`,
            borderRadius: 3,
            background: theme.euiFormBackgroundColor ?? theme.euiColorEmptyShade,
            cursor: 'pointer',
            overflow: 'hidden',
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              padding: '0 8px',
              fontSize: 12,
              fontWeight: 500,
              background: theme.euiFormInputGroupLabelBackground ?? theme.euiColorLightShade,
              color: theme.euiTextColor,
              borderRight: `1px solid ${theme.euiFormBorderColor ?? theme.euiBorderColor}`,
            }}
          >
            clusters
          </span>
          <span
            style={{ flex: 1, minWidth: 0, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0 8px', overflow: 'hidden', whiteSpace: 'nowrap' }}
          >
            {!selected.length && <span style={{ fontSize: 14, color: theme.euiTextColor, marginRight: 2 }}>All clusters</span>}
            {shown.map((c) => (
              <EuiToolTip key={c.name} content={c.reporting ? `${c.name}: reporting (${age(c.lastSeen)} ago)` : `${c.name}: no data for ${age(c.lastSeen)}`}>
                {selected.length ? (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '1px 7px',
                      borderRadius: 3,
                      background: theme.euiColorLightShade,
                      fontFamily: MONO,
                      fontSize: 12,
                    }}
                  >
                    <span style={{ width: 3, height: 12, borderRadius: 2, background: clusterColor(c.name) }} />
                    {c.name}
                    <span style={{ color: c.reporting ? theme.euiColorSuccessText : theme.euiColorWarningText }}>{c.reporting ? '✓' : '⚠'}</span>
                  </span>
                ) : (
                  // All clusters: one small mark per cluster.
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <span style={{ width: 3, height: 12, borderRadius: 2, background: clusterColor(c.name) }} />
                    <span style={{ fontSize: 11, color: c.reporting ? theme.euiColorSuccessText : theme.euiColorWarningText }}>{c.reporting ? '✓' : '⚠'}</span>
                  </span>
                )}
              </EuiToolTip>
            ))}
            {inView.length > shown.length && <span style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>+{inView.length - shown.length}</span>}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', padding: '0 8px' }}>
            <EuiIcon type="arrowDown" size="s" color="subdued" />
          </span>
        </div>
      }
    >
      <div style={{ width: 520 }}>
        <EuiSelectable
          searchable
          searchProps={{ placeholder: 'Search clusters and groups', compressed: true }}
          options={options}
          listProps={{ bordered: false, rowHeight: 32, showIcons: true }}
          height={Math.min(420, options.length * 32 + 8)}
          onChange={(opts) => {
            const before = new Map(options.map((o) => [o.key, o.checked]));
            const changed: any = opts.find((o) => o.key && before.get(o.key) !== o.checked);
            if (changed?.data?.names) {
              setScope({ clusters: changed.data.names });
              return;
            }
            const names = opts.filter((o) => o.checked === 'on' && !String(o.key).startsWith('group:') && !o.isGroupLabel).map((o) => o.label);
            setScope({ clusters: names.length === clusters.length ? [] : names });
          }}
        >
          {(list, search) => (
            <>
              <div style={{ padding: 8 }}>{search}</div>
              {list}
              <div style={{ padding: '6px 10px', fontSize: 11, color: theme.euiTextSubduedColor, borderTop: `1px solid ${theme.euiBorderColor}` }}>
                {selected.length ? `${selected.length} selected` : 'All clusters'} · empty selection = every cluster ·{' '}
                <a
                  onClick={() => {
                    setOpen(false);
                    navigate('/settings', { tab2: 'groups' });
                  }}
                  style={{ cursor: 'pointer' }}
                >
                  Manage groups…
                </a>
              </div>
            </>
          )}
        </EuiSelectable>
      </div>
    </EuiPopover>
  );
}

function NamespacePicker() {
  const { namespaces, setScope, clusters, prefs } = useFleet();
  const { data } = useApi<{ namespaces: Array<{ name: string; clusters: string[] }> }>('namespaces', { clusters: clusters.join(',') });
  const all = data?.namespaces ?? [];
  const favs = prefs.favourites;
  const options = [
    ...(favs.length ? [{ label: 'Favourites', isGroupLabelOption: true }, ...favs.map((n) => ({ label: n, key: `fav:${n}` }))] : []),
    { label: 'Namespaces', isGroupLabelOption: true },
    ...all.map((n) => ({ label: n.name, key: n.name, append: <span style={{ fontSize: 11, color: theme.euiTextSubduedColor }}>{n.clusters.length}</span> })),
  ] as any[];
  return (
    <div className="fleetNsPicker" style={{ display: 'inline-flex', alignItems: 'stretch', width: 320 }}>
      <span style={LABEL}>namespaces</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <EuiComboBox
          compressed
          placeholder="All namespaces"
          options={options}
          selectedOptions={namespaces.map((n) => ({ label: n, key: n }))}
          onChange={(sel) => setScope({ namespaces: Array.from(new Set(sel.map((s) => s.label))) })}
          isClearable
          data-test-subj="fleetNamespacePicker"
        />
      </div>
      {/* Square the combo box's left edge against the label. */}
      <style>
        {
          '.fleetNsPicker .euiFormControlLayout__childrenWrapper, .fleetNsPicker .euiComboBox__inputWrap { border-top-left-radius: 0 !important; border-bottom-left-radius: 0 !important; }'
        }
      </style>
    </div>
  );
}

export function TopBar() {
  const { showAll, setShowAll, autorefresh, setAutorefresh, refreshNow, setPaletteOpen } = useFleet();
  const catalog = useCatalog();
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 14,
        padding: '8px 16px',
        background: theme.euiColorEmptyShade,
        borderBottom: `1px solid ${theme.euiBorderColor}`,
        flexWrap: 'wrap',
        rowGap: 6,
      }}
    >
      <Live />
      <ClusterStrip />
      <NamespacePicker />
      <EuiButtonEmpty size="xs" iconType="search" onClick={() => setPaletteOpen(true)} data-test-subj="fleetPaletteButton">
        Go to… <span style={{ fontFamily: MONO, fontSize: 11, color: theme.euiTextSubduedColor }}>⌘K</span>
      </EuiButtonEmpty>
      <div style={{ flex: 1 }} />
      <EuiToolTip content="Fleet Console only reads: everything shown is what the OpenTelemetry collectors last reported to OpenSearch (objects every 1–2 minutes, metrics every 30 s, logs and events as they happen).">
        <span
          style={{
            fontSize: 11,
            fontWeight: 600,
            padding: '2px 8px',
            borderRadius: 10,
            background: theme.euiColorLightShade,
            color: theme.euiTextColor,
            whiteSpace: 'nowrap',
          }}
        >
          🔒 Read-only · OpenTelemetry
        </span>
      </EuiToolTip>
      <EuiToolTip content="Off: lists show only what has a problem">
        <EuiSwitch compressed label="Show all" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} data-test-subj="fleetShowAll" />
      </EuiToolTip>
      <EuiSwitch compressed label="Autorefresh" checked={autorefresh} onChange={(e) => setAutorefresh(e.target.checked)} />
      <EuiButtonIcon
        iconType="refresh"
        aria-label="Refresh"
        onClick={() => {
          refreshNow();
          catalog.refresh();
        }}
      />
      <Clock />
    </div>
  );
}
