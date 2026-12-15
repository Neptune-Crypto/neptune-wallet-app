import { useAppDispatch } from "@/store/hooks";
import { setOneTimePassword, setOneTimeWalletName } from "@/store/wallet/wallet-slice";
import { notify } from "@/utils/notify";
import { PasswordStep } from "../../home/component/wizard";

export default function ImportCreatePassword({
  nextStep,
  onBack,
}: {
  nextStep: () => void;
  onBack: () => void;
}) {
  const dispatch = useAppDispatch();

  function createPassword(password: string) {
    try {
      let name = "Account 1";
      dispatch(setOneTimePassword(password));
      dispatch(setOneTimeWalletName(name));
      nextStep();
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't create password");
    }
  }
  return <PasswordStep onBack={onBack} onSubmit={createPassword} />;
}
