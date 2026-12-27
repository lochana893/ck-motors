import { useMemo, useState } from "react";
import { Barcode, Minus, Plus, Printer, Trash2, Wand2 } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { throwIfError, friendlyError } from "@/lib/errors";
import { money, num } from "@/lib/format";
import { schemaInfo } from "@/lib/schema";
import { supabase } from "@/lib/supabase";
import type { Part } from "@/lib/types";
import { barcodeLabelsHtml } from "@/print/documents";
import { canEncode128, code128Svg } from "@/print/code128";
import { usePrint } from "@/print/usePrint";
import { Button, IconButton } from "@/components/ui/Button";
import { Badge, Notice } from "@/components/ui/Display";
import { Checkbox, Select } from "@/components/ui/Form";
import { Modal } from "@/components/ui/Modal";
import { PartSearch } from "@/components/ui/PartSearch";

interface Row {
  part: Part;
  copies: number;
}

/** A new part code like CK482913 that no loaded part uses yet. */
function newCode(taken: Set<string>): string {
  for (;;) {
    const c = `CK${Math.floor(100000 + Math.random() * 900000)}`;
    if (!taken.has(c.toLowerCase())) return c;
  }
}

export function BarcodeLabelsModal({ open, onClose, allParts, shown, onCodesChanged }: {
  open: boolean;
  onClose: () => void;
  allParts: Part[];
  /** parts currently listed on the inventory page */
  shown: Part[];
  onCodesChanged: () => void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const { print, branding } = usePrint();
  const [rows, setRows] = useState<Row[]>([]);
  const [layout, setLayout] = useState<"a4" | "roll">("a4");
  const [withPrice, setWithPrice] = useState(true);
  const [making, setMaking] = useState(false);

  const add = (parts: Part[]) =>
    setRows((prev) => {
      const have = new Set(prev.map((r) => r.part.id));
      return [...prev, ...parts.filter((p) => !have.has(p.id)).map((p) => ({ part: p, copies: 1 }))];
    });

  const usable = rows.filter((r) => r.part.part_number && canEncode128(r.part.part_number));
  const noCode = rows.filter((r) => !r.part.part_number);
  const badCode = rows.filter((r) => r.part.part_number && !canEncode128(r.part.part_number));
  const count = usable.reduce((s, r) => s + r.copies, 0);
  const sheets = layout === "a4" ? Math.ceil(count / 24) : 0;

  const taken = useMemo(() => new Set(allParts.map((p) => (p.part_number ?? "").toLowerCase()).filter(Boolean)), [allParts]);

  // Gives parts without a part number a new code (saved to inventory) so they can be labelled.
  const makeCodes = async () => {
    setMaking(true);
    try {
      const info = await schemaInfo();
      const used = new Set(taken);
      const updated = new Map<string, string>();
      for (const r of noCode) {
        const code = newCode(used);
        const dup = throwIfError(await supabase.from("inventory_parts").select("id").ilike(info.partCode, code).limit(1)) as { id: string }[];
        if (dup.length) continue; // extremely unlikely; the part keeps no code and can be retried
        throwIfError(await supabase.from("inventory_parts").update({ [info.partCode]: code, updated_at: new Date().toISOString() }).eq("id", r.part.id));
        used.add(code.toLowerCase());
        updated.set(r.part.id, code);
      }
      setRows((prev) => prev.map((r) => (updated.has(r.part.id) ? { ...r, part: { ...r.part, part_number: updated.get(r.part.id)! } } : r)));
      toast.success(`${updated.size} part code${updated.size === 1 ? "" : "s"} created and saved`);
      onCodesChanged();
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setMaking(false);
    }
  };

  const doPrint = () => {
    const html = barcodeLabelsHtml(
      usable.map((r) => ({ name: r.part.part_name, code: r.part.part_number!, price: withPrice ? num(r.part.selling_price) : null, copies: r.copies })),
      layout,
      branding,
      code128Svg,
    );
    void print(html, layout === "a4" ? "a4" : "receipt");
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Print barcode labels"
      subtitle="Stick a label on each part. At the POS, scan it to add the part to the bill."
      size="lg"
      footer={
        <>
          <span className="mr-auto text-sm text-muted">{count} label{count === 1 ? "" : "s"}{layout === "a4" && count ? ` · ${sheets} A4 sheet${sheets === 1 ? "" : "s"}` : ""}</span>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" icon={<Printer className="size-4" />} disabled={!count} onClick={doPrint}>Print labels</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1"><PartSearch onPick={(p) => add([p])} placeholder="Search a part to add labels for…" /></div>
          <Button size="sm" disabled={!shown.length} onClick={() => add(shown.slice(0, 300))}>Add the {Math.min(shown.length, 300)} parts on screen</Button>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm">Paper
            <Select className="w-64" value={layout} onChange={(e) => setLayout(e.target.value as "a4" | "roll")}>
              <option value="a4">A4 sticker sheet (3 × 8 = 24 labels)</option>
              <option value="roll">Receipt printer roll (one by one)</option>
            </Select>
          </label>
          <Checkbox label="Show the price on the label" checked={withPrice} onChange={setWithPrice} />
        </div>

        {noCode.length > 0 && (
          <Notice tone="warn">
            {noCode.length} part{noCode.length === 1 ? " has" : "s have"} no part number, so no barcode can be made.{" "}
            {can("manage_inventory") ? (
              <Button size="sm" className="ml-1" icon={<Wand2 className="size-3.5" />} loading={making} onClick={() => void makeCodes()}>Create codes for them</Button>
            ) : (
              "Ask someone with Manage inventory permission to add part numbers."
            )}
          </Notice>
        )}
        {badCode.length > 0 && <Notice tone="warn">{badCode.length} part number{badCode.length === 1 ? " uses" : "s use"} Sinhala letters or is too long for a barcode. Change it to English letters and numbers in Edit details.</Notice>}

        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-line px-4 py-10 text-center text-sm text-muted">
            <Barcode className="size-10 text-subtle" />
            Search a part above, or add the parts shown on the inventory page.
          </div>
        ) : (
          <div className="max-h-[46vh] overflow-y-auto rounded-lg border border-line">
            {rows.map((r) => {
              const code = r.part.part_number;
              const ok = Boolean(code && canEncode128(code));
              return (
                <div key={r.part.id} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-0">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{r.part.part_name}</div>
                    <div className="text-xs text-muted">
                      {code ? <span className="font-mono">{code}</span> : <Badge tone="warn">no part number</Badge>} · {money(r.part.selling_price)} · {r.part.quantity_in_stock} in stock
                    </div>
                  </div>
                  {ok && <div className="hidden w-32 sm:block" dangerouslySetInnerHTML={{ __html: code128Svg(code!, "100%", "28px") }} />}
                  <div className="flex items-center gap-1">
                    <IconButton label="Fewer" onClick={() => setRows((p) => p.map((x) => (x === r ? { ...x, copies: Math.max(1, x.copies - 1) } : x)))}><Minus className="size-3.5" /></IconButton>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={r.copies}
                      aria-label="Number of labels"
                      onChange={(e) => setRows((p) => p.map((x) => (x === r ? { ...x, copies: Math.min(200, Math.max(1, Math.floor(num(e.target.value)) || 1)) } : x)))}
                      className="tabular h-8 w-14 rounded-md border border-line bg-card text-center text-sm focus:border-brand focus:outline-none"
                    />
                    <IconButton label="More" onClick={() => setRows((p) => p.map((x) => (x === r ? { ...x, copies: Math.min(200, x.copies + 1) } : x)))}><Plus className="size-3.5" /></IconButton>
                    <Button size="sm" variant="ghost" title="One label per item in stock" disabled={r.part.quantity_in_stock < 1} onClick={() => setRows((p) => p.map((x) => (x === r ? { ...x, copies: Math.min(200, Math.max(1, x.part.quantity_in_stock)) } : x)))}>= stock</Button>
                    <IconButton label="Remove" onClick={() => setRows((p) => p.filter((x) => x !== r))}><Trash2 className="size-3.5" /></IconButton>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
