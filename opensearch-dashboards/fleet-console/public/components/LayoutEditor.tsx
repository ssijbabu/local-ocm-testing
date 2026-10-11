// Settings → Sidebar categories. Two panes: on the left the categories in sidebar order (select,
// reorder, add; drop a kind on one to move it there), on the right the selected category — its name,
// its kinds (order, move, back to default) and kinds to add from elsewhere. Saved for everyone.
import React, { useEffect, useMemo, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiConfirmModal,
  EuiFieldSearch,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiSelect,
  EuiToolTip,
} from '@elastic/eui';
import { Layout, OTHER, resolveLayout, slug, validateLayout } from '../../common/layout';
import { errorText, toast } from '../lib/api';
import { CatalogKind, useCatalog } from '../lib/catalog';
import { MONO, age, theme } from '../lib/format';

const HIDDEN = '__hidden__';

function draftFrom(kinds: CatalogKind[], layout?: Layout): Layout {
  const resolved = resolveLayout(kinds, layout);
  // Hidden: every kind no category shows — saved as hidden, or left out by default (Flux, which has
  // its own page under Tools).
  const shown = new Set(resolved.flatMap((c) => c.kinds.map((k) => k.resource)));
  return {
    categories: resolved.map((c) => ({ id: c.id, name: c.name, kinds: c.kinds.map((k) => k.resource) })),
    hidden: kinds.map((k) => k.resource).filter((r) => !shown.has(r)),
  };
}

