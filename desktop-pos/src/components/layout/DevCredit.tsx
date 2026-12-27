import { SEHAS_MARK } from "@/print/sehasMark";

/** "Website & POS by Sehas Solutions" with the logo; shown on the sign-in screen and in About. */
export function DevCredit({ className = "" }: { className?: string }) {
  return (
    <div className={"inline-flex items-center gap-2.5 rounded-xl border border-line bg-card px-3 py-2 shadow-sm " + className}>
      <img src={SEHAS_MARK} alt="Sehas Solutions" className="size-9 shrink-0 rounded-md bg-white p-0.5" />
      <div className="text-left leading-tight">
        <div className="text-xs text-muted">Website &amp; POS by <b className="text-[#0b2b5a] dark:text-[#7fb0ff]">Sehas</b> <b className="text-[#0a8a8f]">Solutions</b></div>
        <div className="text-[13px] font-bold tracking-wide text-ink">☎ 071 280 0108</div>
      </div>
    </div>
  );
}
