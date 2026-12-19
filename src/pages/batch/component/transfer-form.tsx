import { isPaymentLink } from "@/commands/payment-link";
import ContactAvatar from "@/components/contact-avatar";
import MonoText from "@/components/mono-text";
import Tag from "@/components/tag";
import { useAllContacts } from "@/store/contact/hooks";
import { SendInputItem } from "@/utils/api/types.ts";
import { contactDisplayName } from "@/utils/contact-name";
import { addressTypeTag } from "@/utils/use-address-types";
import {
  ActionIcon,
  Box,
  Button,
  Flex,
  NumberInput,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { IconAddressBook, IconX } from "@tabler/icons-react";
import { useRef, useState } from "react";
import SelecteContact from "./selecte-contact";
import classes from "./send.module.css";

interface Props {
  data: SendInputItem;
  showRemove: boolean;
  addressError?: string;
  /** Detected key type of a valid entered address, e.g. "Generation". */
  addressKeyType?: string;
  amountError?: string;
  onMax: () => void;
  onChangeToAddress: (address: string) => void;
  /**
   * Called with a payment link entered in the address field. The field then
   * holds only the address.
   */
  onLink: (link: string) => void;
  onChangeAmount: (amount: string) => void;
  onRemoveWallet?: (index: number) => void;
}

export default function TransferForm(props: Props) {
  const {
    showRemove,
    data,
    addressError,
    addressKeyType,
    amountError,
    onMax,
    onRemoveWallet,
    onChangeToAddress,
    onChangeAmount,
    onLink,
  } = props;
  const [showSelectContactModal, setShowSelectContactModal] = useState(false);
  const [editingAddress, setEditingAddress] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const contactChosen = useRef(false);
  // A name is far easier to verify than a fragment of an address, so a settled
  // address leads with the contact or account it belongs to.
  const contacts = useAllContacts();
  const recipientName = contactDisplayName(contacts, data.toAddress);
  const settled = !editingAddress && data.toAddress !== "" && !addressError;

  return (
    <div className={classes.recipient}>
      <SelecteContact
        opened={showSelectContactModal}
        close={() => setShowSelectContactModal(false)}
        // The field becomes a card once a contact is chosen, which removes the
        // button focus would return to, so focus goes on to the amount.
        closed={() => {
          if (!contactChosen.current) return;
          contactChosen.current = false;
          amountRef.current?.focus();
        }}
        selectedContact={(contact) => {
          contactChosen.current = true;
          onChangeToAddress(contact);
          setShowSelectContactModal(false);
        }}
      />
      {settled ? (
        <Tooltip label="Change the address">
          <UnstyledButton className={classes.resolved} onClick={() => setEditingAddress(true)}>
            <ContactAvatar name={recipientName} />
            <Box style={{ minWidth: 0 }}>
              <Flex direction={"row"} gap={8} align={"center"}>
                <Text fw={560} c={recipientName ? undefined : "var(--ink-2)"}>
                  {recipientName ?? "Not in your contacts"}
                </Text>
                {addressKeyType && <Tag>{addressTypeTag(addressKeyType)}</Tag>}
              </Flex>
              <MonoText value={data.toAddress} copy={false} c="var(--ink-2)" />
            </Box>
          </UnstyledButton>
        </Tooltip>
      ) : (
        <TextInput
          className={classes.addressField}
          aria-label="Recipient address"
          placeholder="Paste an address or payment link"
          autoFocus={editingAddress}
          value={data.toAddress}
          onFocus={() => setEditingAddress(true)}
          onBlur={() => setEditingAddress(false)}
          onChange={(event) => {
            const value = event.target.value;
            if (isPaymentLink(value)) {
              event.currentTarget.blur();
              onLink(value);
            } else {
              onChangeToAddress(value.trim());
            }
          }}
          error={addressError}
          rightSectionPointerEvents="all"
          rightSection={
            <Tooltip label="Choose a contact">
              <ActionIcon
                aria-label="Choose a contact"
                // Only an empty field needs it, so Tab after an address goes
                // straight to the amount.
                tabIndex={data.toAddress ? -1 : undefined}
                // Keeps the field from losing focus first, which would swap it
                // for the settled view under the pointer.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setShowSelectContactModal(true)}
              >
                <IconAddressBook size={18} />
              </ActionIcon>
            </Tooltip>
          }
        />
      )}
      <NumberInput
        ref={amountRef}
        w={200}
        aria-label="Amount"
        placeholder="Amount"
        allowNegative={false}
        // Four decimals, as the app shows every amount, so the review shows
        // exactly what is sent.
        decimalScale={4}
        value={data.amount}
        onChange={(value) => onChangeAmount(value.toString())}
        hideControls
        thousandSeparator=","
        error={amountError}
        rightSectionPointerEvents="all"
        rightSection={
          <Flex align="center" gap={8} pr={10}>
            <Button
              variant="light"
              size="compact-xs"
              radius="xl"
              onClick={onMax}
              aria-label="Use the maximum available amount"
            >
              Max
            </Button>
            <Text fz={13} c="var(--ink-3)">
              NPT
            </Text>
          </Flex>
        }
        rightSectionWidth={92}
      />
      {showRemove && (
        <Tooltip label="Remove recipient">
          <ActionIcon
            size="lg"
            aria-label="Remove recipient"
            onClick={() => onRemoveWallet?.(data.index)}
          >
            <IconX size={16} />
          </ActionIcon>
        </Tooltip>
      )}
    </div>
  );
}
