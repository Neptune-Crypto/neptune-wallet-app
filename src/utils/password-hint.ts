export function passwordHint(
  wrong: boolean,
  capsLock: boolean
): { error?: string; description?: string } {
  if (wrong) {
    return { error: capsLock ? "Incorrect password. Caps Lock is on." : "Incorrect password." };
  }
  return capsLock ? { description: "Caps Lock is on." } : {};
}
