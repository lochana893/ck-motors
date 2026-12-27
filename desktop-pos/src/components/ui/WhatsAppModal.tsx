import { useState } from "react";
import { Copy, MessageCircle, Phone } from "lucide-react";
import { useToast } from "@/context/ToastContext";
import { callPhone, canCall, copyText, messageTooLong, openWhatsApp, openWhatsAppPickContact, waNumber } from "@/lib/whatsapp";
import { Button } from "./Button";
import { Field, Input, Textarea } from "./Form";
import { Modal } from "./Modal";

/**
 * Shows a ready WhatsApp message that can be changed, then opens WhatsApp with it. Nothing is
 * sent by the app: the user presses Send in WhatsApp. With pickContact the user chooses the chat
 * in WhatsApp (used for the day summary to the owner).
 * Mount with key={…} so each opening starts from the new text.
 */
export function WhatsAppModal({ open, title, subtitle, phone, text, pickContact, note, onClose, onOpened }: {
  open: boolean;
  title: string;
  subtitle?: string;
  phone?: string | null;
  text: string;
  pickContact?: boolean;
  /** Extra line under the message, for example how to attach the invoice PDF. */
  note?: string;
  onClose: () => void;
  onOpened?: () => void;
}) {
  const toast = useToast();
  const [number, setNumber] = useState(phone ?? "");
  const [draft, setDraft] = useState(text);
  const [busy, setBusy] = useState(false);
  const valid = pickContact || Boolean(waNumber(number));

  const send = async () => {
    setBusy(true);
    const err = pickContact ? await openWhatsAppPickContact(draft) : await openWhatsApp(number, draft);
    setBusy(false);
    if (err) return toast.error(err);
    toast.success(pickContact ? "WhatsApp opened. Choose the chat and press Send." : "WhatsApp opened. Press Send in WhatsApp.");
    onOpened?.();
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      size="md"
      footer={
        <>
          <Button icon={<Copy className="size-4" />} onClick={() => void copyText(draft).then((ok) => (ok ? toast.success("Message copied") : toast.error("Could not copy")))}>Copy</Button>
          {!pickContact && canCall() && <Button icon={<Phone className="size-4" />} disabled={!valid} onClick={() => void callPhone(number).then((e) => e && toast.error(e))}>Call</Button>}
          <Button variant="success" icon={<MessageCircle className="size-4" />} loading={busy} disabled={!valid || !draft.trim()} onClick={() => void send()}>Open in WhatsApp</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {!pickContact && (
          <Field label="WhatsApp number" hint={valid ? undefined : "Enter the customer's mobile number, for example 0771234567"}>
            <Input value={number} onChange={(e) => setNumber(e.target.value)} inputMode="tel" placeholder="07XXXXXXXX" maxLength={20} />
          </Field>
        )}
        <Field label="Message (you can change it before sending)" error={messageTooLong(draft) ? "This message is too long for WhatsApp to receive in one go: the end will be cut off. Make it shorter, or press Copy and paste it in WhatsApp." : null}>
          <Textarea rows={10} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1500} />
        </Field>
        <p className="text-xs text-muted">
          {pickContact
            ? "WhatsApp opens with this message. Choose who to send it to (for example the owner) and press Send."
            : "WhatsApp opens with this message. Press Send there."}
          {note ? ` ${note}` : ""}
        </p>
      </div>
    </Modal>
  );
}
