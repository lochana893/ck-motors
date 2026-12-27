"use client";
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useRef, useState } from "react";
import { Megaphone, X } from "lucide-react";
import { PROMO_BUTTON_CLASSES, isExternalLink, parsePromoButtons } from "@/lib/promotion-buttons";

/**
 * Homepage popup ad. Shows the newest active promotion created in
 * Admin > Ads & Reviews, once per browser session for each ad.
 */

export type PopupPromotion = {
  id: string;
  title: string;
  description: string;
  image_url: string | null;
  cta_text: string;
  cta_url: string | null;
  created_at?: string | null;
};

export default function PromoPopup({ promotions }: { promotions: PopupPromotion[] }) {
  const [ad, setAd] = useState<PopupPromotion | null>(null);
  const [shown, setShown] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (promotions.length === 0) return;
    const newest = [...promotions].sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""))[0];
    const key = `ck-popup-ad-${newest.id}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, "1");
    } catch {
      // Storage can be unavailable (private mode); the ad then shows once per page load.
    }
    const timer = window.setTimeout(() => setAd(newest), 1200);
    return () => window.clearTimeout(timer);
  }, [promotions]);

  const close = useCallback(() => {
    setShown(false);
    window.setTimeout(() => setAd(null), 200);
  }, []);

  useEffect(() => {
    if (!ad) return;
    const frame = window.requestAnimationFrame(() => {
      setShown(true);
      dialogRef.current?.focus();
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [ad, close]);

  if (!ad) return null;

  const buttons = parsePromoButtons(ad.cta_text, ad.cta_url);

  return (
    <div
      className={`fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm transition-opacity duration-200 motion-reduce:transition-none sm:p-6 ${shown ? "opacity-100" : "opacity-0"}`}
      onClick={close}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="popup-ad-title"
        onClick={(event) => event.stopPropagation()}
        className={`flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white text-slate-900 shadow-2xl outline-none transition duration-300 motion-reduce:transition-none ${shown ? "translate-y-0 scale-100" : "translate-y-4 scale-95"}`}
      >
        <div className="flex items-center justify-between bg-red-600 px-4 py-3 text-white">
          <span className="inline-flex items-center gap-2 text-sm font-bold">
            <Megaphone size={16} /> CK Motors
          </span>
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="rounded-full p-1.5 text-white/90 transition hover:bg-white/15 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
          >
            <X size={18} />
          </button>
        </div>

        <div className="overflow-y-auto px-4 pb-4 pt-3 sm:px-5">
          <h2 id="popup-ad-title" className="border-b border-slate-200 pb-3 text-lg font-bold text-slate-800">
            {ad.title}
          </h2>
          {ad.image_url && (
            <img
              src={ad.image_url}
              alt={ad.title}
              className="mx-auto mt-3 max-h-[62vh] w-auto max-w-full rounded-lg border border-slate-200 object-contain"
            />
          )}
          {ad.description?.trim() && (
            <p className="mt-3 whitespace-pre-line text-sm leading-6 text-slate-600">{ad.description}</p>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-slate-200 px-4 py-3 sm:flex-row sm:flex-wrap sm:justify-end sm:px-5">
          <button
            type="button"
            onClick={close}
            className="order-last rounded-lg border border-slate-300 px-5 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-100 sm:order-first"
          >
            Close
          </button>
          {buttons.map((button, index) => {
            const external = isExternalLink(button.url);
            return (
              <a
                key={`${button.url}-${index}`}
                href={button.url}
                onClick={() => { if (!external) close(); }}
                target={external ? "_blank" : undefined}
                rel={external ? "noopener noreferrer" : undefined}
                className={`inline-flex items-center justify-center rounded-lg px-5 py-2.5 text-sm font-bold shadow-sm transition ${PROMO_BUTTON_CLASSES[button.style]}`}
              >
                {button.text}
              </a>
            );
          })}
        </div>
      </div>
    </div>
  );
}
