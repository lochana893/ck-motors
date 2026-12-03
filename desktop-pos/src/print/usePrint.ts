import { useCallback } from "react";
import { useSettings } from "@/context/SettingsContext";
import { useToast } from "@/context/ToastContext";
import type { PrintMode } from "../../shared/ipc-types";
import type { Branding } from "./documents";

/** Sends printable HTML to the configured receipt or A4 printer, or saves it as PDF. */
export function usePrint() {
  const { device, business, invoice, receipt, logoDataUrl } = useSettings();
  const toast = useToast();
  const branding: Branding = { business, invoice, receipt, logoDataUrl };

  const print = useCallback(
    async (html: string, mode: PrintMode) => {
      const deviceName = mode === "receipt" ? device?.receiptPrinter : device?.a4Printer;
      const res = await window.ck.print.html({
        html,
        mode,
        deviceName: deviceName || undefined,
        silent: mode === "receipt" ? Boolean(device?.silentReceipt && deviceName) : false,
        copies: mode === "receipt" ? device?.receiptCopies ?? 1 : 1,
      });
      if (!res.ok) toast.error(`Printing failed: ${res.error}`);
      return res.ok;
    },
    [device, toast],
  );

  const pdf = useCallback(
    async (html: string, mode: PrintMode, fileName: string) => {
      const res = await window.ck.print.pdf({ html, mode, defaultFileName: fileName });
      if (!res.ok) {
        toast.error(`PDF export failed: ${res.error}`);
        return null;
      }
      if (res.data) toast.success(`Saved ${res.data}`);
      return res.data;
    },
    [toast],
  );

  return { print, pdf, branding };
}
