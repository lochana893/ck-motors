/** "Website & POS by Sehas Solutions · 071 280 0108"; shown on the sign-in screen and in About. */
export function DevCredit({ className = "" }: { className?: string }) {
  return (
    <span className={"text-xs text-muted " + className}>
      Website &amp; POS by <b className="text-[#0b2b5a] dark:text-[#8fb8ff]">Sehas</b> <b className="text-[#0a8a8f] dark:text-[#3fd0d4]">Solutions</b>
      <span className="mx-1.5 opacity-60">·</span>
      <b className="tracking-wide text-ink">071 280 0108</b>
    </span>
  );
}
