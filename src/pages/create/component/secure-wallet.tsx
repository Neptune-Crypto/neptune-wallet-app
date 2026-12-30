import CopySeedButton from "@/components/copy-seed-button";
import SeedSheet from "@/components/seed-sheet";
import { useAppDispatch } from "@/store/hooks";
import { useMnemonic } from "@/store/wallet/hooks";
import { setMnemonic } from "@/store/wallet/wallet-slice";
import { notify } from "@/utils/notify";
import { useSeedHideTimer } from "@/utils/use-seed-hide-timer";
import { Button, Group } from "@mantine/core";
import * as bip39 from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { IconLock, IconReload } from "@tabler/icons-react";
import { useState } from "react";
import { WizardFooter } from "../../home/component/wizard";
import classes from "../../home/onboarding.module.css";

interface Props {
  nextStep: () => void;
  onBack: () => void;
}
export default function SecureWallet(props: Props) {
  const { nextStep, onBack } = props;
  const mnemonic = useMnemonic();
  const [revealedOnce, setRevealedOnce] = useState(false);
  const dispatch = useAppDispatch();

  const { visible: visibleMnemonic, reveal: showMnemonic } = useSeedHideTimer();

  function reveal() {
    setRevealedOnce(true);
    showMnemonic();
  }

  return (
    <>
      <h1>Write down these 18 words</h1>
      <p className={classes.lead}>
        On paper, in this order. They are the only way to restore this wallet.
      </p>
      <SeedSheet
        mnemonic={mnemonic}
        visible={visibleMnemonic}
        onReveal={reveal}
        hiddenAgain={revealedOnce}
      />
      <div className={classes.warning}>
        <IconLock size={16} />
        Never share them: anyone who has these words can spend your funds.
      </div>
      {/* Its room is kept before the reveal, so the reveal moves nothing. */}
      <Group gap={4} ml={-10} mt={10} style={revealedOnce ? undefined : { visibility: "hidden" }}>
        <Button
          variant="subtle"
          size="xs"
          leftSection={<IconReload size={15} />}
          onClick={() => {
            dispatch(setMnemonic(bip39.generateMnemonic(wordlist, 192)));
            showMnemonic();
            notify.success("New seed phrase generated");
          }}
        >
          Change seed phrase
        </Button>
        {/* Last in the row, so it goes with the words and moves nothing. */}
        {visibleMnemonic && mnemonic && <CopySeedButton mnemonic={mnemonic} />}
      </Group>
      <WizardFooter onBack={onBack}>
        <Button size="md" miw={190} disabled={!revealedOnce} onClick={nextStep}>
          I have written them down
        </Button>
      </WizardFooter>
    </>
  );
}
