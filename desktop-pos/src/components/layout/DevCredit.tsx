/** "Website & POS by Sehas Solutions · 071 280 0108"; shown on the sign-in screen and in About. */
export function DevCredit({ className = "" }: { className?: string }) {
  return (
    <span className={"text-xs text-muted " + className}>
      Website &amp; POS by <b className="font-semibold">Sehas Solutions</b>
      <span className="mx-1.5">·</span>
      <b className="font-semibold tracking-wide">071 280 0108</b>
    </span>
  );
}
