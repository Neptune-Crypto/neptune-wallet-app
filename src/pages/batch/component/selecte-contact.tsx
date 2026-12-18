import ContactAvatar from "@/components/contact-avatar";
import EmptyTable from "@/components/empty-table";
import MonoText from "@/components/mono-text";
import { Contact } from "@/database/types/contact";
import { queryAllContacts } from "@/store/contact/contact-slice";
import { useAllContacts, useLoadingContacts } from "@/store/contact/hooks";
import { useAppDispatch } from "@/store/hooks";
import { Box, LoadingOverlay, Modal, ScrollArea, Tabs, Text, TextInput } from "@mantine/core";
import { IconSearch } from "@tabler/icons-react";
import { useEffect, useState } from "react";

export default function SelecteContact({
  opened,
  close,
  closed,
  selectedContact,
}: {
  opened: boolean;
  close: () => void;
  /** Runs once the dialog has fully closed. */
  closed?: () => void;
  selectedContact: (contact: string) => void;
}) {
  const dispatch = useAppDispatch();
  const loading = useLoadingContacts();
  const contracts = useAllContacts();
  const [activeTab, setActiveTab] = useState<string | null>("contacts");
  const [query, setQuery] = useState("");
  useEffect(() => {
    dispatch(queryAllContacts());
  }, [dispatch]);

  useEffect(() => {
    setActiveTab("contacts");
    setQuery("");
  }, [opened]);

  const needle = query.trim().toLowerCase();
  const list = (contracts ?? []).filter(
    (element) =>
      needle === "" ||
      element.aliasName.toLowerCase().includes(needle) ||
      element.address.toLowerCase().includes(needle)
  );
  // Saved contacts and the wallet's own addresses (type "owner", for moving
  // funds between accounts) are listed apart.
  const contacts = list.filter((element) => element.type !== "owner");
  const myAccounts = list.filter((element) => element.type === "owner");

  const renderRow = (element: Contact) => (
    <button
      type="button"
      className="list-row"
      key={element.address}
      onClick={() => selectedContact(element.address)}
    >
      <ContactAvatar name={element.aliasName} />
      <Box style={{ minWidth: 0 }}>
        <Text fw={560}>{element.aliasName}</Text>
        <MonoText value={element.address} copy={false} c="var(--ink-2)" />
      </Box>
    </button>
  );

  const renderList = (items: Contact[], emptyMessage: string) =>
    items.length > 0 ? (
      <ScrollArea.Autosize mah={360} type="auto" scrollbarSize={8}>
        {items.map(renderRow)}
      </ScrollArea.Autosize>
    ) : (
      <EmptyTable message={needle ? "Nothing matches the search" : emptyMessage} />
    );

  return (
    <Modal
      size={"md"}
      opened={opened}
      onClose={close}
      onExitTransitionEnd={closed}
      title="Choose a contact"
    >
      <Box pos="relative">
        <LoadingOverlay visible={loading} zIndex={1000} overlayProps={{ radius: 8, blur: 2 }} />
        <TextInput
          data-autofocus
          mb="sm"
          aria-label="Search contacts"
          placeholder="Search name or address"
          leftSection={<IconSearch size={16} />}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        <Tabs value={activeTab} onChange={setActiveTab}>
          <Tabs.List mb={4}>
            <Tabs.Tab value="contacts">Contacts</Tabs.Tab>
            <Tabs.Tab value="accounts">My accounts</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="contacts">{renderList(contacts, "No contacts yet")}</Tabs.Panel>
          <Tabs.Panel value="accounts">{renderList(myAccounts, "No other accounts")}</Tabs.Panel>
        </Tabs>
      </Box>
    </Modal>
  );
}
