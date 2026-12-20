import { set_onboarding_password } from "@/commands/password";
import { addWallet } from "@/commands/wallet";
import SeedPhraseFields, {
  EMPTY_SEED_PHRASE_INPUT,
  seedPhraseInputReady,
} from "@/components/seed-phrase-fields";
import { useAppDispatch } from "@/store/hooks";
import { useLatestBlock } from "@/store/sync/hooks";
import { useOneTimePassword, useOneTimeWalletName } from "@/store/wallet/hooks";
import { setOneTimePassword } from "@/store/wallet/wallet-slice";
import { checkSeedPhrase } from "@/utils/mnemonic";
import { notify } from "@/utils/notify";
import { Button, Stack } from "@mantine/core";
import { useRef, useState } from "react";
import { WizardFooter } from "../../home/component/wizard";
import classes from "../../home/onboarding.module.css";

export default function ImportCecret({
  nextStep,
  onBack,
}: {
  nextStep: () => void;
  onBack: () => void;
}) {
  const [importData, setImportData] = useState(EMPTY_SEED_PHRASE_INPUT);
  const [loading, setLoading] = useState(false);
  const walletCreated = useRef(false);
  const walletName = useOneTimeWalletName();
  const oneTimePassword = useOneTimePassword();
  const dispatch = useAppDispatch();
  const latestBlock = useLatestBlock();

  async function handleImport() {
    setLoading(true);
    try {
      // Order matters: persist the password only after the account exists,
      // so a failed attempt leaves the config untouched. The ref keeps a
      // retry after a password failure from creating a second account.
      if (!walletCreated.current) {
        await addWallet(
          walletName,
          checkSeedPhrase(importData.mnemonic).phrase,
          importData.numKeys,
          importData.startHeight || 0,
          false,
          importData.fast
        );
        walletCreated.current = true;
      }
      await set_onboarding_password(oneTimePassword);
      dispatch(setOneTimePassword(""));
      nextStep();
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't import account");
    }
    setLoading(false);
  }

  return (
    <>
      <h1>Restore from your seed phrase</h1>
      <p className={classes.lead}>Enter the words in their order, separated by spaces.</p>
      <Stack w={"100%"} gap={10}>
        <SeedPhraseFields value={importData} onChange={setImportData} size="md" autoFocus />
      </Stack>

      <WizardFooter onBack={onBack}>
        <Button
          size="md"
          miw={190}
          disabled={!seedPhraseInputReady(importData, latestBlock)}
          loading={loading}
          onClick={handleImport}
        >
          Restore wallet
        </Button>
      </WizardFooter>
    </>
  );
}
