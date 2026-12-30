import { isPaymentLink, readQrCode } from "@/commands/payment-link";
import AmountInput from "@/components/amount-input";
import ContactAvatar from "@/components/contact-avatar";
import FiatLine from "@/components/fiat-line";
import MonoText from "@/components/mono-text";
import Tag from "@/components/tag";
import { useAllContacts } from "@/store/contact/hooks";
import { SendInputItem } from "@/utils/api/types.ts";
import { contactDisplayName } from "@/utils/contact-name";
import { imageLuma, isSecretKey, qrEntry } from "@/utils/qr-image";
import { reportError } from "@/utils/report-error";
import { addressTypeTag } from "@/utils/use-address-types";
import { ActionIcon, Anchor, Box, Button, Flex, Text, Tooltip } from "@mantine/core";
import { IconPencil, IconPhotoScan, IconX } from "@tabler/icons-react";
import { useRef, useState } from "react";
import RecipientField from "./recipient-field";
import classes from "./send.module.css";

interface Props {
  data: SendInputItem;
  /** Whether the recipient has to stay as it is. */
  fixed?: boolean;
  showRemove: boolean;
  /** Addresses this account has paid, the latest first. */
  paid: string[];
  addressError?: string;
  /** Whether the text entered is not a valid address. */
  addressInvalid: boolean;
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
  /**
   * Called with what was wrong with a pasted or picked image, or with nothing
   * to clear that message.
   */
  onImageProblem: (problem: string | undefined) => void;
  onChangeAmount: (amount: string) => void;
  onRemoveWallet?: (index: number) => void;
}

export default function TransferForm(props: Props) {
  const {
    fixed,
    showRemove,
    data,
    paid,
    addressError,
    addressInvalid,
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
  // The text in the recipient field while it is in use, which can differ from the
  // address. It no longer counts once a link or an image changes the address.
  const [draft, setDraft] = useState<{ text: string; address: string }>();
  const editing = draft?.address === data.toAddress;
  const amountRef = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const [readingImage, setReadingImage] = useState(false);
  // A name is far easier to verify than a fragment of an address, so a settled
  // address leads with the contact or account it belongs to.
  const contacts = useAllContacts();
  const recipientName = contactDisplayName(contacts, data.toAddress);
  const settled = !editing && data.toAddress !== "" && !addressError && !addressInvalid;

  const recipient = (
    <>
      <div className={classes.avatar}>
        <ContactAvatar name={recipientName} />
      </div>
      <Box style={{ flex: 1, minWidth: 0 }}>
        <Flex direction={"row"} gap={8} align={"center"}>
          <Text fw={560} truncate c={recipientName ? undefined : "var(--ink-2)"}>
            {recipientName ?? "Not in contacts"}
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
      goToAmount();
    } catch (error) {
      reportError("Couldn't read a QR code", error);
      onImageProblem("Couldn't read the image. Please try again.");
    } finally {
      setReadingImage(false);
    }
  }

  // The field opens empty, and the address comes back if nothing is entered.
  const change = () => setDraft({ text: "", address: data.toAddress });

  function goToAmount() {
    setDraft(undefined);
    amountRef.current?.focus();
  }

  return (
    <div className={classes.recipient}>
      {fixed || settled ? (
        <div className={classes.chosen}>
          {recipient}
          {!fixed && (
            <>
              <Anchor
                component="button"
                type="button"
                fz={14}
                fw={560}
                className={classes.changeWord}
                onClick={change}
              >
                Change
              </Anchor>
              <Tooltip label="Change">
                <ActionIcon className={classes.changeIcon} aria-label="Change" onClick={change}>
                  <IconPencil size={16} />
                </ActionIcon>
              </Tooltip>
            </>
          )}
        </div>
      ) : (
        <RecipientField
          autoFocus={editing}
          paid={paid}
          value={editing ? draft.text : data.toAddress}
          onFocus={() => {
            if (!editing) setDraft({ text: data.toAddress, address: data.toAddress });
          }}
          onLeave={() => {
            setDraft(undefined);
            // The recipient that comes back has nothing to do with a failed image.
            if (data.toAddress) onImageProblem(undefined);
          }}
          onChange={(value) => {
            if (isPaymentLink(value)) {
              goToAmount();
              onLink(value);
            } else {
              setDraft({ text: value, address: value.trim() });
              onChangeToAddress(value.trim());
            }
          }}
          onPick={(address) => {
            onChangeToAddress(address);
            goToAmount();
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
          invalid={addressInvalid}
          rightSectionWidth={40}
          rightSection={
            <Tooltip label="Read a QR code from an image">
              <ActionIcon
                aria-label="Read a QR code from an image"
                // Only an empty field needs it, so Tab after an address goes
                // straight to the amount.
                tabIndex={data.toAddress ? -1 : undefined}
                // Keeps the field from losing focus first, which would swap it
                // for the settled view under the pointer.
                onMouseDown={(event) => event.preventDefault()}
                loading={readingImage}
                onClick={() => imageInput.current?.click()}
              >
                <IconPhotoScan size={18} />
              </ActionIcon>
            </Tooltip>
          }
        />
      )}
      {/* Outside the field, so a file still arrives if the field closes meanwhile. */}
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
      <Box w={200}>
        <AmountInput
          ref={amountRef}
          aria-label="Amount"
          placeholder="Amount"
          value={data.amount}
          onChange={onChangeAmount}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.repeat) onSubmit();
          }}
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
            className={classes.remove}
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
