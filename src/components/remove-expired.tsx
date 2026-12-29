import { queryExecutionHistorys } from "@/store/execution/execution-slice";
import { useAppDispatch } from "@/store/hooks";
import { queryIncomingPayments } from "@/store/incoming/incoming-slice";
import { useSettingActionData } from "@/store/settings/hooks";
import { removeExpiredPayment } from "@/utils/api/apis";
import { describeError } from "@/utils/error-text";
import { notify } from "@/utils/notify";
import { Button } from "@mantine/core";
import { useState } from "react";

/** Removes a payment that no block can take any more from History. */
export default function RemoveExpired({ id, onRemoved }: { id: string; onRemoved: () => void }) {
  const dispatch = useAppDispatch();
  const { serverUrl } = useSettingActionData();
  const [removing, setRemoving] = useState(false);

  async function remove() {
    setRemoving(true);
    try {
      await removeExpiredPayment({ serverUrl, id });
      notify.success("Your balance stays the same.", "Removed from history");
      onRemoved();
    } catch (error) {
      notify.error(
        undefined,
        describeError(error, "Please try again."),
        "Couldn't remove the payment"
      );
    }
    dispatch(queryExecutionHistorys({ serverUrl }));
    dispatch(queryIncomingPayments({ serverUrl }));
    setRemoving(false);
  }

  return (
    <Button
      variant="subtle"
      mr="auto"
      // Minus its padding and border, so its text lines up with the content.
      ml={-19}
      disabled={removing}
      onClick={remove}
    >
      Remove from history
    </Button>
  );
}
