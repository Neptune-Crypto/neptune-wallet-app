import onboarding from "@/pages/home/onboarding.module.css";
import { Button } from "@mantine/core";
import { IconEye } from "@tabler/icons-react";

/** A seed phrase to copy onto paper, covered until its owner asks to see it. */
export default function SeedSheet({
  mnemonic,
  visible,
  onReveal,
  hiddenAgain,
}: {
  mnemonic: string;
  visible: boolean;
  onReveal: () => void;
  /** The words were shown before, and time has covered them again. */
  hiddenAgain?: boolean;
}) {
  return (
    <div className={onboarding.wordsWrap}>
      <div className={onboarding.words}>
        {mnemonic &&
          mnemonic.split(" ").map((word, index) => (
            <div className={onboarding.word} key={index}>
              <span>{index + 1}</span>
              {/* Hidden words are not in the page at all, only their places. */}
              {visible ? word : "•••••"}
            </div>
          ))}
      </div>
      {!visible && (
        <div className={onboarding.cover}>
          {hiddenAgain ? "Hidden again for your safety" : "Make sure nobody is looking"}
          <Button leftSection={<IconEye size={18} />} onClick={onReveal}>
            Reveal seed phrase
          </Button>
        </div>
      )}
    </div>
  );
}
