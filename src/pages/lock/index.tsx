import { input_password } from "@/commands/password";
import DialogFooter from "@/components/dialog-footer";
import { AppMark } from "@/components/loading-card";
import { checkAuthPassword } from "@/store/auth/auth-slice";
import { useAuth } from "@/store/auth/hooks";
import { useAppDispatch } from "@/store/hooks";
import { useSyncedBlock } from "@/store/sync/hooks";
import { Button, Flex, List, PasswordInput, Text } from "@mantine/core";
import { modals } from "@mantine/modals";
import { IconLockOpen } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import HomeScreen from "../home";
import classes from "../home/onboarding.module.css";

function showForgotPassword() {
  modals.open({
    modalId: "forgot-password",
    title: "Forgot your password?",
    children: (
      <>
        <Text mb={12}>
          The password cannot be reset or recovered. It never leaves this computer, so nobody can
          look it up for you.
        </Text>
        <List spacing={8} mb={4}>
          <List.Item>
            Check Caps Lock and the keyboard layout, then try the passwords you normally use.
          </List.Item>
          <List.Item>
            Your funds do not depend on the password. Each account can be restored from its seed
            phrase in a fresh installation of Neptune Wallet, on this or another computer.
          </List.Item>
        </List>
        <DialogFooter>
          <Button onClick={() => modals.close("forgot-password")}>OK</Button>
        </DialogFooter>
      </>
    ),
  });
}

function LockPage() {
  const [password, setPassword] = useState("");
  const [wrong, setWrong] = useState(false);
  const [checking, setChecking] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const dispatch = useAppDispatch();
  const { hasPassword, checked } = useAuth();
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

  // Keys and the pointer both carry the Caps Lock state; the window has no
  // other way to read it.
  useEffect(() => {
    const read = (event: KeyboardEvent | MouseEvent) =>
      setCapsLock(event.getModifierState?.("CapsLock") ?? false);
    window.addEventListener("keydown", read);
    window.addEventListener("keyup", read);
    window.addEventListener("mousemove", read);
    return () => {
      window.removeEventListener("keydown", read);
      window.removeEventListener("keyup", read);
      window.removeEventListener("mousemove", read);
    };
  }, []);

  async function handleUnlock() {
    if (!password || checking) return;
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
          className={classes.lockCard}
          onSubmit={(event) => {
            event.preventDefault();
            handleUnlock();
          }}
        >
          {/* The app mark, as on the OS icon. The window can be dragged by it. */}
          <Flex justify={"center"} data-tauri-drag-region mb={16}>
            <AppMark size={64} />
          </Flex>
          <Text fz={22} fw={650} style={{ letterSpacing: "-0.015em" }}>
            Welcome back
          </Text>
          <Text c="var(--ink-2)" mt={4} mb={20}>
            Enter your password to unlock Neptune Wallet.
          </Text>
          <PasswordInput
            ref={input}
            size="md"
            aria-label="Password"
            placeholder="Password"
            value={password}
            onChange={(event) => {
              setPassword(event.currentTarget.value);
              setWrong(false);
            }}
            error={
              wrong
                ? capsLock
                  ? "Incorrect password. Caps Lock is on."
                  : "Incorrect password."
                : undefined
            }
            description={!wrong && capsLock ? "Caps Lock is on." : undefined}
            inputWrapperOrder={["input", "description", "error"]}
            // Room for the error line from the start, so the card does not
            // grow and move when it appears.
            styles={{
              // The md field (42) plus the error line (5 + 16).
              root: { minHeight: 63 },
              error: { textAlign: "left", lineHeight: "16px" },
              description: { textAlign: "left", lineHeight: "16px", marginTop: 5 },
            }}
            autoFocus
          />
          <Button
            type="submit"
            size="md"
            fullWidth
            mt={8}
            disabled={!password}
            loading={checking}
            leftSection={<IconLockOpen size={18} />}
          >
            Unlock
          </Button>
          <Button variant="subtle" size="xs" mt={12} onClick={showForgotPassword}>
            Forgot your password?
          </Button>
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
