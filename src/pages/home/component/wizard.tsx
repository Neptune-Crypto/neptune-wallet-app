import { fieldCheck } from "@/utils/field-check";
import {
  isPasswordLongEnough,
  MIN_PASSWORD_LENGTH,
  passwordStrength,
} from "@/utils/password-strength";
import { Button, PasswordInput, Text } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconArrowLeft, IconCheck } from "@tabler/icons-react";
import { Fragment, ReactNode, useState } from "react";
import classes from "../onboarding.module.css";

export function WizardSteps({ steps, active }: { steps: string[]; active: number }) {
  return (
    <div className={classes.steps}>
      {steps.map((label, index) => (
        <Fragment key={label}>
          {index > 0 && <i />}
          <span
            data-state={index < active ? "done" : index === active ? "current" : undefined}
            aria-current={index === active ? "step" : undefined}
          >
            <b>{index < active ? <IconCheck size={13} stroke={3} /> : index + 1}</b>
            {label}
          </span>
        </Fragment>
      ))}
    </div>
  );
}

// Back on the left, the step's one main action on the right.
export function WizardFooter({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  return (
    <div className={classes.footer}>
      {/* Pulled left by its padding and border, so the arrow sits on the
          column edge. */}
      <Button
        variant="subtle"
        color="gray"
        ml={-13}
        leftSection={<IconArrowLeft size={16} />}
        onClick={onBack}
      >
        Back
      </Button>
      {children}
    </div>
  );
}

export function PasswordsMatch() {
  return (
    <>
      <IconCheck size={14} color="var(--color-positive)" />
      The passwords match.
    </>
  );
}

// The first step of both wizards: choose the password that unlocks the app.
export function PasswordStep({
  onBack,
  onSubmit,
}: {
  onBack: () => void;
  onSubmit: (password: string) => void;
}) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [visible, { toggle }] = useDisclosure(false);
  const strength = passwordStrength(password);
  const mismatch = confirmPassword !== "" && confirmPassword !== password;
  const matched = confirmPassword !== "" && confirmPassword === password;
  // Enter submits through the same gate as the button, so a missing or
  // different confirmation can never set a password the user cannot repeat.
  const ready = isPasswordLongEnough(password) && confirmPassword === password;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onSubmit(password);
      }}
    >
      <h1>Choose a password</h1>
      <p className={classes.lead}>
        It unlocks the wallet on this computer. Nobody can reset it, but your seed phrase can always
        restore the wallet.
      </p>
      <PasswordInput
        label="Password"
        size="md"
        autoFocus
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        visible={visible}
        onVisibilityChange={toggle}
      />
      {/* The meter and its line are there from the start, so typing moves nothing. */}
      <div className={classes.meter} data-score={password ? strength.score : undefined}>
        {[1, 2, 3, 4].map((step) => (
          <i key={step} data-on={(password && step <= strength.score) || undefined} />
        ))}
      </div>
      <Text fz={13} c="var(--ink-2)" mt={5}>
        {password ? strength.hint : `Use at least ${MIN_PASSWORD_LENGTH} characters.`}
      </Text>
      <PasswordInput
        label="Confirm password"
        size="md"
        mt={16}
        value={confirmPassword}
        onChange={(event) => setConfirmPassword(event.target.value)}
        visible={visible}
        onVisibilityChange={toggle}
        {...fieldCheck(
          matched && <PasswordsMatch />,
          mismatch && "The passwords do not match yet."
        )}
      />
      <WizardFooter onBack={onBack}>
        <Button type="submit" size="md" miw={150} disabled={!ready}>
          Continue
        </Button>
      </WizardFooter>
    </form>
  );
}
