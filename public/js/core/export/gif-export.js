/**
 * Ekspor GIF dan Boomerang BERBINGKAI (border, filter, dan hiasan ikut tampil).
 * Memperbaiki temuan P1 #7 (GIF sebelumnya 280×280 polos tanpa border).
 */
import { GIFEncoder, quantize, applyPalette } from '../../vendor/gifenc.esm.js';
import { renderDesignCanvas } from '../../features/renderer/renderer.js';

export async function makeFramedGif({
  border,
  shots,
  filter,
  adjust,
  filterIntensity = 1,
  vars = {},
  overlays = [],
  logoDataUrl = '',
  boomerang = false,
  targetWidth = 420,
}) {
  const validShots = shots.filter(Boolean);
  if (!validShots.length) throw new Error('Belum ada foto untuk dibuat GIF.');

  const sequence = boomerang && validShots.length > 2
    ? [...validShots, ...validShots.slice(1, -1).reverse()]
    : validShots;

  const scale = targetWidth / border.canvas.w;
  const w = Math.max(240, Math.round(border.canvas.w * scale));
  const h = Math.max(240, Math.round(border.canvas.h * scale));

  const gif = GIFEncoder();
  const delay = boomerang ? 180 : 520;

  for (let i = 0; i < sequence.length; i += 1) {
    // Repeat active shot across every slot so the whole framed strip animates harmoniously
    const activeShot = sequence[i];
    const frameCanvas = await renderDesignCanvas({
      border,
      shots: border.slots.map(() => activeShot),
      filter,
      adjust,
      filterIntensity,
      vars,
      overlays,
      logoDataUrl,
      targetW: w,
      targetH: h,
    });
    const ctx = frameCanvas.getContext('2d', { willReadFrequently: true });
    const { data } = ctx.getImageData(0, 0, w, h);
    const palette = quantize(data, 128);
    const indexed = applyPalette(data, palette);
    gif.writeFrame(indexed, w, h, { palette, delay, repeat: i === 0 ? 0 : undefined });
  }

  gif.finish();
  return new Blob([gif.bytes()], { type: 'image/gif' });
}
