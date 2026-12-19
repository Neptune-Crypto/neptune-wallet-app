import { set_send_password_required } from "@/commands/password";
import DialogFooter from "@/components/dialog-footer";
import WalletPasswordInput, { usePasswordCheck } from "@/components/wallet-password-input";
import { useAppDispatch } from "@/store/hooks";
import { updateSendPassword } from "@/store/settings/settings-slice";
import { notify } from "@/utils/notify";
import { Button, Modal, Text } from "@mantine/core";
import { useEffect } from "react";

export default function SendPasswordModal({
  opened,
  close,
}: {
  opened: boolean;
  close: () => void;
}) {
  const dispatch = useAppDispatch();
  const { password, checking, reset, verify, field } = usePasswordCheck();
  useEffect(() => {
    if (opened) reset();
  }, [opened]);

  async function turnOff() {
    if (!(await verify())) return;
    try {
      await set_send_password_required(false, password);
      dispatch(updateSendPassword(false));
      notify.success("Password to send turned off");
      close();
    } catch (error) {
      notify.error(error, "Please try again.", "Couldn't turn off the password to send");
    }
  }

  return (
    <Modal opened={opened} onClose={close} title="Send without the password?">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          turnOff();
        }}
      >
        <Text mb={16}>
          Anyone at this computer while the wallet is unlocked could then send its funds.
        </Text>
        <WalletPasswordInput {...field} />
        <DialogFooter>
          <Button variant="default" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={!password} loading={checking}>
            Turn off
          </Button>
        </DialogFooter>
      </form>
    </Modal>
  );
}
