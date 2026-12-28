import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** The first row that ends below `top`, by halving: the rows stand in order. */
function firstBelow(rows: HTMLCollectionOf<Element>, top: number): Element | undefined {
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rows[middle].getBoundingClientRect().bottom > top) high = middle;
    else low = middle + 1;
  }
  return rows[low];
}

/**
 * Scrolling for a list that grows at the end and drops its oldest rows. It stays
 * at the end until the reader scrolls up, and then holds the rows in view still.
 *
 * `rows` changes when the rows do, and each has the class `rowClass`; headings
 * between them do not. The browser's own scroll anchoring must be off for the
 * list: not every webview has it.
 */
export function useTailScroll(rows: unknown, rowClass: string) {
  const viewport = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  // The same as `atEnd`, for callbacks that run between renders.
  const following = useRef(true);
  // The first row in view, and how far below the top of the viewport it starts.
  const held = useRef<{ row: Element; offset: number }>();

  const onScroll = useCallback(() => {
    const view = viewport.current;
    if (!view || !list.current) return;
    following.current = view.scrollHeight - view.scrollTop - view.clientHeight < 20;
    setAtEnd(following.current);
    const top = view.getBoundingClientRect().top;
    const row = firstBelow(list.current.getElementsByClassName(rowClass), top);
    held.current = row && { row, offset: row.getBoundingClientRect().top - top };
  }, [rowClass]);

  // After the rows or their heights changed: back to the end, or to the held row.
  const settle = useCallback(() => {
    const view = viewport.current;
    if (!view) return;
    if (following.current) {
      view.scrollTop = view.scrollHeight;
    } else if (held.current?.row.isConnected) {
      const { row, offset } = held.current;
      const moved = row.getBoundingClientRect().top - view.getBoundingClientRect().top - offset;
      // Even setting the same value would stop a scroll that is under way.
      if (moved) view.scrollTop += moved;
    }
    onScroll();
  }, [onScroll]);

  useLayoutEffect(settle, [rows, settle]);

  // Heights also change without new rows: the window resizes, a line wraps.
  useEffect(() => {
    if (!viewport.current || !list.current) return;
    const observer = new ResizeObserver(settle);
    observer.observe(viewport.current);
    observer.observe(list.current);
    return () => observer.disconnect();
  }, [settle]);

  const toEnd = useCallback(() => {
    following.current = true;
    settle();
  }, [settle]);

  return { viewport, list, atEnd, onScroll, toEnd };
}
