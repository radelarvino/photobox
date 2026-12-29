/**
 * Skema Border JSON v1, validator, sanitasi SVG, cek kontras WCAG,
 * dan audit kualitas margin 3 mm untuk Border Studio.
 */
import { SAFE_MARGIN_PX } from '../papers/papers.js';

export const BORDER_SCHEMA_VERSION = 1;
export const MAX_ASSET_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_FONTS = Object.freeze([
  'Bodoni Moda',
  'DM Sans',
  'Baloo 2',
  'Nunito',
  'Georgia',
  'Playfair Display',
  'Courier New',
  'Trebuchet MS',
  'Times New Roman',
  'Verdana',
  'Palatino',
  'system-ui',
]);

export const SLOT_SHAPES = Object.freeze(['rect', 'rounded', 'pill', 'circle', 'arch', 'heart']);
export const BORDER_STROKE_STYLES = Object.freeze(['none', 'solid', 'double', 'dashed', 'stitched', 'perforated', 'wave']);
export const BG_TYPES = Object.freeze(['solid', 'gradient', 'pattern', 'texture', 'image']);

export const CATEGORIES = Object.freeze([
  'Semua',
  'Minimal',
  'Romantis',
  'Pernikahan',
  'Nusantara',
  'Retro',
  'Kampus & Acara',
  'Playful',
  'Kustom',
]);

