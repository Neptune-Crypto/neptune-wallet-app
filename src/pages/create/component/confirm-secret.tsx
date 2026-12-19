import { set_onboarding_password } from "@/commands/password";
import { addWallet } from "@/commands/wallet";
import { startRunRpcServer } from "@/store/auth/auth-slice";
import { useAppDispatch } from "@/store/hooks";
import { useMnemonic, useOneTimePassword, useOneTimeWalletName } from "@/store/wallet/hooks";
import { setMnemonic, setOneTimePassword } from "@/store/wallet/wallet-slice";
import { notify } from "@/utils/notify";
import { Button, Text } from "@mantine/core";
import { IconX } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { WizardFooter } from "../../home/component/wizard";
import classes from "../../home/onboarding.module.css";
interface Props {
  nextStep: () => void;
  onBack: () => void;
}
export default function ConfirmSecret(props: Props) {
  const { nextStep, onBack } = props;
  const walletName = useOneTimeWalletName();
  const oneTimePassword = useOneTimePassword();
  const mnemonic = useMnemonic();
  const [numbers, setNumbers] = useState([] as number[]);
  const [loading, setLoading] = useState(false);
  const [wrongOrder, setWrongOrder] = useState(false);
  const walletCreated = useRef(false);
  const dispatch = useAppDispatch();
  useEffect(() => {
    generateRandomNumbers();
  }, [mnemonic]);

  const generateRandomNumbers = () => {
    // Generate an array of numbers from 0 to 17
    const arr = Array.from({ length: 18 }, (_, i) => i);

    // Fisher-Yates shuffle algorithm
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    // Take the first 5 unique numbers
    setNumbers(arr.slice(0, 5));
  };
  const [inputWords, setInputWords] = useState([] as string[]);

  const [verifyWords, setVverifyWords] = useState([] as string[]);

  useEffect(() => {
    if (numbers && numbers.length === 5 && mnemonic) {
      generateRandomWords();
    }
  }, [numbers, mnemonic]);

  function generateRandomWords() {
    const mnemonicList = mnemonic.split(" ");

    const words = numbers.map((num) => mnemonicList[num]);

    // Fisher-Yates shuffle algorithm
    for (let i = words.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [words[i], words[j]] = [words[j], words[i]];
    }

    // Create the verification layout
    const newMnemonicList = mnemonicList.map((item, index) => {
      return numbers.includes(index) ? "" : item;
    });

    setVverifyWords(newMnemonicList);
    setInputWords(words);
  }

  function selecteWord(selectedIndex: number, word: string) {
    // 1. Filter by index to ensure ONLY the clicked duplicate is removed
    const newInputWords = inputWords.filter((_, index) => index !== selectedIndex);

    // 2. Add the word to the first empty slot in verifyWords
    let addOne = false;
    const newVerifyWords = verifyWords.map((item) => {
      if (!addOne && item === "") {
        addOne = true;
        return word;
      }
      return item;
    });

    setVverifyWords(newVerifyWords);
    setInputWords(newInputWords);
  }

  function removeWord(index: number, word: string) {
    const newVerifyWords = verifyWords.map((item, itemIndex) => {
      return index === itemIndex ? "" : item;
    });

    const newInputWords = [...inputWords, word];

    setVverifyWords(newVerifyWords);
    setInputWords(newInputWords);
    setWrongOrder(false);
  }

  async function checkSecret() {
    if (verifyWords.join(" ") != mnemonic) {
      setWrongOrder(true);
      return;
    }
    setLoading(true);
    try {
      // Order matters: persist the password only after the account exists,
      // so a failed attempt leaves the config untouched. The ref keeps a
      // retry after a password failure from creating a second account.
      if (!walletCreated.current) {
        await addWallet(walletName, mnemonic, 25, 0, true);
        walletCreated.current = true;
      }
      await set_onboarding_password(oneTimePassword);
      dispatch(startRunRpcServer());
      dispatch(setMnemonic(""));
      dispatch(setOneTimePassword(""));
      nextStep();
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't create account");
    }
    setLoading(false);
  }

  return (
    <>
      <h1>Confirm your seed phrase</h1>
      <p className={classes.lead}>
        Five words are missing. Click them below in order: each one goes into the first empty place.
      </p>
      <div className={classes.words}>
        {verifyWords.map((word, index) => {
          const missing = numbers.includes(index);
          if (missing && word) {
            return (
              <button
                type="button"
                key={index}
                className={classes.word}
                data-slot="filled"
                aria-label={`Remove word ${index + 1}, ${word}`}
                onClick={() => removeWord(index, word)}
              >
                <span>{index + 1}</span>
                {word}
                <IconX size={14} />
              </button>
            );
          }
          return (
            <div key={index} className={classes.word} data-slot={missing ? "empty" : undefined}>
              <span>{index + 1}</span>
              {word}
            </div>
          );
        })}
      </div>
      <div className={classes.words} style={{ marginTop: 18, minHeight: 70 }}>
        {inputWords.map((word, index) => (
          <button
            type="button"
            key={index}
            className={classes.word}
            style={{ justifyContent: "center" }}
            onClick={() => selecteWord(index, word)}
          >
            {word}
          </button>
        ))}
        {/* Shown only once every word is placed, in the room the word buttons left. */}
        {wrongOrder && (
          <Text fz={13} c="var(--color-negative)" role="alert" style={{ gridColumn: "1 / -1" }}>
            Some words are in the wrong place. Remove them and try again.
          </Text>
        )}
      </div>
      <WizardFooter onBack={onBack}>
        <Button
          size="md"
          miw={190}
          disabled={inputWords && inputWords.length != 0}
          loading={loading}
          onClick={checkSecret}
        >
          Create wallet
        </Button>
      </WizardFooter>
    </>
  );
}
