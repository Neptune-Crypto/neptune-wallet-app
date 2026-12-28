import DialogFooter from "@/components/dialog-footer";
import Tag from "@/components/tag";
import { Contact } from "@/database/types/contact";
import { queryAllContacts } from "@/store/contact/contact-slice";
import { useAllContacts } from "@/store/contact/hooks";
import { useAppDispatch } from "@/store/hooks";
import { fieldCheck } from "@/utils/field-check";
import { notify } from "@/utils/notify";
import { updateContactAddress } from "@/utils/storage";
import { addressTypeTitle } from "@/utils/use-address-types";
import { useAddressValidation } from "@/utils/use-address-validation";
import { Button, Flex, Modal, Textarea, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";

export default function EditContact({
  opened,
  close,
  contact,
}: {
  opened: boolean;
  close: () => void;
  contact: Contact | null;
}) {
  const [aliasName, setAliasName] = useState("");
  const [address, setAddress] = useState("");
  // Kept while the dialog fades out, after the table has let go of the contact.
  const [ownAddress, setOwnAddress] = useState("");
  const [loading, setLoading] = useState(false);
  const dispatch = useAppDispatch();
  const contacts = useAllContacts();

  const trimmedName = aliasName.trim();
  // Block changing the address to one another contact already uses (the backend
  // keys update/delete on the address). The contact's own address is allowed.
  const trimmedAddress = address.trim();
  const isDuplicate =
    trimmedAddress !== "" &&
    trimmedAddress !== ownAddress &&
    (contacts ?? []).some((c) => c.address === trimmedAddress);
  const { invalid: isInvalidAddress, keyType: addressKeyType } =
    useAddressValidation(trimmedAddress);

  // Re-sync the form whenever a different contact is opened for editing.
  useEffect(() => {
    if (contact) {
      setAliasName(contact.aliasName);
      setAddress(contact.address);
      setOwnAddress(contact.address);
    }
  }, [contact]);

  async function handleSubmit() {
    if (!contact || isDuplicate) return;
    try {
      setLoading(true);
      const updated: Contact = {
        ...contact,
        aliasName: trimmedName,
        address: trimmedAddress,
      };
      await updateContactAddress({ originalAddress: contact.address, contact: updated });
      setOwnAddress(updated.address);
      notify.success("Contact updated");
      dispatch(queryAllContacts());
      close();
    } catch (error: any) {
      console.error(error);
      notify.error(error, "Please try again.", "Couldn't update contact");
    }
    setLoading(false);
  }

  return (
    <Modal opened={opened} onClose={close} title="Edit contact">
      <Flex direction="column" gap="md">
        <TextInput
          data-autofocus
          label="Name"
          value={aliasName}
          onChange={(event) => setAliasName(event.target.value)}
          placeholder="Alice, for example"
        />
        {/* One fixed height from the start, so a paste moves nothing. */}
        <Textarea
          label="Address"
          placeholder="Paste an address"
          rows={8}
          styles={{
            input: { fontFamily: "var(--mantine-font-family-monospace)", fontSize: 14 },
          }}
          value={address}
          {...fieldCheck(
            addressKeyType && !isDuplicate && <Tag>{addressTypeTitle(addressKeyType)}</Tag>,
            isDuplicate
              ? "A contact with this address already exists"
              : isInvalidAddress
                ? "Not a valid address for this network."
                : undefined
          )}
          onChange={(event) => setAddress(event.target.value)}
        />
      </Flex>
      <DialogFooter>
        <Button variant="default" onClick={close}>
          Cancel
        </Button>
        <Button
          loading={loading}
          disabled={!trimmedName || !trimmedAddress || isDuplicate || isInvalidAddress}
          onClick={handleSubmit}
        >
          Save
        </Button>
      </DialogFooter>
    </Modal>
  );
}
