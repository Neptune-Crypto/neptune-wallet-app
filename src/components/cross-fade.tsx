import { ReactNode, useEffect, useRef, useState } from "react";

interface CrossFadeProps {
  /** What the content shows, such as the amount. A new value fades in over the old. */
  value: string;
  children: ReactNode;
}

// A figure that changes fades from the old value to the new one, rather than
// jumping. Under reduced motion the new value simply replaces the old.
export default function CrossFade({ value, children }: CrossFadeProps) {
  const lastChildren = useRef(children);
  useEffect(() => {
    lastChildren.current = children;
  });
  const [current, setCurrent] = useState(value);
  const [leaving, setLeaving] = useState<{ value: string; node: ReactNode } | null>(null);
  if (value !== current) {
    setCurrent(value);
    setLeaving({ value: current, node: lastChildren.current });
  }

  return (
    <span className="cross-fade">
      {leaving && (
        <span
          key={`out-${leaving.value}`}
          className="cross-fade-out"
          aria-hidden
          onAnimationEnd={() => setLeaving(null)}
        >
          {leaving.node}
        </span>
      )}
      <span key={`in-${value}`} className={leaving ? "cross-fade-in" : undefined}>
        {children}
      </span>
    </span>
  );
}
