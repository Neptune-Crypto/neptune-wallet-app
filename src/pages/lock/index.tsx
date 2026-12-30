import { input_password } from "@/commands/password";
import { AppMark } from "@/components/loading-card";
import { checkAuthPassword } from "@/store/auth/auth-slice";
import { useAuth } from "@/store/auth/hooks";
import { useAppDispatch } from "@/store/hooks";
import { useSyncedBlock } from "@/store/sync/hooks";
import { passwordHint } from "@/utils/password-hint";
import { useCapsLock } from "@/utils/use-caps-lock";
import { Anchor, Button, Flex, List, PasswordInput, Text } from "@mantine/core";
import { IconLockOpen } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import HomeScreen from "../home";
import classes from "../home/onboarding.module.css";

function LockPage() {
  const [password, setPassword] = useState("");
  const [wrong, setWrong] = useState(false);
  const [checking, setChecking] = useState(false);
  const capsLock = useCapsLock();
  const [help, setHelp] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const helpTitle = useRef<HTMLParagraphElement>(null);
  const dispatch = useAppDispatch();
  const { hasPassword, checked, lock } = useAuth();
  const idle = lock?.idleMinutes;
  const syncedBlock = useSyncedBlock();
  // The password form and the blank screen before it are dark; the window
  // buttons read this to draw in white.
  const dark = !checked || hasPassword;
  useEffect(() => {
    if (!dark) return;
    document.documentElement.dataset.ground = "dark";
    return () => {
      delete document.documentElement.dataset.ground;
    };
  }, [dark]);

  // The help and the form swap in place, so focus follows to the one shown.
  useEffect(() => {
    (help ? helpTitle : input).current?.focus();
  }, [help]);

  async function handleUnlock() {
    if (checking) return;
    if (!password) {
      input.current?.focus();
      return;
    }
    setChecking(true);
    try {
      await input_password(password);
      dispatch(checkAuthPassword());
    } catch (error) {
      setWrong(true);
      // Selected, so typing again replaces the rejected password.
      input.current?.focus();
      input.current?.select();
    }
    setChecking(false);
  }

  // Until the backend answers, either the welcome screen or the password form
  // may be due, so only the bare background shows: nothing on it can jump.
  if (!checked) {
    return <div className={`${classes.screen} ${classes.lockScreen}`} data-tauri-drag-region />;
  }
  if (!hasPassword) {
    return <HomeScreen />;
  }
  return (
    <main className={`${classes.screen} ${classes.lockScreen}`}>
      <div className={classes.lockWrap}>
        <form
          className={classes.lockForm}
          onSubmit={(event) => {
            event.preventDefault();
            handleUnlock();
          }}
        >
          <div className={classes.lockFace} data-hidden={help || undefined}>
            {/* The app mark, as on the OS icon. The window can be dragged by it. */}
            <Flex justify={"center"} data-tauri-drag-region mb={20} className={classes.lockMark}>
              <AppMark size={64} />
            </Flex>
            <Text fz={28} lh={1.25} fw={650} style={{ letterSpacing: "-0.02em" }}>
              {lock ? "Wallet locked" : "Welcome back"}
            </Text>
            {idle && (
              <Text c="var(--ink-2)" mt={4}>
                Locked after {idle} {idle === 1 ? "minute" : "minutes"} without use.
              </Text>
            )}
            <PasswordInput
              ref={input}
              size="md"
              mt={20}
              aria-label="Password"
              placeholder="Password"
              value={password}
              onChange={(event) => {
                setPassword(event.currentTarget.value);
                setWrong(false);
              }}
              {...passwordHint(wrong, capsLock)}
              inputWrapperOrder={["input", "description", "error"]}
              // Room for the error line from the start, so nothing moves when it
              // appears.
              styles={{
                // The md field (42), the line under it (7 + 16) and the same
                // space again below that line.
                root: { minHeight: 72 },
                error: { textAlign: "left", lineHeight: "16px", marginTop: 7 },
                description: { textAlign: "left", lineHeight: "16px", marginTop: 7 },
              }}
              classNames={{ input: classes.lockField, visibilityToggle: classes.lockEye }}
              autoFocus
            />
            <Button
              type="submit"
              size="md"
              fullWidth
              mt={8}
              loading={checking}
              leftSection={<IconLockOpen size={18} />}
              className={classes.lockAction}
            >
              Unlock
            </Button>
            <Anchor
              component="button"
              type="button"
              fz={13}
              fw={560}
              mt={12}
              className={classes.lockLink}
              onClick={() => setHelp(true)}
            >
              Forgot your password?
            </Anchor>
          </div>
          <div
            className={`${classes.lockFace} ${classes.lockHelp}`}
            data-hidden={!help || undefined}
            onKeyDown={(event) => {
              if (event.key === "Escape") setHelp(false);
            }}
          >
            <Text
              ref={helpTitle}
              tabIndex={-1}
              fz={22}
              fw={650}
              mb={10}
              className={classes.helpTitle}
            >
              Forgot your password?
            </Text>
            <Text mb={10}>
              It cannot be reset or recovered: it never leaves this computer, so nobody can look it
              up for you.
            </Text>
            {/* Mantine's items stick out by the width of their marker. */}
            <List fz="sm" spacing={8} mb={16} pr={20}>
              <List.Item>
                Check Caps Lock and the keyboard layout, then try the passwords you normally use.
              </List.Item>
              <List.Item>
                Your funds do not depend on it. Restore each account from its seed phrase on another
                computer, or here after moving the folder org.neptunefundamentals.wallet aside.
              </List.Item>
            </List>
            <Button
              size="md"
              fullWidth
              mt="auto"
              className={classes.lockAction}
              onClick={() => setHelp(false)}
            >
              Back to unlock
            </Button>
          </div>
        </form>
        {syncedBlock > 0 && (
          <Flex align="center" gap={7}>
            <span className={classes.dot} />
            <Text fz={13} className={classes.syncLine}>
              Sync continues while locked · block {syncedBlock.toLocaleString("en-US")}
            </Text>
          </Flex>
        )}
      </div>
    </main>
  );
}

export default LockPage;
