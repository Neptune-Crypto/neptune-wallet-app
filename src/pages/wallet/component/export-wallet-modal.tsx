import { ExportWallet } from "@/commands/wallet";
import DialogFooter from "@/components/dialog-footer";
import { notify } from "@/utils/notify";
import { useSeedHideTimer } from "@/utils/use-seed-hide-timer";
import { Button, Modal, PasswordInput, Text } from "@mantine/core";
import { IconAlertTriangle, IconCheck, IconCopy, IconEye, IconEyeOff } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import onboarding from "../../home/onboarding.module.css";

interface Props {
  id: number;
  opened: boolean;
  closeModal: () => void;
}
export default function ExportWalletModal(props: Props) {
  const { opened, closeModal: close, id } = props;
  const [value, setValue] = useState("");
  const [mnemonic, setMnemonic] = useState("");
  const [copyed, setCopyed] = useState(false);
  const {
    visible: showMnemonic,
    reveal: clickShowMnemonic,
    hide: hideMnemonic,
  } = useSeedHideTimer();

  useEffect(() => {
    if (opened) {
      clearData();
    }
  }, [opened]);

  function clearData() {
    setValue("");
    setMnemonic("");
    hideMnemonic();
    setCopyed(false);
  }

  async function exportWallet() {
    try {
      let mnemonicWordList = await ExportWallet(value, id);
      setMnemonic(mnemonicWordList.join(" "));
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't show seed phrase");
    }
  }

  function copy() {
    navigator.clipboard.writeText(mnemonic);
    setCopyed(true);
    setTimeout(() => setCopyed(false), 2000);
  }

  const warning = (
    <div className="note" data-tone="warning" style={{ marginBottom: 16 }}>
      <IconAlertTriangle size={18} />
      <span>
        Never share your seed phrase. Anyone who has it can spend this account's funds, and no
        legitimate support will ever ask for it.
      </span>
    </div>
  );

  if (!mnemonic) {
    return (
      <Modal opened={opened} onClose={close} title="View seed phrase" size={560}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (value) exportWallet();
          }}
        >
          {warning}
          <PasswordInput
            data-autofocus
            label="Password"
            description="Enter your wallet password to continue."
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
          />
          <DialogFooter>
            <Button variant="default" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={!value}>
              Continue
            </Button>
          </DialogFooter>
        </form>
      </Modal>
    );
  }

  return (
    <Modal opened={opened} onClose={close} title="View seed phrase" size={560}>
      {warning}
      <div className={onboarding.wordsWrap}>
        <div className={onboarding.words}>
          {mnemonic.split(" ").map((word, index) => (
            <div className={onboarding.word} key={index}>
              <span>{index + 1}</span>
              {/* Hidden words are not in the page at all, only their places. */}
              {showMnemonic ? word : "•••••"}
            </div>
          ))}
        </div>
        {!showMnemonic && (
          <button type="button" className={onboarding.cover} onClick={clickShowMnemonic}>
            <IconEye size={22} />
            Make sure nobody is looking
          </button>
        )}
      </div>
      {showMnemonic && (
        <Text fz={13} c="var(--ink-2)" mt={12}>
          Writing the words on paper is safest. Other apps can read what you copy, so copy only if
          you must, and copy something else afterwards.
        </Text>
      )}
      <DialogFooter>
        {showMnemonic && (
          <Button
            variant="subtle"
            mr="auto"
            ml={-12}
            leftSection={copyed ? <IconCheck size={16} /> : <IconCopy size={16} />}
            onClick={copy}
          >
            {copyed ? "Copied" : "Copy"}
          </Button>
        )}
        <Button
          variant="default"
          leftSection={showMnemonic ? <IconEyeOff size={16} /> : <IconEye size={16} />}
          onClick={() => (showMnemonic ? hideMnemonic() : clickShowMnemonic())}
        >
          {showMnemonic ? "Hide" : "Reveal"}
        </Button>
        <Button onClick={close}>Done</Button>
      </DialogFooter>
    </Modal>
  );
}
