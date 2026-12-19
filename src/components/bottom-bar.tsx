import { ReactNode, useEffect, useRef } from "react";

/** A bar pinned under a page's content. Toasts are lifted clear of it. */
export default function BottomBar({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      root.style.setProperty("--toast-lift", `${bar.offsetHeight}px`);
    });
    observer.observe(bar);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--toast-lift");
    };
  }, []);
  return (
    <div ref={ref} className={className} data-bottom-bar>
      {children}
    </div>
  );
}
