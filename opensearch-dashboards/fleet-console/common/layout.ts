// The sidebar layout: which categories there are, in what order, and which kinds each holds. Saved
// once for everyone (an OSD saved object); kinds it doesn't place — new CRDs, kinds added to the
// catalog later — go to their default category, or to "Other" when that category was removed.
import { CATEGORIES } from '.';

export interface LayoutCategory {
  id: string;
  name: string;
  // Resources (plural names, e.g. "deployments"), in display order.
  kinds: string[];
}

export interface Layout {
  categories: LayoutCategory[];
  // Resources left out of the sidebar (still reachable from ⌘K and links).
  hidden: string[];
  updatedAt?: string;
  updatedBy?: string;
}

export interface KindLike {
  resource: string;
  category: string;
  label: string;
}

export const OTHER = 'Other';

// Categories that have their own page under Tools instead of a sidebar section: their kinds are
// hidden from the sidebar unless a layout puts them in a category.
export const TOOL_CATEGORIES = ['Flux', 'Policies'];

export const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'category';

// The layout as shipped: the built-in categories, each with the kinds that default to it.
export function defaultLayout(kinds: KindLike[]): Layout {
  return {
    categories: CATEGORIES.filter((c) => !TOOL_CATEGORIES.includes(c)).map((c) => ({ id: slug(c), name: c, kinds: kinds.filter((k) => k.category === c).map((k) => k.resource) })),
    hidden: kinds.filter((k) => TOOL_CATEGORIES.includes(k.category)).map((k) => k.resource),
  };
}

export interface ResolvedCategory<K> {
  id: string;
  name: string;
  kinds: K[];
}

// The categories to show, with every known kind placed exactly once (or hidden).
export function resolveLayout<K extends KindLike>(kinds: K[], layout: Layout | undefined): ResolvedCategory<K>[] {
  const l = layout ?? defaultLayout(kinds);
  const byResource = new Map(kinds.map((k) => [k.resource, k]));
  const placed = new Set<string>(l.hidden);
  const out: ResolvedCategory<K>[] = l.categories.map((c) => {
    const ks: K[] = [];
    for (const r of c.kinds) {
      const k = byResource.get(r);
      if (k && !placed.has(r)) {
        ks.push(k);
        placed.add(r);
      }
    }
    return { id: c.id, name: c.name, kinds: ks };
  });
  // Unplaced kinds: their default category if the layout still has one by that name; kinds of a
  // Tools category (Flux, Policies) stay out of the sidebar; else Other.
  for (const k of kinds) {
    if (placed.has(k.resource)) continue;
    if (TOOL_CATEGORIES.includes(k.category) && !out.some((c) => c.name === k.category)) {
      placed.add(k.resource);
      continue;
    }
    let target = out.find((c) => c.name === k.category) ?? out.find((c) => c.name === OTHER);
    if (!target) {
      target = { id: slug(OTHER), name: OTHER, kinds: [] };
      out.push(target);
    }
    target.kinds.push(k);
    placed.add(k.resource);
  }
  return out;
}

// Checks a layout sent by the browser: unique ids, non-empty names, each kind in one place.
export function validateLayout(l: Layout): string | undefined {
  const ids = new Set<string>();
  const names = new Set<string>();
  const seen = new Set<string>();
  for (const c of l.categories) {
    if (!c.name.trim()) return 'A category needs a name';
    if (c.name.length > 40) return `Category name too long: ${c.name.slice(0, 40)}…`;
    if (ids.has(c.id)) return `Two categories have the id ${c.id}`;
    if (names.has(c.name.trim().toLowerCase())) return `Two categories are called ${c.name}`;
    ids.add(c.id);
    names.add(c.name.trim().toLowerCase());
    for (const k of c.kinds) {
      if (seen.has(k)) return `${k} is in two categories`;
      seen.add(k);
    }
  }
  if (l.categories.length > 50) return 'At most 50 categories';
  return undefined;
}
