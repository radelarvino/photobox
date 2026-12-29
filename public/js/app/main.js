/**
 * Photobox v2 — Aplikasi Studio Foto Editorial Terpadu.
 * Menyatukan fitur root & kiosk di atas renderer border JSON skema v1,
 * penyimpanan lokal IndexedDB, dan QR unduhan resolusi penuh lewat Express.
 */
import { BUILTIN_BORDERS, builtinBorderById } from '../features/borders/borders-catalog.js';
import { CATEGORIES, validateBorder } from '../features/borders/border-schema.js';
import { DEFAULT_SETTINGS, hashPin, localStore, verifyPin } from '../core/storage.js';
import { DEFAULT_ADJUST, FILTERS_V2, filterV2ById } from '../features/filters/filters.js';
import { makeFramedGif } from '../core/export/gif-export.js';
import { multiModeFor, multiModesFor, paperById, PAPERS } from '../features/papers/papers.js';
import { getSampleShots, renderSheet } from '../features/renderer/renderer.js';
import { createBorderStudio } from '../features/studio/studio.js';
import { Camera, describeCameraError } from '../core/media/camera.js';
import { Sound } from '../core/media/audio.js';
import { buildExport, downloadBlob, makeThumbnail } from '../core/export/export.js';
import { drawSticker, hitTestOverlay, STICKERS } from '../features/renderer/overlays.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const clone = (v) => JSON.parse(JSON.stringify(v));

const sound = new Sound();
let camera = null;
let studio = null;

const state = {
  view: 'home',
  settings: { ...DEFAULT_SETTINGS },
  customBorders: [],
  customFilterPresets: [],
  photos: [],
  paperId: '4r',
  multiModeId: 'single',
  activeBorder: null,
  filterId: 'normal',
  filterIntensity: 1,
  adjust: { ...DEFAULT_ADJUST },
  category: 'Semua',
  search: '',
  shots: [],
  currentShotIndex: 0,
  capturing: false,
  overlays: [],
  selectedOverlayId: null,
  customVars: { acara: '', tanggal: '', quote: '' },
  editingPhotoId: null,
  activeShareToken: null,
  activeShareSecret: null,
  pendingShareCanvas: null,
  idleTimer: null,
};

let toastTimer = null;
function toast(message, tone = 'info') {
  const el = $('#toast');
  el.textContent = message;
  el.dataset.tone = tone;
  el.classList.add('is-open');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-open'), 3200);
}

function allBorders() {
  return [...state.customBorders, ...BUILTIN_BORDERS];
}

function enabledBorders() {
  const disabled = new Set(state.settings.disabledBorderIds ?? []);
  return allBorders().filter((b) => !disabled.has(b.id) || !b.isBuiltin);
}

function activeVars() {
  const now = new Date();
  const jam = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  const tanggal = state.customVars.tanggal || state.settings.eventDate ||
    now.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  return {
    acara: state.customVars.acara || state.settings.eventName || 'Vinbox',
    tanggal,
    jam,
    nomor: String(state.settings.sessionCounter ?? 1).padStart(3, '0'),
    quote: state.customVars.quote || state.settings.quote || '',
  };
}

function applyTheme() {
  document.documentElement.dataset.theme = state.settings.themeMode === 'dark' ? 'dark' : 'light';
  document.documentElement.style.setProperty('--accent', state.settings.accent || '#B83B28');
  $('#theme-label').textContent = state.settings.themeMode === 'dark' ? 'Mode Terang' : 'Mode Gelap';
  sound.setEnabled(state.settings.soundEnabled !== false);
  $('#sound-toggle').textContent = state.settings.soundEnabled !== false ? 'Suara: Aktif' : 'Suara: Senyap';
  $('#home-event-kicker').textContent = state.settings.eventName || 'Studio Photo Editorial';
  if (state.settings.welcomeText) $('#home-welcome').textContent = state.settings.welcomeText;
}

function armIdle() {
  clearTimeout(state.idleTimer);
  const secs = Math.max(20, Number(state.settings.idleSeconds) || 90);
  state.idleTimer = setTimeout(() => {
    if (state.view === 'studio' || $('#admin-dialog').open) return;
    if (state.view !== 'home') {
      resetSession();
      go('home');
      toast('Sesi direset otomatis. Galeri tetap tersimpan.');
    }
  }, secs * 1000);
}

function resetSession() {
  state.shots = [];
  state.currentShotIndex = 0;
  state.overlays = [];
  state.selectedOverlayId = null;
  state.editingPhotoId = null;
  state.adjust = { ...DEFAULT_ADJUST };
  state.filterIntensity = 1;
}

async function go(view) {
  state.view = view;
  $$('[data-view]').forEach((sec) => { sec.hidden = sec.dataset.view !== view; });
  $$('.nav-link').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.go === view));

  if (view === 'camera') {
    await startCameraView();
  } else {
    await camera?.stop();
  }

  if (view === 'home') renderHomePreview();
  if (view === 'catalog') renderCatalog();
  if (view === 'result') renderResult();
  if (view === 'studio') studio.loadBorder(state.activeBorder || BUILTIN_BORDERS[0]);
  if (view === 'gallery') renderGallery();

  window.scrollTo({ top: 0, behavior: 'auto' });
  armIdle();
}

/* ========================== HOME PREVIEW ========================== */
async function renderHomePreview() {
  const target = $('#home-preview-canvas');
  const border = state.activeBorder || builtinBorderById(state.settings.defaultBorderId);
  const rendered = await renderSheet({
    paperId: border.paper || '4r',
    multiModeId: 'single',
    border,
    shots: getSampleShots(),
    filter: filterV2ById(state.filterId, state.customFilterPresets),
    vars: activeVars(),
    logoDataUrl: state.settings.logoDataUrl,
    scale: 0.45,
  });
  target.width = rendered.width;
  target.height = rendered.height;
  target.getContext('2d').drawImage(rendered, 0, 0);
}

