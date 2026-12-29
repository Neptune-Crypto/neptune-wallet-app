import { addWallet, setCurrentWallet } from "@/commands/wallet";
import DialogFooter from "@/components/dialog-footer";
import SeedPhraseFields, {
  EMPTY_SEED_PHRASE_INPUT,
  seedPhraseInputReady,
} from "@/components/seed-phrase-fields";
import { useLatestBlock } from "@/store/sync/hooks";
import { checkSeedPhrase } from "@/utils/mnemonic";
import { notify } from "@/utils/notify";
import { Button, Flex, TextInput } from "@mantine/core";
import { useState } from "react";

export default function ImportWallet({
  name,
  onNameChange,
  onCreated,
  onCancel,
}: {
  name: string;
  onNameChange: (name: string) => void;
  onCreated: () => void;
  onCancel: () => void;
}) {
  const [seed, setSeed] = useState(EMPTY_SEED_PHRASE_INPUT);
  const [loading, setLoading] = useState(false);
  const latestBlock = useLatestBlock();

  async function handleImport() {
    try {
      setLoading(true);
      let walletID = await addWallet(
        name.trim(),
        checkSeedPhrase(seed.mnemonic).phrase,
        seed.numKeys,
        seed.startHeight || 0,
        false,
        seed.fast
      );
      await setCurrentWallet(walletID);
      onCreated();
      notify.success("Account imported");
    } catch (error: any) {
      console.log(error);
      notify.error(error, "Please try again.", "Couldn't import account");
    }
    setLoading(false);
  }

  const ready = name.trim() !== "" && seedPhraseInputReady(seed, latestBlock);

  return (
    <Flex direction={"column"} gap={14} style={{ marginTop: 16 }}>
      <TextInput
        label="Account name"
        data-autofocus
        placeholder="Savings, for example"
        value={name}
        onChange={(event) => onNameChange(event.target.value)}
      />
      <SeedPhraseFields value={seed} onChange={setSeed} />
      <DialogFooter>
        <Button variant="default" onClick={onCancel}>
          Cancel
        </Button>
        <Button disabled={!ready} loading={loading} onClick={handleImport}>
          Import account
        </Button>
      </DialogFooter>
    </Flex>
  );
}
