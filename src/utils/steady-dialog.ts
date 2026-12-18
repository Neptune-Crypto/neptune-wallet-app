// Props for a dialog whose content changes height (a step switch, a
// disclosure, an added field). It hangs from a fixed top, set to centre it at
// its `tallest` px, so a change below never moves what is under the pointer.
// Past `tallest` it grows towards the window's bottom edge before it scrolls.
export function steadyDialog(tallest: number) {
  const top = `max(12px, calc(50dvh - ${tallest / 2}px))`;
  return {
    centered: false,
    yOffset: top,
    styles: { content: { maxHeight: `calc(100dvh - ${top} - 12px)` } },
  };
}
