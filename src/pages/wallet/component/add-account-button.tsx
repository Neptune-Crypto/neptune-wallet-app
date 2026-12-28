import { useSwitchAccount } from "@/utils/use-switch-account";
import { Button } from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { useState } from "react";
import AddWalletModal from "./add-wallet-modal";

export default function AddAccountButton() {
  const { heldBySend } = useSwitchAccount();
  const [opened, setOpened] = useState(false);
  return (
    <>
      <Button
        variant="default"
        // Held during a send, since a new account becomes the active one.
        onClick={() => {
          if (!heldBySend("Add an account")) setOpened(true);
        }}
        leftSection={<IconPlus size={16} />}
      >
        Add account
      </Button>
      <AddWalletModal opened={opened} onClose={() => setOpened(false)} />
    </>
  );
}
