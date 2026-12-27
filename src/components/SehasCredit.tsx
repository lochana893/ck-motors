import Image from "next/image";
import sehasLogo from "@/assets/sehas-logo.png";

export default function SehasCredit({ dark = false, compact = false }: { dark?: boolean; compact?: boolean }) {
  return (
    <a
      href="https://wa.me/94712800108"
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Website and POS by Sehas Solutions. Contact on WhatsApp 071 280 0108"
      className={`group inline-flex items-center gap-3 rounded-2xl border px-3 py-2 text-left transition hover:-translate-y-0.5 hover:shadow-md ${
        dark
          ? "border-white/10 bg-white/5 text-slate-300 hover:border-[#14a3a8]/50 hover:text-white"
          : "border-slate-200 bg-white text-slate-600 hover:border-[#0a8a8f]/40 hover:text-slate-900"
      }`}
    >
      <span className={`relative shrink-0 rounded-xl bg-white p-1 shadow-sm ${compact ? "h-11 w-11" : "h-12 w-12 sm:h-14 sm:w-14"}`}>
        <Image
          src={sehasLogo}
          alt="Sehas Solutions"
          fill
          className="object-contain"
          sizes={compact ? "44px" : "(max-width: 640px) 48px, 56px"}
        />
      </span>
      <span className="leading-tight">
        <span className="block text-[13px]">
          Website &amp; POS by{" "}
          <b className={dark ? "text-[#8fb8ff]" : "text-[#0b2b5a]"}>Sehas</b>{" "}
          <b className={dark ? "text-[#3fd0d4]" : "text-[#0a8a8f]"}>Solutions</b>
        </span>
        <span className={`mt-0.5 block text-[15px] font-bold tracking-wide ${dark ? "text-white" : "text-[#0b2b5a]"}`}>
          ☎ 071 280 0108
        </span>
      </span>
    </a>
  );
}
