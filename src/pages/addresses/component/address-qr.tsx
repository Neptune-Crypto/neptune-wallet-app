import {
  linkQrSegments,
  makePaymentLink,
  qrSegmentsFit,
  utf8Length,
} from "@/commands/payment-link";
import FiatLine from "@/components/fiat-line";
import MonoText from "@/components/mono-text";
import Tag from "@/components/tag";
import { qrFileName } from "@/utils/address-name";
import { AddressRecord, NeptuneKeyType } from "@/utils/api/types";
import { notify } from "@/utils/notify";
import { addressTypeTag } from "@/utils/use-address-types";
import {
  Box,
  Button,
  Flex,
  Modal,
  NumberInput,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import {
  IconArrowsMinimize,
  IconCheck,
  IconCopy,
  IconDownload,
  IconLink,
} from "@tabler/icons-react";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef, useState } from "react";

// The most the supply allows; a link may not ask for more.
const MAX_AMOUNT = 42_000_000;
const MAX_TEXT_BYTES = 255;
// Typing pauses this long before the code is redrawn.
const REDRAW_MS = 200;
// The largest code the app window's height allows, so the dialog has the same
// size for every key type, and smaller in a small window. Beside the code the
// dialog keeps 5% of the width each side and about 380 px for the column, and
// above and below it about 130 px for its frame.
const QR_SIZE = "min(540px, calc(90vw - 380px), calc(100vh - 130px))";
// Tighter in a low window, so the column fits without scrolling.
const COLUMN_GAP = "min(16px, 1.9vh)";
// The large view fills the window, less the dialog's title row and padding.
const LARGE_QR_SIZE = "min(calc(100vw - 40px), calc(100vh - 84px))";

// Said at the moment of sharing: what each type exposes, or how to scan it.
const FOOTNOTES: Record<NeptuneKeyType, string> = {
  Generation: "A dense code: scan it from close up, or send the copied text instead.",
  EcHybrid:
    "For one payer only. Shared more widely, a future quantum computer could reveal what it receives.",
  ViewingAddress:
    "Anyone holding it can see every payment it receives. Give it to one payer or someone you trust, and never publish it.",
};
// A saved code is at least this wide, with whole pixels a module, so it prints sharply.
const PNG_MIN_PX = 1024;

