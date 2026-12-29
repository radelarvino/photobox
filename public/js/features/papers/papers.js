/**
 * Ukuran kertas cetak 300 DPI, margin aman 3 mm, dan mode multi-cetak terpadu.
 */
export const DPI = 300;
export const SAFE_MARGIN_MM = 3;
export const SAFE_MARGIN_PX = Math.round((SAFE_MARGIN_MM * DPI) / 25.4); // ~35 px

export const mmToPx = (mm, dpi = DPI) => Math.round((mm * dpi) / 25.4);

export const PAPERS = Object.freeze([
  {
    id: '2x6',
    nama: 'Strip 2×6',
    lebarMm: 50.8,
    tinggiMm: 152.4,
    width: 600,
    height: 1800,
    dpi: 300,
    defaultSlots: 3,
    minSlots: 2,
    maxSlots: 4,
    deskripsi: '50,8 × 152,4 mm · strip klasik 3–4 pose',
  },
  {
    id: '3r',
    nama: '3R',
    lebarMm: 88.9,
    tinggiMm: 127,
    width: 1050,
    height: 1500,
    dpi: 300,
    defaultSlots: 4,
    minSlots: 1,
    maxSlots: 6,
    deskripsi: '88,9 × 127 mm · ukuran dompet',
  },
  {
    id: '4r',
    nama: '4R',
    lebarMm: 101.6,
    tinggiMm: 152.4,
    width: 1200,
    height: 1800,
    dpi: 300,
    defaultSlots: 4,
    minSlots: 1,
    maxSlots: 6,
    deskripsi: '101,6 × 152,4 mm · standar cetak foto',
  },
  {
    id: '5r',
    nama: '5R',
    lebarMm: 127,
    tinggiMm: 177.8,
    width: 1500,
    height: 2100,
    dpi: 300,
    defaultSlots: 4,
    minSlots: 1,
    maxSlots: 6,
    deskripsi: '127 × 177,8 mm · lebih lega dipajang',
  },
  {
    id: 'a4',
    nama: 'A4',
    lebarMm: 210,
    tinggiMm: 297,
    width: 2480,
    height: 3508,
    dpi: 300,
    defaultSlots: 4,
    minSlots: 1,
    maxSlots: 6,
    deskripsi: '210 × 297 mm · lembar cetak rumah',
  },
  {
    id: 'postcard',
    nama: 'Postcard',
    lebarMm: 152.4,
    tinggiMm: 101.6,
    width: 1800,
    height: 1200,
    dpi: 300,
    defaultSlots: 1,
    minSlots: 1,
    maxSlots: 4,
    deskripsi: '152,4 × 101,6 mm · lanskap 6×4 inci',
  },
]);

export const MULTI_MODES = Object.freeze({
  '4r': [
    { id: 'single', nama: '1 lembar penuh', detail: 'Satu desain mengisi penuh kertas 4R', cols: 1, rows: 1, designPaperId: '4r' },
    { id: '2-strip', nama: '2 strip 2×6', detail: 'Dua strip identik berdampingan, siap potong', cols: 2, rows: 1, designPaperId: '2x6' },
  ],
  a4: [
    { id: 'single', nama: '1 lembar penuh', detail: 'Satu desain mengisi penuh kertas A4', cols: 1, rows: 1, designPaperId: 'a4' },
    { id: '2-4r', nama: '2 foto 4R', detail: 'Dua cetakan 4R berdampingan di A4', cols: 2, rows: 1, designPaperId: '4r' },
    { id: '4-3r', nama: '4 foto 3R', detail: 'Grid 2×2 hemat kertas A4', cols: 2, rows: 2, designPaperId: '3r' },
  ],
});

export function paperById(id) {
  return PAPERS.find((paper) => paper.id === id) ?? PAPERS[2];
}

export function multiModesFor(paperId) {
  return MULTI_MODES[paperId] ?? [
    { id: 'single', nama: '1 lembar penuh', detail: 'Satu cetakan penuh', cols: 1, rows: 1, designPaperId: paperId },
  ];
}

export function multiModeFor(paperId, modeId) {
  const list = multiModesFor(paperId);
  return list.find((item) => item.id === modeId) ?? list[0];
}