/* ========================== CATALOG ========================== */
function renderCatalog() {
  // Paper selector
  const paperBar = $('#paper-options');
  paperBar.replaceChildren();
  PAPERS.forEach((p) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `paper-card${p.id === state.paperId ? ' is-active' : ''}`;
    const strong = document.createElement('strong');
    strong.textContent = p.nama;
    const span = document.createElement('span');
    span.textContent = p.deskripsi;
    btn.append(strong, span);
    btn.addEventListener('click', () => {
      state.paperId = p.id;
      state.multiModeId = multiModesFor(p.id)[0].id;
      renderCatalog();
    });
    paperBar.append(btn);
  });

  // Multi-print options (4R -> 2 strip 2×6, A4 -> 2×4R / 4×3R)
  const modes = multiModesFor(state.paperId);
  const multiBar = $('#multi-bar');
  if (modes.length > 1) {
    multiBar.hidden = false;
    const optWrap = $('#multi-options');
    optWrap.replaceChildren();
    modes.forEach((m) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `seg-btn${m.id === state.multiModeId ? ' is-active' : ''}`;
      btn.textContent = m.nama;
      btn.addEventListener('click', () => {
        state.multiModeId = m.id;
        renderCatalog();
      });
      optWrap.append(btn);
    });
    $('#multi-note').textContent = multiModeFor(state.paperId, state.multiModeId).detail;
  } else {
    multiBar.hidden = true;
  }

  // Category tabs
  const tabs = $('#category-tabs');
  tabs.replaceChildren();
  [...CATEGORIES, 'Favorit'].forEach((cat) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `seg-btn${state.category === cat ? ' is-active' : ''}`;
    btn.textContent = cat;
    btn.addEventListener('click', () => {
      state.category = cat;
      renderCatalog();
    });
    tabs.append(btn);
  });

  // Filtered borders grid
  const favs = new Set(state.settings.favoriteBorderIds ?? []);
  const q = state.search.trim().toLowerCase();
  const list = enabledBorders().filter((b) => {
    if (state.category === 'Favorit' && !favs.has(b.id)) return false;
    if (state.category !== 'Semua' && state.category !== 'Favorit' && b.category !== state.category) return false;
    if (q && !b.name.toLowerCase().includes(q) && !b.category.toLowerCase().includes(q) && !(b.description || '').toLowerCase().includes(q)) return false;
    return true;
  });

  const grid = $('#border-grid');
  grid.replaceChildren();

  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.style.gridColumn = '1 / -1';
    const h3 = document.createElement('h3');
    h3.textContent = 'Tidak ada border yang cocok';
    const p = document.createElement('p');
    p.textContent = 'Coba ubah kata kunci pencarian atau buat border sendiri di Border Studio.';
    const btn = document.createElement('button');
    btn.className = 'btn';
    btn.type = 'button';
    btn.textContent = 'Tampilkan Semua';
    btn.addEventListener('click', () => {
      state.category = 'Semua';
      state.search = '';
      $('#border-search').value = '';
      renderCatalog();
    });
    empty.append(h3, p, btn);
    grid.append(empty);
    return;
  }

  const samples = getSampleShots();
  list.forEach((b) => {
    const card = document.createElement('article');
    card.className = `border-card${state.activeBorder?.id === b.id ? ' is-active' : ''}`;

    const thumbBtn = document.createElement('button');
    thumbBtn.type = 'button';
    thumbBtn.className = 'border-thumb-wrap';
    thumbBtn.setAttribute('aria-label', `Pilih border ${b.name}`);
    const cv = document.createElement('canvas');
    thumbBtn.append(cv);
    thumbBtn.addEventListener('click', () => {
      state.activeBorder = clone(b);
      toast(`Border "${b.name}" dipilih.`);
      renderCatalog();
    });
    card.append(thumbBtn);

    // Lazy async render preview
    renderSheet({
      paperId: b.paper || '4r',
      multiModeId: 'single',
      border: b,
      shots: samples,
      filter: { id: 'normal', css: 'none' },
      vars: activeVars(),
      scale: 0.22,
    }).then((c) => {
      cv.width = c.width;
      cv.height = c.height;
      cv.getContext('2d').drawImage(c, 0, 0);
    });

    const body = document.createElement('div');
    body.className = 'border-card-body';
    const title = document.createElement('h3');
    title.className = 'border-card-title';
    title.textContent = b.name;
    const meta = document.createElement('div');
    meta.className = 'border-card-meta';
    meta.textContent = `${b.category} · ${paperById(b.paper).nama} · ${b.slots.length} slot`;

    const actions = document.createElement('div');
    actions.className = 'border-card-actions';

    const useBtn = document.createElement('button');
    useBtn.type = 'button';
    useBtn.className = 'btn btn-sm';
    useBtn.style.flex = '1';
    useBtn.textContent = state.activeBorder?.id === b.id ? 'Dipilih' : 'Pakai';
    useBtn.addEventListener('click', () => {
      state.activeBorder = clone(b);
      go('camera');
    });

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn-sm';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => {
      state.activeBorder = clone(b);
      go('studio');
    });

    const favBtn = document.createElement('button');
    favBtn.type = 'button';
    favBtn.className = 'btn btn-sm btn-icon';
    favBtn.setAttribute('aria-label', favs.has(b.id) ? 'Hapus dari favorit' : 'Tambah ke favorit');
    favBtn.textContent = favs.has(b.id) ? '★' : '☆';
    favBtn.addEventListener('click', async () => {
      const next = new Set(state.settings.favoriteBorderIds ?? []);
      if (next.has(b.id)) next.delete(b.id);
      else next.add(b.id);
      state.settings.favoriteBorderIds = Array.from(next);
      await localStore.saveSettings(state.settings);
      renderCatalog();
    });

    actions.append(useBtn, editBtn, favBtn);
    body.append(title, meta, actions);
    card.append(body);
    grid.append(card);
  });
}

/* ========================== CAMERA ========================== */
function requiredSlots() {
  return Math.max(1, state.activeBorder?.slots?.length ?? state.settings.shots ?? 4);
}

async function startCameraView() {
  const count = requiredSlots();
  if (state.shots.length !== count) {
    state.shots = Array.from({ length: count }, (_, i) => state.shots[i] ?? null);
    state.currentShotIndex = Math.max(0, state.shots.findIndex((s) => !s));
  }
  renderShotGrid();

  if (!camera) camera = new Camera($('#camera-video'));
  camera.mirrored = state.settings.mirrorCamera !== false;
  $('#cam-mirror-btn').textContent = `Cermin: ${camera.mirrored ? 'Aktif' : 'Nonaktif'}`;

  try {
    $('#cam-placeholder').hidden = true;
    $('#cam-status').textContent = 'Menyiapkan kamera…';
    await camera.start({ facing: camera.facing });
    camera.applyMirror();
    $('#camera-video').classList.toggle('no-mirror', !camera.mirrored);
    $('#cam-shutter').disabled = false;
    $('#cam-status').textContent = camera.label || 'Kamera aktif';
  } catch (err) {
    const info = describeCameraError(err);
    $('#cam-placeholder').hidden = false;
    $('#cam-placeholder-title').textContent = info.title;
    $('#cam-placeholder-msg').textContent = info.message;
    $('#cam-shutter').disabled = true;
    $('#cam-status').textContent = info.title;
  }
}

function renderShotGrid() {
  const total = requiredSlots();
  const filled = state.shots.filter(Boolean).length;
  $('#cam-shot-progress').textContent = `${filled} / ${total}`;
  $('#cam-title').textContent = filled >= total
    ? 'Semua pose lengkap'
    : `Pose ${state.currentShotIndex + 1} dari ${total}`;
  $('#cam-to-result').disabled = filled === 0;
  $('#cam-meta-kicker').textContent = `${paperById(state.paperId).nama} · ${state.activeBorder?.name || 'Border'}`;

  const grid = $('#cam-shot-grid');
  grid.replaceChildren();
  for (let i = 0; i < total; i += 1) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `shot-slot${i === state.currentShotIndex ? ' is-current' : ''}`;
    btn.setAttribute('aria-label', state.shots[i] ? `Ulang pose ${i + 1}` : `Pose ${i + 1} kosong`);
    if (state.shots[i]) {
      const img = document.createElement('img');
      img.src = state.shots[i].toDataURL('image/jpeg', 0.6);
      img.alt = `Pose ${i + 1}`;
      btn.append(img);
    } else {
      btn.textContent = `Pose ${i + 1}`;
    }
    btn.addEventListener('click', () => {
      if (!state.settings.allowRetake && state.shots[i]) {
        toast('Operator menonaktifkan fitur ulang foto.');
        return;
      }
      state.currentShotIndex = i;
      renderShotGrid();
    });
    grid.append(btn);
  }
}

