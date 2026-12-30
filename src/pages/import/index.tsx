import { useState } from "react";
import CompletedContent from "../create/component/completed-content";
import { WizardPage } from "../home/component/wizard";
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

  return (
    <WizardPage steps={STEPS} active={active}>
      {active === 0 && <ImportCreatePassword nextStep={nextStep} onBack={onBack} />}
      {active === 1 && <ImportCecret nextStep={nextStep} onBack={prevStep} />}
      {active === 2 && <CompletedContent restored />}
    </WizardPage>
  );
}
