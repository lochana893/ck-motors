"use client";
/* eslint-disable @next/next/no-img-element */

import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, Check, Eye, EyeOff, ImagePlus, MousePointerClick, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { MAX_PROMO_BUTTONS, PROMO_BUTTON_HEX, PROMO_BUTTON_STYLES, parsePromoButtons, serializePromoButtons, type PromoButtonStyle } from "@/lib/promotion-buttons";

type Promotion = {
  id: string;
  title: string;
  description: string;
  image_url: string | null;
  start_date: string;
  end_date: string;
  is_active: boolean;
  cta_text: string;
  cta_url: string | null;
};
type Review = {
  id: string;
  service_record_id: string;
  customer_id: string;
  rating: number;
  review: string;
  status: "pending" | "approved" | "hidden";
  created_at: string;
};
type AuditEntry = {
  id: number;
  actor_id: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  created_at: string;
};

const blankPromotion = {
  title: "",
  description: "",
  image_url: "",
  start_date: "",
  end_date: "",
};

function formatAdDate(value: string) {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

const PROMO_IMAGE_BUCKET = "gallery-media";
const PROMO_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const PROMO_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

// Ready-made button actions for popup ads; "custom" lets staff type any link.
const BUTTON_ACTIONS = [
  { value: "/register", label: "Open booking page", text: "Book now" },
  { value: "tel:0772723940", label: "Call 077 272 3940", text: "Call now" },
  { value: "tel:0777258599", label: "Call 077 725 8599", text: "Call now" },
  { value: "https://wa.me/94772723940", label: "WhatsApp 077 272 3940", text: "WhatsApp us" },
  { value: "https://wa.me/94777258599", label: "WhatsApp 077 725 8599", text: "WhatsApp us" },
  { value: "/#services", label: "Go to Services section", text: "Our services" },
  { value: "/#gallery", label: "Go to Gallery section", text: "View gallery" },
  { value: "/#contact", label: "Go to Contact section", text: "Contact us" },
] as const;

type EditableButton = {
  action: string;
  text: string;
  url: string;
  style: PromoButtonStyle;
};

// Buttons a new ad starts with: booking, call, then WhatsApp.
const DEFAULT_BUTTON_LINKS = ["/register", "tel:0772723940", "https://wa.me/94772723940"];

function defaultButton(index: number): EditableButton {
  const link = DEFAULT_BUTTON_LINKS[Math.min(index, DEFAULT_BUTTON_LINKS.length - 1)];
  const preset = BUTTON_ACTIONS.find((action) => action.value === link) ?? BUTTON_ACTIONS[0];
  const styles: PromoButtonStyle[] = ["red", "green", "dark"];
  return { action: preset.value, text: preset.text, url: preset.value, style: styles[index] || "red" };
}

function localDateString(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function newPromotionForm() {
  const today = new Date();
  const inAWeek = new Date(today);
  inAWeek.setDate(today.getDate() + 7);
  return { ...blankPromotion, start_date: localDateString(today), end_date: localDateString(inAWeek) };
}

function buttonActionFor(url: string) {
  return BUTTON_ACTIONS.some((action) => action.value === url) ? url : "custom";
}

function validButtonLink(value: string) {
  if (!value) return true;
  if (value.startsWith("/") || value.startsWith("#")) return !value.startsWith("//");
  try {
    return ["http:", "https:", "tel:", "mailto:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function validOptionalUrl(value: string) {
  if (!value) return true;
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

export default function MarketingAndAuditSection({ isAdmin }: { isAdmin: boolean }) {
  const supabase = useMemo(() => createClient(), []);
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [customers, setCustomers] = useState<Record<string, string>>({});
  const [form, setForm] = useState(blankPromotion);
  const [buttons, setButtons] = useState<EditableButton[]>([defaultButton(0)]);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const [promotionResult, reviewResult, auditResult, profileResult] = await Promise.all([
      supabase.from("promotions").select("id, title, description, image_url, start_date, end_date, is_active, cta_text, cta_url").order("created_at", { ascending: false }).limit(200),
      supabase.from("service_reviews").select("id, service_record_id, customer_id, rating, review, status, created_at").order("created_at", { ascending: false }).limit(200),
      isAdmin ? supabase.from("audit_logs").select("id, actor_id, action, entity, entity_id, old_value, new_value, created_at").order("created_at", { ascending: false }).limit(100) : Promise.resolve({ data: [], error: null }),
      supabase.from("profiles").select("id, full_name").eq("role", "customer").limit(1000),
    ]);
    const loadError = promotionResult.error || reviewResult.error || auditResult.error || profileResult.error;
    if (loadError) setError(`Unable to load marketing and activity data: ${loadError.message}`);
    else {
      setPromotions((promotionResult.data || []) as Promotion[]);
      setReviews((reviewResult.data || []) as Review[]);
      setAudit((auditResult.data || []) as AuditEntry[]);
      setCustomers(Object.fromEntries((profileResult.data || []).map((profile) => [profile.id, profile.full_name])));
    }
    setLoading(false);
  }, [isAdmin, supabase]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function startEdit(item: Promotion) {
    setEditing(item.id);
    setForm({
      title: item.title,
      description: item.description,
      image_url: item.image_url || "",
      start_date: item.start_date,
      end_date: item.end_date,
    });
    setButtons(parsePromoButtons(item.cta_text, item.cta_url).map((button) => ({ ...button, action: buttonActionFor(button.url) })));
    setShowForm(true);
  }

  async function uploadPromotionImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    if (!PROMO_IMAGE_TYPES.includes(file.type)) {
      setError("Choose a JPG, PNG or WEBP image for the ad.");
      return;
    }
    if (file.size > PROMO_IMAGE_MAX_BYTES) {
      setError("Ad images must be 5 MB or smaller.");
      return;
    }
    const extension = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const path = `promotions/${Date.now()}-${crypto.randomUUID()}.${extension}`;
    setUploadingImage(true);
    const { error: uploadError } = await supabase.storage
      .from(PROMO_IMAGE_BUCKET)
      .upload(path, file, { contentType: file.type, upsert: false });
    setUploadingImage(false);
    if (uploadError) {
      setError(`Image could not be uploaded: ${uploadError.message}`);
      return;
    }
    const publicUrl = supabase.storage.from(PROMO_IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;
    setForm((current) => ({ ...current, image_url: publicUrl }));
  }

  function updateButton(index: number, changes: Partial<EditableButton>) {
    setButtons((current) => current.map((button, position) => (position === index ? { ...button, ...changes } : button)));
  }

  function chooseButtonAction(index: number, value: string) {
    const preset = BUTTON_ACTIONS.find((action) => action.value === value);
    setButtons((current) => current.map((button, position) => {
      if (position !== index) return button;
      if (!preset) return { ...button, action: "custom", url: buttonActionFor(button.url) === "custom" ? button.url : "" };
      const usingPresetText = !button.text.trim() || BUTTON_ACTIONS.some((action) => action.text === button.text);
      return { ...button, action: value, url: preset.value, text: usingPresetText ? preset.text : button.text };
    }));
  }

  function addButton() {
    setButtons((current) => (current.length >= MAX_PROMO_BUTTONS ? current : [...current, defaultButton(current.length)]));
  }

  function removeButton(index: number) {
    setButtons((current) => current.filter((_, position) => position !== index));
  }

  async function savePromotion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (!validOptionalUrl(form.image_url)) {
      setError("The ad image link must use http or https.");
      return;
    }
    for (const [index, button] of buttons.entries()) {
      if (!button.text.trim() || !button.url.trim()) {
        setError(`Button ${index + 1}: enter the button text and where it goes, or remove the button.`);
        return;
      }
      if (!validButtonLink(button.url.trim())) {
        setError(`Button ${index + 1}: the link must start with https://, tel:, mailto:, / or #.`);
        return;
      }
    }
    if (!form.start_date || !form.end_date || form.end_date < form.start_date) {
      setError("Enter a valid promotion date range.");
      return;
    }
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData.user) {
      setError(authError?.message || "Your session has expired. Please sign in again.");
      return;
    }
    setSaving(true);
    const payload = {
      title: form.title.trim(),
      description: form.description.trim(),
      image_url: form.image_url.trim() || null,
      start_date: form.start_date,
      end_date: form.end_date,
      ...serializePromoButtons(buttons.map(({ text, url, style }) => ({ text, url, style }))),
      created_by: authData.user.id,
    };
    const result = editing
      ? await supabase.from("promotions").update(payload).eq("id", editing)
      : await supabase.from("promotions").insert(payload);
    setSaving(false);
    if (result.error) {
      setError(`Promotion could not be saved: ${result.error.message}`);
      return;
    }
    setShowForm(false);
    setEditing(null);
    setForm(blankPromotion);
    setNotice(editing ? "Ad updated." : "Ad created. The newest active ad pops up on the homepage.");
    await load();
  }

  async function togglePromotion(item: Promotion) {
    const { error: updateError } = await supabase.from("promotions").update({ is_active: !item.is_active }).eq("id", item.id);
    if (updateError) setError(`Promotion could not be updated: ${updateError.message}`);
    else {
      setNotice(item.is_active ? "Promotion deactivated." : "Promotion activated.");
      await load();
    }
  }

  async function deletePromotion(item: Promotion) {
    if (!window.confirm(`Delete promotion "${item.title}"?`)) return;
    const { error: deleteError } = await supabase.from("promotions").delete().eq("id", item.id);
    if (deleteError) setError(`Promotion could not be deleted: ${deleteError.message}`);
    else {
      setNotice("Promotion deleted.");
      await load();
    }
  }

  async function setReviewStatus(review: Review, status: Review["status"]) {
    const { error: updateError } = await supabase.from("service_reviews").update({ status }).eq("id", review.id);
    if (updateError) setError(`Review could not be updated: ${updateError.message}`);
    else {
      setNotice(`Review ${status}.`);
      await load();
    }
  }

  async function deleteReview(review: Review) {
    if (!window.confirm("Permanently delete this customer review?")) return;
    const { error: deleteError } = await supabase.from("service_reviews").delete().eq("id", review.id);
    if (deleteError) setError(`Review could not be deleted: ${deleteError.message}`);
    else {
      setNotice("Review deleted.");
      await load();
    }
  }

  if (loading) return <div className="rounded-2xl border border-white/10 bg-[#111] p-8 text-sm text-gray-500">Loading promotions and reviews...</div>;

  return (
    <section className="space-y-6">
      <div><p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[#63b4ff]">Customer Engagement</p><h2 className="mt-1 text-2xl font-black">Promotions & Reviews</h2></div>
      {error && <p role="alert" className="rounded-lg border border-red-900/60 bg-red-950/20 px-4 py-3 text-xs text-red-300">{error}</p>}
      {notice && <p role="status" className="admin-alert admin-alert--success rounded-lg border px-4 py-3 text-xs font-semibold">{notice}</p>}
      <div className="rounded-2xl border border-white/10 bg-[#111] p-5 md:p-7">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-black">Popup Ads & Offers</h3><p className="mt-1 text-xs text-gray-500">The newest active ad pops up when someone opens the homepage (once per visit). Only active ads within their dates are shown.</p></div><button type="button" onClick={() => { setEditing(null); setForm(newPromotionForm()); setButtons([defaultButton(0)]); setShowForm((open) => !open); }} className="inline-flex items-center gap-2 rounded-lg bg-[#087fe8] px-4 py-3 text-xs font-bold"><Plus size={15} /> New Ad</button></div>
        {showForm && <form onSubmit={savePromotion} className="mb-5 grid gap-3 rounded-xl border border-white/10 bg-black/20 p-4 sm:grid-cols-2">
          <label className="text-xs font-bold text-gray-400">Title<input required maxLength={150} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} className="mt-2 w-full rounded-lg border border-white/10 bg-[#080808] px-3 py-2 text-sm text-white" /></label>
          <div className="text-xs font-bold text-gray-400">Ad image / poster
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <label className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-[#080808] px-3 py-2 text-xs font-bold text-white ${uploadingImage ? "pointer-events-none opacity-60" : "hover:bg-white/5"}`}>
                <ImagePlus size={14} /> {uploadingImage ? "Uploading..." : form.image_url ? "Change image" : "Upload image"}
                <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => void uploadPromotionImage(event)} disabled={uploadingImage} />
              </label>
              {form.image_url && <button type="button" onClick={() => setForm({ ...form, image_url: "" })} className="rounded-lg border border-red-900/50 px-3 py-2 text-[10px] font-bold text-red-300">Remove image</button>}
            </div>
            {form.image_url && <img src={form.image_url} alt="Ad preview" className="mt-3 max-h-48 rounded-lg border border-white/10 object-contain" />}
            <p className="mt-2 text-[10px] font-normal text-gray-500">JPG, PNG or WEBP, up to 5 MB. Portrait posters work well.</p>
          </div>
          <label className="text-xs font-bold text-gray-400 sm:col-span-2">Description (optional)<textarea rows={12} maxLength={2000} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} className="mt-2 w-full resize-y rounded-lg border border-white/10 bg-[#080808] px-4 py-3 text-sm font-normal leading-6 text-white" /></label>
          <label className="text-xs font-bold text-gray-400">Start date<input required type="date" value={form.start_date} onChange={(event) => setForm({ ...form, start_date: event.target.value })} className="mt-2 w-full rounded-lg border border-white/10 bg-[#080808] px-3 py-2 text-sm text-white" /></label>
          <label className="text-xs font-bold text-gray-400">End date<input required type="date" value={form.end_date} onChange={(event) => setForm({ ...form, end_date: event.target.value })} className="mt-2 w-full rounded-lg border border-white/10 bg-[#080808] px-3 py-2 text-sm text-white" /></label>
          <div className="sm:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-gray-400">Buttons <span className="font-normal text-gray-500">(up to {MAX_PROMO_BUTTONS}, shown next to Close)</span></p>
              {buttons.length < MAX_PROMO_BUTTONS && <button type="button" onClick={addButton} className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-3 py-1.5 text-[10px] font-bold text-white hover:bg-white/5"><Plus size={12} /> Add button</button>}
            </div>
            {buttons.length === 0 && <p className="mt-2 rounded-lg border border-dashed border-white/10 px-3 py-3 text-xs text-gray-500">No buttons. The ad will only have a Close button.</p>}
            <div className="mt-2 space-y-3">
              {buttons.map((button, index) => (
                <div key={index} className="rounded-lg border border-white/10 bg-black/30 p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">Button {index + 1}</span>
                    <div className="flex items-center gap-2">
                      <span className="rounded-md px-3 py-1 text-[11px] font-bold" style={{ backgroundColor: PROMO_BUTTON_HEX[button.style], color: "#ffffff" }}>{button.text.trim() || "Preview"}</span>
                      <button type="button" onClick={() => removeButton(index)} aria-label={`Remove button ${index + 1}`} className="rounded-lg border border-red-900/50 p-1.5 text-red-300"><Trash2 size={12} /></button>
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <label className="text-[11px] font-bold text-gray-400">Button text<input required maxLength={40} value={button.text} placeholder="e.g. Book now" onChange={(event) => updateButton(index, { text: event.target.value })} className="mt-1 w-full rounded-lg border border-white/10 bg-[#080808] px-3 py-2 text-sm text-white" /></label>
                    <label className="text-[11px] font-bold text-gray-400">Goes to<select value={button.action} onChange={(event) => chooseButtonAction(index, event.target.value)} className="mt-1 w-full rounded-lg border border-white/10 bg-[#080808] px-3 py-2 text-sm text-white">
                      {BUTTON_ACTIONS.map((action) => <option key={action.value} value={action.value}>{action.label}</option>)}
                      <option value="custom">Custom link...</option>
                    </select></label>
                    <label className="text-[11px] font-bold text-gray-400">Colour<select value={button.style} onChange={(event) => updateButton(index, { style: event.target.value as PromoButtonStyle })} className="mt-1 w-full rounded-lg border border-white/10 bg-[#080808] px-3 py-2 text-sm text-white">
                      {PROMO_BUTTON_STYLES.map((style) => <option key={style.value} value={style.value}>{style.label}</option>)}
                    </select></label>
                    {button.action === "custom" && <label className="text-[11px] font-bold text-gray-400 sm:col-span-3">Custom link<input required value={button.url} placeholder="https://... or tel:07... or /register" onChange={(event) => updateButton(index, { url: event.target.value })} className="mt-1 w-full rounded-lg border border-white/10 bg-[#080808] px-3 py-2 text-sm text-white" /></label>}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="flex gap-2 sm:col-span-2"><button disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-[#087fe8] px-4 py-2 text-xs font-bold disabled:opacity-50">{saving ? "Saving..." : <><Save size={14} /> Save Ad</>}</button><button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-white/10 px-4 py-2 text-xs font-bold">Cancel</button></div>
        </form>}
        {promotions.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No ads created yet.</p> : <div className="grid gap-4 xl:grid-cols-2">{promotions.map((item) => {
          const adButtons = parsePromoButtons(item.cta_text, item.cta_url);
          return (
            <article key={item.id} className="flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0d0d0d] shadow-sm sm:flex-row">
              {item.image_url && (
                <div className="flex shrink-0 items-center justify-center border-b border-white/10 bg-black/30 p-3 sm:w-48 sm:border-b-0 sm:border-r">
                  <img src={item.image_url} alt="" className="max-h-60 w-full rounded-lg object-contain" />
                </div>
              )}
              <div className="flex min-w-0 flex-1 flex-col p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <h4 className="line-clamp-2 text-base font-bold leading-snug text-white">{item.title}</h4>
                  <span className={`admin-status-badge shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-bold ${item.is_active ? "admin-status-active" : "admin-status-inactive"}`}>{item.is_active ? "Active" : "Inactive"}</span>
                </div>
                {item.description?.trim() && (
                  <p className="mt-2 line-clamp-6 whitespace-pre-line break-words text-xs leading-5 text-gray-400">{item.description.trim().replace(/\n\s*\n+/g, "\n")}</p>
                )}
                <div className="mt-auto pt-4">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-gray-500">
                    <span className="inline-flex items-center gap-1.5"><CalendarDays size={13} aria-hidden /> {formatAdDate(item.start_date)} – {formatAdDate(item.end_date)}</span>
                    <span className="inline-flex items-center gap-1.5"><MousePointerClick size={13} aria-hidden /> {adButtons.length ? adButtons.map((button) => button.text).join(", ") : "No buttons"}</span>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-white/10 pt-4">
                    <button type="button" onClick={() => startEdit(item)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3.5 py-2 text-xs font-bold"><Pencil size={13} aria-hidden /> Edit</button>
                    <button type="button" onClick={() => void togglePromotion(item)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3.5 py-2 text-xs font-bold">{item.is_active ? <><EyeOff size={13} aria-hidden /> Deactivate</> : <><Eye size={13} aria-hidden /> Activate</>}</button>
                    <button type="button" onClick={() => void deletePromotion(item)} aria-label={`Delete ad: ${item.title}`} className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-red-900/50 px-3.5 py-2 text-xs font-bold text-red-400"><Trash2 size={13} aria-hidden /> Delete</button>
                  </div>
                </div>
              </div>
            </article>
          );
        })}</div>}
      </div>
      <div className="rounded-2xl border border-white/10 bg-[#111] p-5 md:p-7">
        <h3 className="font-black">Customer Reviews</h3><p className="mt-1 text-xs text-gray-500">Only approved reviews are shown publicly.</p>
        {reviews.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No reviews submitted.</p> : <div className="mt-4 space-y-3">{reviews.map((review) => <article key={review.id} className="rounded-xl border border-white/10 bg-black/20 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold">{customers[review.customer_id] || "Customer"} · <span className="text-amber-300">{"★".repeat(review.rating)}{"☆".repeat(5 - review.rating)}</span></p><p className="mt-2 text-sm text-gray-300">{review.review}</p><p className="mt-2 text-[10px] text-gray-600">{new Date(review.created_at).toLocaleDateString()} · Service {review.service_record_id.slice(0, 8)}</p></div><span className={`admin-status-badge rounded-full border px-2 py-1 text-[9px] uppercase ${review.status === "pending" ? "admin-status-pending" : review.status === "approved" ? "admin-status-active" : "admin-status-inactive"}`}>{review.status}</span></div><div className="mt-3 flex gap-2">{review.status !== "approved" && <button type="button" onClick={() => void setReviewStatus(review, "approved")} className="inline-flex items-center gap-1 rounded-lg border border-emerald-900/50 px-3 py-2 text-[10px] font-bold text-emerald-300"><Check size={13} /> Approve</button>}{review.status !== "hidden" && <button type="button" onClick={() => void setReviewStatus(review, "hidden")} className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-3 py-2 text-[10px] font-bold text-gray-300"><EyeOff size={13} /> Hide</button>}{review.status === "hidden" && <button type="button" onClick={() => void setReviewStatus(review, "pending")} className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-3 py-2 text-[10px] font-bold text-gray-300"><Eye size={13} /> Restore pending</button>}<button type="button" onClick={() => void deleteReview(review)} className="rounded-lg border border-red-900/50 px-3 py-2 text-[10px] font-bold text-red-300"><Trash2 size={13} /></button></div></article>)}</div>}
      </div>
      {isAdmin && <div className="rounded-2xl border border-white/10 bg-[#111] p-5 md:p-7"><h3 className="font-black">Admin Audit Log</h3><p className="mt-1 text-xs text-gray-500">Recent database changes to bookings, job cards, service records, and inventory.</p>{audit.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No audit events recorded.</p> : <div className="mt-4 max-h-[32rem] overflow-auto">{audit.map((entry) => <details key={entry.id} className="border-b border-white/5 py-3"><summary className="cursor-pointer text-xs text-gray-300"><span className="font-bold text-[#8bc9ff]">{entry.action.toUpperCase()}</span> · {entry.entity} {entry.entity_id?.slice(0, 12) || ""} · {new Date(entry.created_at).toLocaleString()}</summary><pre className="mt-2 overflow-auto rounded bg-black/30 p-3 text-[10px] text-gray-400">{JSON.stringify({ actor: entry.actor_id, before: entry.old_value, after: entry.new_value }, null, 2)}</pre></details>)}</div>}</div>}
    </section>
  );
}
