/**
 * Katalog 10 filter terpadu + pengatur slider real-time (kecerahan, kontras,
 * saturasi, kehangatan, grain) dan pembuat preset filter kustom.
 */
export const DEFAULT_ADJUST = Object.freeze({
  brightness: 100, // 50 - 150
  contrast: 100,   // 50 - 160
  saturate: 100,   // 0 - 180
  warmth: 0,       // -40 - +40
  grain: 0,        // 0 - 50
});

export const FILTERS_V2 = Object.freeze([
  { id: 'normal', nama: 'Normal', css: 'none', tint: null, vignette: 0, grain: 0 },
  { id: 'bw', nama: 'Hitam Putih', css: 'grayscale(1) contrast(1.08)', tint: null, vignette: 0.1, grain: 0.08 },
  { id: 'sepia', nama: 'Sepia', css: 'sepia(0.8) saturate(1.08) contrast(1.04)', tint: null, vignette: 0.12, grain: 0 },
  { id: 'vintage', nama: 'Vintage', css: 'sepia(0.32) saturate(0.82) contrast(1.12) brightness(0.96)', tint: null, vignette: 0.28, grain: 0.14 },
  { id: 'cerah', nama: 'Cerah', css: 'brightness(1.1) saturate(1.14) contrast(1.02)', tint: null, vignette: 0, grain: 0 },
  { id: 'pastel', nama: 'Pastel', css: 'saturate(0.76) brightness(1.08) contrast(0.92)', tint: 'rgba(255, 214, 234, 0.14)', vignette: 0, grain: 0 },
  { id: 'hangat', nama: 'Hangat', css: 'sepia(0.18) saturate(1.18) brightness(1.03)', tint: 'rgba(255, 168, 92, 0.10)', vignette: 0, grain: 0 },
  { id: 'dingin', nama: 'Dingin', css: 'saturate(0.94) contrast(1.05) brightness(1.02)', tint: 'rgba(110, 178, 255, 0.14)', vignette: 0, grain: 0 },
  { id: 'film', nama: 'Film 400', css: 'saturate(0.86) contrast(1.16) brightness(0.98)', tint: 'rgba(255, 190, 120, 0.06)', vignette: 0.34, grain: 0.22 },
  { id: 'fade', nama: 'Fade', css: 'saturate(0.72) contrast(0.88) brightness(1.06)', tint: 'rgba(255, 255, 255, 0.12)', vignette: 0, grain: 0.06 },
]);

export function filterV2ById(id, customPresets = []) {
  return [...FILTERS_V2, ...customPresets].find((f) => f.id === id) ?? FILTERS_V2[0];
}

export function buildFilterCss(filter, adjust = DEFAULT_ADJUST, intensity = 1) {
  const base = filter?.css && filter.css !== 'none' ? filter.css : '';
  const b = (adjust.brightness ?? 100) / 100;
  const c = (adjust.contrast ?? 100) / 100;
  const s = (adjust.saturate ?? 100) / 100;
  const w = adjust.warmth ?? 0;

  const parts = [];
  if (base && intensity > 0.01) parts.push(base);
  if (Math.abs(b - 1) > 0.01) parts.push(`brightness(${b.toFixed(2)})`);
  if (Math.abs(c - 1) > 0.01) parts.push(`contrast(${c.toFixed(2)})`);
  if (Math.abs(s - 1) > 0.01) parts.push(`saturate(${s.toFixed(2)})`);
  if (w > 1) parts.push(`sepia(${(w / 100).toFixed(2)})`);
  if (w < -1) parts.push(`hue-rotate(${Math.round(w * 0.45)}deg)`);

  return parts.length ? parts.join(' ') : 'none';
}

export function drawGrain(ctx, x, y, w, h, amount) {
  if (amount <= 0) return;
  const alpha = Math.min(0.28, amount * 0.35);
  const step = Math.max(2, Math.round(Math.min(w, h) / 260));
  ctx.save();
  for (let py = y; py < y + h; py += step * 2) {
    for (let px = x; px < x + w; px += step * 2) {
      const n = (Math.sin(px * 12.9898 + py * 78.233) * 43758.5453) % 1;
      const v = n < 0 ? 1 + n : n;
      if (v > 0.62) {
        ctx.fillStyle = `rgba(255,255,255,${(alpha * 0.55).toFixed(3)})`;
        ctx.fillRect(px, py, step, step);
      } else if (v < 0.32) {
        ctx.fillStyle = `rgba(0,0,0,${(alpha * 0.6).toFixed(3)})`;
        ctx.fillRect(px, py, step, step);
      }
    }
  }
  ctx.restore();
}
