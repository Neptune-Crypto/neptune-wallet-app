import { releaseNotesUrl } from "@/constant";
import { openConfirm } from "@/utils/confirm";
import { Anchor, FocusTrap, Text } from "@mantine/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useRef } from "react";
import { useUpdate } from "./update/update-context";

// Startup prompt: when the shared updater reports an available version, offer a
// one-click install once. The actual check/install live in UpdateProvider so the
// About view and sidebar badge share the same source of truth.
export const UpdateHandler = () => {
  const { status, version, install, sending, queued, sendRunning } = useUpdate();
  const promptedFor = useRef<string | null>(null);

  useEffect(() => {
    // A send from this window holds the prompt back until it ends. While a send
    // from before the window reopened runs, the prompt is skipped. An install
    // already queued needs no prompt.
    if (status !== "available" || !version || sending || queued) return;
    // Only prompt once per version, so dismissing with "Later" doesn't re-nag.
    if (promptedFor.current === version) return;
    let cancelled = false;
    sendRunning().then((running) => {
      if (cancelled || running) return;
      promptedFor.current = version;
      openConfirm({
        title: "Update available",
        children: (
          <>
            <FocusTrap.InitialFocus />
            <Text>A new version ({version}) is available. Download and install it now?</Text>
            <Anchor
              component="button"
              fz={14}
              fw={560}
              mt={8}
              onClick={() => openUrl(releaseNotesUrl(version))}
            >
              Release notes
            </Anchor>
          </>
        ),
        labels: { confirm: "Install and restart", cancel: "Later" },
        onConfirm: () => install(),
      });
    });
    return () => {
      cancelled = true;
    };
  }, [status, version, install, sending, queued, sendRunning]);

  return null;
};