async function runCountdownAndCapture() {
  if (state.capturing || !camera?.ready) return;
  state.capturing = true;
  const cd = $('#cam-countdown');
  cd.hidden = false;

  const totalSec = Math.max(1, Math.min(10, Number(state.settings.countdown) || 3));
  for (let s = totalSec; s >= 1; s -= 1) {
    cd.textContent = String(s);
    sound.beep(s === 1);
    await new Promise((r) => setTimeout(r, 900));
  }
  cd.hidden = true;

  if (state.settings.screenLight !== false) {
    const flash = $('#screen-flash');
    flash.classList.add('is-on');
    setTimeout(() => flash.classList.remove('is-on'), 180);
  }
  sound.shutter();

  try {
    const captured = camera.capture();
    state.shots[state.currentShotIndex] = captured;
    const nextEmpty = state.shots.findIndex((s) => !s);
    if (nextEmpty !== -1) state.currentShotIndex = nextEmpty;
    renderShotGrid();
    if (nextEmpty === -1) {
      sound.cheer();
      toast('Semua pose selesai! Siap melihat hasil.');
    }
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    state.capturing = false;
  }
}

/* ========================== RESULT & EXPORT ========================== */
let currentResultCanvas = null;

function populateResultControls() {
  // Border dropdown
  const bSel = $('#res-border-select');
  bSel.replaceChildren(...enabledBorders().map((b) => new Option(`${b.name} (${b.category})`, b.id)));
  bSel.value = state.activeBorder?.id || BUILTIN_BORDERS[0].id;

  $('#res-tok-paper').value = state.activeBorder?.tokens?.paper || '#F7F7F5';
  $('#res-tok-ink').value = state.activeBorder?.tokens?.ink || '#161614';
  $('#res-tok-accent').value = state.activeBorder?.tokens?.accent || '#B83B28';
  $('#res-var-acara').value = state.customVars.acara || state.settings.eventName || '';
  $('#res-var-tanggal').value = state.customVars.tanggal || state.settings.eventDate || '';
  $('#res-var-quote').value = state.customVars.quote || state.settings.quote || '';

  // Filters
  const fGrid = $('#res-filter-grid');
  fGrid.replaceChildren();
  [...FILTERS_V2, ...state.customFilterPresets].forEach((f) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `seg-btn${state.filterId === f.id ? ' is-active' : ''}`;
    btn.textContent = f.nama;
    btn.addEventListener('click', () => {
      state.filterId = f.id;
      populateResultControls();
      renderResult();
    });
    fGrid.append(btn);
  });

  // Stickers
  const sGrid = $('#res-sticker-grid');
  if (!sGrid.children.length) {
    STICKERS.forEach((st) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sticker-btn';
      const cv = document.createElement('canvas');
      cv.width = 48; cv.height = 48;
      drawSticker(cv.getContext('2d'), st.id, 2, 2, 44);
      const lbl = document.createElement('span');
      lbl.textContent = st.nama;
      btn.append(cv, lbl);
      btn.addEventListener('click', () => addOverlay({ type: 'sticker', stickerId: st.id }));
      sGrid.append(btn);
    });
  }
}

async function renderResult({ fullDpi = false } = {}) {
  if (!state.activeBorder) state.activeBorder = clone(BUILTIN_BORDERS[0]);
  const paper = paperById(state.paperId);
  const mode = multiModeFor(state.paperId, state.multiModeId);
  $('#result-meta-kicker').textContent =
    `${paper.nama}${mode.id !== 'single' ? ` · ${mode.nama}` : ''} · ${paper.width} × ${paper.height} px · 300 DPI`;

  const shots = state.shots.some(Boolean) ? state.shots.filter(Boolean) : getSampleShots();
  const canvas = await renderSheet({
    paperId: state.paperId,
    multiModeId: state.multiModeId,
    border: state.activeBorder,
    shots,
    filter: filterV2ById(state.filterId, state.customFilterPresets),
    adjust: state.adjust,
    filterIntensity: state.filterIntensity,
    vars: activeVars(),
    overlays: state.overlays,
    logoDataUrl: state.settings.logoDataUrl,
    scale: fullDpi ? 1 : Math.min(1, 900 / Math.max(paper.width, paper.height)),
  });

  if (fullDpi) return canvas;
  currentResultCanvas = canvas;
  const display = $('#result-canvas');
  display.width = canvas.width;
  display.height = canvas.height;
  display.getContext('2d').drawImage(canvas, 0, 0);
  syncOverlayTools();
  return canvas;
}

function addOverlay(spec) {
  if (state.overlays.length >= 12) {
    toast('Maksimal 12 hiasan per foto.', 'error');
    return;
  }
  const ov = {
    id: `ov-${Date.now().toString(36)}`,
    x: 0.5,
    y: 0.5,
    size: 0.14,
    rotation: 0,
    color: 'putih',
    ...spec,
  };
  state.overlays.push(ov);
  state.selectedOverlayId = ov.id;
  renderResult();
}

function syncOverlayTools() {
  const ov = state.overlays.find((o) => o.id === state.selectedOverlayId);
  const tools = $('#res-overlay-tools');
  const empty = $('#res-overlay-empty');
  tools.hidden = !ov;
  if (empty) empty.hidden = Boolean(ov);
  if (ov) {
    const pct = Math.round((ov.size || 0.14) * 100);
    $('#ov-size').value = pct;
    $('#ov-size-val').textContent = `${pct}%`;
  }
}

function bindOverlayDrag() {
  const cv = $('#result-canvas');
  let drag = null;
  cv.addEventListener('pointerdown', (e) => {
    if (!state.overlays.length) return;
    const rect = cv.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * cv.width;
    const py = ((e.clientY - rect.top) / rect.height) * cv.height;
    const ctx = cv.getContext('2d');
    const layout = { width: cv.width, height: cv.height };
    const hit = state.overlays.slice().reverse().find((o) => hitTestOverlay(ctx, layout, o, px, py));
    if (hit) {
      state.selectedOverlayId = hit.id;
      drag = { id: hit.id, ox: hit.x - px / cv.width, oy: hit.y - py / cv.height };
      cv.setPointerCapture(e.pointerId);
      syncOverlayTools();
    } else {
      state.selectedOverlayId = null;
      syncOverlayTools();
    }
  });
  cv.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const ov = state.overlays.find((o) => o.id === drag.id);
    if (!ov) return;
    const rect = cv.getBoundingClientRect();
    ov.x = Math.max(0.04, Math.min(0.96, ((e.clientX - rect.left) / rect.width) + drag.ox));
    ov.y = Math.max(0.04, Math.min(0.96, ((e.clientY - rect.top) / rect.height) + drag.oy));
    renderResult();
  });
  cv.addEventListener('pointerup', () => { drag = null; });
}