export function parseHex(value) {
  const clean = String(value ?? '').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

export function hexLuminance(color) {
  const rgb = parseHex(color) ?? [245, 245, 242];
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a, b) {
  const la = hexLuminance(a);
  const lb = hexLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

export function readableInk(bg, preferred) {
  const resolved = parseHex(preferred) ? preferred : '#161614';
  if (contrastRatio(bg, resolved) >= 4.5) return resolved;
  return hexLuminance(bg) > 0.45 ? '#161614' : '#FAF9F5';
}

export function resolveToken(value, tokens = {}) {
  if (typeof value !== 'string') return '#161614';
  if (value.startsWith('$')) {
    const key = value.slice(1);
    return tokens[key] ?? '#161614';
  }
  return value;
}

export function expandTemplate(template, vars = {}) {
  return String(template ?? '').replace(/\{(acara|tanggal|jam|nomor|quote)\}/gi, (_, key) => {
    const k = key.toLowerCase();
    return String(vars[k] ?? '');
  });
}

/**
 * Bersihkan SVG impor dari script, event inline, foreignObject, dan tautan eksternal.
 * Berjalan murni dengan regex terstruktur agar aman juga di lingkungan test Node.js.
 */
export function sanitizeSvg(rawSvg) {
  if (typeof rawSvg !== 'string') throw new Error('Data SVG tidak valid.');
  if (rawSvg.length > MAX_ASSET_BYTES) {
    throw new Error('Ukuran SVG melebihi batas 5 MB.');
  }
  if (/<!ENTITY\b/i.test(rawSvg)) {
    throw new Error('Deklarasi entitas XML tidak diizinkan.');
  }
  let svg = rawSvg
    .replace(/^\uFEFF/, '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/?>/gi, '')
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object\b[\s\S]*?<\/object>/gi, '')
    .replace(/<embed\b[^>]*\/?>/gi, '')
    .replace(/<link\b[^>]*\/?>/gi, '')
    .replace(/<meta\b[^>]*\/?>/gi, '')
    .replace(/<animate\b[\s\S]*?(?:<\/animate>|\/?>)/gi, '')
    .replace(/<set\b[^>]*\/?>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+(?:xlink:)?href\s*=\s*(?:"(?!#)[^"]*"|'(?!#)[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+src\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:javascript|vbscript|data)\s*:/gi, '')
    .replace(/url\(\s*['"]?(?!#)[^'")]+['"]?\s*\)/gi, 'none')
    .trim();

  if (!/^<svg[\s>]/i.test(svg)) {
    throw new Error('Berkas bukan elemen <svg> yang valid.');
  }
  return svg;
}

export function isValidHex(value) {
  return typeof value === 'string' && /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(value.trim());
}

function hasDangerousKey(obj) {
  if (!obj || typeof obj !== 'object') return false;
  for (const key of Object.keys(obj)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return true;
    const val = obj[key];
    if (val && typeof val === 'object' && hasDangerousKey(val)) return true;
  }
  return false;
}

/** Validasi dan normalisasi definisi border JSON skema v1. */
export function validateBorder(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, errors: ['Definisi border harus berupa objek JSON.'], border: null };
  }
  if (hasDangerousKey(input)) {
    return { valid: false, errors: ['Berkas border mengandung kunci yang tidak diizinkan.'], border: null };
  }

  const schema = Number(input.schema ?? 1);
  if (schema !== BORDER_SCHEMA_VERSION) {
    errors.push(`Versi skema tidak didukung: ${schema}.`);
  }

  const canvasW = Math.round(Number(input.canvas?.w ?? 0));
  const canvasH = Math.round(Number(input.canvas?.h ?? 0));
  if (!Number.isFinite(canvasW) || !Number.isFinite(canvasH) || canvasW < 200 || canvasH < 200 || canvasW > 5000 || canvasH > 5000) {
    errors.push('Ukuran kanvas harus antara 200 dan 5000 px.');
  }

  const id = String(input.id ?? '').trim().slice(0, 64) || `custom-${Date.now().toString(36)}`;
  const name = String(input.name ?? '').trim().slice(0, 48);
  if (!name) errors.push('Nama border wajib diisi.');

  const tokens = {
    paper: isValidHex(input.tokens?.paper) ? input.tokens.paper : '#F8F7F4',
    ink: isValidHex(input.tokens?.ink) ? input.tokens.ink : '#161614',
    accent: isValidHex(input.tokens?.accent) ? input.tokens.accent : '#B83B28',
  };

  const rawSlots = Array.isArray(input.slots) ? input.slots : [];
  if (rawSlots.length < 1 || rawSlots.length > 6) {
    errors.push('Jumlah slot foto harus antara 1 sampai 6.');
  }
  const slots = rawSlots.slice(0, 6).map((s) => ({
    x: Number(s?.x) || 0,
    y: Number(s?.y) || 0,
    w: Math.max(24, Number(s?.w) || 200),
    h: Math.max(24, Number(s?.h) || 200),
    rotation: Number.isFinite(Number(s?.rotation)) ? Number(s.rotation) : 0,
    radius: Math.max(0, Number(s?.radius) || 0),
    shape: SLOT_SHAPES.includes(s?.shape) ? s.shape : 'rect',
    shadow: Boolean(s?.shadow),
  }));

  const bgType = BG_TYPES.includes(input.background?.type) ? input.background.type : 'solid';
  const background = {
    type: bgType,
    color: String(input.background?.color ?? '$paper'),
    color2: String(input.background?.color2 ?? '$accent'),
    asset: String(input.background?.asset ?? '').slice(0, 48),
    imageData: typeof input.background?.imageData === 'string' && input.background.imageData.startsWith('data:image/')
      ? input.background.imageData
      : '',
  };

  const strokeStyle = BORDER_STROKE_STYLES.includes(input.stroke?.style) ? input.stroke.style : 'none';
  const stroke = {
    style: strokeStyle,
    width: Math.max(0, Math.min(24, Number(input.stroke?.width) || 0)),
    color: String(input.stroke?.color ?? '$accent'),
    inset: Math.max(0, Math.min(120, Number(input.stroke?.inset ?? 18))),
  };

  const rawLayers = Array.isArray(input.layers) ? input.layers : [];
  const layers = [];
  for (let i = 0; i < Math.min(rawLayers.length, 40); i += 1) {
    const l = rawLayers[i];
    if (!l || typeof l !== 'object') continue;
    const base = {
      id: String(l.id ?? `layer-${i + 1}`).slice(0, 40),
      type: String(l.type ?? 'text'),
      x: Number.isFinite(Number(l.x)) ? Number(l.x) : 0,
      y: Number.isFinite(Number(l.y)) ? Number(l.y) : 0,
      w: Number.isFinite(Number(l.w)) ? Number(l.w) : 0,
      h: Number.isFinite(Number(l.h)) ? Number(l.h) : 0,
      rotation: Number.isFinite(Number(l.rotation)) ? Number(l.rotation) : 0,
      opacity: Number.isFinite(Number(l.opacity)) ? Math.min(1, Math.max(0.05, Number(l.opacity))) : 1,
      locked: Boolean(l.locked),
      hidden: Boolean(l.hidden),
      color: String(l.color ?? '$ink'),
      repeatCorners: Boolean(l.repeatCorners),
    };

    if (base.type === 'text') {
      layers.push({
        ...base,
        value: String(l.value ?? '').slice(0, 80),
        size: Math.max(8, Math.min(220, Number(l.size) || 28)),
        font: ALLOWED_FONTS.includes(l.font) ? l.font : 'DM Sans',
        weight: [400, 500, 600, 700, 800].includes(Number(l.weight)) ? Number(l.weight) : 400,
        italic: Boolean(l.italic),
        align: ['left', 'center', 'right'].includes(l.align) ? l.align : 'center',
        spacing: Number.isFinite(Number(l.spacing)) ? Number(l.spacing) : 0,
        curve: Number.isFinite(Number(l.curve)) ? Math.max(-180, Math.min(180, Number(l.curve))) : 0,
      });
    } else if (base.type === 'sticker' || base.type === 'ornament') {
      layers.push({
        ...base,
        asset: String(l.asset ?? 'star').slice(0, 40),
        size: Math.max(12, Math.min(600, Number(l.size) || 48)),
      });
    } else if (base.type === 'shape' || base.type === 'rule') {
      layers.push({
        ...base,
        shape: ['line', 'rect', 'circle', 'arch', 'seal'].includes(l.shape) ? l.shape : 'line',
        strokeWidth: Math.max(0.5, Math.min(40, Number(l.strokeWidth) || 2)),
        fill: Boolean(l.fill),
        label: String(l.label ?? '').slice(0, 8),
      });
    } else if (base.type === 'image') {
      const dataUrl = typeof l.imageData === 'string' ? l.imageData : '';
      if (dataUrl.startsWith('data:image/svg+xml')) {
        // Sanitasi ulang payload SVG
        try {
          const comma = dataUrl.indexOf(',');
          const header = dataUrl.slice(0, comma);
          const payload = dataUrl.slice(comma + 1);
          const decoded = header.includes(';base64')
            ? atob(payload)
            : decodeURIComponent(payload);
          const clean = sanitizeSvg(decoded);
          layers.push({
            ...base,
            imageData: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(clean)}`,
          });
        } catch (err) {
          errors.push(`Layer gambar SVG tidak aman: ${err.message}`);
        }
      } else if (/^data:image\/(?:png|jpeg|webp);base64,/i.test(dataUrl)) {
        if (dataUrl.length > MAX_ASSET_BYTES * 1.4) {
          errors.push('Aset gambar pada layer melebihi 5 MB.');
        } else {
          layers.push({ ...base, imageData: dataUrl });
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    border: errors.length === 0 ? {
      schema: BORDER_SCHEMA_VERSION,
      id,
      name,
      category: String(input.category ?? 'Kustom').slice(0, 24),
      description: String(input.description ?? '').slice(0, 120),
      paper: String(input.paper ?? '4r'),
      canvas: { w: canvasW, h: canvasH },
      tokens,
      background,
      stroke,
      slots,
      layers,
      isBuiltin: Boolean(input.isBuiltin),
      updatedAt: String(input.updatedAt ?? new Date().toISOString()),
    } : null,
  };
}

/** Audit otomatis: kontras teks < 4.5:1, margin potong 3 mm, ornamen menutupi slot foto. */
export function auditBorder(border) {
  const warnings = [];
  if (!border) return warnings;

  const { canvas, tokens, slots = [], layers = [] } = border;
  const bg = resolveToken(border.background?.color, tokens);
  const safe = Math.round(SAFE_MARGIN_PX * (canvas.w / 1200));
  const minMargin = Math.max(12, Math.min(safe, 36));

  for (const layer of layers) {
    if (layer.hidden) continue;

    if (layer.type === 'text') {
      const ink = resolveToken(layer.color, tokens);
      const ratio = contrastRatio(bg, ink);
      if (ratio < 4.5) {
        warnings.push({
          level: 'warning',
          layerId: layer.id,
          code: 'LOW_CONTRAST',
          message: `Teks "${layer.value || 'Kosong'}" kontrasnya rendah (${ratio.toFixed(1)}:1, disarankan ≥ 4,5:1).`,
        });
      }
      if (layer.x < minMargin || layer.x > canvas.w - minMargin || layer.y < minMargin || layer.y > canvas.h - minMargin) {
        warnings.push({
          level: 'warning',
          layerId: layer.id,
          code: 'NEAR_EDGE',
          message: `Teks "${layer.value || 'Kosong'}" terlalu dekat dengan batas potong 3 mm.`,
        });
      }
    }

    if (layer.type === 'sticker' || layer.type === 'ornament') {
      const overSlot = slots.some((slot) => {
        const pad = 14;
        return layer.x > slot.x + pad && layer.x < slot.x + slot.w - pad &&
          layer.y > slot.y + pad && layer.y < slot.y + slot.h - pad;
      });
      if (overSlot) {
        warnings.push({
          level: 'info',
          layerId: layer.id,
          code: 'COVERS_SLOT',
          message: `Ornamen "${layer.asset}" berada di dalam area foto dan bisa menutupi wajah.`,
        });
      }
    }
  }

  for (let i = 0; i < slots.length; i += 1) {
    const s = slots[i];
    if (s.x < 8 || s.y < 8 || s.x + s.w > canvas.w - 8 || s.y + s.h > canvas.h - 8) {
      warnings.push({
        level: 'warning',
        code: 'SLOT_MARGIN',
        message: `Slot foto ${i + 1} mendekati tepi luar kertas.`,
      });
    }
  }

  return warnings;
}

/**
 * Skalakan border JSON ke ukuran kertas target (misal 2×6, 4R, A4, Postcard)
 * sambil menjaga proporsi bersih sehingga satu border bisa dipakai di kertas mana pun.
 */
export function scaleBorderToCanvas(border, targetW, targetH) {
  if (!border || (border.canvas.w === targetW && border.canvas.h === targetH)) {
    return border;
  }
  const sx = targetW / border.canvas.w;
  const sy = targetH / border.canvas.h;
  const sr = Math.min(sx, sy);

  return {
    ...border,
    canvas: { w: targetW, h: targetH },
    stroke: {
      ...border.stroke,
      width: border.stroke.width * sr,
      inset: border.stroke.inset * sr,
    },
    slots: border.slots.map((s) => ({
      ...s,
      x: Math.round(s.x * sx),
      y: Math.round(s.y * sy),
      w: Math.round(s.w * sx),
      h: Math.round(s.h * sy),
      radius: Math.round(s.radius * sr),
    })),
    layers: border.layers.map((l) => ({
      ...l,
      x: Math.round(l.x * sx),
      y: Math.round(l.y * sy),
      w: l.w ? Math.round(l.w * sx) : 0,
      h: l.h ? Math.round(l.h * sy) : 0,
      size: l.size ? Math.max(10, Math.round(l.size * sr)) : undefined,
      strokeWidth: l.strokeWidth ? Math.max(1, l.strokeWidth * sr) : undefined,
    })),
  };
}
