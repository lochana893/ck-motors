// Every printed report / Save-as-PDF output ends with this footer.
// CK Motors branding stays visually dominant; the Sehas developer credit is
// small (about 9-10pt) and placed last.

export default function ReportFooter() {
  return (
    <div className="report-footer mt-8 border-t border-gray-300 pt-4 text-center text-gray-500">
      <p className="text-xs font-bold text-gray-700">CK Motors | ckmotors.lk</p>
      <p className="mt-1 text-[10px]">Computer Generated Report</p>

      <p className="mt-3 text-[11px] text-gray-600">
        Website &amp; POS by <b className="font-semibold">Sehas Solutions</b>
        <span className="mx-1.5">·</span>
        <b className="font-semibold tracking-wide">071 280 0108</b>
      </p>
    </div>
  );
}
