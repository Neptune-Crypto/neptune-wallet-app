import ContactAvatar from "@/components/contact-avatar";
import EmptyTable from "@/components/empty-table";
import WithTitlePageHeader from "@/components/header/withTitlePageHeader";
import MonoText from "@/components/mono-text";
import NameButton from "@/components/name-button";
import RenameDialog from "@/components/rename-dialog";
import Tag from "@/components/tag";
import { Contact } from "@/database/types/contact";
import { queryAllContacts } from "@/store/contact/contact-slice";
import { useAllContacts, useContactsLoaded, useLoadingContacts } from "@/store/contact/hooks";
import { useAppDispatch } from "@/store/hooks";
import { PaymentFilter } from "@/utils/activity";
import { openConfirm } from "@/utils/confirm";
import { notify } from "@/utils/notify";
import { deleteContactAddress, updateContactAddress } from "@/utils/storage";
import { addressTypeTag, useAddressTypes } from "@/utils/use-address-types";
import {
  ActionIcon,
  Box,
  Button,
  Flex,
  LoadingOverlay,
  Menu,
  ScrollArea,
  Table,
  Text,
  TextInput,
} from "@mantine/core";
import {
  IconArrowUpRight,
  IconDots,
  IconHistory,
  IconPencil,
  IconPlus,
  IconSearch,
  IconTrash,
} from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import AddContact from "./add-contact";
import EditContact from "./edit-contact";

