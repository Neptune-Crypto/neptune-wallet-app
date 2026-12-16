// Props for a dialog whose content changes height (a step switch, a
// disclosure, an added field). It hangs from a fixed top instead of being
// centred again, so a change below never moves what is under the pointer.
// The top centres the dialog at its tallest, given in px.
export function steadyDialog(tallest: number) {
  return { centered: false, yOffset: `max(16px, calc(50dvh - ${tallest / 2}px))` };
}
