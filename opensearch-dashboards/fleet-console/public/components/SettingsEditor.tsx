// Settings → Flux / Policies: which controllers a page shows, and which KPIs in what order. Lists the
// whole catalog — components the fleet doesn't run and kinds it doesn't collect included. Saved for everyone.
import React, { useEffect, useMemo, useState } from 'react';
import { EuiButton, EuiButtonEmpty, EuiButtonIcon, EuiConfirmModal, EuiFlexGroup, EuiFlexItem, EuiSwitch } from '@elastic/eui';
import type { ControllerDef, KpiDef, PageSettings } from '../../common/settings';
import { validateSettings } from '../../common/settings';
import { errorText, toast } from '../lib/api';
import type { ControllerPodLike, KpiValue } from '../lib/settings';
import { MONO, age, clusterColor, theme } from '../lib/format';

const head: React.CSSProperties = { fontSize: 11, fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase', color: theme.euiTextSubduedColor };
const box: React.CSSProperties = { border: `1px solid ${theme.euiBorderColor}`, borderRadius: 8, background: theme.euiColorEmptyShade, marginBottom: 16 };

function Tag({ children, tone }: { children: React.ReactNode; tone?: 'ok' | 'muted' | 'warn' }) {
  const color = tone === 'ok' ? theme.euiColorSuccessText : tone === 'warn' ? theme.euiColorWarningText : theme.euiTextSubduedColor;
  return (
    <span
      style={{
        fontSize: 11.5,
        padding: '1px 8px',
        borderRadius: 8,
        background: theme.euiColorLightestShade,
        border: `1px solid ${theme.euiBorderColor}`,
        color,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

export interface SettingsEditorProps {
  // "Flux", "Policies": used in the texts.
  page: string;
  controllers: ControllerDef[];
  kpis: KpiDef[];
  defaults: PageSettings;
  store: { settings: PageSettings; saved?: PageSettings; save: (s: PageSettings) => Promise<void>; reset: () => Promise<void> };
  // The controllers' pods, by controller id, and the KPI values for a set of enabled controllers.
  pods: ControllerPodLike[];
  values: (enabledControllers: string[]) => Record<string, KpiValue>;
  defaultsText: string;
}

export function SettingsEditor({
  page,
  controllers: CONTROLLERS,
  kpis: KPIS,
  defaults,
  store,
  pods,
  values: valuesFor,
  defaultsText,
}: SettingsEditorProps) {
  const [draft, setDraft] = useState<PageSettings>(store.settings);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (!dirty) setDraft(store.settings);
  }, [store.settings]);

  const values = useMemo(() => valuesFor(draft.controllers), [valuesFor, draft.controllers]);
  const update = (f: (s: PageSettings) => PageSettings) => {
    setDraft((d) => f({ controllers: [...d.controllers], kpis: [...d.kpis] }));
    setDirty(true);
    setError(undefined);
  };
  const toggleController = (id: string, on: boolean) =>
    update((s) => ({ ...s, controllers: on ? [...s.controllers, id] : s.controllers.filter((c) => c !== id) }));
  const toggleKpi = (id: string, on: boolean) => update((s) => ({ ...s, kpis: on ? [...s.kpis, id] : s.kpis.filter((k) => k !== id) }));
  const shiftKpi = (id: string, d: number) =>
    update((s) => {
      const i = s.kpis.indexOf(id);
      const j = i + d;
      if (i < 0 || j < 0 || j >= s.kpis.length) return s;
      [s.kpis[i], s.kpis[j]] = [s.kpis[j], s.kpis[i]];
      return s;
    });

  const save = async () => {
    const problem = validateSettings(draft, CONTROLLERS, KPIS);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      await store.save(draft);
      setDirty(false);
      toast(`${page} settings saved — everyone sees them on the ${page} page`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  // Where each controller runs now.
  const runsOn = (id: string) => pods.filter((c) => c.controller === id);
  const enabledKpis = draft.kpis.map((id) => KPIS.find((k) => k.id === id)!).filter(Boolean);
  const disabledKpis = KPIS.filter((k) => !draft.kpis.includes(k.id));
  const groups = Array.from(new Set(KPIS.map((k) => k.group)));

  const kpiRow = (k: KpiDef, on: boolean, index?: number) => {
    const v = values[k.id];
    return (
      <div
        key={k.id}
        style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 12px', borderBottom: `1px solid ${theme.euiBorderColor}` }}
        data-test-subj={`settingsKpi-${k.id}`}
      >
        <EuiSwitch compressed showLabel={false} label={k.label} checked={on} onChange={(e) => toggleKpi(k.id, e.target.checked)} id={`${page}Kpi-${k.id}`} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13.5, fontWeight: 500 }}>{k.label}</div>
          <div style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>{k.description}</div>
        </div>
        <span style={{ width: 130, textAlign: 'right' }}>
          {v ? v.collected ? <span style={{ fontFamily: MONO, fontSize: 13 }}>{v.value}</span> : <Tag tone="muted">not collected</Tag> : null}
        </span>
        {index !== undefined ? (
          <span style={{ display: 'inline-flex', width: 52 }}>
            <EuiButtonIcon iconType="arrowUp" size="xs" aria-label="Earlier" disabled={index === 0} onClick={() => shiftKpi(k.id, -1)} />
            <EuiButtonIcon iconType="arrowDown" size="xs" aria-label="Later" disabled={index === enabledKpis.length - 1} onClick={() => shiftKpi(k.id, 1)} />
          </span>
        ) : (
          <span style={{ width: 52 }} />
        )}
      </div>
    );
  };

  return (
    <div>
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        style={{
          padding: '10px 14px',
          marginBottom: 14,
          borderRadius: 8,
          background: dirty ? `${theme.euiColorWarning}1f` : theme.euiColorLightestShade,
          border: `1px solid ${dirty ? theme.euiColorWarning : theme.euiBorderColor}`,
        }}
      >
        <EuiFlexItem>
          <span style={{ fontSize: 13 }}>
            <b>{dirty ? 'Unsaved changes' : store.saved ? `Saved ${page} settings` : `Default ${page} settings`}</b>
            <span style={{ color: theme.euiTextSubduedColor }}>
              {' — '}
              {dirty
                ? `save to apply them to the ${page} page for everyone.`
                : store.saved
                ? `saved ${store.saved.updatedAt ? `${age(store.saved.updatedAt)} ago` : ''}, shared by everyone.`
                : defaultsText}
            </span>
          </span>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty size="s" color="danger" onClick={() => setConfirmReset(true)} disabled={!store.saved && !dirty}>
            Reset to defaults
          </EuiButtonEmpty>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty size="s" disabled={!dirty} onClick={() => (setDraft(store.settings), setDirty(false), setError(undefined))}>
            Discard
          </EuiButtonEmpty>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton size="s" fill onClick={save} isLoading={busy} disabled={!dirty} data-test-subj="settingsSave">
            Save
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
      {error && <div style={{ color: theme.euiColorDangerText, fontSize: 13, marginBottom: 10, fontFamily: MONO }}>{error}</div>}

      <div style={box}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '10px 12px', borderBottom: `1px solid ${theme.euiBorderColor}` }}>
          <span style={{ ...head, flex: 1 }}>Controllers · rows of the Controllers grid</span>
          <span style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>
            {draft.controllers.length} of {CONTROLLERS.length} shown
          </span>
        </div>
        {CONTROLLERS.map((c, ci) => {
          const heading =
            c.group && c.group !== CONTROLLERS[ci - 1]?.group ? (
              <div
                key={`h-${c.group}`}
                style={{ fontSize: 12, fontWeight: 600, padding: '8px 12px 4px', color: theme.euiTextSubduedColor, background: theme.euiColorLightestShade }}
              >
                {c.group}
              </div>
            ) : null;
          const pods = runsOn(c.id);
          const on = draft.controllers.includes(c.id);
          return (
            <React.Fragment key={c.id}>
              {heading}
              <div
                style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderBottom: `1px solid ${theme.euiBorderColor}` }}
                data-test-subj={`settingsController-${c.id}`}
              >
                <EuiSwitch
                  compressed
                  showLabel={false}
                  label={c.label}
                  checked={on}
                  onChange={(e) => toggleController(c.id, e.target.checked)}
                  id={`${page}Ctrl-${c.id}`}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontFamily: MONO }}>
                    {c.label}{' '}
                    {!c.standard && <span style={{ fontFamily: 'inherit', fontSize: 11, color: theme.euiTextSubduedColor }}>(optional component)</span>}
                  </div>
                  <div style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>{c.description}</div>
                </div>
                <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end', maxWidth: 380 }}>
                  {pods.length === 0 ? (
                    <Tag tone="muted">not installed</Tag>
                  ) : (
                    pods.map((p) => (
                      <Tag key={p.cluster} tone={p.ready ? 'ok' : 'warn'}>
                        <span
                          style={{
                            display: 'inline-block',
                            width: 3,
                            height: 10,
                            background: clusterColor(p.cluster),
                            marginRight: 5,
                            verticalAlign: 'middle',
                          }}
                        />
                        {p.cluster} · {p.version}
                      </Tag>
                    ))
                  )}
                </span>
              </div>
            </React.Fragment>
          );
        })}
      </div>

      <div style={box}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '10px 12px', borderBottom: `1px solid ${theme.euiBorderColor}` }}>
          <span style={{ ...head, flex: 1 }}>KPIs shown · in this order</span>
          <span style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>
            {draft.kpis.length} of {KPIS.length} · six per row
          </span>
        </div>
        {enabledKpis.length === 0 ? (
          <div style={{ padding: 16, fontSize: 13, color: theme.euiTextSubduedColor }}>No KPIs shown — turn some on below.</div>
        ) : (
          enabledKpis.map((k, i) => kpiRow(k, true, i))
        )}
      </div>

      <div style={box}>
        <div style={{ padding: '10px 12px', borderBottom: `1px solid ${theme.euiBorderColor}` }}>
          <span style={head}>More KPIs</span>
        </div>
        {groups.map((g) => {
          const ks = disabledKpis.filter((k) => k.group === g);
          if (!ks.length) return null;
          return (
            <div key={g}>
              <div
                style={{ fontSize: 12, fontWeight: 600, padding: '8px 12px 4px', color: theme.euiTextSubduedColor, background: theme.euiColorLightestShade }}
              >
                {g}
              </div>
              {ks.map((k) => kpiRow(k, false))}
            </div>
          );
        })}
        {disabledKpis.length === 0 && <div style={{ padding: 16, fontSize: 13, color: theme.euiTextSubduedColor }}>Every KPI is shown.</div>}
      </div>
      <div style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>
        "Not installed" and "not collected" entries start showing data once the component runs and the cluster collector pulls the kind (k8sobjects in
        flux/opentelemetry/cluster/values.yaml).
      </div>

      {confirmReset && (
        <EuiConfirmModal
          title={`Reset the ${page} page to its defaults?`}
          onCancel={() => setConfirmReset(false)}
          onConfirm={async () => {
            setConfirmReset(false);
            try {
              await store.reset();
              setDraft(defaults);
              setDirty(false);
              toast(`${page} settings reset to the defaults`);
            } catch (e) {
              setError(errorText(e));
            }
          }}
          cancelButtonText="Cancel"
          confirmButtonText="Reset for everyone"
          buttonColor="danger"
        >
          <p>This removes the saved {page} settings for everyone using Fleet Console.</p>
        </EuiConfirmModal>
      )}
    </div>
  );
}
