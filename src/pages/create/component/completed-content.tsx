import { checkAuthPassword } from "@/store/auth/auth-slice";
import { useAppDispatch } from "@/store/hooks";
import { Button } from "@mantine/core";
import { IconCheck } from "@tabler/icons-react";
import classes from "../../home/onboarding.module.css";

export default function CompletedContent() {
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
      <h1>Your wallet is ready</h1>
      <p className={classes.lead}>
        Keep the seed phrase somewhere safe. If it is lost, nobody can restore the wallet for you.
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
