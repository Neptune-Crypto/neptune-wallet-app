import { useAppDispatch } from "@/store/hooks";
import { useMnemonic } from "@/store/wallet/hooks";
import { setMnemonic } from "@/store/wallet/wallet-slice";
import { notify } from "@/utils/notify";
import { useSeedHideTimer } from "@/utils/use-seed-hide-timer";
import { Button } from "@mantine/core";
import * as bip39 from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { IconCloudOff, IconEye, IconPencil, IconReload } from "@tabler/icons-react";
import { useRef, useState } from "react";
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
  const revealedAt = useRef(0);
  const dispatch = useAppDispatch();

  const { visible: visibleMnemonic, reveal: showMnemonic } = useSeedHideTimer();

  function reveal() {
    if (!revealedOnce) revealedAt.current = Date.now();
    setRevealedOnce(true);
    showMnemonic();
  }

  // The second click of a double click on "Reveal" lands on the button that
  // takes its place, and would leave the words unread.
  function confirmWritten() {
    if (Date.now() - revealedAt.current < 1000) return;
    nextStep();
  }

  return (
    <>
      <h1>Write down your seed phrase</h1>
      <p className={classes.lead}>
        These 18 words are the only way to restore this wallet. Anyone who has them can spend your
        funds.
      </p>
      <div className={classes.wordsWrap}>
        <div className={classes.words}>
          {mnemonic &&
            mnemonic.split(" ").map((word, index) => (
              <div className={classes.word} key={index}>
                <span>{index + 1}</span>
                {/* Hidden words are not in the page at all, only their places. */}
                {visibleMnemonic ? word : "•••••"}
              </div>
            ))}
        </div>
        {!visibleMnemonic && (
          <button type="button" className={classes.cover} onClick={reveal}>
            <span className={classes.coverPill}>
              <IconEye size={20} />
              {revealedOnce
                ? "Hidden again. Click to show the words."
                : "Make sure nobody is looking"}
            </span>
          </button>
        )}
      </div>
      <div className={classes.rules}>
        <div>
          <IconPencil size={16} />
          Write the words on paper, in this order.
        </div>
        <div>
          <IconCloudOff size={16} />
          Do not keep them in a photo, a notes app or an email.
        </div>
      </div>
      {revealedOnce && (
        <Button
          variant="subtle"
          size="xs"
          ml={-10}
          mt={10}
          leftSection={<IconReload size={15} />}
          onClick={() => {
            dispatch(setMnemonic(bip39.generateMnemonic(wordlist, 192)));
            showMnemonic();
            notify.success("New seed phrase generated");
          }}
        >
          Change seed phrase
        </Button>
      )}
      <WizardFooter onBack={onBack}>
        {revealedOnce ? (
          <Button key="written" size="md" miw={190} onClick={confirmWritten}>
            I have written down my seed phrase
          </Button>
        ) : (
          <Button key="reveal" size="md" miw={190} onClick={reveal}>
            Reveal seed phrase
          </Button>
        )}
      </WizardFooter>
    </>
  );
}