const paneHead: React.CSSProperties = { fontSize: 11, fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase', color: theme.euiTextSubduedColor };

export function LayoutEditor() {
  const { kinds, layout, saveLayout, resetLayout } = useCatalog();
  const saved = useMemo(() => draftFrom(kinds, layout), [kinds, layout]);
  const [draft, setDraft] = useState<Layout>(saved);
  const [dirty, setDirty] = useState(false);
  const [selected, setSelected] = useState<string>(saved.categories[0]?.id ?? HIDDEN);
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState('');
  const [dragging, setDragging] = useState<string>();
  const [dropOn, setDropOn] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Follow the saved layout until the user starts editing.
  useEffect(() => {
    if (!dirty) setDraft(saved);
  }, [saved]);
  useEffect(() => {
    if (selected !== HIDDEN && !draft.categories.some((c) => c.id === selected)) setSelected(draft.categories[0]?.id ?? HIDDEN);
  }, [draft, selected]);

  const byResource = useMemo(() => new Map(kinds.map((k) => [k.resource, k])), [kinds]);
  const where = (r: string) => (draft.hidden.includes(r) ? HIDDEN : draft.categories.find((c) => c.kinds.includes(r))?.id);
  const nameOf = (id?: string) => (id === HIDDEN ? 'Hidden' : draft.categories.find((c) => c.id === id)?.name || '—');

  const update = (f: (l: Layout) => Layout) => {
    setDraft((d) => f(JSON.parse(JSON.stringify(d))));
    setDirty(true);
    setError(undefined);
  };

  // Moves a kind into a category (or the hidden bin), at the end.
  const move = (resource: string, to: string) =>
    update((l) => {
      l.categories.forEach((c) => (c.kinds = c.kinds.filter((k) => k !== resource)));
      l.hidden = l.hidden.filter((k) => k !== resource);
      (to === HIDDEN ? l.hidden : l.categories.find((c) => c.id === to)!.kinds).push(resource);
      return l;
    });

  // The category a kind goes back to: its built-in one if it still exists, else Other.
  const defaultOf = (r: string) => {
    const k = byResource.get(r);
    return draft.categories.find((c) => c.name === k?.category)?.id ?? draft.categories.find((c) => c.name === OTHER)?.id;
  };

  const shiftCategory = (id: string, d: number) =>
    update((l) => {
      const i = l.categories.findIndex((c) => c.id === id);
      const j = i + d;
      if (i < 0 || j < 0 || j >= l.categories.length) return l;
      [l.categories[i], l.categories[j]] = [l.categories[j], l.categories[i]];
      return l;
    });

  const shiftKind = (id: string, r: string, d: number) =>
    update((l) => {
      const list = id === HIDDEN ? l.hidden : l.categories.find((c) => c.id === id)!.kinds;
      const i = list.indexOf(r);
      const j = i + d;
      if (i < 0 || j < 0 || j >= list.length) return l;
      [list[i], list[j]] = [list[j], list[i]];
      return l;
    });

  const addCategory = () => {
    const name = newName.trim();
    if (!name) return;
    if (draft.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) return setError(`There is already a category called ${name}`);
    let id = slug(name);
    while (draft.categories.some((c) => c.id === id)) id = `${id}-2`;
    update((l) => ((l.categories = [...l.categories, { id, name, kinds: [] }]), l));
    setSelected(id);
    setNewName('');
    setAdding(false);
  };

  const save = async () => {
    const problem = validateLayout(draft);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      await saveLayout(draft);
      setDirty(false);
      toast('Sidebar categories saved — everyone sees the new sidebar');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const current = selected === HIDDEN ? undefined : draft.categories.find((c) => c.id === selected);
  const currentKinds = selected === HIDDEN ? draft.hidden : current?.kinds ?? [];
  const destinations = [...draft.categories.map((c) => ({ value: c.id, text: c.name || '(unnamed)' })), { value: HIDDEN, text: 'Hidden' }];
  const f = find.trim().toLowerCase();
  const candidates = kinds
    .filter((k) => where(k.resource) !== selected)
    .filter((k) => !f || k.label.toLowerCase().includes(f) || k.kind.toLowerCase().includes(f) || k.group.toLowerCase().includes(f) || k.resource.includes(f) || (k.aliases ?? []).includes(f))
    .sort((a, b) => Number(b.clusters.length > 0) - Number(a.clusters.length > 0) || a.label.localeCompare(b.label));

  // ── Left: the categories, in sidebar order ──
  const catRow = (id: string, name: string, count: number, index?: number) => {
    const active = selected === id;
    const isDrop = dropOn === id && !!dragging;
    return (
      <div
        key={id}
        onClick={() => setSelected(id)}
        onDragOver={(e) => {
          e.preventDefault();
          setDropOn(id);
        }}
        onDragLeave={() => setDropOn(undefined)}
        onDrop={(e) => {
          e.preventDefault();
          const r = e.dataTransfer.getData('text/plain') || dragging;
          if (r && where(r) !== id) move(r, id);
          setDragging(undefined);
          setDropOn(undefined);
        }}
        data-test-subj={`layoutCategory-${id}`}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 6px 6px 10px',
          borderRadius: 6,
          cursor: 'pointer',
          marginBottom: 2,
          background: isDrop ? `${theme.euiColorPrimary}22` : active ? theme.euiFocusBackgroundColor ?? theme.euiColorLightShade : undefined,
          outline: isDrop ? `2px dashed ${theme.euiColorPrimary}` : undefined,
          borderLeft: `3px solid ${active ? theme.euiColorPrimary : 'transparent'}`,
        }}
      >
        {id === HIDDEN && <EuiIcon type="eyeClosed" size="s" color="subdued" />}
        <span style={{ flex: 1, minWidth: 0, fontWeight: active ? 600 : 500, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontStyle: id === HIDDEN ? 'italic' : undefined }}>
          {name || '(unnamed)'}
        </span>
        <span style={{ fontSize: 11.5, padding: '0 7px', borderRadius: 8, background: theme.euiColorLightShade, color: count ? theme.euiTextColor : theme.euiTextSubduedColor }}>{count}</span>
        {index !== undefined && (
          <span onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex' }}>
            <EuiButtonIcon iconType="arrowUp" size="xs" aria-label="Move up" disabled={index === 0} onClick={() => shiftCategory(id, -1)} />
            <EuiButtonIcon iconType="arrowDown" size="xs" aria-label="Move down" disabled={index === draft.categories.length - 1} onClick={() => shiftCategory(id, 1)} />
          </span>
        )}
      </div>
    );
  };

  // ── Right: one kind of the selected category ──
  const kindRow = (r: string, i: number) => {
    const k = byResource.get(r);
    if (!k) return null;
    const home = defaultOf(r);
    return (
      <div
        key={r}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', r);
          setDragging(r);
        }}
        onDragEnd={() => {
          setDragging(undefined);
          setDropOn(undefined);
        }}
        data-test-subj={`layoutKind-${r}`}
        style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 12px', borderBottom: `1px solid ${theme.euiBorderColor}`, background: dragging === r ? theme.euiColorLightestShade : undefined }}
      >
        <span title="Drag onto a category on the left" style={{ cursor: 'grab', color: theme.euiTextSubduedColor, display: 'inline-flex' }}>
          <EuiIcon type="grab" size="s" />
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13.5, fontWeight: 500 }}>{k.label}</div>
          <div style={{ fontSize: 11.5, color: theme.euiTextSubduedColor, fontFamily: MONO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {k.kind} · {k.group || 'core'}
          </div>
        </div>
        <span style={{ fontSize: 12, color: k.clusters.length ? theme.euiTextSubduedColor : theme.euiColorWarningText, width: 100, textAlign: 'right' }}>
          {k.clusters.length ? `${k.clusters.length} cluster${k.clusters.length === 1 ? '' : 's'}` : 'not reported'}
        </span>
        <EuiButtonIcon iconType="arrowUp" size="xs" aria-label="Earlier" disabled={i === 0} onClick={() => shiftKind(selected, r, -1)} />
        <EuiButtonIcon iconType="arrowDown" size="xs" aria-label="Later" disabled={i === currentKinds.length - 1} onClick={() => shiftKind(selected, r, 1)} />
        <div style={{ width: 200 }}>
          <EuiSelect compressed options={destinations} value={selected} onChange={(e) => move(r, e.target.value)} aria-label={`Move ${k.label} to`} data-test-subj={`layoutMove-${r}`} prepend="Move to" />
        </div>
        <EuiToolTip content={home && home !== selected ? `Back to ${nameOf(home)}` : 'Already in its default category'}>
          <EuiButtonIcon iconType="returnKey" aria-label="Back to its default category" disabled={!home || home === selected} onClick={() => home && move(r, home)} />
        </EuiToolTip>
      </div>
    );
  };

  return (
    <div>
      {/* Status and actions */}
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        style={{ padding: '10px 14px', marginBottom: 14, borderRadius: 8, background: dirty ? `${theme.euiColorWarning}1f` : theme.euiColorLightestShade, border: `1px solid ${dirty ? theme.euiColorWarning : theme.euiBorderColor}` }}
      >
        <EuiFlexItem>
          <span style={{ fontSize: 13 }}>
            <b>{dirty ? 'Unsaved changes' : layout ? 'Saved layout' : 'Built-in categories'}</b>
            <span style={{ color: theme.euiTextSubduedColor }}>
              {' — '}
              {dirty
                ? 'save to apply them to the sidebar for everyone.'
                : layout
                ? `saved ${layout.updatedAt ? `${age(layout.updatedAt)} ago` : ''}, shared by everyone using Fleet Console.`
                : 'nothing saved yet; saving shares your layout with everyone.'}{' '}
              Kinds you don't place (new CRDs) go to their default category, or to Other.
            </span>
          </span>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty size="s" color="danger" onClick={() => setConfirmReset(true)} disabled={!layout && !dirty}>
            Reset to built-in
          </EuiButtonEmpty>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="s"
            disabled={!dirty}
            onClick={() => {
              setDraft(saved);
              setDirty(false);
              setError(undefined);
            }}
          >
            Discard
          </EuiButtonEmpty>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton size="s" fill onClick={save} isLoading={busy} disabled={!dirty} data-test-subj="layoutSave">
            Save
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
      {error && <div style={{ color: theme.euiColorDangerText, fontSize: 13, marginBottom: 10, fontFamily: MONO }}>{error}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: '280px minmax(0, 1fr)', gap: 18, alignItems: 'start' }}>
        {/* Left pane */}
        <div style={{ border: `1px solid ${theme.euiBorderColor}`, borderRadius: 8, padding: 10, background: theme.euiColorEmptyShade, position: 'sticky', top: 0 }}>
          <div style={{ ...paneHead, padding: '2px 4px 8px' }}>Categories · sidebar order</div>
          {draft.categories.map((c, i) => catRow(c.id, c.name, c.kinds.length, i))}
          {adding ? (
            <div style={{ display: 'flex', gap: 6, padding: '6px 2px' }}>
              <EuiFieldText
                compressed
                autoFocus
                placeholder="Category name"
                value={newName}
                maxLength={40}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') addCategory();
                  if (e.key === 'Escape') {
                    setAdding(false);
                    setNewName('');
                  }
                }}
                data-test-subj="layoutNewName"
              />
              <EuiButton size="s" onClick={addCategory} disabled={!newName.trim()} data-test-subj="layoutAdd" style={{ minWidth: 0 }}>
                Add
              </EuiButton>
            </div>
          ) : (
            <EuiButtonEmpty size="s" iconType="plusInCircle" onClick={() => setAdding(true)} data-test-subj="layoutNew" style={{ marginTop: 4 }}>
              New category
            </EuiButtonEmpty>
          )}
          <div style={{ borderTop: `1px solid ${theme.euiBorderColor}`, margin: '8px 0' }} />
          {catRow(HIDDEN, 'Hidden from the sidebar', draft.hidden.length)}
          <div style={{ fontSize: 11.5, color: theme.euiTextSubduedColor, padding: '8px 4px 2px' }}>Drag a kind from the right onto a category to move it. Empty categories aren't shown in the sidebar.</div>
        </div>

        {/* Right pane */}
        <div>
          <div style={{ border: `1px solid ${theme.euiBorderColor}`, borderRadius: 8, background: theme.euiColorEmptyShade, marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', borderBottom: `1px solid ${theme.euiBorderColor}` }}>
              {current ? (
                <>
                  <div style={{ width: 300 }}>
                    <EuiFieldText
                      compressed
                      value={current.name}
                      maxLength={40}
                      onChange={(e) => update((l) => ((l.categories.find((c) => c.id === current.id)!.name = e.target.value), l))}
                      aria-label="Category name"
                      data-test-subj="layoutName"
                      prepend="Name"
                    />
                  </div>
                  <span style={{ fontSize: 12.5, color: theme.euiTextSubduedColor }}>
                    {currentKinds.length} kind{currentKinds.length === 1 ? '' : 's'} · position {draft.categories.findIndex((c) => c.id === current.id) + 1} of {draft.categories.length}
                  </span>
                  <span style={{ flex: 1 }} />
                  <EuiButtonEmpty
                    size="s"
                    color="danger"
                    iconType="trash"
                    onClick={() => (current.kinds.length ? setConfirmDelete(true) : update((l) => ((l.categories = l.categories.filter((c) => c.id !== current.id)), l)))}
                    data-test-subj="layoutDelete"
                  >
                    Delete category
                  </EuiButtonEmpty>
                </>
              ) : (
                <>
                  <EuiIcon type="eyeClosed" />
                  <span style={{ fontWeight: 600 }}>Hidden from the sidebar</span>
                  <span style={{ fontSize: 12.5, color: theme.euiTextSubduedColor }}>still reachable with ⌘K, links and their Tools page (Flux and policy kinds: Tools → Flux, Policies)</span>
                </>
              )}
            </div>
            {currentKinds.length === 0 ? (
              <div style={{ padding: 22, textAlign: 'center', fontSize: 13, color: theme.euiTextSubduedColor }}>{selected === HIDDEN ? 'Nothing hidden.' : 'No kinds yet — add some below.'}</div>
            ) : (
              currentKinds.map(kindRow)
            )}
          </div>

          <div style={{ border: `1px solid ${theme.euiBorderColor}`, borderRadius: 8, background: theme.euiColorEmptyShade }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: `1px solid ${theme.euiBorderColor}` }}>
              <span style={paneHead}>Add to {nameOf(selected)}</span>
              <span style={{ flex: 1 }} />
              <div style={{ width: 300 }}>
                <EuiFieldSearch compressed placeholder="Find kinds (name, kind, API group)" value={find} onChange={(e) => setFind(e.target.value)} isClearable data-test-subj="layoutFind" />
              </div>
            </div>
            <div style={{ maxHeight: 320, overflowY: 'auto' }}>
              {candidates.map((k) => (
                <div key={k.resource} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 14px', borderBottom: `1px solid ${theme.euiBorderColor}` }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontSize: 13.5 }}>{k.label}</span>
                    <span style={{ fontSize: 11.5, color: theme.euiTextSubduedColor, fontFamily: MONO, marginLeft: 8 }}>{k.group || 'core'}</span>
                  </div>
                  {!k.clusters.length && <span style={{ fontSize: 11.5, color: theme.euiColorWarningText }}>not reported</span>}
                  <span style={{ fontSize: 12, padding: '1px 8px', borderRadius: 8, background: theme.euiColorLightShade, whiteSpace: 'nowrap' }}>in {nameOf(where(k.resource))}</span>
                  <EuiButtonEmpty size="xs" iconType="plus" onClick={() => move(k.resource, selected)} data-test-subj={`layoutAdd-${k.resource}`}>
                    Add
                  </EuiButtonEmpty>
                </div>
              ))}
              {candidates.length === 0 && <div style={{ padding: 16, fontSize: 13, color: theme.euiTextSubduedColor, textAlign: 'center' }}>No other kinds match.</div>}
            </div>
          </div>
        </div>
      </div>

      {confirmDelete && current && (
        <EuiConfirmModal
          title={`Delete ${current.name}?`}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            // Its kinds go back to their defaults: drop the category and let resolveLayout place them.
            update((l) => draftFrom(kinds, { ...l, categories: l.categories.filter((x) => x.id !== current.id) }));
            setConfirmDelete(false);
          }}
          cancelButtonText="Keep it"
          confirmButtonText="Delete"
          buttonColor="danger"
        >
          <p>Its {current.kinds.length} kinds go back to their default category (or to Other when that category no longer exists).</p>
        </EuiConfirmModal>
      )}
      {confirmReset && (
        <EuiConfirmModal
          title="Reset the sidebar to the built-in categories?"
          onCancel={() => setConfirmReset(false)}
          onConfirm={async () => {
            setConfirmReset(false);
            try {
              await resetLayout();
              setDirty(false);
              toast('Sidebar reset to the built-in categories');
            } catch (e) {
              setError(errorText(e));
            }
          }}
          cancelButtonText="Cancel"
          confirmButtonText="Reset for everyone"
          buttonColor="danger"
        >
          <p>This removes the saved layout for everyone using Fleet Console.</p>
        </EuiConfirmModal>
      )}
    </div>
  );
}