/** The code as a PNG, square modules on its own white quiet zone. */
async function pngOf(svg: SVGSVGElement): Promise<Uint8Array> {
  const modules = svg.viewBox.baseVal.width;
  const size = modules * Math.ceil(PNG_MIN_PX / modules);
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.removeAttribute("style");
  copy.setAttribute("width", String(size));
  copy.setAttribute("height", String(size));
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(copy)], { type: "image/svg+xml" })
  );
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    canvas.getContext("2d")!.drawImage(image, 0, 0, size, size);
    const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    if (!png) throw new Error("The image could not be made.");
    return new Uint8Array(await png.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface Props {
  opened: boolean;
  onClose: () => void;
  keyType: NeptuneKeyType;
  record: AddressRecord | null;
}

/**
 * An address's QR code. An amount, name or note turns the code into a NIP-2
 * payment link, which follows the fields as they change.
 */
export default function AddressQr({ opened, onClose, keyType, record }: Props) {
  const address = record?.address ?? "";
  const label = record?.label;
  const [amount, setAmount] = useState("");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [made, setMade] = useState<{ key: string; link: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [large, setLarge] = useState(false);
  const codeRef = useRef<SVGSVGElement>(null);
  const smallButton = useRef<HTMLButtonElement>(null);
  const largeButton = useRef<HTMLButtonElement>(null);
  const wasLarge = useRef(false);

  const amountError =
    amount !== "" && !(Number(amount) > 0 && Number(amount) <= MAX_AMOUNT)
      ? "Enter an amount above 0 and at most 42,000,000 NPT."
      : undefined;
  const tooLong = (text: string) =>
    utf8Length(text.trim()) > MAX_TEXT_BYTES
      ? `Too long: at most ${MAX_TEXT_BYTES} bytes.`
      : undefined;
  const nameError = tooLong(name);
  const noteError = tooLong(note);
  const invalid = !!(amountError || nameError || noteError);

  const details = [amount, name.trim(), note.trim()];
  const asking = details.some((text) => text !== "");
  const key = JSON.stringify([address, ...details]);
  const link = made?.key === key ? made.link : null;

  async function makeLink() {
    const [amountText, nameText, noteText] = details.map((text) => text || null);
    return await makePaymentLink(address, amountText, nameText, noteText);
  }

  useEffect(() => {
    if (!asking || invalid) return;
    const timer = setTimeout(() => {
      makeLink()
        .then((link) => setMade({ key, link }))
        .catch((error) => {
          console.error("Failed to make a payment link:", error);
          setSaving(false);
        });
    }, REDRAW_MS);
    return () => clearTimeout(timer);
  }, [key, asking, invalid]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(asking ? (link ?? (await makeLink())) : address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      notify.error(
        error,
        "Please try again.",
        asking ? "Couldn't copy the link" : "Couldn't copy the address"
      );
    }
  }

  // The code on screen shows the fields once their link is made; saving waits for that.
  const current = !asking || link !== null;
  useEffect(() => {
    if (!saving) return;
    if (invalid) setSaving(false);
    else if (current) {
      setSaving(false);
      saveImage();
    }
  }, [saving, current, invalid]);

  async function saveImage() {
    const svg = codeRef.current;
    if (!svg) return;
    try {
      const png = await pngOf(svg);
      const path = await save({
        defaultPath: qrFileName(label, keyType, record?.key_index ?? 0),
        filters: [{ name: "PNG image", extensions: ["png"] }],
      });
      if (!path) return;
      await writeFile(path, png);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (error) {
      notify.error(error, "Please try again.", "Couldn't save the image");
    }
  }

  // Keyboard focus follows the code from one view to the other.
  useEffect(() => {
    if (large) largeButton.current?.focus();
    else if (wasLarge.current) smallButton.current?.focus();
    wasLarge.current = large;
  }, [large]);

  function close() {
    onClose();
    setLarge(false);
    setAmount("");
    setName("");
    setNote("");
    setMade(null);
  }

  // The address alone, until the first link with the fields is made.
  const shownLink = asking ? made?.link : undefined;
  const segments = linkQrSegments(shownLink ?? `neptunecash:${address}`);
  const fits = qrSegmentsFit(segments);

  let code;
  if (!fits) {
    code = (
      <Text c="var(--ink-2)" maw={320} ta="center">
        {shownLink
          ? "This request is too long for a QR code. Copy the link instead, or shorten the name and the note."
          : "This address is too long to fit in a QR code. Copy it instead, or share an EC hybrid address."}
      </Text>
    );
  } else {
    const faded = asking && invalid;
    code = (
      <Box pos="relative" style={{ lineHeight: 0 }}>
        <Tooltip label="Show larger" disabled={faded} openDelay={300}>
          <UnstyledButton
            ref={smallButton}
            aria-label="Show the code larger"
            disabled={faded}
            onClick={() => setLarge(true)}
            style={{ lineHeight: 0, cursor: faded ? "default" : "zoom-in" }}
          >
            {/* Lowest error-correction level, so a generation address leaves room
                for a request's name and note. The margin is the spec's quiet zone;
                the dialog background can be dark, so the code carries its own. */}
            <QRCodeSVG
              ref={codeRef}
              value={segments}
              level="L"
              size={540}
              marginSize={4}
              bgColor="#ffffff"
              fgColor="#000000"
              style={{ width: QR_SIZE, height: QR_SIZE, opacity: faded ? 0.15 : 1 }}
            />
          </UnstyledButton>
        </Tooltip>
        {faded && (
          <Flex pos="absolute" inset={0} align="center" justify="center" p="xl" lh={1.5}>
            <Text fw={560} ta="center">
              Fix the details beside the code to update it.
            </Text>
          </Flex>
        )}
      </Box>
    );
  }

  const largeView = (
    <Flex justify="center">
      <UnstyledButton
        ref={largeButton}
        aria-label="Close the large view"
        onClick={() => setLarge(false)}
        style={{ lineHeight: 0, cursor: "zoom-out" }}
      >
        <QRCodeSVG
          value={segments}
          level="L"
          size={540}
          marginSize={4}
          bgColor="#ffffff"
          fgColor="#000000"
          style={{ width: LARGE_QR_SIZE, height: LARGE_QR_SIZE }}
        />
      </UnstyledButton>
    </Flex>
  );

  return (
    <Modal
      opened={opened}
      onClose={large ? () => setLarge(false) : close}
      title={
        // The label is the user's; the type and number are the wallet's, so they
        // always go in a tag beside it.
        record && (
          <Flex align="center" gap="sm" miw={0} style={{ whiteSpace: "nowrap" }}>
            {label && (
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
                {label}
              </span>
            )}
            <Tag>{`${addressTypeTag(keyType)} #${record.key_index}`}</Tag>
          </Flex>
        )
      }
      size="auto"
      fullScreen={large}
      // Arrows, not a cross, so it is not taken for the window's close button just above.
      closeButtonProps={
        large
          ? { icon: <IconArrowsMinimize size={20} />, "aria-label": "Close the large view" }
          : undefined
      }
      // Mantine's default clearance caps the dialog just below what the code
      // needs in the app window, forcing a scrollbar.
      yOffset={8}
    >
      <Flex gap="lg" align="center" wrap="nowrap" display={large ? "none" : undefined}>
        <Flex
          align="center"
          justify="center"
          style={{ width: QR_SIZE, height: QR_SIZE, flex: "none" }}
        >
          {address && code}
        </Flex>
        <Flex direction="column" gap={COLUMN_GAP} w={300} style={{ flex: "none" }}>
          <Box>
            <Text fz={14} fw={500}>
              Address
            </Text>
            {/* Shortened to leave the fields room; the first and last
                characters can still be checked against the code. */}
            <MonoText value={address} chars={12} copy={false} c="var(--ink-2)" />
          </Box>
          <Box>
            <NumberInput
              label="Amount"
              placeholder="Any amount"
              allowNegative={false}
              // As the app shows every amount.
              decimalScale={4}
              thousandSeparator=","
              hideControls
              value={amount}
              onChange={(value) => setAmount(value.toString())}
              error={amountError}
              rightSection={
                <Text fz={13} c="var(--ink-3)" pr={10}>
                  NPT
                </Text>
              }
              rightSectionWidth={48}
            />
            {!amountError && <FiatLine amount={amount} />}
          </Box>
          <TextInput
            label="Your name"
            placeholder="For example, Alice's shop"
            value={name}
            maxLength={MAX_TEXT_BYTES}
            onChange={(event) => setName(event.currentTarget.value)}
            error={nameError}
          />
          <TextInput
            label="Note"
            placeholder="For example, Invoice 12"
            value={note}
            maxLength={MAX_TEXT_BYTES}
            onChange={(event) => setNote(event.currentTarget.value)}
            error={noteError}
          />
          <Text fz={13} c="var(--ink-2)">
            All optional: any of them turns the code into a payment link. The name and note are
            never on the blockchain.
          </Text>
          <Flex direction="column" gap="xs">
            <Button
              leftSection={
                copied ? (
                  <IconCheck size={16} />
                ) : asking ? (
                  <IconLink size={16} />
                ) : (
                  <IconCopy size={16} />
                )
              }
              onClick={copy}
              disabled={asking && invalid}
            >
              {copied ? "Copied" : asking ? "Copy payment link" : "Copy address"}
            </Button>
            <Button
              variant="default"
              leftSection={saved ? <IconCheck size={16} /> : <IconDownload size={16} />}
              onClick={() => setSaving(true)}
              loading={saving}
              disabled={!fits || (asking && invalid)}
            >
              {saved ? "Saved" : "Save image"}
            </Button>
          </Flex>
          <Text fz={13} c="var(--ink-2)">
            {FOOTNOTES[keyType]}
          </Text>
        </Flex>
      </Flex>
      {large && largeView}
    </Modal>
  );
}
