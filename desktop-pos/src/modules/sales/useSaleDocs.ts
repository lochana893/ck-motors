import { useCallback } from "react";
import { loadSaleBundle, type SaleBundle } from "@/lib/api";
import { usePrint } from "@/print/usePrint";
import { invoiceHtml, receiptHtml } from "@/print/documents";

export interface DocExtras {
  tendered?: number;
  change?: number;
  reprint?: boolean;
}

/** Receipt / A4 invoice / PDF actions for a sale, always built from the database copy. */
export function useSaleDocs() {
  const { print, pdf, branding } = usePrint();

  const resolve = useCallback(async (sale: string | SaleBundle) => (typeof sale === "string" ? loadSaleBundle(sale) : sale), []);

  const printReceipt = useCallback(
    async (sale: string | SaleBundle, extras: DocExtras = {}) => {
      const b = await resolve(sale);
      return print(receiptHtml({ ...b, ...extras }, branding), "receipt");
    },
    [resolve, print, branding],
  );

  const printInvoice = useCallback(
    async (sale: string | SaleBundle, extras: DocExtras = {}) => {
      const b = await resolve(sale);
      return print(invoiceHtml({ ...b, ...extras }, branding), "a4");
    },
    [resolve, print, branding],
  );

  const saveInvoicePdf = useCallback(
    async (sale: string | SaleBundle) => {
      const b = await resolve(sale);
      return pdf(invoiceHtml({ ...b }, branding), "a4", `${b.sale.invoice_number}.pdf`);
    },
    [resolve, pdf, branding],
  );

  return { printReceipt, printInvoice, saveInvoicePdf };
}
