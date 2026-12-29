import { useFiatCurrency } from "@/store/settings/hooks";
import { Box } from "@mantine/core";
import Fiat from "./fiat";

/**
 * The line under an amount field that says what the amount is worth. Its room
 * is there before an amount is entered, so typing moves nothing.
 */
export default function FiatLine({ amount }: { amount: string }) {
  if (useFiatCurrency() === null) return null;
  return (
    <Box h={22} pt={4} lh="18px">
      {Number(amount) > 0 && <Fiat value={amount} shown />}
    </Box>
  );
}
