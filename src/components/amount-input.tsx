import { commaToDot } from "@/utils/format";
import { NumberInput, NumberInputProps } from "@mantine/core";
import { ClipboardEvent, forwardRef, useState } from "react";

interface Props extends Omit<NumberInputProps, "value" | "onChange" | "onValueChange"> {
  value: string;
  onChange: (value: string) => void;
}

/** Pastes an amount with a decimal comma as one with a dot. */
function pasteDecimalComma(event: ClipboardEvent<HTMLInputElement>) {
  const text = event.clipboardData.getData("text");
  const withDot = commaToDot(text);
  if (withDot === text) return;
  event.preventDefault();
  const input = event.currentTarget;
  input.setRangeText(withDot, input.selectionStart ?? 0, input.selectionEnd ?? 0, "end");
  // Tells React and NumberInput, as a paste would.
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

const AmountInput = forwardRef<HTMLInputElement, Props>(({ value, onChange, ...rest }, ref) => {
  // NumberInput reports "1." as 1. Handing that back would take the dot away,
  // so the typed text stays while it means the same amount.
  const [typed, setTyped] = useState(value);
  const same = typed !== "" && value !== "" && Number(typed) === Number(value);
  return (
    <NumberInput
      ref={ref}
      allowNegative={false}
      // As the app shows every amount, so the review shows exactly what is sent.
      decimalScale={4}
      thousandSeparator=","
      // Makes a typed "0,5" 0.5, not 5.
      allowedDecimalSeparators={[".", ","]}
      onPaste={pasteDecimalComma}
      hideControls
      value={same ? typed : value}
      onValueChange={(next) => setTyped(next.value)}
      onChange={(next) => onChange(next.toString())}
      {...rest}
    />
  );
});
AmountInput.displayName = "AmountInput";

export default AmountInput;
