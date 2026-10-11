import { useLayoutEffect, useState } from 'react';

// The height from an element's top to the bottom of the window (less `gap`), kept up to date.
export function useFillHeight<T extends HTMLElement = HTMLDivElement>(gap = 0, min = 200) {
  const [el, ref] = useState<T | null>(null);
  const [height, setHeight] = useState(() => Math.max(min, window.innerHeight - 200));
  useLayoutEffect(() => {
    if (!el) return;
    const update = () => setHeight(Math.max(min, Math.round(window.innerHeight - el.getBoundingClientRect().top - gap)));
    update();
    window.addEventListener('resize', update);
    const ro = new ResizeObserver(update);
    if (el.parentElement) ro.observe(el.parentElement);
    const id = window.setInterval(update, 1000);
    return () => {
      window.removeEventListener('resize', update);
      ro.disconnect();
      window.clearInterval(id);
    };
  }, [el, gap, min]);
  return { ref, height };
}

// A value that settles: changes are applied after `ms` without another change.
export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useLayoutEffect(() => {
    const id = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return v;
}
