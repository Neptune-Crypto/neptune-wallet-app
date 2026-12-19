import { set_password } from "@/commands/password";
import DialogFooter from "@/components/dialog-footer";
import { PasswordsMatch } from "@/pages/home/component/wizard";
import { useAppDispatch } from "@/store/hooks";
import { querySettingActionData } from "@/store/settings/settings-slice";
import { fieldCheck } from "@/utils/field-check";
import { notify } from "@/utils/notify";
import { isPasswordLongEnough, MIN_PASSWORD_LENGTH } from "@/utils/password-strength";
import { Button, Modal, PasswordInput, Stack } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useEffect, useState } from "react";

export default function ResetPasswordModal({
  opened,
  close,
}: {
  opened: boolean;
  close: () => void;
}) {
  const [visible, { toggle }] = useDisclosure(false);
  const [oldpassword, setOldPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const dispatch = useAppDispatch();
  useEffect(() => {
    setOldPassword("");
    setPassword("");
    setConfirmPassword("");
  }, [opened]);
  const mismatch = confirmPassword !== "" && confirmPassword !== password;
  const matched = confirmPassword !== "" && confirmPassword === password;
  const ready =
    oldpassword !== "" && isPasswordLongEnough(password) && password === confirmPassword;

  async function handleSetPassword() {
    if (!ready) return;
    try {
      await set_password(oldpassword, password);
      dispatch(querySettingActionData());
      notify.success("Password changed");
      close();
    } catch (error: any) {
      notify.error(error, "Check the current password and try again.", "Couldn't change password");
    }
  }
  return (
    <Modal opened={opened} onClose={close} title="Change password">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          handleSetPassword();
        }}
      >
        <Stack>
          <PasswordInput
            label="Current password"
            data-autofocus
            value={oldpassword}
            onChange={(event) => setOldPassword(event.target.value)}
            visible={visible}
            onVisibilityChange={toggle}
          />
          <PasswordInput
            label="New password"
            description={`At least ${MIN_PASSWORD_LENGTH} characters`}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            visible={visible}
            onVisibilityChange={toggle}
          />
          <PasswordInput
            label="Confirm new password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            visible={visible}
            onVisibilityChange={toggle}
            {...fieldCheck(
              matched && <PasswordsMatch />,
              mismatch && "The passwords do not match yet."
            )}
          />
        </Stack>
        <DialogFooter>
          <Button variant="default" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={!ready}>
            Change password
          </Button>
        </DialogFooter>
      </form>
    </Modal>
  );
}
