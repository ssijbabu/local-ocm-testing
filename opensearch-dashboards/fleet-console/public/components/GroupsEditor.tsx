// Settings → Cluster groups: where the cluster picker's groups come from (built in, environments, OCM
// cluster sets, placements and labels, custom groups), which OCM label keys become groups, and the
// custom groups themselves; with a preview of the resulting groups. Saved for everyone.
import React, { useEffect, useMemo, useState } from 'react';
import { EuiButton, EuiButtonEmpty, EuiButtonIcon, EuiComboBox, EuiConfirmModal, EuiFieldText, EuiFlexGroup, EuiFlexItem, EuiSwitch } from '@elastic/eui';
import { DEFAULT_GROUP_SETTINGS, GroupSettings, validateGroupSettings } from '../../common/groups';
import { errorText, toast } from '../lib/api';
import { useCatalog } from '../lib/catalog';
import { MONO, age, theme } from '../lib/format';
import { buildGroups, useGroupSettings, useOcmGroups } from '../lib/groups';
import { ClusterTag } from './ui';

const head: React.CSSProperties = { fontSize: 11, fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase', color: theme.euiTextSubduedColor };
const box: React.CSSProperties = { border: `1px solid ${theme.euiBorderColor}`, borderRadius: 8, background: theme.euiColorEmptyShade, marginBottom: 16 };
const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderBottom: `1px solid ${theme.euiBorderColor}` };

type SourceKey = keyof GroupSettings['sources'];
const SOURCES: Array<{ key: SourceKey; label: string; description: string; section: string }> = [
  { key: 'builtin', label: 'Built in', description: 'All clusters, the hub, the members', section: 'Groups' },
  { key: 'environment', label: 'Environments', description: "One group per environment the collectors report (deployment.environment.name)", section: 'Environments' },
  { key: 'clusterSets', label: 'OCM cluster sets', description: 'One group per ManagedClusterSet, with its members as OCM computes them (cluster set label or label selector)', section: 'OCM cluster sets' },
  { key: 'placements', label: 'OCM placements', description: 'One group per Placement: the clusters it selects now (its PlacementDecisions)', section: 'OCM placements' },
  { key: 'labels', label: 'OCM cluster labels', description: 'One group per value of the chosen ManagedCluster label keys (region=eastus, …)', section: 'OCM cluster labels' },
  { key: 'custom', label: 'Custom groups', description: 'Groups you define below', section: 'Custom groups' },
];

