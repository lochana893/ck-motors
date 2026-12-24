// Code 128 (set B) barcode as an SVG string. Set B covers printable ASCII (space to "~"),
// which is what part numbers use. USB / Bluetooth barcode scanners read it out of the box.

const PATTERNS = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
];
const START_B = 104;
const STOP = 106;

/** true if the text can be printed as a Code 128 B barcode. */
export function canEncode128(text: string): boolean {
  return text.length > 0 && text.length <= 40 && /^[\x20-\x7e]+$/.test(text);
}

/** Bar/space widths (in modules) for the text, including quiet zones. */
export function code128Widths(text: string): number[] {
  if (!canEncode128(text)) throw new Error("Barcodes can use only English letters, numbers and simple symbols (up to 40).");
  const codes = [START_B, ...[...text].map((c) => c.charCodeAt(0) - 32)];
  const check = codes.reduce((sum, c, i) => sum + c * (i === 0 ? 1 : i), 0) % 103;
  codes.push(check, STOP);
  const widths: number[] = [10]; // quiet zone (space)
  for (const c of codes) for (const ch of PATTERNS[c]!) widths.push(Number(ch));
  widths.push(10);
  return widths;
}

/** SVG barcode. Width/height are CSS sizes for the printed label. */
export function code128Svg(text: string, width: string, height: string): string {
  const widths = code128Widths(text);
  const total = widths.reduce((a, b) => a + b, 0);
  let x = 0;
  let rects = "";
  widths.forEach((w, i) => {
    // index 0 is the quiet zone (space); then bars and spaces alternate, starting with a bar
    if (i > 0 && i < widths.length - 1 && i % 2 === 1) rects += `<rect x="${x}" y="0" width="${w}" height="50"/>`;
    x += w;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} 50" preserveAspectRatio="none" style="width:${width};height:${height};display:block" shape-rendering="crispEdges">${rects}</svg>`;
}
