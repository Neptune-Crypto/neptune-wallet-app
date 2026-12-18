import { copySecret } from "@/commands/os";
import { notify } from "@/utils/notify";
import { Button } from "@mantine/core";
import { IconCheck, IconCopy } from "@tabler/icons-react";
import { useEffect, useState } from "react";

// Copies a new seed phrase, saying as it does that the clipboard is not private.
export default function CopySeedButton({ mnemonic }: { mnemonic: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await copySecret(mnemonic);
      setCopied(true);
      notify.info(
        "Other apps can read what you copy. Once you have pasted the words, copy something else.",
        "Seed phrase copied"
      );
    } catch (error) {
      notify.error(error, "Please try again.", "Couldn't copy");
    }
  }

  return (
    <Button
      variant="subtle"
      size="xs"
      leftSection={copied ? <IconCheck size={15} /> : <IconCopy size={15} />}
      onClick={copy}
    >
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}
