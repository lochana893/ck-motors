// Turns a photo or scan of the business seal into a small image for printed invoices.
// The picture is redrawn on a canvas (so only plain pixels are kept, never the original file),
// scaled down, and optionally the white paper around the seal is made transparent.

const MAX_SIDE = 360;
const MAX_BYTES = 200_000;

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("This file could not be opened as a picture. Use a PNG or JPG image.")); };
    img.src = url;
  });
}

export async function prepareSealImage(file: File, removeWhite: boolean): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Choose a PNG or JPG picture of the seal.");
  if (file.size > 15_000_000) throw new Error("The picture is too large (over 15 MB).");
  const img = await loadImage(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("The picture could not be processed on this device.");
  ctx.drawImage(img, 0, 0, w, h);
  if (removeWhite) {
    const data = ctx.getImageData(0, 0, w, h);
    const px = data.data;
    for (let i = 0; i < px.length; i += 4) {
      const min = Math.min(px[i]!, px[i + 1]!, px[i + 2]!);
      // Near-white paper becomes transparent; light edges fade smoothly.
      if (min >= 225) px[i + 3] = 0;
      else if (min >= 190) px[i + 3] = Math.round((px[i + 3]! * (225 - min)) / 35);
    }
    ctx.putImageData(data, 0, 0);
  }
  let out = canvas.toDataURL("image/png");
  if (out.length > MAX_BYTES) out = canvas.toDataURL("image/webp", 0.9);
  if (!out.startsWith("data:image/webp") && !out.startsWith("data:image/png")) out = canvas.toDataURL("image/png");
  if (out.length > MAX_BYTES) throw new Error("The seal picture is still too large after shrinking. Crop it closer to the seal and try again.");
  return out;
}
