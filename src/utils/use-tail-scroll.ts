import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";

/** How many more rows than a windowful are drawn on each side of those in view. */
const SPARE = 30;

/** The index of the first row that ends below `top`, by halving: the rows stand in order. */
function firstBelow(rows: HTMLCollectionOf<Element>, top: number): number {
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rows[middle].getBoundingClientRect().bottom > top) high = middle;
    else low = middle + 1;
  }
  return low;
}

function rowsIn(view: HTMLElement | null, rowHeight: number): number {
  return view ? Math.ceil(view.clientHeight / rowHeight) : 0;
}

/** Where `key` is among `keys`, or else the first one after it. */
function placeOf(key: string, keys: string[]): number {
  const place = keys.indexOf(key);
  if (place !== -1) return place;
  const next = keys.findIndex((other) => other > key);
  return next === -1 ? keys.length - 1 : next;
}

/**
 * Scrolling for a long list that grows at the end and drops old rows. It
 * stays at the end until the reader scrolls up, and then holds the rows in view
 * still. Thousands of rows at once freeze the window, so only those from `from`
 * to `to` are to be drawn, between the empty elements `above` and `below`, which
 * take the room of the others.
 *
 * `keys` names the rows, in rising order. Each has the class `rowClass`; headings
 * between them do not. `rowHeight` is that of a row with a single line. The
 * browser's own scroll anchoring must be off: not every webview has it.
 */
export function useTailScroll(keys: string[], rowClass: string, rowHeight: number) {
  const viewport = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const above = useRef<HTMLDivElement>(null);
  const below = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  // The same as `atEnd`, for callbacks that run between renders.
  const following = useRef(true);
  // The first row in view, and how far below the top of the viewport it starts.
  // Without an offset the list is at its very start, above the first heading.
  const held = useRef<{ key: string; offset?: number; scrollTop: number }>();
  // How much taller `above` is than `rowHeight` for each of its rows.
  const extra = useRef(0);

  const seen = rowsIn(viewport.current, rowHeight);
  const first =
    following.current || !held.current ? keys.length - seen : placeOf(held.current.key, keys);
  const from = Math.max(0, first - seen - SPARE);
  const to = Math.min(keys.length, first + 2 * seen + SPARE);
  const drawn = useRef({ keys, from, to });
  const settledKeys = useRef(keys);

  const onScroll = useCallback(() => {
    const view = viewport.current;
    const rows = list.current?.getElementsByClassName(rowClass);
    if (!view?.clientHeight || !rows || !above.current || !below.current) return;
    following.current = view.scrollHeight - view.scrollTop - view.clientHeight < 20;
    setAtEnd(following.current);
    held.current = undefined;
    if (rows.length === 0) return;

    const { keys, from, to } = drawn.current;
    const { top } = view.getBoundingClientRect();
    const before = above.current.getBoundingClientRect();
    const after = below.current.getBoundingClientRect();
    const isBefore = from > 0 && top < before.bottom;
    const isAfter = to < keys.length && top >= after.top;
    let place: number;
    let offset: number | undefined;
    if (isBefore || isAfter) {
      // A guess, from how far into the empty space the reader is.
      const exact = isBefore
        ? (from * (top - before.top)) / before.height
        : to + ((keys.length - to) * (top - after.top)) / after.height;
      place = Math.min(Math.max(Math.floor(exact), 0), keys.length - 1);
      offset = exact > 0 ? (place - exact) * rowHeight : undefined;
    } else {
      const index = firstBelow(rows, top);
      place = from + index;
      offset = rows[index].getBoundingClientRect().top - top;
    }
    held.current = { key: keys[place], offset, scrollTop: view.scrollTop };

    const seen = rowsIn(view, rowHeight);
    const nearStart = from > 0 && place < from + seen;
    const nearEnd = to < keys.length && place + 2 * seen > to;
    if (isBefore || isAfter || nearStart || nearEnd) redraw();
  }, [rowClass, rowHeight]);

  // After the rows or their heights changed: back to the end, or to the held row.
  const settle = useCallback(() => {
    const view = viewport.current;
    if (!view?.clientHeight || !list.current || !above.current || !below.current) return;
    const { keys, from, to } = drawn.current;
    const sameKeys = settledKeys.current === keys;
    settledKeys.current = keys;
    if (from === 0 || following.current) extra.current = 0;
    // At least a pixel for each row, so that each place in it stands for a row.
    const space = Math.max(from, from * rowHeight + extra.current);
    above.current.style.height = `${space}px`;
    below.current.style.height = `${(keys.length - to) * rowHeight}px`;

    if (following.current) {
      view.scrollTop = view.scrollHeight;
    } else if (held.current) {
      const { key, offset, scrollTop } = held.current;
      const row = list.current.getElementsByClassName(rowClass)[placeOf(key, keys) - from];
      if (offset === undefined) {
        view.scrollTop = 0;
      } else if (row) {
        // The reader may have scrolled on without an event yet. A list that became
        // too short for the old position tells nothing about that.
        const fits = scrollTop <= view.scrollHeight - view.clientHeight;
        const scrolled = fits ? view.scrollTop - scrollTop : 0;
        const wanted = view.getBoundingClientRect().top + offset - scrolled;
        const moved = row.getBoundingClientRect().top - wanted;
        // Setting `scrollTop` stops a scroll that is under way, so the space
        // above makes up for wrapped lines that came or went, if it can.
        if (sameKeys && from > 0 && space - moved >= from) {
          extra.current -= moved;
          above.current.style.height = `${space - moved}px`;
        } else if (Math.abs(moved) > 0.5) {
          view.scrollTop += moved;
        }
      }
    }
    onScroll();
  }, [onScroll, rowClass, rowHeight]);

  useLayoutEffect(() => {
    drawn.current = { keys, from, to };
    settle();
  }, [keys, from, to, settle]);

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

  return { viewport, list, above, below, from, to, atEnd, onScroll, toEnd };
}
