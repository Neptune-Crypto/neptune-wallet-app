// Props for a dialog whose content changes height (a step switch, a
// disclosure, an added field). It hangs from a fixed top, set to centre it at
// its `tallest` px, so a change below never moves what is under the pointer.
export function steadyDialog(tallest: number) {
  return { centered: false, yOffset: `max(16px, calc(50dvh - ${tallest / 2}px))` };
}
