import { useAppDispatch } from "@/store/hooks";
import { useMnemonic } from "@/store/wallet/hooks";
import { setMnemonic, setOneTimePassword, setOneTimeWalletName } from "@/store/wallet/wallet-slice";
import { notify } from "@/utils/notify";
import * as bip39 from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";
import { PasswordStep } from "../../home/component/wizard";

interface Props {
  nextStep: () => void;
  onBack: () => void;
}

export default function CreatePassword(props: Props) {
  const { nextStep, onBack } = props;
  const dispatch = useAppDispatch();
  const mnemonic = useMnemonic();

  function createPassword(password: string) {
    try {
      let name = "Account 1";
      dispatch(setOneTimePassword(password));
      dispatch(setOneTimeWalletName(name));
      // Only generate when there is no seed yet: Back returns through this
      // step, and a new seed would silently replace one the user may have
      // written down. Otherwise only "Change seed phrase" replaces it.
      if (!mnemonic) {
        dispatch(setMnemonic(bip39.generateMnemonic(wordlist, 192)));
      }
      nextStep();
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't create password");
    }
  }
  return <PasswordStep onBack={onBack} onSubmit={createPassword} />;
}
