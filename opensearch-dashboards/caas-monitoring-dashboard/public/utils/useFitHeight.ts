import { useLayoutEffect, useState } from 'react';

// A scrolling table's max height that fits the screen: it ends at the bottom of the window when the
// page is scrolled to the top (the space below the table's top, less `bottomGap` for the card and page
// padding). A table far down the page, with little room left, gets `minShare` of the window instead,
// so it never shrinks to a sliver. Recomputed when the window resizes or the content
// above the table changes size.
//
// `ref` is a callback ref: tables render only once their data has loaded, so the element (not a
// mount-time ref) drives the measurement.
export function useFitHeight<T extends HTMLElement = HTMLDivElement>(bottomGap = 64, minShare = 0.3) {
  const [el, ref] = useState<T | null>(null);
  const [maxHeight, setMaxHeight] = useState<number>(() => Math.round(window.innerHeight * minShare));

  useLayoutEffect(() => {
    if (!el) {
      return;
    }
    // The nearest scrolling ancestor (OpenSearch Dashboards scrolls <body>, under its fixed header).
    let scroller: HTMLElement | null = el.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement;
    }
    const scrollTop = () => (scroller ? scroller.scrollTop : window.scrollY);
    const update = () => {
      // The table's top as it is with the page scrolled to the top.
      const top = el.getBoundingClientRect().top + scrollTop();
      const available = window.innerHeight - top - bottomGap;
      setMaxHeight(Math.round(Math.max(available, window.innerHeight * minShare)));
    };
    update();
    window.addEventListener('resize', update);
    // Content above the table changing size (data loading, filters, a hex grid) resizes its ancestors.
    const observer = new ResizeObserver(update);
    for (let a = el.parentElement; a && a !== scroller; a = a.parentElement) {
      observer.observe(a);
    }
    return () => {
      window.removeEventListener('resize', update);
      observer.disconnect();
    };
  }, [el, bottomGap, minShare]);

  return { ref, maxHeight };
}
