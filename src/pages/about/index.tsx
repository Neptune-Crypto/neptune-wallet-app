import { AppMark } from "@/components/loading-card";
import { useUpdate } from "@/components/update/update-context";
import { ISSUES_URL, releaseNotesUrl, RELEASES_URL, SOURCE_URL, TELEGRAM_URL } from "@/constant";
import { queryAboutInfo } from "@/store/about/about-slice";
import { useBuildInfo, useVersion } from "@/store/about/hooks";
import { useAppDispatch } from "@/store/hooks";
import { formatExact } from "@/utils/format";
import { Anchor, Button, Flex, Loader, Text } from "@mantine/core";
import { IconBrandGithub, IconBrandTelegram, IconBug } from "@tabler/icons-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect } from "react";

/** The build's RFC 3339 time in the app's date format, or as given if unreadable. */
function builtAt(time?: string) {
  const date = time ? new Date(time) : null;
  return date && !Number.isNaN(date.getTime()) ? formatExact(date) : time;
}

// Content-only view of the About info, rendered as the "About" tab inside
// Settings. Kept free of a page header so it composes inside Settings' tabs.
export function AboutView() {
  const buildInfo = useBuildInfo();
  const version = useVersion();
  const update = useUpdate();
  const newVersion = update.version;
  const dispatch = useAppDispatch();
  useEffect(() => {
    dispatch(queryAboutInfo());
  }, [dispatch]);
  return (
    <div style={{ maxWidth: 640 }}>
      <div className="panel" style={{ padding: "6px 18px" }}>
        <Flex align="center" gap={12} py={12}>
          <AppMark size={34} />
          <div>
            <Text component="h2" fz={17} fw={650} style={{ letterSpacing: "-0.01em" }}>
              Neptune Wallet
            </Text>
            <Text c="var(--ink-2)">A desktop wallet for Neptune Cash (NPT)</Text>
          </div>
        </Flex>
        <div className="kv" style={{ borderTop: "1px solid var(--line-2)" }}>
          <Text c="var(--ink-2)">Version</Text>
          <Flex align="center" gap={12}>
            <Text fw={560}>{version}</Text>
            {version && (
              <Anchor
                component="button"
                fz={13}
                fw={560}
                onClick={() => openUrl(releaseNotesUrl(version))}
              >
                Release notes
              </Anchor>
            )}
          </Flex>
        </div>
        <div className="kv" style={{ borderTop: "1px solid var(--line-2)" }}>
          <Text c="var(--ink-2)">Updates</Text>
          {update.status === "checking" && (
            <Flex align="center" gap={8}>
              <Loader size="xs" />
              <Text>Checking for updates…</Text>
            </Flex>
          )}
          {update.status === "upToDate" && <Text>You are on the latest version.</Text>}
          {update.status === "available" && update.queued && (
            <Text ta="right">
              Version {update.version} installs once your transaction has been broadcast.
            </Text>
          )}
          {update.status === "available" && !update.queued && (
            <Flex align="center" justify="flex-end" gap={12} wrap="wrap">
              <Text fw={620}>
                Version {update.version} is {update.sending ? "ready" : "available"}.
              </Text>
              {newVersion && (
                <Anchor
                  component="button"
                  fz={13}
                  fw={560}
                  onClick={() => openUrl(releaseNotesUrl(newVersion))}
                >
                  Release notes
                </Anchor>
              )}
              <Button size="xs" onClick={() => update.install()}>
                {update.sending ? "Install after the send" : "Install and restart"}
              </Button>
              {/* One-click install can't service every packaging (e.g. Linux
                  .deb/.rpm installs, which the updater cannot replace in
                  place), so always offer the releases page as a manual path. */}
              <Anchor component="button" fz={13} fw={560} onClick={() => openUrl(RELEASES_URL)}>
                Download from the releases page
              </Anchor>
              {update.sending && (
                <Text fz={13} c="var(--ink-2)" ta="right" w="100%">
                  A transaction is being created. Installing restarts the wallet, so it waits until
                  the transaction has been broadcast.
                </Text>
              )}
            </Flex>
          )}
          {update.status === "installing" && (
            <Flex align="center" gap={8}>
              <Loader size="xs" />
              <Text>Installing update…</Text>
            </Flex>
          )}
          {update.status === "error" && (
            <Flex align="center" justify="flex-end" gap={12} wrap="wrap">
              <Text>Couldn't check for updates.</Text>
              <Button size="xs" variant="default" onClick={() => update.checkForUpdates()}>
                Retry
              </Button>
              <Anchor component="button" fz={13} fw={560} onClick={() => openUrl(RELEASES_URL)}>
                Download from the releases page
              </Anchor>
            </Flex>
          )}
        </div>
        <div className="kv" style={{ borderTop: "1px solid var(--line-2)" }}>
          <Text c="var(--ink-2)">Build</Text>
          <Text>{[buildInfo?.commit, builtAt(buildInfo?.time)].filter(Boolean).join(" · ")}</Text>
        </div>
      </div>
      <Flex gap={10} mt={14}>
        <Button
          variant="default"
          leftSection={<IconBrandTelegram size={16} />}
          onClick={() => openUrl(TELEGRAM_URL)}
        >
          Ask on Telegram
        </Button>
        <Button
          variant="default"
          leftSection={<IconBug size={16} />}
          onClick={() => openUrl(ISSUES_URL)}
        >
          Report a problem
        </Button>
        <Button
          variant="default"
          leftSection={<IconBrandGithub size={16} />}
          onClick={() => openUrl(SOURCE_URL)}
        >
          Source code
        </Button>
      </Flex>
      <Text fz={13} c="var(--ink-2)" mt={10}>
        Nobody who helps you needs your seed phrase or password. Anyone who asks for them is a
        thief.
      </Text>
    </div>
  );
}
