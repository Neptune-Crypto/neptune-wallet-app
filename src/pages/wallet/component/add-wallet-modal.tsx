import { useAppDispatch } from "@/store/hooks";
import { useSettingActionData } from "@/store/settings/hooks";
import { querySyncBlockStatus } from "@/store/sync/sync-slice";
import { queryWalletBalance, queryWallets } from "@/store/wallet/wallet-slice";
import { notify } from "@/utils/notify";
import { steadyDialog } from "@/utils/steady-dialog";
import { Modal, SegmentedControl } from "@mantine/core";
import * as bip39 from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { useEffect, useState } from "react";
import CreateWallet from "./create-wallet";
import ImportWallet from "./import-wallet";

export default function AddWalletModal({
  opened,
  onClose,
}: {
  opened: boolean;
  onClose: () => void;
}) {
  const [section, setSection] = useState("create");
  // Shared by both tabs, so switching between them keeps it.
  const [name, setName] = useState("");
  const dispatch = useAppDispatch();
  const { serverUrl } = useSettingActionData();
  const [mnemonic, setMnemonic] = useState("");
  async function onCreated() {
    dispatch(queryWallets());
    dispatch(queryWalletBalance({ serverUrl }));
    dispatch(querySyncBlockStatus({ serverUrl }));
    onClose();
  }
  useEffect(() => {
    // Only generate when no seed exists yet: the user may have revealed and
    // written down the current one, and regenerating on a tab toggle or on
    // reopen (e.g. after an accidental click outside the modal) would silently
    // invalidate that backup. Fresh seeds come only from the explicit "Change
    // seed phrase" button below, or once this seed is consumed by a creation.
    if (opened && section === "create" && !mnemonic) {
      setMnemonic(bip39.generateMnemonic(wordlist, 192));
    }
  }, [section, opened]);
  return (
    <Modal
      opened={opened}
      size={"lg"}
      {...steadyDialog(640)}
      onClose={onClose}
      onExitTransitionEnd={() => setName("")}
      title="Add account"
    >
      <SegmentedControl
        value={section}
        onChange={(value: any) => setSection(value)}
        fullWidth
        data={[
          { label: "Create a new account", value: "create" },
          { label: "Import from a seed phrase", value: "import" },
        ]}
      />
      {section === "create" && (
        <CreateWallet
          name={name}
          onNameChange={setName}
          mnemonic={mnemonic}
          onCancel={onClose}
          onCreated={() => {
            // This seed now belongs to the created account; clear it so the
            // next "Add account" starts from a fresh one.
            setMnemonic("");
            onCreated();
          }}
          refreshMnemonic={() => {
            let mnemonic = bip39.generateMnemonic(wordlist, 192);
            setMnemonic(mnemonic);
            notify.success("New seed phrase generated");
          }}
        />
      )}
      {section === "import" && (
        <ImportWallet
          name={name}
          onNameChange={setName}
          onCancel={onClose}
          onCreated={async () => onCreated()}
        />
      )}
    </Modal>
  );
}
