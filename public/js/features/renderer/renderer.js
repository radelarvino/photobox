/**
 * Renderer tunggal berbasis data JSON skema v1 untuk pratinjau, cetak 300 DPI,
 * multi-cetak, dan GIF/boomerang berbingkai.
 */
import { expandTemplate, resolveToken, scaleBorderToCanvas } from '../borders/border-schema.js';
import { computeMultiTiles, paperById, multiModeFor } from '../papers/papers.js';
import { buildFilterCss, DEFAULT_ADJUST, drawGrain } from '../filters/filters.js';
import { drawSticker, drawOverlays } from './overlays.js';

const imageCache = new Map();

function loadImage(dataUrl) {
  if (!dataUrl) return Promise.resolve(null);
  if (imageCache.has(dataUrl)) return imageCache.get(dataUrl);
  const promise = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
  imageCache.set(dataUrl, promise);
  return promise;
}

function slotPath(ctx, slot) {
  const { x, y, w, h, radius = 0, shape = 'rect' } = slot;
  ctx.beginPath();
  if (shape === 'circle') {
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    return;
  }
  if (shape === 'pill') {
    const r = Math.min(w, h) / 2;
    ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
    return;
  }
  if (shape === 'arch') {
    const r = Math.min(w / 2, h * 0.45);
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + r);
    ctx.arc(x + w / 2, y + r, r, Math.PI, 0, false);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
    return;
  }
  if (shape === 'heart') {
    const cx = x + w / 2;
    const cy = y + h * 0.52;
    const s = Math.min(w, h) * 0.46;
    ctx.moveTo(cx, cy + s * 0.92);
    ctx.bezierCurveTo(cx - s * 1.15, cy + s * 0.25, cx - s * 1.05, cy - s * 0.85, cx, cy - s * 0.28);
    ctx.bezierCurveTo(cx + s * 1.05, cy - s * 0.85, cx + s * 1.15, cy + s * 0.25, cx, cy + s * 0.92);
    ctx.closePath();
    return;
  }
  const r = Math.max(0, Math.min(shape === 'rounded' ? Math.max(radius, 22) : radius, w / 2, h / 2));
  if (ctx.roundRect && r > 0) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

function drawBackground(ctx, border, bgImage) {
  const { w, h } = border.canvas;
  const bg = border.background ?? { type: 'solid', color: '$paper' };
  const c1 = resolveToken(bg.color, border.tokens);
  const c2 = resolveToken(bg.color2 || '$accent', border.tokens);

  ctx.save();
  if (bg.type === 'gradient') {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, c1);
    grad.addColorStop(1, c2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  } else {
    ctx.fillStyle = c1;
    ctx.fillRect(0, 0, w, h);
  }

  if (bg.type === 'pattern') {
    drawPattern(ctx, w, h, bg.asset, c2);
  } else if (bg.type === 'texture') {
    drawTexture(ctx, w, h, bg.asset, c2);
  } else if (bg.type === 'image' && bgImage) {
    drawCover(ctx, bgImage, 0, 0, w, h, 0.5);
  }
  ctx.restore();
}

