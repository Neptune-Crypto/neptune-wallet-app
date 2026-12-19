import { modals } from "@mantine/modals";

type ConfirmSettings = Parameters<typeof modals.openConfirmModal>[0];

/** A confirm dialog with the same footer as every other dialog. */
export function openConfirm(settings: ConfirmSettings) {
  return modals.openConfirmModal({
    ...settings,
    groupProps: { className: "dialog-footer", mt: 18, gap: 10, ...settings.groupProps },
  });
}
