import { set_rest_url } from "@/commands/config";
import DialogFooter from "@/components/dialog-footer";
import { useAppDispatch } from "@/store/hooks";
import { querySettingActionData } from "@/store/settings/settings-slice";
import { isValidUrl } from "@/utils/common";
import { notify } from "@/utils/notify";
import { Button, FocusTrap, Modal, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";

const DEFAULT_NODE = "https://wallet.neptunefundamentals.org";

export default function EditRemoteModal({
  opened,
  value,
  close,
}: {
  opened: boolean;
  value: string;
  close: () => void;
}) {
  const [newValue, setNewValue] = useState(value);
  const dispatch = useAppDispatch();
  useEffect(() => {
    setNewValue(value);
  }, [value, opened]);

  const malformed = newValue !== "" && !isValidUrl(newValue);

  async function handleUpdate() {
    if (newValue === "" || malformed) return;
    try {
      await set_rest_url(newValue);
      dispatch(querySettingActionData());
      notify.success("The wallet now uses this node.", "Node changed");
      close();
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't change node");
    }
  }
  return (
    <Modal opened={opened} onClose={close} title="Change node">
      <FocusTrap.InitialFocus />
      <TextInput
        label="Node address"
        description="The Neptune node the wallet reads the blockchain from."
        placeholder="https://"
        value={newValue}
        onChange={(e) => setNewValue(e.target.value.trim())}
        error={malformed ? "Enter a full address that starts with https:// or http://" : undefined}
      />
      <DialogFooter>
        <Button
          variant="subtle"
          mr="auto"
          // Minus its padding and border, so its text lines up with the field.
          ml={-19}
          disabled={newValue === DEFAULT_NODE}
          onClick={() => setNewValue(DEFAULT_NODE)}
        >
          Use the default
        </Button>
        <Button variant="default" onClick={close}>
          Cancel
        </Button>
        <Button disabled={!newValue || malformed || newValue === value} onClick={handleUpdate}>
          Save
        </Button>
      </DialogFooter>
    </Modal>
  );
}
