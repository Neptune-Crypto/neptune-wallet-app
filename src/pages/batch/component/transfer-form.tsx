import { isPaymentLink, readQrCode } from "@/commands/payment-link";
import ContactAvatar from "@/components/contact-avatar";
import FiatLine from "@/components/fiat-line";
import MonoText from "@/components/mono-text";
import Tag from "@/components/tag";
import { useAllContacts } from "@/store/contact/hooks";
import { SendInputItem } from "@/utils/api/types.ts";
import { contactDisplayName } from "@/utils/contact-name";
import { imageLuma, isSecretKey, qrEntry } from "@/utils/qr-image";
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
import { IconAddressBook, IconPhotoScan, IconX } from "@tabler/icons-react";
import { useRef, useState } from "react";
import SelecteContact from "./selecte-contact";
import classes from "./send.module.css";

interface Props {
  data: SendInputItem;
  /** Whether the recipient has to stay as it is. */
  fixed?: boolean;
  showRemove: boolean;
  addressError?: string;
  /** Detected key type of a valid entered address, e.g. "Generation". */
  addressKeyType?: string;
  amountError?: string;
  onMax: () => void;
  /** Called on Enter in the amount field. */
  onSubmit: () => void;
  onChangeToAddress: (address: string) => void;
  /**
   * Called with a payment link entered in the address field. The field then
   * holds only the address.
   */
  onLink: (link: string) => void;
  /** Why an image pasted or picked gave nothing to fill in. */
  onImageProblem: (problem: string) => void;
  onChangeAmount: (amount: string) => void;
  onRemoveWallet?: (index: number) => void;
}

export default function TransferForm(props: Props) {
  const {
    fixed,
    showRemove,
    data,
    addressError,
    addressKeyType,
    amountError,
    onMax,
    onSubmit,
    onRemoveWallet,
    onChangeToAddress,
    onChangeAmount,
    onLink,
    onImageProblem,
  } = props;
  const [showSelectContactModal, setShowSelectContactModal] = useState(false);
  const [editingAddress, setEditingAddress] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const contactChosen = useRef(false);
  const imageInput = useRef<HTMLInputElement>(null);
  const [readingImage, setReadingImage] = useState(false);
  // A name is far easier to verify than a fragment of an address, so a settled
  // address leads with the contact or account it belongs to.
  const contacts = useAllContacts();
  const recipientName = contactDisplayName(contacts, data.toAddress);
  const settled = !editingAddress && data.toAddress !== "" && !addressError;

  const recipient = (
    <>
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
    </>
  );

  // A QR code fills in the field as its text would when pasted, but a secret key is refused.
  async function readImage(image: Blob) {
    setReadingImage(true);
    try {
      let pixels;
      try {
        pixels = await imageLuma(image);
      } catch {
        onImageProblem("This file isn't an image the wallet can open.");
        return;
      }
      const text = await readQrCode(pixels.luma, pixels.width, pixels.height);
      if (text === null) {
        onImageProblem("No QR code found in this image.");
        return;
      }
      const entry = qrEntry(text);
      if ("address" in entry && (await isSecretKey(entry.address))) {
        onImageProblem(
          "This code holds a secret key, not an address. Nothing from it was kept. If the key is yours, move its funds to a new address."
        );
        return;
      }
      if ("link" in entry) onLink(entry.link);
      else onChangeToAddress(entry.address);
      amountRef.current?.focus();
    } catch (error) {
      console.error("Failed to read a QR code:", error);
      onImageProblem("Couldn't read the image. Please try again.");
    } finally {
      setReadingImage(false);
    }
  }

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
      {fixed ? (
        <div className={classes.resolved} data-fixed>
          {recipient}
        </div>
      ) : settled ? (
        <Tooltip label="Change the address">
          <UnstyledButton className={classes.resolved} onClick={() => setEditingAddress(true)}>
            {recipient}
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
          onPaste={(event) => {
            const image = [...event.clipboardData.files].find((file) =>
              file.type.startsWith("image/")
            );
            if (!image || event.clipboardData.getData("text")) return;
            event.preventDefault();
            readImage(image);
          }}
          error={addressError}
          rightSectionPointerEvents="all"
          rightSectionWidth={68}
          rightSection={
            <Flex gap={2}>
              <Tooltip label="Read a QR code from an image">
                <ActionIcon
                  aria-label="Read a QR code from an image"
                  tabIndex={data.toAddress ? -1 : undefined}
                  onMouseDown={(event) => event.preventDefault()}
                  loading={readingImage}
                  onClick={() => imageInput.current?.click()}
                >
                  <IconPhotoScan size={18} />
                </ActionIcon>
              </Tooltip>
              <input
                ref={imageInput}
                type="file"
                accept="image/*"
                hidden
                onChange={(event) => {
                  const image = event.currentTarget.files?.[0];
                  // Cleared so the same file can be picked again.
                  event.currentTarget.value = "";
                  if (image) readImage(image);
                }}
              />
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
            </Flex>
          }
        />
      )}
      <Box w={200}>
        <NumberInput
          ref={amountRef}
          aria-label="Amount"
          placeholder="Amount"
          allowNegative={false}
          // Four decimals, as the app shows every amount, so the review shows
          // exactly what is sent.
          decimalScale={4}
          value={data.amount}
          onChange={(value) => onChangeAmount(value.toString())}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.repeat) onSubmit();
          }}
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
        {!amountError && <FiatLine amount={data.amount} />}
      </Box>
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