/* ========================== PRINT HELPER ========================== */
function printCanvasWithPaper(canvas, paperId) {
  const paper = paperById(paperId);
  const frame = $('#print-frame');
  const doc = frame.contentDocument;
  const data = canvas.toDataURL('image/png');
  if (!data.startsWith('data:image/png;base64,')) {
    toast('Data gambar cetak tidak valid.', 'error');
    return;
  }
  doc.replaceChildren();
  const html = doc.createElement('html');
  const head = doc.createElement('head');
  const meta = doc.createElement('meta');
  meta.setAttribute('charset', 'utf-8');
  const style = doc.createElement('style');
  const wMm = Number(paper.lebarMm) || 100;
  const hMm = Number(paper.tinggiMm) || 150;
  style.textContent = `@page{size:${wMm}mm ${hMm}mm;margin:0}html,body{margin:0;padding:0;background:#fff}img{display:block;width:100%;height:auto;max-height:100vh;object-fit:contain}`;
  head.append(meta, style);
  const body = doc.createElement('body');
  const img = doc.createElement('img');
  img.src = data;
  img.alt = 'Cetakan Vinbox';
  body.append(img);
  html.append(head, body);
  doc.append(html);
  setTimeout(() => {
    try {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    } catch {
      toast('Browser memblokir cetak langsung. Unduh PDF/PNG untuk mencetak.', 'error');
    }
  }, 150);
}

