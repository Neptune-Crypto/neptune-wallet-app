import { ReactNode, startTransition, useEffect, useRef, useState } from "react";

const STEP = 100;

/**
 * How many of a long list's `total` rows to draw. Thousands at once freeze the
 * window, so more are added as the end comes near. A new `list` key starts over.
 * Put `more` in the positioned box that holds the rows.
 */
export function useRowsShown(list: string, total: number): { shown: number; more: ReactNode } {
  const [grown, setGrown] = useState({ list, shown: STEP });
  const shown = grown.list === list ? grown.shown : STEP;
  // A transition, so that drawing the next rows does not hold up the scrolling.
  const grow = () => startTransition(() => setGrown({ list, shown: shown + STEP }));
  return {
    shown,
    // A new watcher for each step: the last one stays silent while the end is near.
    more: shown < total && <EndWatcher key={`${list} ${shown}`} onNear={grow} />,
  };
}

/** Lies over the last rows, so it comes into view before the end does. */
function EndWatcher({ onNear }: { onNear: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onNear();
    });
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      aria-hidden
      style={{
        position: "absolute",
        bottom: 0,
        left: 0,
        width: 1,
        height: 3000,
        pointerEvents: "none",
      }}
    />
  );
}
