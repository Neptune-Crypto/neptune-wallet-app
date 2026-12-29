import { addWallet, setCurrentWallet } from "@/commands/wallet";
import CopySeedButton from "@/components/copy-seed-button";
import DialogFooter from "@/components/dialog-footer";
import SeedCover from "@/components/seed-cover";
import { useAppDispatch } from "@/store/hooks";
import { useSettingActionData } from "@/store/settings/hooks";
import { useLatestBlock } from "@/store/sync/hooks";
import { queryLatestBlock } from "@/store/sync/sync-slice";
import { notify } from "@/utils/notify";
import { useSeedHideTimer } from "@/utils/use-seed-hide-timer";
import { Button, Checkbox, Group, Input, TextInput } from "@mantine/core";
import { IconReload } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import onboarding from "../../home/onboarding.module.css";

export default function CreateWallet({
  name,
  onNameChange,
  onCreated,
  onCancel,
  mnemonic,
  refreshMnemonic,
}: {
  name: string;
  onNameChange: (name: string) => void;
  onCreated: () => void;
  onCancel: () => void;
  mnemonic: string;
  refreshMnemonic: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const { serverUrl } = useSettingActionData();
  const [revealedOnce, setRevealedOnce] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const latestBlock = useLatestBlock();

  const dispatch = useAppDispatch();

  const { visible: visibleMnemonic, reveal: showMnemonic } = useSeedHideTimer();

  function reveal() {
    setRevealedOnce(true);
    showMnemonic();
  }

  useEffect(() => {
    dispatch(queryLatestBlock({ serverUrl }));
  }, [dispatch, serverUrl]);
  async function handleCreate() {
    try {
      setLoading(true);
      let walletID = await addWallet(name.trim(), mnemonic, 25, latestBlock, true);
      await setCurrentWallet(walletID);
      onCreated();
      notify.success("Account created");
    } catch (error: any) {
      console.log(error);
      notify.error(error, "Please try again.", "Couldn't create account");
    }
    setLoading(false);
  }
  return (
    <div style={{ marginTop: 16 }}>
      <TextInput
        data-autofocus
        label="Account name"
        value={name}
        onChange={(event) => onNameChange(event.target.value)}
        placeholder="Savings, for example"
      />
      <Input.Wrapper
        mt={14}
        label="Seed phrase"
        description="Write these 18 words on paper, in this order. They are the only way to restore this account, and anyone who has them can spend its funds."
      >
        <div className={onboarding.wordsWrap} style={{ marginTop: 8 }}>
          <div className={onboarding.words}>
            {mnemonic &&
              mnemonic.split(" ").map((word, index) => (
                <div className={onboarding.word} key={index}>
                  <span>{index + 1}</span>
                  {/* Hidden words are not in the page at all, only their places. */}
                  {visibleMnemonic ? word : "•••••"}
                </div>
              ))}
          </div>
          {!visibleMnemonic && (
            <SeedCover onClick={reveal}>
              {revealedOnce
                ? "Hidden again. Click to show the words."
                : "Make sure nobody is looking"}
            </SeedCover>
          )}
        </div>
      </Input.Wrapper>
      {/* These controls keep their room before the reveal, so the reveal moves nothing. */}
      <div style={revealedOnce ? undefined : { visibility: "hidden" }}>
        <Group gap={4} ml={-10} mt={8}>
          <Button
            variant="subtle"
            size="xs"
            leftSection={<IconReload size={15} />}
            onClick={() => {
              refreshMnemonic();
              showMnemonic();
              setAcknowledged(false);
            }}
          >
            Change seed phrase
          </Button>
          {/* Last in the row, so it goes with the words and moves nothing. */}
          {visibleMnemonic && mnemonic && <CopySeedButton mnemonic={mnemonic} />}
        </Group>
        <Checkbox
          mt={8}
          label="I have written down my seed phrase"
          checked={acknowledged}
          onChange={(event) => setAcknowledged(event.currentTarget.checked)}
        />
      </div>
      <DialogFooter>
        <Button variant="default" onClick={onCancel}>
          Cancel
        </Button>
        {revealedOnce ? (
          <Button
            disabled={!name.trim() || !mnemonic || !acknowledged}
            loading={loading}
            onClick={handleCreate}
          >
            Create account
          </Button>
        ) : (
          <Button onClick={reveal}>Reveal seed phrase</Button>
        )}
      </DialogFooter>
    </div>
  );
}
