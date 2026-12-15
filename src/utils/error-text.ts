// Errors reach the interface as strings from Tauri commands, as replies from
// the wallet's local server, or as plain Error objects. This is the one place
// that turns them into something to read.

/** The text an error arrived with, whatever its shape. */
export function rawErrorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const reply = (error as { response?: { data?: unknown } }).response?.data;
    if (typeof reply === "string" && reply) return reply;
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return "";
}

// Errors with a known cause, and the sentence shown for each.
const KNOWN_CAUSES: [RegExp, string][] = [
  [/wrong password|password is wrong/i, "Incorrect password. Check Caps Lock and try again."],
  [/password (is )?not set/i, "No password has been set yet."],
  [
    /error sending request|connection refused|dns error|operation timed out/i,
    "The node could not be reached. Check your connection, or the node address in Settings.",
  ],
  [/^Network Error$|ERR_NETWORK/i, "The wallet's local API did not answer. Try again in a moment."],
];

const DETAIL_LIMIT = 160;

/**
 * What to tell the user about a failure: a written sentence for a known cause,
 * the backend's own sentence when it wrote one, and otherwise the caller's
 * fallback with a short excerpt of what arrived.
 */
export function describeError(error: unknown, fallback: string): string {
  const raw = rawErrorText(error)
    .replace(/^Something went wrong:\s*/, "")
    .trim();
  if (!raw) return fallback;

  const known = KNOWN_CAUSES.find(([pattern]) => pattern.test(raw));
  if (known) return known[1];

  const lines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  // A multi-line dump names its cause in a `context: "..."` field.
  const quoted = lines.length > 1 ? raw.match(/context:\s*"([^"]+)"/)?.[1] : undefined;
  const first = quoted ?? lines[0];
  if (lines.length === 1 && /^[A-Z]/.test(first) && first.length <= 320) return first;

  const detail = first.length > DETAIL_LIMIT ? `${first.slice(0, DETAIL_LIMIT)}…` : first;
  return `${fallback} Details: ${detail}`;
}
