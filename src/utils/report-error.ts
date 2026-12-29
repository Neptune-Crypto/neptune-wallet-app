import { log } from "@/commands/log";
import { isWrongPassword, rawErrorText } from "./error-text";

const LINE_LIMIT = 1500;

/**
 * The line for the log about a failure, or null when the wallet's local API
 * answered with it, as the backend logs those itself. It says "Could not", as
 * the lines of the backend do.
 */
export function errorLine(what: string, error: unknown): string | null {
  if (error && typeof error === "object" && "response" in error && error.response) return null;
  const reason = rawErrorText(error).trim();
  const start = what.replace(/^Couldn't /, "Could not ");
  return (reason ? `${start}: ${reason}` : start).slice(0, LINE_LIMIT);
}

/** Adds a failure to the log under Settings > Logs. `what` says what went wrong. */
export function reportError(what: string, error: unknown, level: "error" | "debug" = "error") {
  const line = errorLine(what, error);
  if (line === null) return;
  console[level](line);
  // A mistyped password is no failure of the wallet.
  log(isWrongPassword(error) ? "info" : level, line).catch(() => {});
}

/** The error with the place in the code it came from. Not every browser engine
 *  starts the stack with the message. */
export function withStack(error: unknown): unknown {
  if (!(error instanceof Error) || !error.stack) return error;
  return error.stack.includes(error.message) ? error.stack : `${error}\n${error.stack}`;
}

/** Logs the errors that no code catches, which are all that a crash of the
 *  interface leaves behind. */
export function reportUncaughtErrors() {
  window.addEventListener("error", ({ error, message }) => {
    // Browsers report a resize they put off to the next frame this way.
    if (message.startsWith("ResizeObserver loop")) return;
    reportError("Uncaught error", withStack(error ?? message));
  });
  window.addEventListener("unhandledrejection", ({ reason }) => {
    reportError("Uncaught error in a promise", withStack(reason));
  });
}