export function GroupsEditor() {
  const store = useGroupSettings();
  const ocm = useOcmGroups();
  const { clusters } = useCatalog();
  const [draft, setDraft] = useState<GroupSettings>(store.settings);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (!dirty) setDraft(store.settings);
  }, [store.settings]);

  const update = (f: (s: GroupSettings) => GroupSettings) => {
    setDraft((d) => f(JSON.parse(JSON.stringify(d))));
    setDirty(true);
    setError(undefined);
  };
  const groups = useMemo(() => buildGroups(clusters, ocm.data, draft), [clusters, ocm.data, draft]);
  // Every source's groups regardless of its switch, to show what turning it on would give.
  const allSources = useMemo(() => buildGroups(clusters, ocm.data, { ...draft, sources: { builtin: true, environment: true, clusterSets: true, placements: true, labels: true, custom: true } }), [clusters, ocm.data, draft]);
  const labelKeysFound = Object.keys(ocm.data?.labels ?? {}).sort();
  const clusterNames = clusters.map((c) => c.name);

  const save = async () => {
    const problem = validateGroupSettings(draft);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      await store.save({ ...draft, custom: draft.custom.map((g) => ({ ...g, name: g.name.trim() })) });
      setDirty(false);
      toast('Cluster groups saved — everyone sees them in the cluster picker');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        style={{ padding: '10px 14px', marginBottom: 14, borderRadius: 8, background: dirty ? `${theme.euiColorWarning}1f` : theme.euiColorLightestShade, border: `1px solid ${dirty ? theme.euiColorWarning : theme.euiBorderColor}` }}
      >
        <EuiFlexItem>
          <span style={{ fontSize: 13 }}>
            <b>{dirty ? 'Unsaved changes' : store.saved ? 'Saved cluster groups' : 'Default cluster groups'}</b>
            <span style={{ color: theme.euiTextSubduedColor }}>
              {' — '}
              {dirty
                ? 'save to apply them to the cluster picker for everyone.'
                : store.saved
                ? `saved ${store.saved.updatedAt ? `${age(store.saved.updatedAt)} ago` : ''}, shared by everyone.`
                : 'every source on, common label keys, no custom groups.'}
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
          <EuiButton size="s" fill onClick={save} isLoading={busy} disabled={!dirty} data-test-subj="groupsSave">
            Save
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
      {error && <div style={{ color: theme.euiColorDangerText, fontSize: 13, marginBottom: 10, fontFamily: MONO }}>{error}</div>}

      <div style={box}>
        <div style={{ ...row, borderBottom: `1px solid ${theme.euiBorderColor}` }}>
          <span style={{ ...head, flex: 1 }}>Sources · sections of the cluster picker</span>
          <span style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>OCM groups come from the hub ({ocm.data?.hub ?? '…'})</span>
        </div>
        {SOURCES.map((src) => {
          const n = allSources.filter((g) => g.section === src.section).length;
          return (
            <div key={src.key} style={row} data-test-subj={`groupSource-${src.key}`}>
              <EuiSwitch compressed showLabel={false} label={src.label} checked={draft.sources[src.key]} onChange={(e) => update((s) => ((s.sources[src.key] = e.target.checked), s))} id={`groupSource-${src.key}`} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 500 }}>{src.label}</div>
                <div style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>{src.description}</div>
              </div>
              <span style={{ fontSize: 12, color: n ? theme.euiTextColor : theme.euiTextSubduedColor, whiteSpace: 'nowrap' }}>
                {n} group{n === 1 ? '' : 's'}
              </span>
            </div>
          );
        })}
      </div>

      <div style={box}>
        <div style={row}>
          <span style={{ ...head, flex: 1 }}>OCM cluster labels · keys that become groups</span>
        </div>
        <div style={{ padding: 12 }}>
          <EuiComboBox
            fullWidth
            placeholder="Label keys (type any key and press Enter)"
            options={Array.from(new Set([...labelKeysFound, ...draft.labelKeys])).map((k) => ({ label: k, append: ocm.data?.labels[k] ? <span style={{ fontSize: 11, color: theme.euiTextSubduedColor }}>{ocm.data.labels[k].length} values</span> : undefined }))}
            selectedOptions={draft.labelKeys.map((k) => ({ label: k }))}
            onChange={(sel) => update((s) => ((s.labelKeys = sel.map((x) => x.label)), s))}
            onCreateOption={(v) => update((s) => ((s.labelKeys = Array.from(new Set([...s.labelKeys, v.trim()]))), s))}
            isDisabled={!draft.sources.labels}
            data-test-subj="groupLabelKeys"
          />
          <div style={{ fontSize: 12, color: theme.euiTextSubduedColor, marginTop: 6 }}>
            Labels on the hub's ManagedClusters: {labelKeysFound.length ? labelKeysFound.map((k) => <code key={k} style={{ marginRight: 6 }}>{k}</code>) : 'none besides the cluster set label'}. Keys nobody carries make no groups.
          </div>
        </div>
      </div>

      <div style={box}>
        <div style={row}>
          <span style={{ ...head, flex: 1 }}>Custom groups</span>
          <EuiButtonEmpty size="xs" iconType="plusInCircle" onClick={() => update((s) => ((s.custom = [...s.custom, { name: `Group ${s.custom.length + 1}`, clusters: [] }]), s))} isDisabled={!draft.sources.custom} data-test-subj="groupAdd">
            New group
          </EuiButtonEmpty>
        </div>
        {draft.custom.length === 0 ? (
          <div style={{ padding: 16, fontSize: 13, color: theme.euiTextSubduedColor }}>No custom groups. Use them for groupings OCM doesn't have — a team, a rollout wave, a customer.</div>
        ) : (
          draft.custom.map((g, i) => (
            <div key={i} style={{ ...row, alignItems: 'flex-start' }} data-test-subj={`customGroup-${i}`}>
              <div style={{ width: 240 }}>
                <EuiFieldText compressed value={g.name} maxLength={60} onChange={(e) => update((s) => ((s.custom[i].name = e.target.value), s))} prepend="Name" aria-label="Group name" />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <EuiComboBox
                  compressed
                  fullWidth
                  placeholder="Clusters"
                  options={clusterNames.map((c) => ({ label: c }))}
                  selectedOptions={g.clusters.map((c) => ({ label: c }))}
                  onChange={(sel) => update((s) => ((s.custom[i].clusters = sel.map((x) => x.label)), s))}
                  onCreateOption={(v) => update((s) => ((s.custom[i].clusters = Array.from(new Set([...s.custom[i].clusters, v.trim()]))), s))}
                  aria-label="Clusters"
                />
              </div>
              <EuiButtonIcon iconType="trash" color="danger" aria-label="Delete group" onClick={() => update((s) => ((s.custom = s.custom.filter((_, j) => j !== i)), s))} />
            </div>
          ))
        )}
      </div>

      <div style={box}>
        <div style={row}>
          <span style={{ ...head, flex: 1 }}>Preview · the cluster picker's groups</span>
          <span style={{ fontSize: 12, color: theme.euiTextSubduedColor }}>{groups.length} groups</span>
        </div>
        <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 12.5 }}>
          <tbody>
            {groups.map((g) => (
              <tr key={g.id} style={{ borderBottom: `1px solid ${theme.euiBorderColor}` }}>
                <td style={{ padding: '6px 12px', width: 170, color: theme.euiTextSubduedColor, whiteSpace: 'nowrap' }}>{g.section}</td>
                <td style={{ padding: '6px 12px', width: 260, fontFamily: g.section.startsWith('OCM') ? MONO : undefined }}>{g.label}</td>
                <td style={{ padding: '6px 12px' }}>
                  {g.id === 'all' ? (
                    <span style={{ color: theme.euiTextSubduedColor }}>every cluster ({clusters.length})</span>
                  ) : g.clusters.length === 0 ? (
                    <span style={{ color: theme.euiTextSubduedColor }}>no reporting clusters — not pickable</span>
                  ) : (
                    <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 8 }}>
                      {g.clusters.slice(0, 12).map((c) => (
                        <ClusterTag key={c} name={c} />
                      ))}
                      {g.clusters.length > 12 && <span style={{ color: theme.euiTextSubduedColor }}>+{g.clusters.length - 12}</span>}
                    </span>
                  )}
                </td>
                <td style={{ padding: '6px 12px', width: 60, textAlign: 'right', color: theme.euiTextSubduedColor }}>{g.id === 'all' ? clusters.length : g.clusters.length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {confirmReset && (
        <EuiConfirmModal
          title="Reset the cluster groups to their defaults?"
          onCancel={() => setConfirmReset(false)}
          onConfirm={async () => {
            setConfirmReset(false);
            try {
              await store.reset();
              setDraft(DEFAULT_GROUP_SETTINGS);
              setDirty(false);
              toast('Cluster groups reset to the defaults');
            } catch (e) {
              setError(errorText(e));
            }
          }}
          cancelButtonText="Cancel"
          confirmButtonText="Reset for everyone"
          buttonColor="danger"
        >
          <p>This removes the saved cluster group settings — custom groups included — for everyone using Fleet Console.</p>
        </EuiConfirmModal>
      )}
    </div>
  );
}
