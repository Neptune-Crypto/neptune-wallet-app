import { sendInProgress } from "@/commands/wallet";
import { useSending } from "@/store/execution/hooks";
import { notify } from "@/utils/notify";
import { reportError } from "@/utils/report-error";
import { isTauri } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

// Single source of truth for app updates: routes all its consumers (startup
// modal, About view, sidebar and tab badges) through Tauri's one-click updater, so every
// surface offers the same install action and check failures are visible.

export type UpdateStatus = "checking" | "upToDate" | "available" | "installing" | "error";

interface UpdateState {
  status: UpdateStatus;
  /** The available update's version (only set when status === "available"). */
  version?: string;
  /** Error message from the last check/install, when status === "error". */
  error?: string;
  /** Re-run the update check (e.g. the About page's "Retry"). */
  checkForUpdates: () => Promise<void>;
  /** Download + install the pending update, then relaunch. During a send it
   *  waits instead (see `queued`). */
  install: () => Promise<void>;
  /** A send started in this window is running, so installing would wait. */
  sending: boolean;
  /** Install was chosen during a send; it runs once the send is done. */
  queued: boolean;
  /** Whether a send is running, this window's or one the backend still has
   *  from before the window was opened again. */
  sendRunning: () => Promise<boolean>;
}

const QUEUED_POLL_MS = 2000;

const UpdateContext = createContext<UpdateState | null>(null);

export function UpdateProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<UpdateStatus>("checking");
  const [version, setVersion] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [queued, setQueued] = useState(false);
  // The Tauri Update object carries downloadAndInstall(); it can't live in Redux.
  const updateRef = useRef<Update | null>(null);
  const sending = useSending() != null;
  const sendingRef = useRef(sending);
  sendingRef.current = sending;

  const sendRunning = useCallback(async () => {
    if (sendingRef.current) return true;
    try {
      return await sendInProgress();
    } catch {
      return false;
    }
  }, []);

  const checkForUpdates = useCallback(async () => {
    // Not in Tauri (e.g. a plain browser / Playwright): nothing to check.
    if (!isTauri()) {
      setStatus("upToDate");
      return;
    }
    setStatus("checking");
    setError(undefined);
    try {
      const update = await check();
      if (update?.available) {
        updateRef.current = update;
        setVersion(update.version);
        setStatus("available");
      } else {
        updateRef.current = null;
        setVersion(undefined);
        setStatus("upToDate");
      }
    } catch (e: any) {
      // Automatic check failures are surfaced on the About page (with Retry),
      // not as a startup toast — being offline is common and shouldn't nag.
      reportError("Couldn't check for updates", e);
      setError(e?.message ?? String(e));
      setStatus("error");
    }
  }, []);

  const installNow = useCallback(async () => {
    const update = updateRef.current;
    if (!update) return;
    setStatus("installing");
    try {
      await update.downloadAndInstall();
      await relaunch();
    } catch (e: any) {
      // Install is a user action, so failing it does deserve a toast.
      setError(e?.message ?? String(e));
      setStatus("available");
      notify.error(e, "Please try again.", "Couldn't install update", { sticky: true });
    }
  }, []);

  // Installing relaunches the app, which would end a proof or a broadcast.
  const install = useCallback(async () => {
    if (!(await sendRunning())) return installNow();
    setQueued(true);
    notify.info(
      "It installs once your transaction has been broadcast, and the wallet restarts then.",
      "Update waits for your send"
    );
  }, [sendRunning, installNow]);

  useEffect(() => {
    if (!queued) return;
    const timer = setInterval(async () => {
      if (await sendRunning()) return;
      clearInterval(timer);
      setQueued(false);
      installNow();
    }, QUEUED_POLL_MS);
    return () => clearInterval(timer);
  }, [queued, sendRunning, installNow]);

  useEffect(() => {
    checkForUpdates();
  }, [checkForUpdates]);

  return (
    <UpdateContext.Provider
      value={{ status, version, error, checkForUpdates, install, sending, queued, sendRunning }}
    >
      {children}
    </UpdateContext.Provider>
  );
}

export function useUpdate(): UpdateState {
  const ctx = useContext(UpdateContext);
  if (!ctx) throw new Error("useUpdate must be used within an UpdateProvider");
  return ctx;
}
