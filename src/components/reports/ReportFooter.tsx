import sehasLogo from "@/assets/sehas-logo.png";

// Every printed report / Save-as-PDF output ends with this footer.
// CK Motors branding stays visually dominant; the Sehas developer credit is
// small (about 9-10pt) and placed last.

export default function ReportFooter() {
  return (
    <div className="report-footer mt-8 border-t border-gray-300 pt-4 text-center text-gray-500">
      <p className="text-xs font-bold text-gray-700">CK Motors | ckmotors.lk</p>
      <p className="mt-1 text-[10px]">Computer Generated Report</p>

      <div className="mt-4 flex items-center justify-center gap-2.5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={sehasLogo.src} alt="Sehas Solutions" className="report-sehas-logo h-auto w-10 object-contain" />
        <span className="text-left leading-tight">
          <span className="block text-[11px] text-gray-600">Website &amp; POS by <b className="text-[#0b2b5a]">Sehas</b> <b className="text-[#0a8a8f]">Solutions</b></span>
          <span className="block text-[12px] font-bold tracking-wide text-[#0b2b5a]">☎ 071 280 0108</span>
        </span>
      </div>
    </div>
  );
}
