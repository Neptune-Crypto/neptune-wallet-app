import { PaymentStep } from "@/utils/incoming";
import { VisuallyHidden } from "@mantine/core";
import { IconCheck, IconX } from "@tabler/icons-react";
import classes from "./payment-steps.module.css";

const SPOKEN: Record<PaymentStep["state"], string> = {
  done: "Done: ",
  current: "Now: ",
  failed: "",
  over: "",
  todo: "Not yet: ",
};

/** How far a payment has come, as a row of steps. */
export default function PaymentSteps({ steps }: { steps: PaymentStep[] }) {
  return (
    <ol className={classes.steps}>
      {steps.map(({ state, title, text }) => (
        <li key={title} className={classes.step} data-state={state}>
          <span className={classes.mark} aria-hidden="true">
            {(state === "done" || state === "over") && <IconCheck size={12} stroke={3} />}
            {state === "failed" && <IconX size={12} stroke={3} />}
          </span>
          <span className={classes.title}>
            <VisuallyHidden>{SPOKEN[state]}</VisuallyHidden>
            {title}
          </span>
          {text && <span className={classes.text}>{text}</span>}
        </li>
      ))}
    </ol>
  );
}
