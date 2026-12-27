// "Website & POS by Sehas Solutions · 071 280 0108" — plain text, one colour, links to WhatsApp.
// compact is kept for existing callers.
export default function SehasCredit({ dark = false }: { dark?: boolean; compact?: boolean }) {
  return (
    <a
      href="https://wa.me/94712800108"
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Website and POS by Sehas Solutions. Contact on WhatsApp 071 280 0108"
      className={`inline-block text-[13px] hover:underline ${dark ? "text-slate-400" : "text-slate-500"}`}
    >
      Website &amp; POS by <b className="font-semibold">Sehas Solutions</b>
      <span className="mx-1.5">·</span>
      <b className="font-semibold tracking-wide">071 280 0108</b>
    </a>
  );
}
