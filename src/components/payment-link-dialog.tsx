import {
  amountRefusal,
  LinkReading,
  PAYMENT_LINK_EVENT,
  setPaymentLinkHandler,
  takePaymentLink,
} from "@/commands/payment-link";
import CutText from "@/components/cut-text";
import DialogFooter from "@/components/dialog-footer";
import MonoText from "@/components/mono-text";
import Tag from "@/components/tag";
import { isSendFilled } from "@/pages/batch/send-filled";
import { useSending } from "@/store/execution/hooks";
import { useAppDispatch } from "@/store/hooks";
import { queryLinkHandler, updateLinkHandler } from "@/store/settings/settings-slice";
import { formatAmount } from "@/utils/format";
import { notify } from "@/utils/notify";
import { reportError } from "@/utils/report-error";
import { addressTypeTag } from "@/utils/use-address-types";
import { Box, Button, Flex, getDefaultZIndex, Modal, Text } from "@mantine/core";
import { IconAlertTriangle, IconInfoCircle } from "@tabler/icons-react";
import { listen } from "@tauri-apps/api/event";
import { ReactNode, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

// Links that arrive this close together open one dialog, with the newest.
const COALESCE_MS = 300;
// A dialog that changed under the pointer takes no click until it has been seen.
const SETTLE_MS = 700;
// In front of other dialogs, since a link can arrive while one is open.
const Z_INDEX = getDefaultZIndex("modal") + 1;

function Row({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <Flex gap={16} py={7} align="baseline" style={{ minWidth: 0 }}>
      <Text c="var(--ink-2)" w={120} style={{ flex: "none" }}>
        {caption}
      </Text>
      <Box style={{ flex: 1, minWidth: 0 }}>{children}</Box>
    </Flex>
  );
}

function PayeeText({ text, after }: { text: string; after?: string }) {
  return (
    <Flex gap={8} align="baseline" style={{ minWidth: 0 }}>
      <CutText text={text} fw={560} />
      {after && (
        <Text fz={13} c="var(--ink-2)" style={{ flex: "none" }}>
          {after}
        </Text>
      )}
    </Flex>
  );
}

/**
 * Shows a payment link another app opened, once the wallet is unlocked, and
 * fills in Send only when the user asks.
 */
export default function PaymentLinkDialog() {
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const sending = useSending();
  const [reading, setReading] = useState<LinkReading | null>(null);
  const [replaced, setReplaced] = useState(false);
  const [settled, setSettled] = useState(false);
  const [sendFilled, setSendFilledShown] = useState(false);
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  const shown = useRef(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    async function collect() {
      // A listener left from an earlier mount must not take the link.
      if (!active) return;
      let next;
      try {
        next = await takePaymentLink();
      } catch (error) {
        reportError("Couldn't take in a payment link", error);
        return;
      }
      if (!next || !active) return;
      setReplaced(shown.current);
      shown.current = true;
      setSendFilledShown(isSendFilled());
      setReading(next);
    }
    collect();
    const stop = listen(PAYMENT_LINK_EVENT, () => {
      clearTimeout(timer);
      timer = setTimeout(collect, COALESCE_MS);
    });
    dispatch(queryLinkHandler())
      .unwrap()
      .then(({ data }) => active && setLost(data.choice === "lost"))
      .catch(() => {});
    return () => {
      active = false;
      clearTimeout(timer);
      stop.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    setSettled(false);
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [reading]);

  function close() {
    shown.current = false;
    setReading(null);
  }

  function fill() {
    if (reading?.kind !== "request") return;
    navigate("/send", { state: { paymentRequest: reading } });
    close();
  }

  async function answerLost(on: boolean) {
    setBusy(true);
    try {
      dispatch(updateLinkHandler(await setPaymentLinkHandler(on)));
      setLost(false);
      if (on) notify.success("Links that start with neptunecash: open here again.");
    } catch (error) {
      notify.error(
        error,
        "Please try again, or change it in Settings.",
        "Couldn't change payment links"
      );
    } finally {
      setBusy(false);
    }
  }

  const replacedNote = replaced && (
    <div className="note">
      <IconInfoCircle size={18} />
      <span>A newer link arrived. It replaced the one shown before.</span>
    </div>
  );

  if (reading?.kind === "refused") {
    return (
      <Modal zIndex={Z_INDEX} opened onClose={close} title="Couldn't open payment link" size={460}>
        <Flex direction="column" gap={12}>
          {replacedNote}
          <Text>{reading.reason}</Text>
        </Flex>
        <DialogFooter>
          <Button onClick={close}>Close</Button>
        </DialogFooter>
      </Modal>
    );
  }

  if (reading?.kind === "request") {
    const refusal = amountRefusal(reading.amount);
    return (
      <Modal zIndex={Z_INDEX} opened onClose={close} title="Payment request" size={520}>
        <Flex direction="column" gap={12}>
          {replacedNote}
          <Text c="var(--ink-2)">
            Another app opened this {reading.network} payment link. Check it before you fill in
            Send.
          </Text>
          <Box>
            <Row caption="Address">
              <Flex gap={8} align="center" style={{ minWidth: 0 }}>
                <MonoText value={reading.address} copyLabel="Copy address" />
                <Tag>{addressTypeTag(reading.keyType)}</Tag>
              </Flex>
            </Row>
            <Row caption="Amount">
              <Text fw={560}>
                {reading.amount
                  ? `${refusal ? reading.amount : formatAmount(reading.amount)} NPT`
                  : "Any amount"}
              </Text>
            </Row>
            {reading.label && (
              <Row caption="Name in the link">
                <PayeeText text={reading.label} after="(not verified)" />
              </Row>
            )}
            {reading.message && (
              <Row caption="Note in the link">
                <PayeeText text={reading.message} />
              </Row>
            )}
          </Box>
          {refusal ? (
            <div className="note" data-tone="warning">
              <IconAlertTriangle size={18} />
              <span>{refusal} Ask for a new link.</span>
            </div>
          ) : sending ? (
            <div className="note">
              <IconInfoCircle size={18} />
              <span>A send is in progress. You can fill in Send once it finishes.</span>
            </div>
          ) : (
            sendFilled && (
              <div className="note" data-tone="warning">
                <IconAlertTriangle size={18} />
                <span>Fill in Send replaces the recipients you entered there.</span>
              </div>
            )
          )}
          <Text fz={13} c="var(--ink-2)">
            Nothing is sent until you review it on Send and confirm.
          </Text>
        </Flex>
        <DialogFooter>
          <Button variant="default" onClick={close}>
            Ignore
          </Button>
          <Button onClick={fill} disabled={!settled || !!refusal || !!sending}>
            Fill in Send
          </Button>
        </DialogFooter>
      </Modal>
    );
  }

  return (
    <Modal
      zIndex={Z_INDEX}
      opened={lost}
      onClose={() => setLost(false)}
      title="Payment links"
      size={460}
    >
      <Text>Another app now opens neptunecash: payment links. Open them in this wallet again?</Text>
      <DialogFooter>
        <Button variant="default" onClick={() => answerLost(false)} disabled={busy}>
          Leave it
        </Button>
        <Button onClick={() => answerLost(true)} loading={busy}>
          Open here
        </Button>
      </DialogFooter>
    </Modal>
  );
}
