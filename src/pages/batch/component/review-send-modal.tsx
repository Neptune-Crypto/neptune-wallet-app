import Amount from "@/components/amount";
import ContactAvatar from "@/components/contact-avatar";
import DialogFooter from "@/components/dialog-footer";
import Fiat from "@/components/fiat";
import MonoText from "@/components/mono-text";
import WalletPasswordInput, { usePasswordCheck } from "@/components/wallet-password-input";
import { useAllContacts } from "@/store/contact/hooks";
import { SendInputItem } from "@/utils/api/types";
import { contactDisplayName } from "@/utils/contact-name";
import { formatAmount } from "@/utils/format";
import { Box, Button, Flex, Modal, Text } from "@mantine/core";
import { IconAlertTriangle, IconArrowUpRight } from "@tabler/icons-react";
import { useEffect, useRef } from "react";
import { LinkNote, LinkReviewLine } from "./link-note";

interface Props {
  opened: boolean;
  onClose: () => void;
  accountName?: string;
  recipients: SendInputItem[];
  /** What payment links said, by recipient index. */
  linkNotes: Record<number, LinkNote>;
  fee: string;
  total: string;
  askPassword: boolean;
  /** Called as the dialog closes, with the password when it asked for one. */
  onSend: (password?: string) => void;
}

export default function ReviewSendModal(props: Props) {
  const { opened, onClose, accountName, recipients, linkNotes, fee, total, askPassword, onSend } =
    props;
  // A name is far easier to verify than a bech32m fragment.
  const contacts = useAllContacts();
  const { password, checking, reset, verify, field } = usePasswordCheck();
  const sent = useRef(false);
  useEffect(() => {
    if (!opened) return;
    sent.current = false;
    reset();
  }, [opened]);

  async function send() {
    if (askPassword && !(await verify())) return;
    // One send per opening, however often Send is pressed as the dialog closes.
    if (sent.current) return;
    sent.current = true;
    onClose();
    onSend(askPassword ? password : undefined);
  }

  return (
    <Modal opened={opened} onClose={onClose} title="Review transaction">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <Text fz={13} c="var(--ink-2)" mb={2}>
          From {accountName}
        </Text>
        {recipients.map((item, index) => {
          const name = contactDisplayName(contacts, item.toAddress);
          return (
            <Box key={index} py={9}>
              <Flex direction="row" align="center" gap={12}>
                <ContactAvatar name={name} />
                <Box style={{ flex: 1, minWidth: 0 }}>
                  <Text fw={560} c={name ? undefined : "var(--ink-2)"}>
                    {name ?? "Not in your contacts"}
                  </Text>
                  <MonoText value={item.toAddress} copyLabel="Copy address" c="var(--ink-2)" />
                </Box>
                <Box ta="right">
                  <Amount value={item.amount} shown fw={620} />
                  {/* For one recipient, the value under the total is enough. */}
                  {recipients.length > 1 && <Fiat value={item.amount} shown />}
                </Box>
              </Flex>
              {/* Under the address and the amount both, for the room the link's text needs. */}
              {linkNotes[item.index] && (
                <Box pl={44} mt={4}>
                  <LinkReviewLine note={linkNotes[item.index]} amount={item.amount.toString()} />
                </Box>
              )}
            </Box>
          );
        })}
        <Box style={{ borderTop: "1px solid var(--line)" }} mt={6} pt={6}>
          <div className="kv">
            <Text c="var(--ink-2)">Network fee</Text>
            <Amount value={fee} shown />
          </div>
          <div className="kv">
            <Text fw={620}>Total</Text>
            <Text fz={18} fw={650}>
              <Amount value={total} unit shown />
            </Text>
          </div>
          <Fiat value={total} shown />
        </Box>
        <div className="note" data-tone="warning" style={{ marginTop: 8 }}>
          <IconAlertTriangle size={18} />
          <span>A sent transaction cannot be recalled. Check each address first.</span>
        </div>
        {askPassword && (
          <Box mt={16}>
            <WalletPasswordInput {...field} />
          </Box>
        )}
        <DialogFooter>
          <Button variant="default" onClick={onClose}>
            Back
          </Button>
          <Button
            type="submit"
            leftSection={<IconArrowUpRight size={16} />}
            disabled={askPassword && !password}
            loading={checking}
          >
            Send {formatAmount(total)} NPT
          </Button>
        </DialogFooter>
      </form>
    </Modal>
  );
}
