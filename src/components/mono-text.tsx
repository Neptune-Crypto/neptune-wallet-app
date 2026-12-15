import { ELLIPSIS, shortenParts } from "@/utils/format";
import { Flex, Text } from "@mantine/core";
import CopyedIcon from "./copyed-icon";

// Renders an address, transaction id or hash. Monospace, so shortened values
// line up and compare character by character. Has a copy button unless
// `copy={false}`.
interface MonoTextProps {
  value: string;
  /** Head and tail length of the shortened form. Ignored when `full`. */
  chars?: number;
  /** Render the whole value (wrapping) instead of shortening it. */
  full?: boolean;
  copy?: boolean;
  copyLabel?: string;
  fz?: number | string;
  c?: string;
  fw?: number;
  ta?: "left" | "center" | "right";
}

// Tables hide the `mono-extra` pieces in narrow windows (app.css).
function Shortened({ value, chars }: { value: string; chars?: number }) {
  const parts = shortenParts(value, chars);
  if (!parts) return <>{value}</>;
  return (
    <>
      {parts.head}
      <span className="mono-extra">{parts.headExtra}</span>
      {ELLIPSIS}
      <span className="mono-extra">{parts.tailExtra}</span>
      {parts.tail}
    </>
  );
}

export default function MonoText({
  value,
  chars,
  full = false,
  copy = true,
  copyLabel = "Copy address",
  fz = 14,
  c,
  fw,
  ta,
}: MonoTextProps) {
  const text = (
    <Text
      ff="monospace"
      fz={fz}
      c={c}
      fw={fw}
      ta={ta}
      style={full ? { wordBreak: "break-all" } : { whiteSpace: "nowrap" }}
    >
      {full ? value : <Shortened value={value ?? ""} chars={chars} />}
    </Text>
  );

  if (!copy) return text;
  return (
    <Flex direction="row" gap={4} align="center">
      {text}
      <CopyedIcon size={16} value={value} tooltipLable={copyLabel} />
    </Flex>
  );
}
