import { checkAuthPassword } from "@/store/auth/auth-slice";
import { useAppDispatch } from "@/store/hooks";
import { Button } from "@mantine/core";
import { IconCheck } from "@tabler/icons-react";
import classes from "../../home/onboarding.module.css";

/** The end of both wizards. */
export default function CompletedContent({ restored }: { restored?: boolean }) {
  const dispatch = useAppDispatch();
  return (
    <div style={{ textAlign: "center" }}>
      <div
        className="icon-disc"
        data-tone="incoming"
        style={{ width: 56, height: 56, margin: "0 auto 18px" }}
      >
        <IconCheck size={28} stroke={2.4} />
      </div>
      <h1>{restored ? "Your wallet is restored" : "Your wallet is ready"}</h1>
      <p className={classes.lead}>
        {restored
          ? "It can take a while until your balance is complete."
          : "Keep your seed phrase safe: only it can restore this wallet."}
      </p>
      <Button
        size="md"
        miw={190}
        autoFocus
        onClick={() => {
          dispatch(checkAuthPassword());
        }}
      >
        Open wallet
      </Button>
    </div>
  );
}
