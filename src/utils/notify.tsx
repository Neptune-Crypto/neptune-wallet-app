import { notifications } from "@mantine/notifications";
import { IconCheck } from "@tabler/icons-react";
import { ReactNode } from "react";
import { describeError } from "./error-text";
import { reportError } from "./report-error";

// Single place for toast conventions: position, durations, colors, title casing.
// Success toasts close quickly; errors linger long enough to read a two-sentence
// backend reason. Failures of long-running/unattended operations don't auto-close
// at all (sticky) — the user has likely tabbed away, and an outcome they must see
// cannot expire on a timer (pass { sticky: true } / use failed()).
// Bottom right, clear of the buttons some page headers carry at the top right.
const POSITION = "bottom-right" as const;
const SUCCESS_AUTO_CLOSE = 2500;
const ERROR_AUTO_CLOSE = 8000;

// A toast without a title leads with its message.
function headed(message: ReactNode, title?: string) {
  return title ? { title, message } : { title: message, message: undefined };
}

export const notify = {
  success(message: ReactNode, title?: string) {
    notifications.show({
      position: POSITION,
      color: "var(--color-positive)",
      ...headed(message, title),
      autoClose: SUCCESS_AUTO_CLOSE,
    });
  },

  /** Shows a failure, and logs `error` if there is one. */
  error(
    error: unknown,
    fallback: string,
    title?: string,
    opts?: { sticky?: boolean; id?: string }
  ) {
    if (error !== undefined) reportError(title ?? fallback, error);
    // Replace-not-stack: with an id, a retry swaps the visible toast instead of
    // piling up a second one (e.g. repeated wrong-password attempts).
    if (opts?.id) {
      notifications.hide(opts.id);
    }
    notifications.show({
      id: opts?.id,
      position: POSITION,
      color: "var(--color-negative)",
      ...headed(describeError(error, fallback), title),
      autoClose: opts?.sticky ? false : ERROR_AUTO_CLOSE,
      withCloseButton: true,
    });
  },

  info(message: ReactNode, title?: string, opts?: { sticky?: boolean }) {
    notifications.show({
      position: POSITION,
      ...headed(message, title),
      autoClose: opts?.sticky ? false : ERROR_AUTO_CLOSE,
    });
  },

  // For long-running flows: show a spinner toast, then resolve it in place.
  loading(title: string, message: ReactNode): string {
    return notifications.show({
      position: POSITION,
      loading: true,
      title,
      message,
      autoClose: false,
      withCloseButton: false,
    });
  },

  done(id: string, title: string, message: ReactNode) {
    notifications.update({
      id,
      position: POSITION,
      color: "var(--color-positive)",
      title,
      message,
      icon: <IconCheck size={18} />,
      loading: false,
      autoClose: SUCCESS_AUTO_CLOSE,
      withCloseButton: true,
    });
  },

  failed(id: string, error: unknown, fallback: string, title: string) {
    reportError(title, error);
    notifications.update({
      id,
      position: POSITION,
      color: "var(--color-negative)",
      title,
      message: describeError(error, fallback),
      loading: false,
      // Sticky: failed() always resolves a loading toast, i.e. an operation the
      // user waited on and may have tabbed away from — the outcome must wait to
      // be dismissed, not expire unseen.
      autoClose: false,
      withCloseButton: true,
    });
  },
};
