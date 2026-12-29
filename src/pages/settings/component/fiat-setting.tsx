import { set_fiat_currency } from "@/commands/config";
import { useAppDispatch } from "@/store/hooks";
import { useFiatChoices } from "@/store/settings/hooks";
import { updateFiatCurrency } from "@/store/settings/settings-slice";
import { openConfirm } from "@/utils/confirm";
import { currencyName, formatRate } from "@/utils/fiat";
import { notify } from "@/utils/notify";
import { useFiat } from "@/utils/use-fiat";
import { Select, Text } from "@mantine/core";
import { IconCoins } from "@tabler/icons-react";
import classes from "../settings.module.css";
import BaseItem from "./base-item";

const OFF = "off";

export default function FiatSetting({ selectWidth }: { selectWidth: number }) {
  const dispatch = useAppDispatch();
  const choices = useFiatChoices();
  const { currency, rate, waiting } = useFiat();

  async function save(next: string | null) {
    try {
      await set_fiat_currency(next);
      dispatch(updateFiatCurrency(next));
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't change fiat values");
    }
  }

  // Only turning it on starts the requests, so only that asks first.
  function change(value: string | null) {
    if (!value || value === (currency ?? OFF)) return;
    if (value === OFF || currency) {
      save(value === OFF ? null : value);
      return;
    }
    openConfirm({
      title: "Show fiat values?",
      children: (
        <>
          <Text>
            The wallet will get the NPT price from CoinGecko every 10 minutes. CoinGecko sees your
            IP address, but never your balance, addresses or payments.
          </Text>
          <Text mt={12}>The values are estimates, as the NPT price can change quickly.</Text>
        </>
      ),
      labels: { confirm: "Show values", cancel: "Cancel" },
      onConfirm: () => save(value),
    });
  }

  function description() {
    if (!currency) return "Shows what your NPT is worth in a currency you choose.";
    if (rate) return `${formatRate(rate, currency)} (CoinGecko)`;
    return waiting ? "Getting the price…" : "No price at the moment.";
  }

  return (
    <BaseItem icon={<IconCoins size={17} />} label="Fiat values" description={description()}>
      <Select
        aria-label="Fiat values"
        w={selectWidth}
        size="xs"
        allowDeselect={false}
        data={[{ value: OFF, label: "Off" }, ...choices]}
        value={currency ?? OFF}
        onChange={change}
        maxDropdownHeight={230}
        comboboxProps={{ width: 210, position: "bottom-end" }}
        renderOption={({ option }) =>
          option.value === OFF ? (
            option.label
          ) : (
            <span className={classes.currency}>
              <span>{option.value}</span>
              {currencyName(option.value)}
            </span>
          )
        }
      />
    </BaseItem>
  );
}