/** Hitung posisi setiap salinan di lembar keluaran 300 DPI. */
export function computeMultiTiles(outputPaper, designPaper, cols = 1, rows = 1, scale = 1) {
  const width = Math.round(outputPaper.width * scale);
  const height = Math.round(outputPaper.height * scale);
  const tileW = Math.round(designPaper.width * scale);
  const tileH = Math.round(designPaper.height * scale);
  const totalW = tileW * cols;
  const totalH = tileH * rows;

  if (totalW > width + 2 || totalH > height + 2) return null;

  const fitScale = Math.min(1, width / totalW, height / totalH);
  const fw = Math.round(tileW * fitScale);
  const fh = Math.round(tileH * fitScale);
  const ox = Math.round((width - fw * cols) / 2);
  const oy = Math.round((height - fh * rows) / 2);
  const tiles = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      tiles.push({
        index: tiles.length,
        x: ox + col * fw,
        y: oy + row * fh,
        w: fw,
        h: fh,
        col,
        row,
      });
    }
  }
  return { width, height, tileW: fw, tileH: fh, offsetX: ox, offsetY: oy, tiles };
}

/** Buat susunan slot standar yang bersih di dalam margin aman. */
export function defaultSlotsFor(canvasW, canvasH, count = 4) {
  const isStrip = canvasH / canvasW >= 2.2;
  const isLandscape = canvasW > canvasH;
  const marginX = Math.round(canvasW * (isStrip ? 0.08 : 0.065));
  const headerH = Math.round(canvasH * (isLandscape ? 0.12 : 0.1));
  const footerH = Math.round(canvasH * (isLandscape ? 0.17 : 0.135));
  const area = {
    x: marginX,
    y: headerH,
    w: canvasW - marginX * 2,
    h: canvasH - headerH - footerH,
  };
  const gap = Math.round(Math.min(canvasW, canvasH) * 0.025);

  const clamped = Math.min(6, Math.max(1, Math.round(count)));
  const slots = [];

  if (clamped === 1) {
    slots.push({ x: area.x, y: area.y, w: area.w, h: area.h, radius: 14, shape: 'rect', rotation: 0, shadow: false });
    return slots;
  }

  if (isStrip || (clamped <= 3 && !isLandscape && clamped >= 2)) {
    const h = Math.floor((area.h - gap * (clamped - 1)) / clamped);
    for (let i = 0; i < clamped; i += 1) {
      slots.push({ x: area.x, y: area.y + i * (h + gap), w: area.w, h, radius: 12, shape: 'rect', rotation: 0, shadow: false });
    }
    return slots;
  }

  if (clamped === 2) {
    const w = Math.floor((area.w - gap) / 2);
    for (let i = 0; i < 2; i += 1) {
      slots.push({ x: area.x + i * (w + gap), y: area.y, w, h: area.h, radius: 14, shape: 'rect', rotation: 0, shadow: false });
    }
    return slots;
  }

  if (clamped === 3) {
    const topH = Math.round((area.h - gap) * 0.56);
    const botH = area.h - topH - gap;
    const w = Math.floor((area.w - gap) / 2);
    slots.push({ x: area.x, y: area.y, w: area.w, h: topH, radius: 14, shape: 'rect', rotation: 0, shadow: false });
    slots.push({ x: area.x, y: area.y + topH + gap, w, h: botH, radius: 14, shape: 'rect', rotation: 0, shadow: false });
    slots.push({ x: area.x + w + gap, y: area.y + topH + gap, w, h: botH, radius: 14, shape: 'rect', rotation: 0, shadow: false });
    return slots;
  }

  const cols = clamped >= 5 ? 2 : 2;
  const rows = Math.ceil(clamped / cols);
  const w = Math.floor((area.w - gap * (cols - 1)) / cols);
  const h = Math.floor((area.h - gap * (rows - 1)) / rows);
  for (let i = 0; i < clamped; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    slots.push({
      x: area.x + col * (w + gap),
      y: area.y + row * (h + gap),
      w,
      h,
      radius: 12,
      shape: 'rect',
      rotation: 0,
      shadow: false,
    });
  }
  return slots;
}
