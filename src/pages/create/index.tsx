import { useState } from "react";
import { WizardSteps } from "../home/component/wizard";
import classes from "../home/onboarding.module.css";
import CompletedContent from "./component/completed-content";
import ConfirmSecret from "./component/confirm-secret";
import CreatePassword from "./component/create-password";
import SecureWallet from "./component/secure-wallet";

const STEPS = ["Password", "Seed phrase", "Confirm"];

interface Props {
  onBack: () => void;
}
export default function CreatePage(props: Props) {
  const { onBack } = props;
  const [active, setActive] = useState(0);
  const nextStep = () => setActive((current) => (current < 3 ? current + 1 : current));
  const prevStep = () => setActive((current) => (current > 0 ? current - 1 : current));
  // The step row goes once the wizard is done, so the success screen has no
  // way back into it.
  const inWizard = active < STEPS.length;

  return (
    <div className={classes.screen}>
      <div className={classes.formPane}>
        <div className={classes.inner} style={{ maxWidth: active === 0 ? 440 : 520 }}>
          {inWizard && <WizardSteps steps={STEPS} active={active} />}
          {active === 0 && <CreatePassword nextStep={nextStep} onBack={onBack} />}
          {active === 1 && <SecureWallet nextStep={nextStep} onBack={prevStep} />}
          {active === 2 && <ConfirmSecret nextStep={nextStep} onBack={prevStep} />}
          {active === 3 && <CompletedContent />}
        </div>
      </div>
    </div>
  );
}
