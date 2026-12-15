import DialogFooter from "@/components/dialog-footer";
import Tag from "@/components/tag";
import { Contact } from "@/database/types/contact";
import { queryAllContacts } from "@/store/contact/contact-slice";
import { useAllContacts } from "@/store/contact/hooks";
import { useAppDispatch } from "@/store/hooks";
import { notify } from "@/utils/notify";
import { addContactAddress } from "@/utils/storage";
import { addressTypeTitle } from "@/utils/use-address-types";
import { useAddressValidation } from "@/utils/use-address-validation";
import { Button, Flex, Modal, Textarea, TextInput } from "@mantine/core";
import { useState } from "react";

const EMPTY_CONTACT: Contact = {
  aliasName: "",
  address: "",
  remark: "",
  type: "",
  createdTime: 0,
};

export default function AddContact({ opened, close }: { opened: boolean; close: () => void }) {
  const [contact, setContact] = useState<Contact>(EMPTY_CONTACT);
  const [loading, setLoading] = useState(false);
  const dispatch = useAppDispatch();
  const contacts = useAllContacts();

  // The backend keys update/delete on the address, so duplicates would be edited
  // and deleted together — block saving an address that already exists.
  const trimmedAddress = (contact.address ?? "").trim();
  const isDuplicate =
    trimmedAddress !== "" && (contacts ?? []).some((c) => c.address === trimmedAddress);
  const { invalid: isInvalidAddress, keyType: addressKeyType } =
    useAddressValidation(trimmedAddress);

  // The dialog stays mounted between opens, so clear the form whenever it closes.
  function handleClose() {
    setContact(EMPTY_CONTACT);
    close();
  }

  async function handleSubmit() {
    if (isDuplicate) return;
    try {
      setLoading(true);
      await addContactAddress({
        contact: { ...contact, address: trimmedAddress, createdTime: Date.now() },
      });
      notify.success("Contact added successfully");
      dispatch(queryAllContacts());
      handleClose();
    } catch (error: any) {
      console.error(error);
      notify.error(error, "Please try again.", "Couldn't add contact");
    }
    setLoading(false);
  }
  return (
    <Modal opened={opened} onClose={handleClose} title="Add contact">
      <Flex direction="column" gap="md">
        <TextInput
          data-autofocus
          label="Name"
          value={contact.aliasName ?? ""}
          onChange={(event) => setContact({ ...contact, aliasName: event.target.value })}
          placeholder="Who the address belongs to"
        />
        <Flex direction={"column"} gap={6}>
          <Textarea
            label="Address"
            placeholder="Paste the address"
            autosize
            minRows={4}
            maxRows={8}
            styles={{
              input: { fontFamily: "var(--mantine-font-family-monospace)", fontSize: 14 },
            }}
            value={contact.address ?? ""}
            error={
              isDuplicate
                ? "A contact with this address already exists"
                : isInvalidAddress
                  ? "Not a valid address for this network"
                  : undefined
            }
            onChange={(event) =>
              setContact({
                ...contact,
                address: event.target.value,
              })
            }
          />
          {addressKeyType && !isDuplicate && (
            <div>
              <Tag tone="positive">{addressTypeTitle(addressKeyType)}</Tag>
            </div>
          )}
        </Flex>
      </Flex>
      <DialogFooter>
        <Button variant="default" onClick={handleClose}>
          Cancel
        </Button>
        <Button
          loading={loading}
          disabled={!contact.aliasName || !contact.address || isDuplicate || isInvalidAddress}
          onClick={handleSubmit}
        >
          Add contact
        </Button>
      </DialogFooter>
    </Modal>
  );
}
