import { useState } from "react";
import CompletedContent from "../create/component/completed-content";
import { WizardSteps } from "../home/component/wizard";
import classes from "../home/onboarding.module.css";
import ImportCecret from "./component/import-cecret";
import ImportCreatePassword from "./component/import-create-password";

const STEPS = ["Password", "Seed phrase"];

interface Props {
  onBack: () => void;
}
export default function ImportPage(props: Props) {
  const { onBack } = props;
  const [active, setActive] = useState(0);
  const nextStep = () => setActive((current) => (current < 2 ? current + 1 : current));
  const prevStep = () => setActive((current) => (current > 0 ? current - 1 : current));
  // The step row goes once the wizard is done, so the success screen has no
  // way back into it.
  const inWizard = active < STEPS.length;

  return (
    <main className={classes.screen}>
      <div className={classes.formPane} data-wizard={inWizard || undefined}>
        <div className={classes.inner}>
          {inWizard && <WizardSteps steps={STEPS} active={active} />}
          {active === 0 && <ImportCreatePassword nextStep={nextStep} onBack={onBack} />}
          {active === 1 && <ImportCecret nextStep={nextStep} onBack={prevStep} />}
          {active === 2 && <CompletedContent />}
        </div>
      </div>
    </main>
  );
}