export default function ContactTable() {
  const loading = useLoadingContacts();
  const contactsLoaded = useContactsLoaded();
  const contracts = useAllContacts();
  // This page manages user-saved contacts only. A wallet's own addresses (type
  // "owner") are merged into the shared list for the Send picker, but are not
  // contacts you manage here, so exclude them.
  const customContacts = (contracts ?? []).filter((element) => element.type !== "owner");
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const [showAddContact, setShowAddContact] = useState(false);
  const [editingContact, setEditingContact] = useState<Contact | null>(null);
  const [renaming, setRenaming] = useState<Contact | null>(null);
  const [query, setQuery] = useState("");
  const addressTypes = useAddressTypes(customContacts.map((element) => element.address));
  useEffect(() => {
    dispatch(queryAllContacts());
  }, [dispatch]);
  async function handleDelete(address: string) {
    try {
      await deleteContactAddress({ address });
      dispatch(queryAllContacts());
      notify.success("Contact deleted");
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't delete contact");
    }
  }

  async function handleRename(aliasName: string) {
    if (!renaming) return;
    try {
      await updateContactAddress({
        originalAddress: renaming.address,
        contact: { ...renaming, aliasName },
      });
      dispatch(queryAllContacts());
      notify.success(`Renamed to "${aliasName}".`, "Contact renamed");
      setRenaming(null);
    } catch (error: any) {
      notify.error(error, "Please try again.", "Couldn't rename contact");
    }
  }

  function seePayments({ aliasName, address }: Contact) {
    const filter: PaymentFilter = { name: aliasName, address };
    navigate("/history", { state: filter });
  }

  // Deleting a saved payment address is destructive; require confirmation.
  function confirmDelete(contact: Contact) {
    openConfirm({
      title: "Delete this contact?",
      children: (
        <Text>
          "{contact.aliasName}" is removed from your contacts. To add it again you will need its
          address.
        </Text>
      ),
      labels: { confirm: "Delete", cancel: "Cancel" },
      confirmProps: { color: "red" },
      onConfirm: () => handleDelete(contact.address),
    });
  }

  const needle = query.trim().toLowerCase();
  const shown = customContacts.filter(
    (element) =>
      needle === "" ||
      element.aliasName.toLowerCase().includes(needle) ||
      element.address.toLowerCase().includes(needle)
  );

  const rows = shown.map((element) => (
    <Table.Tr key={element.address}>
      <Table.Td>
        <Flex direction="row" align="center" gap={12}>
          <ContactAvatar name={element.aliasName} />
          <Box miw={0}>
            <Flex>
              <NameButton
                name={element.aliasName}
                editLabel="rename"
                onEdit={() => setRenaming(element)}
              />
            </Flex>
            <MonoText value={element.address} copyLabel="Copy address" c="var(--ink-2)" />
          </Box>
        </Flex>
      </Table.Td>
      <Table.Td>
        {addressTypes[element.address] && (
          <Tag>{addressTypeTag(addressTypes[element.address])}</Tag>
        )}
      </Table.Td>
      <Table.Td>
        <Flex direction={"row"} gap={4} align={"center"} justify="flex-end">
          <Button
            variant="default"
            size="xs"
            leftSection={<IconArrowUpRight size={15} />}
            onClick={() => navigate("/send", { state: { recipient: element.address } })}
          >
            Send
          </Button>
          <Menu position="bottom-end" width={236}>
            <Menu.Target>
              <ActionIcon aria-label={`More actions for ${element.aliasName}`}>
                <IconDots size={18} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                leftSection={<IconHistory size={16} />}
                onClick={() => seePayments(element)}
              >
                See payments
              </Menu.Item>
              <Menu.Item
                leftSection={<IconPencil size={16} />}
                onClick={() => setEditingContact(element)}
              >
                Edit
              </Menu.Item>
              <Menu.Divider />
              <Menu.Item
                color="red"
                leftSection={<IconTrash size={16} />}
                onClick={() => confirmDelete(element)}
              >
                Delete
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        </Flex>
      </Table.Td>
    </Table.Tr>
  ));
  return (
    <WithTitlePageHeader
      title="Contacts"
      buttons={
        <Button leftSection={<IconPlus size={16} />} onClick={() => setShowAddContact(true)}>
          Add contact
        </Button>
      }
    >
      <AddContact opened={showAddContact} close={() => setShowAddContact(false)} />
      <EditContact
        opened={!!editingContact}
        close={() => setEditingContact(null)}
        contact={editingContact}
      />
      <RenameDialog
        title="Rename contact"
        name={renaming?.aliasName}
        onClose={() => setRenaming(null)}
        onSave={handleRename}
      />
      {customContacts.length > 0 && (
        <Flex direction={"row"} justify="space-between" align="center" mb={12}>
          <TextInput
            w={340}
            aria-label="Search contacts"
            placeholder="Search name or address"
            leftSection={<IconSearch size={16} />}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          <Text fz={13} c="var(--ink-2)">
            {needle ? `${shown.length} of ${customContacts.length}` : customContacts.length}{" "}
            {customContacts.length === 1 ? "contact" : "contacts"}
          </Text>
        </Flex>
      )}
      <Box
        pos="relative"
        style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}
      >
        {/* Contacts belong to no account, so a refetch keeps the rows. An
            empty list only means "no contacts" once a fetch has settled, so
            the empty state waits for contactsLoaded. */}
        <LoadingOverlay
          visible={loading && customContacts.length === 0}
          zIndex={10}
          overlayProps={{ radius: 14, blur: 2 }}
        />
        {customContacts.length > 0 ? (
          <ScrollArea.Autosize
            className="panel panel-clip"
            mah="100%"
            type="auto"
            scrollbarSize={8}
          >
            <Table stickyHeader layout="fixed">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Address</Table.Th>
                  <Table.Th w={{ base: 116, md: 200 }}>Type</Table.Th>
                  <Table.Th w={150} />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>{rows}</Table.Tbody>
            </Table>
            {shown.length === 0 && <EmptyTable message="Nothing matches the search" />}
          </ScrollArea.Autosize>
        ) : loading || !contactsLoaded ? null : (
          <div className="panel">
            <EmptyTable message="No contacts yet" />
          </div>
        )}
      </Box>
    </WithTitlePageHeader>
  );
}
