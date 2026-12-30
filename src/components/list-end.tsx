import { useEffect, useRef, useState } from "react";

/**
 * Put after the rows in a ScrollArea: while more of them follow below, those at
 * the bottom of the view fade out.
 */
export default function ListEnd() {
  const end = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);

  useEffect(() => {
    if (!end.current) return;
    const observer = new IntersectionObserver(
      (entries) => setMore(!entries[entries.length - 1].isIntersecting),
      {
        root: end.current.closest(".mantine-ScrollArea-viewport"),
        // At some display scales a list stops a fraction of a pixel short of its end.
        rootMargin: "0px 0px 4px 0px",
      }
    );
    observer.observe(end.current);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div ref={end} />
      <div className="list-end" data-more={more || undefined} aria-hidden />
    </>
  );
}
