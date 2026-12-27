// "Website & POS by Sehas Solutions · 071 280 0108" — text only, links to WhatsApp.
// compact is kept for existing callers.
export default function SehasCredit({ dark = false }: { dark?: boolean; compact?: boolean }) {
  return (
    <a
      href="https://wa.me/94712800108"
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Website and POS by Sehas Solutions. Contact on WhatsApp 071 280 0108"
      className={`inline-block text-[13px] transition hover:underline ${dark ? "text-slate-400 hover:text-white" : "text-slate-500 hover:text-slate-900"}`}
    >
      Website &amp; POS by{" "}
      <b className={dark ? "text-[#8fb8ff]" : "text-[#0b2b5a]"}>Sehas</b>{" "}
      <b className={dark ? "text-[#3fd0d4]" : "text-[#0a8a8f]"}>Solutions</b>
      <span className="mx-1.5 opacity-60">·</span>
      <b className={`tracking-wide ${dark ? "text-slate-200" : "text-[#0b2b5a]"}`}>071 280 0108</b>
    </a>
  );
}
