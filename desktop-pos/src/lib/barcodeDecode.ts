// Reads a barcode from a camera frame. Uses the browser's built-in BarcodeDetector when it
// exists (fast, most Android phones) and otherwise the ZXing decoder, loaded only when needed.

type Decoder = (canvas: HTMLCanvasElement) => Promise<string | null>;

interface NativeDetector { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> }
declare global {
  interface Window { BarcodeDetector?: new (o?: { formats?: string[] }) => NativeDetector }
}

const FORMATS = ["code_128", "ean_13", "ean_8", "upc_a", "upc_e", "code_39", "qr_code"];

export async function createDecoder(): Promise<Decoder> {
  if (window.BarcodeDetector) {
    try {
      const det = new window.BarcodeDetector({ formats: FORMATS });
      return async (canvas) => (await det.detect(canvas))[0]?.rawValue ?? null;
    } catch {
      /* fall through to ZXing */
    }
  }
  const z = await import("@zxing/library");
  const reader = new z.MultiFormatReader();
  const hints = new Map();
  hints.set(z.DecodeHintType.POSSIBLE_FORMATS, [
    z.BarcodeFormat.CODE_128, z.BarcodeFormat.EAN_13, z.BarcodeFormat.EAN_8, z.BarcodeFormat.UPC_A, z.BarcodeFormat.UPC_E, z.BarcodeFormat.CODE_39, z.BarcodeFormat.QR_CODE,
  ]);
  hints.set(z.DecodeHintType.TRY_HARDER, true);
  reader.setHints(hints);
  return async (canvas) => {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const lum = new Uint8ClampedArray(width * height);
    for (let i = 0, j = 0; j < lum.length; i += 4, j++) lum[j] = (data[i]! * 77 + data[i + 1]! * 150 + data[i + 2]! * 29) >> 8;
    try {
      const bitmap = new z.BinaryBitmap(new z.HybridBinarizer(new z.RGBLuminanceSource(lum, width, height)));
      return reader.decodeWithState(bitmap).getText();
    } catch {
      return null; // nothing found in this frame
    } finally {
      reader.reset();
    }
  };
}