/* ========================== GALLERY (INDEXEDDB) ========================== */
async function renderGallery() {
  const wrap = $('#gallery-content');
  state.photos = await localStore.listPhotos();
  wrap.replaceChildren();

  if (!state.photos.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const h3 = document.createElement('h3');
    h3.textContent = 'Galeri masih kosong';
    const p = document.createElement('p');
    p.textContent = 'Foto yang Anda simpan akan bertahan di perangkat ini meskipun halaman dimuat ulang.';
    const btn = document.createElement('button');
    btn.className = 'btn btn-primary';
    btn.type = 'button';
    btn.textContent = 'Mulai Sesi Foto';
    btn.addEventListener('click', () => go('catalog'));
    empty.append(h3, p, btn);
    wrap.append(empty);
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'gallery-grid';
  for (const item of state.photos) {
    const card = document.createElement('article');
    card.className = 'gallery-card';

    const thumb = document.createElement('div');
    thumb.className = 'gallery-thumb';
    const img = document.createElement('img');
    const thumbUrl = URL.createObjectURL(item.thumbBlob || item.renderedBlob);
    img.src = thumbUrl;
    img.alt = `Foto ${item.borderName}`;
    img.onload = () => setTimeout(() => URL.revokeObjectURL(thumbUrl), 5000);
    thumb.append(img);

    const body = document.createElement('div');
    body.className = 'gallery-body';
    const title = document.createElement('strong');
    title.textContent = item.borderName || 'Foto';
    const meta = document.createElement('span');
    meta.className = 'micro';
    const paper = paperById(item.paperSizeId);
    const modeLabel = item.multiModeId && item.multiModeId !== 'single' ? ` · ${multiModeFor(item.paperSizeId, item.multiModeId).nama}` : '';
    const dt = new Intl.DateTimeFormat('id-ID', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(item.createdAt));
    meta.textContent = `${paper.nama}${modeLabel} · ${dt}`;

    const actions = document.createElement('div');
    actions.className = 'gallery-actions';

    // Cetak memakai kertas ASLI foto (memperbaiki temuan P0 #4!)
    const printBtn = document.createElement('button');
    printBtn.type = 'button'; printBtn.className = 'btn btn-sm'; printBtn.textContent = 'Cetak';
    printBtn.addEventListener('click', async () => {
      const bmp = await createImageBitmap(item.renderedBlob);
      const c = document.createElement('canvas');
      c.width = bmp.width; c.height = bmp.height;
      c.getContext('2d').drawImage(bmp, 0, 0);
      bmp.close();
      printCanvasWithPaper(c, item.paperSizeId);
    });

    const editBtn = document.createElement('button');
    editBtn.type = 'button'; editBtn.className = 'btn btn-sm'; editBtn.textContent = 'Edit Ulang';
    editBtn.addEventListener('click', async () => {
      state.paperId = item.paperSizeId;
      state.multiModeId = item.multiModeId || 'single';
      state.activeBorder = clone(item.borderSnapshot);
      state.filterId = item.filterId || 'normal';
      state.adjust = { ...DEFAULT_ADJUST, ...(item.adjust || {}) };
      state.overlays = clone(item.overlays || []);
      // Restore shots from saved dataURLs
      const restored = [];
      for (const src of item.shotDataUrls || []) {
        const i = new Image();
        await new Promise((res) => { i.onload = res; i.onerror = res; i.src = src; });
        restored.push(i);
      }
      state.shots = restored;
      populateResultControls();
      go('result');
      toast('Mode edit ulang aktif. Simpan akan membuat foto baru.');
    });

    const dlBtn = document.createElement('button');
    dlBtn.type = 'button'; dlBtn.className = 'btn btn-sm'; dlBtn.textContent = 'Unduh';
    dlBtn.addEventListener('click', () => {
      downloadBlob(item.renderedBlob, `vinbox-${item.paperSizeId}-${item.id.slice(0, 8)}.png`);
    });

    const qrBtn = document.createElement('button');
    qrBtn.type = 'button'; qrBtn.className = 'btn btn-sm'; qrBtn.textContent = 'QR';
    qrBtn.addEventListener('click', () => openQrDialog(item.renderedBlob, paper.nama, item.borderName));

    const delBtn = document.createElement('button');
    delBtn.type = 'button'; delBtn.className = 'btn btn-sm btn-danger'; delBtn.textContent = 'Hapus';
    delBtn.addEventListener('click', async () => {
      await localStore.deletePhoto(item.id);
      toast('Foto dihapus dari perangkat.');
      renderGallery();
    });

    actions.append(printBtn, editBtn, dlBtn, qrBtn, delBtn);
    body.append(title, meta, actions);
    card.append(thumb, body);
    grid.append(card);
  }
  wrap.append(grid);
}

/* ========================== QR SHARE (EXPRESS SERVER, 24H) ========================== */
let pendingQrPayload = null;

function openQrDialog(blob, paperName, borderName) {
  pendingQrPayload = { blob, paperName, borderName };
  state.activeShareToken = null;
  state.activeShareSecret = null;
  $('#qr-consent-pane').hidden = false;
  $('#qr-ready-pane').hidden = true;
  $('#qr-dialog').showModal();
}

function drawQrCode(canvas, text) {
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const ctx = canvas.getContext('2d');
  const quiet = 4;
  const cell = Math.floor(canvas.width / (count + quiet * 2));
  const size = cell * (count + quiet * 2);
  const off = Math.floor((canvas.width - size) / 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#161614';
  for (let r = 0; r < count; r += 1) {
    for (let c = 0; c < count; c += 1) {
      if (qr.isDark(r, c)) ctx.fillRect(off + (c + quiet) * cell, off + (r + quiet) * cell, cell, cell);
    }
  }
}

/* ========================== ADMIN PANEL (AUTO-LOCK + HASHED PIN) ========================== */
let adminUnlocked = false;

function lockAdmin() {
  adminUnlocked = false;
  $('#admin-pin-input').value = '';
  $('#admin-setup-pin').value = '';
  $('#admin-setup-confirm').value = '';
  $('#admin-new-pin').value = '';
  $('#admin-body').hidden = true;
}

function openAdminDialog() {
  lockAdmin();
  const hasPin = Boolean(state.settings.pinHash?.hash);
  $('#admin-setup-form').hidden = hasPin;
  $('#admin-pin-form').hidden = !hasPin;
  $('#admin-dialog').showModal();
}

function fillAdminForm() {
  const s = state.settings;
  $('#adm-theme').value = s.themeMode || 'light';
  $('#adm-accent').value = s.accent || '#B83B28';
  $('#adm-event-name').value = s.eventName || '';
  $('#adm-event-date').value = s.eventDate || '';
  $('#adm-welcome').value = s.welcomeText || '';
  $('#adm-shots').value = s.shots || 4;
  $('#adm-countdown').value = s.countdown || 3;
  $('#adm-idle').value = s.idleSeconds || 90;
  $('#adm-retention').value = s.retentionDays || 30;
  $('#adm-allow-retake').checked = s.allowRetake !== false;
  $('#adm-sound').checked = s.soundEnabled !== false;
  $('#adm-mirror').checked = s.mirrorCamera !== false;
  $('#adm-screen-light').checked = s.screenLight !== false;

  const pSel = $('#adm-default-paper');
  pSel.replaceChildren(...PAPERS.map((p) => new Option(p.nama, p.id)));
  pSel.value = s.defaultPaperId || '4r';

  const bSel = $('#adm-default-border');
  bSel.replaceChildren(...allBorders().map((b) => new Option(b.name, b.id)));
  bSel.value = s.defaultBorderId || BUILTIN_BORDERS[0].id;

  const list = $('#adm-border-list');
  list.replaceChildren();
  const disabled = new Set(s.disabledBorderIds ?? []);
  BUILTIN_BORDERS.forEach((b) => {
    const lbl = document.createElement('label');
    lbl.className = 'check-row';
    lbl.style.margin = '0';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !disabled.has(b.id);
    cb.dataset.borderId = b.id;
    lbl.append(cb, document.createTextNode(b.name));
    list.append(lbl);
  });
}

/* ========================== BIND EVENTS ========================== */
function bindEvents() {
  $$('[data-go]').forEach((el) => el.addEventListener('click', () => go(el.dataset.go)));
  $('#top-start-btn').addEventListener('click', () => go('catalog'));
  $('#catalog-to-camera').addEventListener('click', () => go('camera'));
  $('#cam-to-result').addEventListener('click', () => {
    populateResultControls();
    go('result');
  });

  $('#theme-toggle').addEventListener('click', async () => {
    state.settings.themeMode = state.settings.themeMode === 'dark' ? 'light' : 'dark';
    applyTheme();
    await localStore.saveSettings(state.settings);
  });

  $('#sound-toggle').addEventListener('click', async () => {
    state.settings.soundEnabled = state.settings.soundEnabled === false;
    applyTheme();
    await localStore.saveSettings(state.settings);
  });

  $('#fullscreen-btn').addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      toast('Layar penuh diblokir oleh browser/iframe.');
    }
  });

  // Search
  $('#border-search').addEventListener('input', (e) => {
    state.search = e.target.value;
    renderCatalog();
  });

  // Camera controls
  $('#cam-shutter').addEventListener('click', runCountdownAndCapture);
  $('#cam-retry-btn').addEventListener('click', startCameraView);
  $('#cam-mirror-btn').addEventListener('click', () => {
    if (!camera) return;
    camera.mirrored = !camera.mirrored;
    $('#camera-video').classList.toggle('no-mirror', !camera.mirrored);
    $('#cam-mirror-btn').textContent = `Cermin: ${camera.mirrored ? 'Aktif' : 'Nonaktif'}`;
  });
  $('#cam-flip-btn').addEventListener('click', async () => {
    try {
      await camera?.switchCamera();
      $('#cam-status').textContent = camera.label || 'Kamera diganti';
    } catch {
      toast('Tidak ada kamera lain yang ditemukan.');
    }
  });
  $('#cam-sample-btn').addEventListener('click', () => {
    const samples = getSampleShots();
    const total = requiredSlots();
    state.shots = Array.from({ length: total }, (_, i) => samples[i % samples.length]);
    renderShotGrid();
    toast('Foto contoh dimuat.');
  });
  $('#cam-reset-shots').addEventListener('click', () => {
    state.shots = Array.from({ length: requiredSlots() }, () => null);
    state.currentShotIndex = 0;
    renderShotGrid();
  });

  const handleUploadFiles = async (files) => {
    const list = Array.from(files || []).filter((f) => f.type.startsWith('image/'));
    for (const file of list) {
      try {
        const cv = await Camera.canvasFromFile(file);
        const idx = state.shots.findIndex((s) => !s);
        const target = idx === -1 ? state.currentShotIndex : idx;
        state.shots[target] = cv;
        state.currentShotIndex = Math.min(requiredSlots() - 1, target + 1);
      } catch (err) {
        toast(err.message, 'error');
      }
    }
    renderShotGrid();
  };
  $('#cam-upload-input').addEventListener('change', (e) => {
    handleUploadFiles(e.target.files);
    e.target.value = '';
  });
  const dz = $('#cam-dropzone');
  dz.addEventListener('dragover', (e) => e.preventDefault());
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    handleUploadFiles(e.dataTransfer?.files);
  });

  // Result tabs
  $$('[data-res-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.resTab;
      $$('[data-res-tab]').forEach((b) => b.classList.toggle('is-active', b === btn));
      $$('[data-res-pane]').forEach((p) => { p.hidden = p.dataset.resPane !== target; });
    });
  });

  // Result quick edit (<200 ms live preview)
  $('#res-border-select').addEventListener('change', (e) => {
    const found = allBorders().find((b) => b.id === e.target.value);
    if (found) {
      state.activeBorder = clone(found);
      populateResultControls();
      renderResult();
    }
  });
  for (const k of ['paper', 'ink', 'accent']) {
    $(`#res-tok-${k}`).addEventListener('input', (e) => {
      state.activeBorder.tokens[k] = e.target.value;
      renderResult();
    });
  }
  $('#res-var-acara').addEventListener('input', (e) => { state.customVars.acara = e.target.value; renderResult(); });
  $('#res-var-tanggal').addEventListener('input', (e) => { state.customVars.tanggal = e.target.value; renderResult(); });
  $('#res-var-quote').addEventListener('input', (e) => { state.customVars.quote = e.target.value; renderResult(); });
  $('#res-open-in-studio').addEventListener('click', () => go('studio'));

  // Filter sliders
  $('#res-intensity').addEventListener('input', (e) => {
    state.filterIntensity = Number(e.target.value);
    $('#res-intensity-val').textContent = `${Math.round(state.filterIntensity * 100)}%`;
    renderResult();
  });
  const bindAdj = (id, key, suffix = '') => {
    $(`#${id}`).addEventListener('input', (e) => {
      state.adjust[key] = Number(e.target.value);
      $(`#${id}-val`).textContent = `${e.target.value}${suffix}`;
      renderResult();
    });
  };
  bindAdj('adj-bright', 'brightness', '%');
  bindAdj('adj-contrast', 'contrast', '%');
  bindAdj('adj-sat', 'saturate', '%');
  bindAdj('adj-warm', 'warmth', '');
  bindAdj('adj-grain', 'grain', '');

  $('#adj-reset-btn').addEventListener('click', () => {
    state.adjust = { ...DEFAULT_ADJUST };
    $('#adj-bright').value = 100; $('#adj-bright-val').textContent = '100%';
    $('#adj-contrast').value = 100; $('#adj-contrast-val').textContent = '100%';
    $('#adj-sat').value = 100; $('#adj-sat-val').textContent = '100%';
    $('#adj-warm').value = 0; $('#adj-warm-val').textContent = '0';
    $('#adj-grain').value = 0; $('#adj-grain-val').textContent = '0';
    renderResult();
  });

  $('#save-filter-preset-btn').addEventListener('click', async () => {
    const base = filterV2ById(state.filterId, state.customFilterPresets);
    const preset = {
      id: `fp-${Date.now().toString(36)}`,
      nama: `${base.nama} Kustom`,
      css: `brightness(${(state.adjust.brightness / 100).toFixed(2)}) contrast(${(state.adjust.contrast / 100).toFixed(2)}) saturate(${(state.adjust.saturate / 100).toFixed(2)})`,
      tint: base.tint,
      vignette: base.vignette,
      grain: (base.grain || 0) + state.adjust.grain / 100,
      createdAt: new Date().toISOString(),
    };
    state.customFilterPresets.push(preset);
    await localStore.savePreset({ ...preset, kind: 'filter' });
    populateResultControls();
    toast(`Preset filter "${preset.nama}" disimpan.`);
  });

  // Overlay text & tools
  $('#res-text-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('#res-text-input').value.trim();
    if (!text) return;
    addOverlay({ type: 'text', text, size: 0.08 });
    $('#res-text-input').value = '';
  });
  $('#ov-size').addEventListener('input', (e) => {
    const ov = state.overlays.find((o) => o.id === state.selectedOverlayId);
    if (!ov) return;
    ov.size = Number(e.target.value) / 100;
    $('#ov-size-val').textContent = `${e.target.value}%`;
    renderResult();
  });
  $('#ov-rot-left').addEventListener('click', () => {
    const ov = state.overlays.find((o) => o.id === state.selectedOverlayId);
    if (ov) { ov.rotation = (ov.rotation || 0) - 15; renderResult(); }
  });
  $('#ov-rot-right').addEventListener('click', () => {
    const ov = state.overlays.find((o) => o.id === state.selectedOverlayId);
    if (ov) { ov.rotation = (ov.rotation || 0) + 15; renderResult(); }
  });
  $('#ov-delete').addEventListener('click', () => {
    state.overlays = state.overlays.filter((o) => o.id !== state.selectedOverlayId);
    state.selectedOverlayId = null;
    renderResult();
  });
  bindOverlayDrag();

  // Save to IndexedDB Gallery
  $('#res-save-gallery').addEventListener('click', async () => {
    toast('Menyimpan ke galeri perangkat…');
    const full = await renderResult({ fullDpi: true });
    const paper = paperById(state.paperId);
    const exp = await buildExport(full, paper, 'png');
    const thumbBlob = await makeThumbnail(full, 520);
    const shots = (state.shots.some(Boolean) ? state.shots.filter(Boolean) : getSampleShots())
      .map((s) => {
        const c = document.createElement('canvas');
        const scale = Math.min(1, 640 / Math.max(s.width, s.height));
        c.width = Math.round(s.width * scale);
        c.height = Math.round(s.height * scale);
        c.getContext('2d').drawImage(s, 0, 0, c.width, c.height);
        return c.toDataURL('image/jpeg', 0.72);
      });

    await localStore.savePhoto({
      id: `foto-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
      paperSizeId: state.paperId,
      multiModeId: state.multiModeId,
      borderName: state.activeBorder.name,
      borderSnapshot: clone(state.activeBorder),
      filterId: state.filterId,
      adjust: clone(state.adjust),
      overlays: clone(state.overlays),
      shotDataUrls: shots,
      renderedBlob: exp.blob,
      thumbBlob,
    });
    state.settings.sessionCounter = (state.settings.sessionCounter || 1) + 1;
    await localStore.saveSettings(state.settings);
    toast('Tersimpan di Galeri perangkat!');
  });

  // Exports
  const doExport = async (format) => {
    toast(`Menyiapkan ${format.toUpperCase()} 300 DPI…`);
    const full = await renderResult({ fullDpi: true });
    const paper = paperById(state.paperId);
    const out = await buildExport(full, paper, format);
    downloadBlob(out.blob, out.filename);
    toast(`${format.toUpperCase()} siap diunduh.`);
  };
  $('#exp-png').addEventListener('click', () => doExport('png'));
  $('#exp-jpg').addEventListener('click', () => doExport('jpg'));
  $('#exp-pdf').addEventListener('click', () => doExport('pdf'));
  $('#exp-print').addEventListener('click', async () => {
    const full = await renderResult({ fullDpi: true });
    printCanvasWithPaper(full, state.paperId);
  });

  const doGif = async (boomerang) => {
    toast(boomerang ? 'Membuat Boomerang berbingkai…' : 'Membuat GIF berbingkai…');
    try {
      const shots = state.shots.some(Boolean) ? state.shots.filter(Boolean) : getSampleShots();
      const blob = await makeFramedGif({
        border: state.activeBorder,
        shots,
        filter: filterV2ById(state.filterId, state.customFilterPresets),
        adjust: state.adjust,
        filterIntensity: state.filterIntensity,
        vars: activeVars(),
        overlays: state.overlays,
        logoDataUrl: state.settings.logoDataUrl,
        boomerang,
      });
      downloadBlob(blob, `vinbox-${boomerang ? 'boomerang' : 'gif'}.gif`);
      toast(boomerang ? 'Boomerang selesai diunduh.' : 'GIF berbingkai selesai diunduh.');
    } catch (err) {
      toast(err.message, 'error');
    }
  };
  $('#exp-gif').addEventListener('click', () => doGif(false));
  $('#exp-boomerang').addEventListener('click', () => doGif(true));

  // QR Share (opt-in Express server upload)
  $('#exp-qr').addEventListener('click', async () => {
    const full = await renderResult({ fullDpi: true });
    const paper = paperById(state.paperId);
    const exp = await buildExport(full, paper, 'png');
    openQrDialog(exp.blob, paper.nama, state.activeBorder.name);
  });
  $('#qr-confirm-upload').addEventListener('click', async () => {
    if (!pendingQrPayload) return;
    const btn = $('#qr-confirm-upload');
    btn.disabled = true;
    btn.textContent = 'Mengunggah…';
    try {
      const form = new FormData();
      form.append('file', pendingQrPayload.blob, 'vinbox.png');
      form.append('paperName', pendingQrPayload.paperName);
      form.append('borderName', pendingQrPayload.borderName);
      const res = await fetch('/api/shares', { method: 'POST', body: form });
      if (!res.ok) throw new Error('Gagal membuat tautan QR.');
      const data = await res.json();
      state.activeShareToken = data.token;
      state.activeShareSecret = data.deleteSecret || null;
      $('#qr-consent-pane').hidden = true;
      $('#qr-ready-pane').hidden = false;
      $('#qr-url-text').textContent = data.url;
      drawQrCode($('#qr-canvas'), data.url);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Setuju & Buat Tautan QR';
    }
  });
  $('#qr-copy-btn').addEventListener('click', async () => {
    const url = $('#qr-url-text').textContent;
    await navigator.clipboard?.writeText(url).catch(() => {});
    toast('Tautan disalin.');
  });
  $('#qr-revoke-btn').addEventListener('click', async () => {
    if (!state.activeShareToken) return;
    await fetch(`/api/shares/${encodeURIComponent(state.activeShareToken)}`, {
      method: 'DELETE',
      headers: state.activeShareSecret ? { 'X-Share-Secret': state.activeShareSecret } : {},
    }).catch(() => {});
    state.activeShareToken = null;
    state.activeShareSecret = null;
    $('#qr-dialog').close();
    toast('Tautan QR dihapus.');
  });

  // Dialog close handlers (ALWAYS auto-lock admin!)
  $$('[data-close-dialog]').forEach((btn) => btn.addEventListener('click', () => btn.closest('dialog')?.close()));
  $$('dialog').forEach((dlg) => {
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  });
  $('#admin-dialog').addEventListener('close', lockAdmin);
  $('#admin-dialog').addEventListener('cancel', lockAdmin);

  // Admin panel flow
  $('#admin-open-btn').addEventListener('click', openAdminDialog);
  $('#admin-setup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const p1 = $('#admin-setup-pin').value.trim();
    const p2 = $('#admin-setup-confirm').value.trim();
    if (!/^\d{4,8}$/.test(p1)) { toast('PIN harus 4–8 digit angka.', 'error'); return; }
    if (p1 !== p2) { toast('Konfirmasi PIN tidak sama.', 'error'); return; }
    state.settings.pinHash = await hashPin(p1);
    await localStore.saveSettings(state.settings);
    adminUnlocked = true;
    $('#admin-setup-form').hidden = true;
    $('#admin-body').hidden = false;
    fillAdminForm();
    toast('PIN operator dibuat dan dienkripsi.');
  });
  $('#admin-pin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const now = Date.now();
    const lockUntil = Number(state.settings.pinLockUntil) || 0;
    if (lockUntil > now) {
      const waitSec = Math.ceil((lockUntil - now) / 1000);
      toast(`Terlalu banyak percobaan salah. Coba lagi dalam ${waitSec} detik.`, 'error');
      return;
    }
    const rawPin = $('#admin-pin-input').value.trim();
    const ok = await verifyPin(rawPin, state.settings.pinHash);
    if (!ok) {
      const fails = (Number(state.settings.pinFailCount) || 0) + 1;
      state.settings.pinFailCount = fails;
      if (fails >= 5) {
        state.settings.pinLockUntil = now + Math.min(300_000, 30_000 * (fails - 4));
      }
      await localStore.saveSettings(state.settings);
      toast(
        fails >= 5
          ? 'PIN salah 5 kali. Panel dikunci sementara 30 detik.'
          : `PIN salah (${fails}/5).`,
        'error',
      );
      $('#admin-pin-input').value = '';
      return;
    }
    state.settings.pinFailCount = 0;
    state.settings.pinLockUntil = 0;
    // Tingkatkan otomatis hash PIN lama ke PBKDF2-HMAC-SHA-256
    if (state.settings.pinHash?.alg !== 'pbkdf2-sha256') {
      state.settings.pinHash = await hashPin(rawPin);
    }
    await localStore.saveSettings(state.settings);
    adminUnlocked = true;
    $('#admin-pin-form').hidden = true;
    $('#admin-body').hidden = false;
    fillAdminForm();
  });

  $$('[data-adm-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.admTab;
      $$('[data-adm-tab]').forEach((b) => b.classList.toggle('is-active', b === btn));
      $$('[data-adm-pane]').forEach((p) => { p.hidden = p.dataset.admPane !== target; });
    });
  });

  $('#adm-logo-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || file.size > 2 * 1024 * 1024) {
      toast('Ukuran logo maksimal 2 MB.', 'error');
      return;
    }
    const r = new FileReader();
    r.onload = () => {
      state.settings.logoDataUrl = String(r.result);
      toast('Logo siap dipakai setelah disimpan.');
    };
    r.readAsDataURL(file);
  });
  $('#adm-clear-logo').addEventListener('click', () => {
    state.settings.logoDataUrl = '';
    toast('Logo dihapus setelah disimpan.');
  });

  $('#adm-save-btn').addEventListener('click', async () => {
    if (!adminUnlocked) return;
    const disabled = [];
    $$('#adm-border-list input[type="checkbox"]').forEach((cb) => {
      if (!cb.checked) disabled.push(cb.dataset.borderId);
    });
    const newPin = $('#adm-new-pin').value.trim();
    if (newPin) {
      if (!/^\d{4,8}$/.test(newPin)) { toast('PIN baru harus 4–8 digit angka.', 'error'); return; }
      state.settings.pinHash = await hashPin(newPin);
    }
    Object.assign(state.settings, {
      themeMode: $('#adm-theme').value,
      accent: $('#adm-accent').value,
      eventName: $('#adm-event-name').value.trim().slice(0, 32) || 'Vinbox Studio',
      eventDate: $('#adm-event-date').value.trim().slice(0, 28),
      welcomeText: $('#adm-welcome').value.trim().slice(0, 180),
      shots: Math.min(6, Math.max(1, Number($('#adm-shots').value) || 4)),
      countdown: Math.min(10, Math.max(1, Number($('#adm-countdown').value) || 3)),
      idleSeconds: Math.min(600, Math.max(20, Number($('#adm-idle').value) || 90)),
      retentionDays: Math.min(365, Math.max(1, Number($('#adm-retention').value) || 30)),
      allowRetake: $('#adm-allow-retake').checked,
      soundEnabled: $('#adm-sound').checked,
      mirrorCamera: $('#adm-mirror').checked,
      screenLight: $('#adm-screen-light').checked,
      defaultPaperId: $('#adm-default-paper').value,
      defaultBorderId: $('#adm-default-border').value,
      disabledBorderIds: disabled,
    });
    await localStore.saveSettings(state.settings);
    applyTheme();
    $('#admin-dialog').close();
    toast('Pengaturan disimpan & panel terkunci.');
    if (state.view === 'home') renderHomePreview();
    if (state.view === 'catalog') renderCatalog();
  });

  $('#adm-export-preset').addEventListener('click', () => {
    const { pinHash, ...safeSettings } = state.settings;
    const preset = {
      schema: 1,
      type: 'vinbox-event-preset',
      exportedAt: new Date().toISOString(),
      settings: safeSettings,
      customBorders: state.customBorders,
      customFilterPresets: state.customFilterPresets,
    };
    const blob = new Blob([JSON.stringify(preset, null, 2)], { type: 'application/json' });
    downloadBlob(blob, 'vinbox-preset-acara.json');
    toast('Preset acara diunduh (tanpa PIN).');
  });

  $('#adm-import-preset').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed.type !== 'vinbox-event-preset' && parsed.type !== 'photobox-event-preset') throw new Error('Format preset tidak valid.');
      if (parsed.settings && typeof parsed.settings === 'object' && !Array.isArray(parsed.settings)) {
        const s = parsed.settings;
        const safeTheme = s.themeMode === 'dark' ? 'dark' : 'light';
        const safeAccent = /^#[0-9a-f]{6}$/i.test(String(s.accent ?? '')) ? s.accent : DEFAULT_SETTINGS.accent;
        const safeLogo = typeof s.logoDataUrl === 'string' && /^data:image\/(?:png|jpeg|webp);base64,/i.test(s.logoDataUrl) && s.logoDataUrl.length < 2_800_000
          ? s.logoDataUrl
          : '';
        state.settings = {
          ...state.settings,
          themeMode: safeTheme,
          accent: safeAccent,
          eventName: String(s.eventName ?? DEFAULT_SETTINGS.eventName).slice(0, 32),
          eventDate: String(s.eventDate ?? '').slice(0, 28),
          welcomeText: String(s.welcomeText ?? DEFAULT_SETTINGS.welcomeText).slice(0, 180),
          logoDataUrl: safeLogo,
          shots: Math.min(6, Math.max(1, Number(s.shots) || DEFAULT_SETTINGS.shots)),
          countdown: Math.min(10, Math.max(1, Number(s.countdown) || DEFAULT_SETTINGS.countdown)),
          idleSeconds: Math.min(600, Math.max(20, Number(s.idleSeconds) || DEFAULT_SETTINGS.idleSeconds)),
          retentionDays: Math.min(365, Math.max(1, Number(s.retentionDays) || DEFAULT_SETTINGS.retentionDays)),
          allowRetake: Boolean(s.allowRetake),
          soundEnabled: Boolean(s.soundEnabled),
          mirrorCamera: Boolean(s.mirrorCamera),
          screenLight: Boolean(s.screenLight),
          defaultPaperId: String(s.defaultPaperId ?? '4r').slice(0, 16),
          defaultBorderId: String(s.defaultBorderId ?? BUILTIN_BORDERS[0].id).slice(0, 64),
          disabledBorderIds: Array.isArray(s.disabledBorderIds)
            ? s.disabledBorderIds.filter((id) => typeof id === 'string').slice(0, 100)
            : [],
        };
        await localStore.saveSettings(state.settings);
      }
      if (Array.isArray(parsed.customBorders)) {
        for (const cb of parsed.customBorders) {
          const check = validateBorder(cb);
          if (check.valid) await localStore.saveCustomBorder(check.border);
        }
        state.customBorders = await localStore.listCustomBorders();
      }
      applyTheme();
      fillAdminForm();
      toast('Preset acara berhasil diterapkan.');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('#adm-wipe-all').addEventListener('click', async () => {
    if (!window.confirm('Hapus semua foto galeri, border kustom, preset, dan pengaturan di perangkat ini?')) return;
    await localStore.clearAll();
    state.settings = { ...DEFAULT_SETTINGS };
    state.customBorders = [];
    state.customFilterPresets = [];
    state.photos = [];
    applyTheme();
    $('#admin-dialog').close();
    go('home');
    toast('Semua data lokal telah dibersihkan.');
  });

  // Global keyboard & idle hooks
  ['pointerdown', 'keydown', 'touchstart'].forEach((evt) => window.addEventListener(evt, armIdle, { passive: true }));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Space' || e.code === 'Space') {
      if (state.view === 'camera' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        runCountdownAndCapture();
      }
    }
    if (state.view === 'result' && state.selectedOverlayId) {
      const ov = state.overlays.find((o) => o.id === state.selectedOverlayId);
      if (!ov) return;
      const step = e.shiftKey ? 0.04 : 0.015;
      if (e.key === 'ArrowLeft') { e.preventDefault(); ov.x = Math.max(0.03, ov.x - step); renderResult(); }
      if (e.key === 'ArrowRight') { e.preventDefault(); ov.x = Math.min(0.97, ov.x + step); renderResult(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); ov.y = Math.max(0.03, ov.y - step); renderResult(); }
      if (e.key === 'ArrowDown') { e.preventDefault(); ov.y = Math.min(0.97, ov.y + step); renderResult(); }
      if (e.key === 'Delete') {
        state.overlays = state.overlays.filter((o) => o.id !== ov.id);
        state.selectedOverlayId = null;
        renderResult();
      }
    }
  });
}

/* ========================== BOOTSTRAP ========================== */
async function init() {
  state.settings = await localStore.loadSettings();
  await localStore.purgeExpiredPhotos(state.settings.retentionDays || 30);
  state.customBorders = await localStore.listCustomBorders();
  const presets = await localStore.listPresets();
  state.customFilterPresets = presets.filter((p) => p.kind === 'filter');

  state.paperId = state.settings.defaultPaperId || '4r';
  state.activeBorder = clone(
    allBorders().find((b) => b.id === state.settings.defaultBorderId) ?? BUILTIN_BORDERS[0],
  );

  studio = createBorderStudio({
    getState: () => ({ shots: state.shots, settings: state.settings, vars: activeVars }),
    onSaveBorder: async (border) => {
      await localStore.saveCustomBorder(border);
      state.customBorders = await localStore.listCustomBorders();
      state.activeBorder = clone(border);
    },
    onUseBorder: (border) => {
      state.activeBorder = clone(border);
      state.paperId = border.paper || state.paperId;
      go('camera');
    },
    toast,
  });

  applyTheme();
  bindEvents();
  await renderHomePreview();
  armIdle();

  // Register offline-ready PWA Service Worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

init();
