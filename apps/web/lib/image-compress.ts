/** Longest side of a menu photo; the menu shows it at most ~450px wide (×2 for sharp screens, + zoom). */
const MAX_SIDE = 1600;
const QUALITY = 0.85;
/** What the browser accepts before shrinking (phone photos are big); the API takes up to 5 MB after. */
export const MAX_INPUT_BYTES = 20 * 1024 * 1024;

export class ImageCompressError extends Error {}

/**
 * Resizes a photo to at most 1600px (or `maxSide`, optionally cropped square) and re-encodes it as WebP (JPEG where
 * the browser can't encode WebP). Re-encoding also applies the camera's
 * orientation and drops EXIF metadata (phone photos may carry the GPS
 * location). The API is still the one that validates the file.
 */
export async function compressImage(
  file: File,
  options: {
    /** Longest side (default: menu photos' 1600px). */
    maxSide?: number;
    /** Center crop to a square first (profile photos). */
    square?: boolean;
    /** JPEG only (WhatsApp sends WebP as a sticker, not a photo). */
    jpeg?: boolean;
  } = {}
): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new ImageCompressError("Escolha um arquivo de imagem (JPG, PNG ou WebP).");
  if (file.size > MAX_INPUT_BYTES) throw new ImageCompressError("Imagem muito grande: até 20 MB.");

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new ImageCompressError("Não foi possível ler esta imagem. Tente uma foto em JPG ou PNG.");
  }

  const crop = options.square ? Math.min(bitmap.width, bitmap.height) : null;
  const sourceWidth = crop ?? bitmap.width;
  const sourceHeight = crop ?? bitmap.height;
  const scale = Math.min(1, (options.maxSide ?? MAX_SIDE) / Math.max(sourceWidth, sourceHeight));
  const width = Math.round(sourceWidth * scale);
  const height = Math.round(sourceHeight * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new ImageCompressError("Seu navegador não conseguiu processar a imagem.");
  context.imageSmoothingQuality = "high";
  context.drawImage(
    bitmap,
    (bitmap.width - sourceWidth) / 2,
    (bitmap.height - sourceHeight) / 2,
    sourceWidth,
    sourceHeight,
    0,
    0,
    width,
    height
  );
  bitmap.close();

  const encode = (type: string) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, QUALITY));
  // Browsers that can't encode WebP silently return PNG: fall back to JPEG then.
  const webp = options.jpeg ? null : await encode("image/webp");
  let blob = webp?.type === "image/webp" ? webp : null;
  if (!blob) {
    // JPEG has no transparency: a transparent logo would come out on black.
    // White goes behind what was drawn, as on a page.
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    blob = await encode("image/jpeg");
  }
  if (!blob) throw new ImageCompressError("Seu navegador não conseguiu processar a imagem.");
  return blob;
}
