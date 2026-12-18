import { notify } from "@/utils/notify";
import { Button, CopyButton } from "@mantine/core";
import { IconCheck, IconCopy } from "@tabler/icons-react";

// Copies a new seed phrase, saying as it does that the clipboard is not private.
export default function CopySeedButton({ mnemonic }: { mnemonic: string }) {
  return (
    <CopyButton value={mnemonic} timeout={2000}>
      {({ copied, copy }) => (
        <Button
          variant="subtle"
          size="xs"
          leftSection={copied ? <IconCheck size={15} /> : <IconCopy size={15} />}
          onClick={() => {
            copy();
            notify.info(
              "Other apps can read what you copy. Once you have pasted the words, copy something else.",
              "Seed phrase copied"
            );
          }}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
      )}
    </CopyButton>
  );
}