function drawPattern(ctx, w, h, asset, accent) {
  ctx.save();
  ctx.strokeStyle = accent;
  ctx.fillStyle = accent;
  const step = Math.max(44, Math.round(Math.min(w, h) * 0.08));

  if (asset === 'kawung') {
    ctx.globalAlpha = 0.14;
    ctx.lineWidth = Math.max(1.2, step * 0.028);
    for (let y = 0; y <= h + step; y += step) {
      for (let x = 0; x <= w + step; x += step) {
        const r = step * 0.24;
        for (const [dx, dy] of [[-r, -r], [r, -r], [-r, r], [r, r]]) {
          ctx.beginPath();
          ctx.arc(x + dx, y + dy, r * 0.92, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(x, y, r * 0.28, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (asset === 'megamendung') {
    ctx.globalAlpha = 0.14;
    ctx.lineWidth = Math.max(1.4, step * 0.032);
    for (let y = 0; y < h + step; y += step * 0.9) {
      for (let x = -step; x < w + step; x += step * 1.4) {
        ctx.beginPath();
        ctx.arc(x, y, step * 0.36, Math.PI, 0);
        ctx.arc(x + step * 0.45, y, step * 0.28, Math.PI, 0);
        ctx.stroke();
      }
    }
  } else if (asset === 'tenun') {
    ctx.globalAlpha = 0.14;
    ctx.lineWidth = Math.max(1.5, step * 0.04);
    for (let y = 0; y < h; y += step * 0.65) {
      ctx.beginPath();
      for (let x = 0; x <= w + step; x += step / 2) {
        const yy = y + ((Math.floor(x / (step / 2)) % 2 === 0) ? -step * 0.12 : step * 0.12);
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
  } else if (asset === 'lace') {
    ctx.globalAlpha = 0.15;
    for (let x = 0; x <= w; x += step * 0.55) {
      ctx.beginPath();
      ctx.arc(x, step * 0.15, step * 0.22, 0, Math.PI);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, h - step * 0.15, step * 0.22, Math.PI, 0);
      ctx.stroke();
    }
  } else if (asset === 'diamond') {
    ctx.globalAlpha = 0.1;
    ctx.lineWidth = 1.4;
    for (let y = 0; y < h + step; y += step) {
      for (let x = 0; x < w + step; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, y - step / 2);
        ctx.lineTo(x + step / 2, y);
        ctx.lineTo(x, y + step / 2);
        ctx.lineTo(x - step / 2, y);
        ctx.closePath();
        ctx.stroke();
      }
    }
  } else if (asset === 'grid') {
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += step) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    for (let y = 0; y < h; y += step) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
  } else {
    // dots / halftone
    ctx.globalAlpha = asset === 'halftone' ? 0.35 : 0.2;
    const r = Math.max(2, step * (asset === 'halftone' ? 0.09 : 0.075));
    for (let y = step / 2; y < h; y += step * 0.72) {
      for (let x = step / 2; x < w; x += step * 0.72) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

function drawTexture(ctx, w, h, asset, color2) {
  ctx.save();
  if (asset === 'marble') {
    ctx.strokeStyle = color2 || 'rgba(0,0,0,0.08)';
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = Math.max(1.5, w * 0.002);
    for (let i = 0; i < 6; i += 1) {
      ctx.beginPath();
      let y = (h / 6) * i + 40;
      ctx.moveTo(0, y);
      for (let x = 0; x <= w; x += 60) {
        y += Math.sin(x * 0.008 + i * 1.9) * 28;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  } else {
    // Subtle paper fiber grain
    drawGrain(ctx, 0, 0, w, h, 0.28);
  }
  ctx.restore();
}

function drawStroke(ctx, border) {
  const s = border.stroke;
  if (!s || s.style === 'none' || s.width <= 0) return;
  const { w, h } = border.canvas;
  const inset = Math.max(6, s.inset ?? 18);
  const color = resolveToken(s.color, border.tokens);

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = s.width;

  if (s.style === 'solid') {
    ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
  } else if (s.style === 'double') {
    ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
    const gap = Math.max(5, s.width * 2.5);
    ctx.lineWidth = Math.max(0.9, s.width * 0.6);
    ctx.strokeRect(inset + gap, inset + gap, w - (inset + gap) * 2, h - (inset + gap) * 2);
  } else if (s.style === 'dashed' || s.style === 'stitched') {
    ctx.setLineDash(s.style === 'stitched' ? [12, 8] : [16, 10]);
    ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
  } else if (s.style === 'perforated') {
    const r = Math.max(3, s.width * 1.15);
    const step = r * 7.5;
    for (let y = inset + step; y < h - inset - step / 2; y += step) {
      ctx.beginPath(); ctx.arc(inset, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(w - inset, y, r, 0, Math.PI * 2); ctx.fill();
    }
  } else if (s.style === 'wave') {
    const amp = Math.max(4, s.width * 1.8);
    const seg = Math.max(24, w * 0.04);
    for (const yy of [inset, h - inset]) {
      ctx.beginPath();
      for (let x = inset; x <= w - inset; x += 6) {
        const y = yy + Math.sin(((x - inset) / seg) * Math.PI * 2) * amp;
        if (x === inset) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawCover(ctx, img, dx, dy, dw, dh, focusY = 0.38) {
  const sw = img.videoWidth || img.naturalWidth || img.width;
  const sh = img.videoHeight || img.naturalHeight || img.height;
  if (!sw || !sh) return;
  const scale = Math.max(dw / sw, dh / sh);
  const cw = dw / scale;
  const ch = dh / scale;
  const sx = (sw - cw) / 2;
  const sy = Math.max(0, Math.min(sh - ch, (sh - ch) * focusY));
  ctx.drawImage(img, sx, sy, cw, ch, dx, dy, dw, dh);
}

function drawKioskOrnament(ctx, asset, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  const scale = size / 64;
  ctx.scale(scale, scale);
  ctx.translate(-32, -32);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (asset === 'sprig') {
    const p = new Path2D('M32 58C30 40 31 28 38 14M34 40C24 38 18 32 16 26M34 33C44 31 50 25 52 19M35 48C45 46 51 42 54 36M32 24C27 20 25 15 26 10');
    ctx.stroke(p);
  } else if (asset === 'spark') {
    const p = new Path2D('M32 6c1.6 15 5 18 20 20-15 2-18 5-20 20-2-15-5-18-20-20 15-2 18-5 20-20Z');
    ctx.fill(p);
  } else {
    // Reuse root sticker engine for all 12 rich vector stickers
    ctx.restore();
    ctx.save();
    drawSticker(ctx, asset, x - size / 2, y - size / 2, size);
  }
  ctx.restore();
}

function drawCurvedText(ctx, text, cx, cy, fontSpec, color, curveDeg, spacing) {
  ctx.save();
  ctx.font = fontSpec;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const chars = [...text];
  const widths = chars.map((c) => ctx.measureText(c).width);
  const totalW = widths.reduce((a, b) => a + b, 0) + spacing * Math.max(0, chars.length - 1);

  if (Math.abs(curveDeg) < 2) {
    let cursor = cx - totalW / 2;
    ctx.textAlign = 'left';
    chars.forEach((c, i) => {
      ctx.fillText(c, cursor, cy);
      cursor += widths[i] + spacing;
    });
    ctx.restore();
    return;
  }

  const rad = (curveDeg * Math.PI) / 180;
  const radius = Math.max(totalW / Math.abs(rad), 120);
  const sign = rad > 0 ? 1 : -1;
  const centerY = cy + sign * radius;
  let angle = -Math.abs(rad) / 2;
  chars.forEach((c, i) => {
    const charW = widths[i] + spacing;
    const step = charW / radius;
    const a = angle + step / 2;
    ctx.save();
    ctx.translate(cx + Math.sin(a) * radius * sign, centerY - Math.cos(a) * radius * sign);
    ctx.rotate(a * sign);
    ctx.fillText(c, 0, 0);
    ctx.restore();
    angle += step;
  });
  ctx.restore();
}

function drawLayer(ctx, layer, border, vars, loadedImages) {
  if (layer.hidden) return;
  const color = resolveToken(layer.color, border.tokens);

  ctx.save();
  ctx.globalAlpha = layer.opacity ?? 1;

  if (layer.type === 'text') {
    const text = expandTemplate(layer.value, vars);
    if (!text) {
      ctx.restore();
      return;
    }
    let size = layer.size || 28;
    const family = `"${layer.font || 'DM Sans'}", system-ui, sans-serif`;
    const style = layer.italic ? 'italic' : 'normal';
    const weight = layer.weight || 400;
    const maxW = border.canvas.w - 72;

    do {
      ctx.font = `${style} ${weight} ${size}px ${family}`;
      if (ctx.measureText(text).width + (layer.spacing ?? 0) * text.length <= maxW) break;
      size -= 2;
    } while (size > 10);

    const fontSpec = `${style} ${weight} ${size}px ${family}`;
    ctx.translate(layer.x, layer.y);
    if (layer.rotation) ctx.rotate((layer.rotation * Math.PI) / 180);

    if (Math.abs(layer.curve || 0) >= 2 || (layer.spacing ?? 0) > 0) {
      drawCurvedText(ctx, text, 0, 0, fontSpec, color, layer.curve || 0, layer.spacing || 0);
    } else {
      ctx.font = fontSpec;
      ctx.fillStyle = color;
      ctx.textAlign = layer.align || 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 0, 0);
    }
  } else if (layer.type === 'sticker' || layer.type === 'ornament') {
    const drawOne = (ox, oy) => {
      ctx.save();
      ctx.translate(ox, oy);
      if (layer.rotation) ctx.rotate((layer.rotation * Math.PI) / 180);
      drawKioskOrnament(ctx, layer.asset || 'star', 0, 0, layer.size || 44, color);
      ctx.restore();
    };
    if (layer.repeatCorners) {
      const mx = Math.round(border.canvas.w * 0.08);
      const my = Math.round(border.canvas.h * 0.055);
      drawOne(mx, my);
      drawOne(border.canvas.w - mx, my);
      drawOne(mx, border.canvas.h - my);
      drawOne(border.canvas.w - mx, border.canvas.h - my);
    } else {
      drawOne(layer.x, layer.y);
    }
  } else if (layer.type === 'shape' || layer.type === 'rule') {
    ctx.translate(layer.x, layer.y);
    if (layer.rotation) ctx.rotate((layer.rotation * Math.PI) / 180);
    if (layer.shape === 'seal') {
      const r = (layer.w || 64) / 2;
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = resolveToken('$paper', border.tokens);
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(0, 0, r - 6, 0, Math.PI * 2); ctx.stroke();
      if (layer.label) {
        ctx.fillStyle = resolveToken('$paper', border.tokens);
        ctx.font = `700 ${Math.round(r * 0.62)}px "Bodoni Moda", Georgia, serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(layer.label, 0, 1);
      }
    } else if (layer.shape === 'rect') {
      const w = layer.w || 120;
      const h = layer.h || 80;
      if (layer.fill) { ctx.fillStyle = color; ctx.fillRect(-w / 2, -h / 2, w, h); }
      else { ctx.strokeStyle = color; ctx.lineWidth = layer.strokeWidth || 2; ctx.strokeRect(-w / 2, -h / 2, w, h); }
    } else if (layer.shape === 'circle') {
      const r = (layer.w || 80) / 2;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2);
      if (layer.fill) { ctx.fillStyle = color; ctx.fill(); }
      else { ctx.strokeStyle = color; ctx.lineWidth = layer.strokeWidth || 2; ctx.stroke(); }
    } else {
      const w = layer.w || 220;
      ctx.strokeStyle = color;
      ctx.lineWidth = layer.strokeWidth || 2;
      ctx.beginPath(); ctx.moveTo(-w / 2, 0); ctx.lineTo(w / 2, 0); ctx.stroke();
    }
  } else if (layer.type === 'image') {
    const img = loadedImages.get(layer.imageData);
    if (img) {
      ctx.translate(layer.x, layer.y);
      if (layer.rotation) ctx.rotate((layer.rotation * Math.PI) / 180);
      const iw = layer.w || img.naturalWidth || 200;
      const ih = layer.h || img.naturalHeight || 200;
      ctx.drawImage(img, -iw / 2, -ih / 2, iw, ih);
    }
  }

  ctx.restore();
}

/** Gambar satu lembar desain border JSON pada kanvas target. */
export async function renderDesignCanvas({
  border,
  shots = [],
  filter,
  adjust = DEFAULT_ADJUST,
  filterIntensity = 1,
  vars = {},
  overlays = [],
  logoDataUrl = '',
  targetW,
  targetH,
  showGuides = false,
  selectedLayerId = null,
}) {
  const scaled = scaleBorderToCanvas(border, targetW ?? border.canvas.w, targetH ?? border.canvas.h);
  const canvas = document.createElement('canvas');
  canvas.width = scaled.canvas.w;
  canvas.height = scaled.canvas.h;
  const ctx = canvas.getContext('2d');

  // Preload image assets
  const bgImg = scaled.background?.type === 'image' ? await loadImage(scaled.background.imageData) : null;
  const loadedImages = new Map();
  for (const l of scaled.layers) {
    if (l.type === 'image' && l.imageData) {
      const img = await loadImage(l.imageData);
      if (img) loadedImages.set(l.imageData, img);
    }
  }
  const logoImg = logoDataUrl ? await loadImage(logoDataUrl) : null;

  drawBackground(ctx, scaled, bgImg);

  // Draw photos inside slots
  const cssFilter = buildFilterCss(filter, adjust, filterIntensity);
  const grainTotal = ((filter?.grain ?? 0) * filterIntensity) + ((adjust?.grain ?? 0) / 100);

  scaled.slots.forEach((slot, idx) => {
    const shot = shots.length ? shots[idx % shots.length] : null;
    ctx.save();
    if (slot.rotation) {
      ctx.translate(slot.x + slot.w / 2, slot.y + slot.h / 2);
      ctx.rotate((slot.rotation * Math.PI) / 180);
      ctx.translate(-(slot.x + slot.w / 2), -(slot.y + slot.h / 2));
    }

    if (slot.shadow) {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.18)';
      ctx.shadowBlur = Math.max(8, scaled.canvas.w * 0.015);
      ctx.shadowOffsetY = Math.max(4, scaled.canvas.w * 0.008);
      slotPath(ctx, slot);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.restore();
    }

    slotPath(ctx, slot);
    ctx.clip();

    if (shot) {
      ctx.filter = cssFilter;
      drawCover(ctx, shot, slot.x, slot.y, slot.w, slot.h, 0.38);
      ctx.filter = 'none';

      if (filter?.tint && filterIntensity > 0) {
        ctx.fillStyle = filter.tint;
        ctx.fillRect(slot.x, slot.y, slot.w, slot.h);
      }
      if (filter?.vignette && filterIntensity > 0) {
        const g = ctx.createRadialGradient(
          slot.x + slot.w / 2, slot.y + slot.h / 2, Math.min(slot.w, slot.h) * 0.25,
          slot.x + slot.w / 2, slot.y + slot.h / 2, Math.max(slot.w, slot.h) * 0.72,
        );
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, `rgba(0,0,0,${(filter.vignette * filterIntensity).toFixed(3)})`);
        ctx.fillStyle = g;
        ctx.fillRect(slot.x, slot.y, slot.w, slot.h);
      }
      if (grainTotal > 0.02) {
        drawGrain(ctx, slot.x, slot.y, slot.w, slot.h, grainTotal);
      }
    } else {
      ctx.fillStyle = 'rgba(128,128,128,0.14)';
      ctx.fillRect(slot.x, slot.y, slot.w, slot.h);
      ctx.strokeStyle = 'rgba(128,128,128,0.35)';
      ctx.lineWidth = 2;
      ctx.strokeRect(slot.x + 8, slot.y + 8, slot.w - 16, slot.h - 16);
      ctx.fillStyle = resolveToken('$ink', scaled.tokens);
      ctx.globalAlpha = 0.45;
      ctx.font = `600 ${Math.round(Math.min(slot.w, slot.h) * 0.14)}px "DM Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`Foto ${idx + 1}`, slot.x + slot.w / 2, slot.y + slot.h / 2);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  });

  drawStroke(ctx, scaled);

  // Border JSON layers
  for (const layer of scaled.layers) {
    drawLayer(ctx, layer, scaled, vars, loadedImages);
  }

  // Optional operator logo watermark (bottom right inside safe margin)
  if (logoImg) {
    const maxL = Math.round(scaled.canvas.w * 0.12);
    const ratio = logoImg.naturalWidth / Math.max(1, logoImg.naturalHeight);
    const lw = ratio >= 1 ? maxL : Math.round(maxL * ratio);
    const lh = ratio >= 1 ? Math.round(maxL / ratio) : maxL;
    ctx.drawImage(logoImg, scaled.canvas.w - lw - 28, scaled.canvas.h - lh - 22, lw, lh);
  }

  // User editable overlays (normalized 0–1 coordinates)
  if (overlays.length > 0) {
    drawOverlays(ctx, { width: scaled.canvas.w, height: scaled.canvas.h }, overlays);
  }

  // Border Studio visual guides (3 mm cut margin + selected layer box)
  if (showGuides) {
    const safe = Math.round(35 * (scaled.canvas.w / 1200));
    ctx.save();
    ctx.strokeStyle = 'rgba(184, 59, 40, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(safe, safe, scaled.canvas.w - safe * 2, scaled.canvas.h - safe * 2);
    ctx.restore();

    if (selectedLayerId) {
      const target = scaled.layers.find((l) => l.id === selectedLayerId);
      if (target) {
        ctx.save();
        ctx.strokeStyle = '#B83B28';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        const boxW = target.w || (target.type === 'text' ? Math.max(120, (target.value?.length || 6) * (target.size || 28) * 0.56) : (target.size || 48) + 20);
        const boxH = target.h || (target.type === 'text' ? (target.size || 28) + 24 : (target.size || 48) + 20);
        ctx.strokeRect(target.x - boxW / 2, target.y - boxH / 2, boxW, boxH);
        ctx.restore();
      }
    }
  }

  return canvas;
}

/** Render lembar keluaran penuh (mendukung mode multi-cetak). */
export async function renderSheet({
  paperId = '4r',
  multiModeId = 'single',
  border,
  shots = [],
  filter,
  adjust = DEFAULT_ADJUST,
  filterIntensity = 1,
  vars = {},
  overlays = [],
  logoDataUrl = '',
  scale = 1,
}) {
  const outputPaper = paperById(paperId);
  const mode = multiModeFor(paperId, multiModeId);
  const designPaper = paperById(mode.designPaperId);

  if (mode.id === 'single') {
    return renderDesignCanvas({
      border,
      shots,
      filter,
      adjust,
      filterIntensity,
      vars,
      overlays,
      logoDataUrl,
      targetW: Math.round(outputPaper.width * scale),
      targetH: Math.round(outputPaper.height * scale),
    });
  }

  const layout = computeMultiTiles(outputPaper, designPaper, mode.cols, mode.rows, scale);
  if (!layout) {
    return renderDesignCanvas({
      border, shots, filter, adjust, filterIntensity, vars, overlays, logoDataUrl,
      targetW: Math.round(outputPaper.width * scale),
      targetH: Math.round(outputPaper.height * scale),
    });
  }

  const tileCanvas = await renderDesignCanvas({
    border,
    shots,
    filter,
    adjust,
    filterIntensity,
    vars,
    overlays,
    logoDataUrl,
    targetW: layout.tileW,
    targetH: layout.tileH,
  });

  const out = document.createElement('canvas');
  out.width = layout.width;
  out.height = layout.height;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);

  for (const t of layout.tiles) {
    ctx.drawImage(tileCanvas, t.x, t.y, t.w, t.h);
    ctx.save();
    ctx.strokeStyle = 'rgba(0,0,0,0.12)';
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = Math.max(1, scale * 1.5);
    ctx.strokeRect(t.x, t.y, t.w, t.h);
    ctx.restore();
  }
  return out;
}

/** Buat foto contoh editorial abstrak bergaya studio untuk pratinjau border/studio. */
const sampleCache = [];
export function getSampleShots() {
  if (sampleCache.length) return sampleCache;
  const palettes = [
    ['#E8E3DA', '#C8BEB0', '#38342F'],
    ['#DDE2E6', '#AEBBC4', '#2A343D'],
    ['#ECE5DC', '#C9B3A1', '#403128'],
    ['#E3E6DF', '#B1BCA9', '#2E382B'],
  ];
  palettes.forEach(([bg1, bg2, fg], i) => {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 480;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 640, 480);
    g.addColorStop(0, bg1);
    g.addColorStop(1, bg2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 640, 480);

    // Subtle studio backdrop glow + architectural portrait silhouettes
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.arc(320 + (i % 2 === 0 ? -90 : 90), 170, 150, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = fg;
    ctx.globalAlpha = 0.72;
    // Left / center minimal portrait silhouette
    const ox = i % 2 === 0 ? 270 : 370;
    ctx.beginPath(); ctx.arc(ox, 200, 62, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(ox, 430, 118, 175, 0, Math.PI, 0, false); ctx.fill();
    if (i % 2 === 0) {
      ctx.globalAlpha = 0.55;
      ctx.beginPath(); ctx.arc(ox + 125, 222, 54, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(ox + 125, 435, 98, 155, 0, Math.PI, 0, false); ctx.fill();
    }
    ctx.globalAlpha = 1;
    sampleCache.push(c);
  });
  return sampleCache;
}
