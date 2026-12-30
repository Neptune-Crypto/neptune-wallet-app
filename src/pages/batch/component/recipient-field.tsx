import ContactAvatar from "@/components/contact-avatar";
import MonoText from "@/components/mono-text";
import { Contact } from "@/database/types/contact";
import { useAllContacts } from "@/store/contact/hooks";
import { useCurrentWalledId, useWallets } from "@/store/wallet/hooks";
import { recipientChoices, unknownRecipient } from "@/utils/recipient-choices";
import { Box, Combobox, ScrollArea, Text, TextInput, useCombobox } from "@mantine/core";
import { ClipboardEvent, ReactNode, useEffect } from "react";
import classes from "./send.module.css";

interface Props {
  value: string;
  autoFocus: boolean;
  /** Addresses paid before, the latest first. */
  paid: string[];
  error?: string;
  /** Whether the text entered is not a valid address. */
  invalid: boolean;
  rightSection: ReactNode;
  rightSectionWidth: number;
  onChange: (value: string) => void;
  /** Called with the address of the person or account chosen in the list. */
  onPick: (address: string) => void;
  onFocus: () => void;
  /** Called when the focus moves on, but not when only the window loses it. */
  onLeave: () => void;
  onPaste: (event: ClipboardEvent<HTMLInputElement>) => void;
}

/** Takes an address or a payment link, and offers the people whose name is typed. */
export default function RecipientField(props: Props) {
  const { value, paid, error, invalid, onChange, onPick, onFocus, onLeave, ...input } = props;
  const list = useCombobox({ onDropdownClose: () => list.resetSelectedOption() });
  const walletId = useCurrentWalledId();
  const activeAddress = useWallets().find((wallet) => wallet.id === walletId)?.address;
  const { recent, contacts, accounts } = recipientChoices(
    useAllContacts(),
    paid,
    activeAddress,
    value
  );
  const nobody = recent.length + contacts.length + accounts.length === 0;
  const unknown = nobody ? unknownRecipient(value.trim()) : "Choose a name from the list.";

  // Enter takes the best match, but only once something is typed.
  useEffect(() => {
    if (value.trim() && !nobody) list.selectFirstOption();
    else list.resetSelectedOption();
  }, [value, nobody]);

  const group = (label: string, people: Contact[]) =>
    people.length > 0 && (
      <div role="group" aria-label={label}>
        <div className={`section-label ${classes.peopleLabel}`}>{label}</div>
        {people.map((person) => (
          <Combobox.Option
            key={person.type + person.address}
            value={person.address}
            className={classes.person}
          >
            <ContactAvatar name={person.aliasName} />
            <Box style={{ minWidth: 0 }}>
              <Text fw={560} truncate>
                {person.aliasName}
              </Text>
              <MonoText value={person.address} copy={false} c="var(--ink-2)" />
            </Box>
          </Combobox.Option>
        ))}
      </div>
    );

  return (
    <Combobox
      store={list}
      offset={6}
      position="bottom-start"
      onOptionSubmit={(address) => {
        list.closeDropdown();
        onPick(address);
      }}
    >
      <Combobox.Target>
        <TextInput
          className={classes.addressField}
          aria-label="Recipient"
          placeholder="Name, address or payment link"
          value={value}
          error={error ?? (invalid && (nobody || !list.dropdownOpened) ? unknown : undefined)}
          onChange={(event) => {
            list.openDropdown();
            onChange(event.currentTarget.value);
          }}
          onClick={() => list.openDropdown()}
          onFocus={() => {
            list.openDropdown();
            onFocus();
          }}
          onBlur={(event) => {
            list.closeDropdown();
            if (document.activeElement !== event.currentTarget) onLeave();
          }}
          rightSectionPointerEvents="all"
          {...input}
        />
      </Combobox.Target>
      {/* The field keeps the focus while the list is scrolled with the mouse. */}
      <Combobox.Dropdown
        hidden={nobody}
        className={classes.people}
        onMouseDown={(event) => event.preventDefault()}
      >
        <ScrollArea.Autosize mah={290} type="auto" scrollbarSize={8}>
          <Combobox.Options>
            {group("Recent", recent)}
            {group("Contacts", contacts)}
            {group("My accounts", accounts)}
          </Combobox.Options>
        </ScrollArea.Autosize>
      </Combobox.Dropdown>
    </Combobox>
  );
}
