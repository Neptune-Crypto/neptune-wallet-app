import { set_onboarding_password } from "@/commands/password";
import { addWallet } from "@/commands/wallet";
import { startRunRpcServer } from "@/store/auth/auth-slice";
import { useAppDispatch } from "@/store/hooks";
import { useMnemonic, useOneTimePassword, useOneTimeWalletName } from "@/store/wallet/hooks";
import { setMnemonic, setOneTimePassword } from "@/store/wallet/wallet-slice";
import { notify } from "@/utils/notify";
import { Button, Text } from "@mantine/core";
import { IconX } from "@tabler/icons-react";
import { useRef, useState } from "react";
import { WizardFooter } from "../../home/component/wizard";
import classes from "../../home/onboarding.module.css";

const MISSING_WORDS = 5;

// Fisher-Yates
function shuffled<T>(items: T[]): T[] {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/** Takes some words out of the phrase, to be put back from the paper. */
function takeWordsOut(mnemonic: string) {
  const words = mnemonic.split(" ");
  const missing = shuffled(words.map((_, place) => place))
    .slice(0, MISSING_WORDS)
    .sort((a, b) => a - b);
  return { words, missing, choices: shuffled(missing.map((place) => words[place])) };
}

interface Props {
  nextStep: () => void;
  onBack: () => void;
}
export default function ConfirmSecret(props: Props) {
  const { nextStep, onBack } = props;
  const walletName = useOneTimeWalletName();
  const oneTimePassword = useOneTimePassword();
  const mnemonic = useMnemonic();
  const [{ words, missing, choices }] = useState(() => takeWordsOut(mnemonic));
  // The index in `choices` of the word put in each missing place.
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [loading, setLoading] = useState(false);
  const [wrongOrder, setWrongOrder] = useState(false);
  const walletCreated = useRef(false);
  const dispatch = useAppDispatch();

  const nextPlace = missing.find((place) => answers[place] === undefined);
  const used = Object.values(answers);

  function choose(choice: number) {
    if (nextPlace === undefined) return;
    setAnswers({ ...answers, [nextPlace]: choice });
  }

  function remove(place: number) {
    const { [place]: _, ...rest } = answers;
    setAnswers(rest);
    setWrongOrder(false);
  }

  async function checkSecret() {
    const written = words.map((word, place) =>
      missing.includes(place) ? choices[answers[place]] : word
    );
    if (written.join(" ") !== mnemonic) {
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
      <p className={classes.lead}>Take your paper and fill in the five missing words.</p>
      <div className={classes.words}>
        {words.map((word, place) => {
          const answer = answers[place];
          if (answer !== undefined) {
            return (
              <button
                type="button"
                key={place}
                className={classes.word}
                aria-label={`Remove word ${place + 1}, ${choices[answer]}`}
                onClick={() => remove(place)}
              >
                <span>{place + 1}</span>
                {choices[answer]}
                <IconX size={14} />
              </button>
            );
          }
          const slot = place === nextPlace ? "next" : missing.includes(place) ? "empty" : undefined;
          return (
            <div key={place} className={classes.word} data-slot={slot}>
              <span>{place + 1}</span>
              {!slot && word}
            </div>
          );
        })}
      </div>
      {/* Keeps its room once every word is placed. */}
      <div className={classes.ask}>
        {nextPlace !== undefined && (
          <>
            <p aria-live="polite">Which word is number {nextPlace + 1}?</p>
            <div className={classes.choices}>
              {/* A used word keeps its room, so a double click cannot place two. */}
              {choices.map((word, choice) => (
                <button
                  type="button"
                  key={choice}
                  disabled={used.includes(choice)}
                  onClick={() => choose(choice)}
                >
                  {word}
                </button>
              ))}
            </div>
          </>
        )}
        {wrongOrder && (
          <Text fz={13} c="var(--color-negative)" role="alert">
            Some words are in the wrong place. Remove them and try again.
          </Text>
        )}
      </div>
      <WizardFooter onBack={onBack}>
        <Button
          size="md"
          miw={190}
          disabled={nextPlace !== undefined}
          loading={loading}
          onClick={checkSecret}
        >
          Create wallet
        </Button>
      </WizardFooter>
    </>
  );
}
