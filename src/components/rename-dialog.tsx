import DialogFooter from "@/components/dialog-footer";
import { Button, Modal, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";

interface RenameDialogProps {
  title: string;
  /** The current name. Undefined keeps the dialog closed. */
  name?: string;
  onClose: () => void;
  /** Gets the trimmed name, never an empty one. Reports its own errors. */
  onSave: (name: string) => Promise<void>;
}

export default function RenameDialog({ title, name, onClose, onSave }: RenameDialogProps) {
  const [input, setInput] = useState("");
  const [saving, setSaving] = useState(false);
  const opened = name !== undefined;
  const trimmed = input.trim();

  useEffect(() => {
    if (name !== undefined) setInput(name);
  }, [name]);

  const save = async () => {
    // A closing dialog still takes Enter.
    if (!opened || !trimmed || saving) return;
    setSaving(true);
    try {
      await onSave(trimmed);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={title}>
      <TextInput
        data-autofocus
        label="Name"
        value={input}
        onChange={(event) => setInput(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) save();
        }}
      />
      <DialogFooter>
        <Button variant="default" onClick={onClose}>
          Cancel
        </Button>
        <Button loading={saving} disabled={!trimmed} onClick={save}>
          Save
        </Button>
      </DialogFooter>
    </Modal>
  );
}
