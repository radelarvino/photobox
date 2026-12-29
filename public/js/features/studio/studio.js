/**
 * Border Studio controller — Editor lapisan JSON v1, Undo/Redo 50 langkah,
 * drag-and-drop kanvas dengan snap, impor PNG transparan Canva/Figma,
 * sanitasi SVG, audit margin/kontras, dan ekspor/impor .photoborder.
 */
import {
  ALLOWED_FONTS,
  auditBorder,
  CATEGORIES,
  MAX_ASSET_BYTES,
  sanitizeSvg,
  validateBorder,
} from '../borders/border-schema.js';
import { defaultSlotsFor, paperById, PAPERS } from '../papers/papers.js';
import { getSampleShots, renderDesignCanvas } from '../renderer/renderer.js';
import { detectTransparentSlots } from '../borders/slot-detect.js';
import { STICKERS } from '../renderer/overlays.js';

const clone = (obj) => JSON.parse(JSON.stringify(obj));
const MAX_HISTORY = 50;
const ORNAMENT_OPTIONS = [
  ...STICKERS.map((s) => ({ id: s.id, nama: s.nama })),
  { id: 'sprig', nama: 'Ranting Botani' },
  { id: 'spark', nama: 'Kilau Halus' },
];

export function createBorderStudio({ getState, onSaveBorder, onUseBorder, toast }) {
  const $ = (sel) => document.querySelector(sel);

  let draft = null;
  let selectedId = null;
  let history = [];
  let future = [];
  let useSessionShots = false;
  let dragging = null;

  function fillSelectOptions() {
    const catSel = $('#st-category');
    catSel.replaceChildren(...CATEGORIES.filter((c) => c !== 'Semua').map((c) => new Option(c, c)));

    const paperSel = $('#st-paper');
    paperSel.replaceChildren(...PAPERS.map((p) => new Option(`${p.nama} (${p.width}×${p.height})`, p.id)));

    const fontSel = $('#st-prop-font');
    fontSel.replaceChildren(...ALLOWED_FONTS.map((f) => new Option(f, f)));

    const assetSel = $('#st-prop-asset');
    assetSel.replaceChildren(...ORNAMENT_OPTIONS.map((o) => new Option(o.nama, o.id)));
  }

  function pushHistory() {
    if (!draft) return;
    history.push(clone(draft));
    if (history.length > MAX_HISTORY) history.shift();
    future = [];
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    $('#st-undo').disabled = history.length === 0;
    $('#st-redo').disabled = future.length === 0;
  }

  function loadBorder(border, { asCopy = false } = {}) {
    draft = clone(border);
    if (asCopy || draft.isBuiltin) {
      draft.id = `custom-${Date.now().toString(36)}`;
      draft.name = draft.isBuiltin ? `${draft.name} (Salinan)` : draft.name;
      draft.isBuiltin = false;
    }
    selectedId = draft.layers[0]?.id ?? null;
    history = [];
    future = [];
    syncForm();
    updateHistoryButtons();
    render();
  }

  function syncForm() {
    if (!draft) return;
    $('#st-name').value = draft.name;
    $('#st-category').value = CATEGORIES.includes(draft.category) ? draft.category : 'Kustom';
    $('#st-paper').value = draft.paper;
    $('#st-tok-paper').value = draft.tokens.paper;
    $('#st-tok-ink').value = draft.tokens.ink;
    $('#st-tok-accent').value = draft.tokens.accent;
    $('#st-bg-type').value = draft.background?.type ?? 'solid';
    $('#st-bg-asset').value = draft.background?.asset || 'kawung';
    $('#st-stroke-style').value = draft.stroke?.style ?? 'none';
    $('#st-stroke-width').value = draft.stroke?.width ?? 0;
    $('#st-slot-shape').value = draft.slots[0]?.shape ?? 'rect';
    $('#st-slot-radius').value = draft.slots[0]?.radius ?? 12;
    $('#st-canvas-info').textContent = `${draft.canvas.w} × ${draft.canvas.h} px · 300 DPI · ${draft.slots.length} slot`;
    renderLayerList();
    syncSelectedProps();
  }

  function syncSelectedProps() {
    const layer = draft?.layers.find((l) => l.id === selectedId);
    const box = $('#st-layer-props');
    const empty = $('#st-layer-empty');
    if (!layer) {
      box.hidden = true;
      if (empty) empty.hidden = false;
      return;
    }
    box.hidden = false;
    if (empty) empty.hidden = true;
    const isText = layer.type === 'text';
    const isOrn = layer.type === 'sticker' || layer.type === 'ornament';
    $('#st-prop-text-group').hidden = !isText;
    $('#st-prop-asset-group').hidden = !isOrn;

    if (isText) {
      $('#st-prop-value').value = layer.value ?? '';
      $('#st-prop-font').value = ALLOWED_FONTS.includes(layer.font) ? layer.font : 'DM Sans';
      $('#st-prop-size').value = layer.size ?? 28;
      $('#st-prop-spacing').value = layer.spacing ?? 0;
      $('#st-prop-curve').value = layer.curve ?? 0;
    }
    if (isOrn) {
      $('#st-prop-asset').value = layer.asset ?? 'star';
      $('#st-prop-orn-size').value = layer.size ?? 44;
      $('#st-prop-corners').checked = Boolean(layer.repeatCorners);
    }

    $('#st-prop-x').value = Math.round(layer.x ?? 0);
    $('#st-prop-y').value = Math.round(layer.y ?? 0);
    $('#st-prop-rot').value = Math.round(layer.rotation ?? 0);
    $('#st-prop-opacity').value = Number(layer.opacity ?? 1).toFixed(2);
    $('#st-prop-color').value = layer.color ?? '$ink';
  }

  function renderLayerList() {
    const list = $('#st-layer-list');
    list.replaceChildren();
    $('#st-layer-count').textContent = String(draft.layers.length);

    if (!draft.layers.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-slot-placeholder';
      const strong = document.createElement('strong');
      strong.textContent = 'Belum ada lapisan';
      empty.append(strong, document.createTextNode('Tambahkan teks, ornamen, garis, atau segel dari panel kiri.'));
      list.append(empty);
      return;
    }

    draft.layers.slice().reverse().forEach((layer) => {
      const row = document.createElement('div');
      row.className = `layer-item${layer.id === selectedId ? ' is-selected' : ''}`;
      const label = document.createElement('span');
      label.className = 'layer-item-label';
      const title = layer.type === 'text'
        ? `Teks: ${layer.value || '(kosong)'}`
        : layer.type === 'sticker' || layer.type === 'ornament'
          ? `Ornamen: ${layer.asset}`
          : layer.type === 'image'
            ? 'Gambar / PNG'
            : `Bentuk: ${layer.shape}`;
      label.textContent = layer.hidden ? `[Tersembunyi] ${title}` : title;
      row.append(label);

      const actions = document.createElement('div');
      actions.className = 'layer-item-actions';

      const up = document.createElement('button');
      up.type = 'button'; up.textContent = '↑'; up.title = 'Naikkan urutan';
      up.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = draft.layers.findIndex((l) => l.id === layer.id);
        if (idx < draft.layers.length - 1) {
          pushHistory();
          [draft.layers[idx], draft.layers[idx + 1]] = [draft.layers[idx + 1], draft.layers[idx]];
          renderLayerList();
          render();
        }
      });

      const hide = document.createElement('button');
      hide.type = 'button'; hide.textContent = layer.hidden ? '○' : '●'; hide.title = 'Tampilkan/sembunyikan';
      hide.addEventListener('click', (e) => {
        e.stopPropagation();
        pushHistory();
        layer.hidden = !layer.hidden;
        renderLayerList();
        render();
      });

      const lock = document.createElement('button');
      lock.type = 'button'; lock.textContent = layer.locked ? 'L' : 'U'; lock.title = layer.locked ? 'Buka kunci' : 'Kunci lapisan';
      lock.addEventListener('click', (e) => {
        e.stopPropagation();
        pushHistory();
        layer.locked = !layer.locked;
        renderLayerList();
      });

      const dup = document.createElement('button');
      dup.type = 'button'; dup.textContent = '+'; dup.title = 'Duplikat lapisan';
      dup.addEventListener('click', (e) => {
        e.stopPropagation();
        pushHistory();
        const copy = { ...clone(layer), id: `layer-${Date.now().toString(36)}`, x: (layer.x || 0) + 24, y: (layer.y || 0) + 24 };
        draft.layers.push(copy);
        selectedId = copy.id;
        renderLayerList();
        syncSelectedProps();
        render();
      });

      actions.append(up, hide, lock, dup);
      row.append(actions);
      row.addEventListener('click', () => {
        selectedId = layer.id;
        renderLayerList();
        syncSelectedProps();
        render();
      });
      list.append(row);
    });
  }

  function renderAudit() {
    const warnings = auditBorder(draft);
    const box = $('#st-audit-box');
    box.replaceChildren();
    if (!warnings.length) {
      box.className = 'audit-box is-ok';
      const strong = document.createElement('strong');
      strong.textContent = 'Audit Kualitas: ';
      box.append(strong, document.createTextNode('Margin aman 3 mm, posisi ornamen, dan kontras teks terlihat baik.'));
      return;
    }
    box.className = 'audit-box';
    const strong = document.createElement('strong');
    strong.textContent = `Audit Kualitas (${warnings.length} catatan)`;
    const ul = document.createElement('ul');
    warnings.slice(0, 5).forEach((w) => {
      const li = document.createElement('li');
      li.textContent = w.message;
      ul.append(li);
    });
    box.append(strong, ul);
  }

  async function render() {
    if (!draft) return;
    const state = getState();
    const shots = useSessionShots && state.shots.some(Boolean) ? state.shots.filter(Boolean) : getSampleShots();
    const previewScale = Math.min(1, 760 / Math.max(draft.canvas.w, draft.canvas.h));
    const rendered = await renderDesignCanvas({
      border: draft,
      shots,
      filter: { id: 'normal', css: 'none' },
      vars: state.vars(),
      logoDataUrl: state.settings.logoDataUrl,
      targetW: Math.round(draft.canvas.w * previewScale),
      targetH: Math.round(draft.canvas.h * previewScale),
      showGuides: true,
      selectedLayerId: selectedId,
    });
    const canvas = $('#studio-canvas');
    canvas.width = rendered.width;
    canvas.height = rendered.height;
    canvas.getContext('2d').drawImage(rendered, 0, 0);
    renderAudit();
  }

  function canvasPoint(event) {
    const canvas = $('#studio-canvas');
    const rect = canvas.getBoundingClientRect();
    const sx = draft.canvas.w / rect.width;
    const sy = draft.canvas.h / rect.height;
    return {
      x: (event.clientX - rect.left) * sx,
      y: (event.clientY - rect.top) * sy,
    };
  }

  function bindCanvasDrag() {
    const canvas = $('#studio-canvas');
    canvas.addEventListener('pointerdown', (e) => {
      if (!draft) return;
      const pt = canvasPoint(e);
      const hit = draft.layers.slice().reverse().find((l) => {
        if (l.hidden || l.locked) return false;
        const dx = Math.abs(pt.x - (l.x ?? 0));
        const dy = Math.abs(pt.y - (l.y ?? 0));
        const hw = Math.max(70, (l.w || (l.size || 48) * 2.2) / 2);
        const hh = Math.max(36, (l.h || (l.size || 48) * 1.4) / 2);
        return dx <= hw && dy <= hh;
      });
      if (hit) {
        selectedId = hit.id;
        pushHistory();
        dragging = { id: hit.id, ox: hit.x - pt.x, oy: hit.y - pt.y };
        canvas.setPointerCapture(e.pointerId);
        renderLayerList();
        syncSelectedProps();
        render();
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!dragging || !draft) return;
      const layer = draft.layers.find((l) => l.id === dragging.id);
      if (!layer) return;
      const pt = canvasPoint(e);
      let nx = pt.x + dragging.ox;
      let ny = pt.y + dragging.oy;
      // Snap to vertical/horizontal center lines within 12 px
      if (Math.abs(nx - draft.canvas.w / 2) < 12) nx = draft.canvas.w / 2;
      if (Math.abs(ny - draft.canvas.h / 2) < 12) ny = draft.canvas.h / 2;
      layer.x = Math.round(Math.max(0, Math.min(draft.canvas.w, nx)));
      layer.y = Math.round(Math.max(0, Math.min(draft.canvas.h, ny)));
      syncSelectedProps();
      render();
    });

    canvas.addEventListener('pointerup', () => { dragging = null; });
    canvas.addEventListener('pointercancel', () => { dragging = null; });
  }

  function mutate(fn, shouldPush = true) {
    if (!draft) return;
    if (shouldPush) pushHistory();
    fn();
    syncForm();
    render();
  }

  function bindControls() {
    fillSelectOptions();
    bindCanvasDrag();

    $('#st-undo').addEventListener('click', () => {
      if (!history.length) return;
      future.push(clone(draft));
      draft = history.pop();
      syncForm();
      updateHistoryButtons();
      render();
    });

    $('#st-redo').addEventListener('click', () => {
      if (!future.length) return;
      history.push(clone(draft));
      draft = future.pop();
      syncForm();
      updateHistoryButtons();
      render();
    });

    $('#st-name').addEventListener('input', (e) => { draft.name = e.target.value; });
    $('#st-category').addEventListener('change', (e) => mutate(() => { draft.category = e.target.value; }));
    $('#st-paper').addEventListener('change', (e) => mutate(() => {
      const p = paperById(e.target.value);
      draft.paper = p.id;
      draft.canvas = { w: p.width, h: p.height };
      draft.slots = defaultSlotsFor(p.width, p.height, draft.slots.length);
    }));

    for (const key of ['paper', 'ink', 'accent']) {
      $(`#st-tok-${key}`).addEventListener('input', (e) => {
        draft.tokens[key] = e.target.value;
        render();
      });
    }

    $('#st-bg-type').addEventListener('change', (e) => mutate(() => {
      draft.background = { ...draft.background, type: e.target.value };
    }));
    $('#st-bg-asset').addEventListener('change', (e) => mutate(() => {
      draft.background = { ...draft.background, asset: e.target.value };
    }));
    $('#st-stroke-style').addEventListener('change', (e) => mutate(() => {
      draft.stroke = { ...draft.stroke, style: e.target.value };
    }));
    $('#st-stroke-width').addEventListener('input', (e) => {
      draft.stroke = { ...draft.stroke, width: Number(e.target.value) || 0 };
      render();
    });
    $('#st-slot-shape').addEventListener('change', (e) => mutate(() => {
      draft.slots.forEach((s) => { s.shape = e.target.value; });
    }));
    $('#st-slot-radius').addEventListener('input', (e) => {
      const r = Number(e.target.value) || 0;
      draft.slots.forEach((s) => { s.radius = r; });
      render();
    });

    // Add elements
    $('#st-add-text').addEventListener('click', () => mutate(() => {
      const l = {
        id: `txt-${Date.now().toString(36)}`,
        type: 'text',
        value: '{acara}',
        x: Math.round(draft.canvas.w / 2),
        y: Math.round(draft.canvas.h * 0.9),
        size: 38,
        font: 'Bodoni Moda',
        weight: 600,
        align: 'center',
        spacing: 1,
        curve: 0,
        opacity: 1,
        color: '$ink',
      };
      draft.layers.push(l);
      selectedId = l.id;
    }));

    $('#st-add-ornament').addEventListener('click', () => mutate(() => {
      const l = {
        id: `orn-${Date.now().toString(36)}`,
        type: 'sticker',
        asset: 'sprig',
        x: Math.round(draft.canvas.w * 0.14),
        y: Math.round(draft.canvas.h * 0.9),
        size: 56,
        rotation: 0,
        opacity: 1,
        color: '$accent',
        repeatCorners: false,
      };
      draft.layers.push(l);
      selectedId = l.id;
    }));

    $('#st-add-rule').addEventListener('click', () => mutate(() => {
      const l = {
        id: `rule-${Date.now().toString(36)}`,
        type: 'shape',
        shape: 'line',
        x: Math.round(draft.canvas.w / 2),
        y: Math.round(draft.canvas.h * 0.11),
        w: Math.round(draft.canvas.w * 0.72),
        strokeWidth: 2,
        color: '$accent',
        opacity: 1,
      };
      draft.layers.push(l);
      selectedId = l.id;
    }));

    $('#st-add-seal').addEventListener('click', () => mutate(() => {
      const l = {
        id: `seal-${Date.now().toString(36)}`,
        type: 'shape',
        shape: 'seal',
        x: Math.round(draft.canvas.w * 0.86),
        y: Math.round(draft.canvas.h * 0.9),
        w: 68,
        h: 68,
        label: 'VB',
        color: '$accent',
        opacity: 1,
      };
      draft.layers.push(l);
      selectedId = l.id;
    }));

    $('#st-add-slot').addEventListener('click', () => mutate(() => {
      if (draft.slots.length >= 6) {
        toast('Maksimal 6 slot foto per border.', 'error');
        return;
      }
      draft.slots = defaultSlotsFor(draft.canvas.w, draft.canvas.h, draft.slots.length + 1);
    }));

    $('#st-del-slot').addEventListener('click', () => mutate(() => {
      if (draft.slots.length <= 1) return;
      draft.slots = defaultSlotsFor(draft.canvas.w, draft.canvas.h, draft.slots.length - 1);
    }));

    // Layer property inputs
    const updateLayer = (fn) => {
      const layer = draft?.layers.find((l) => l.id === selectedId);
      if (!layer) return;
      fn(layer);
      render();
      renderLayerList();
    };

    $('#st-prop-value').addEventListener('input', (e) => updateLayer((l) => { l.value = e.target.value; }));
    $('#st-prop-font').addEventListener('change', (e) => updateLayer((l) => { l.font = e.target.value; }));
    $('#st-prop-size').addEventListener('input', (e) => updateLayer((l) => { l.size = Math.max(8, Number(e.target.value) || 28); }));
    $('#st-prop-spacing').addEventListener('input', (e) => updateLayer((l) => { l.spacing = Number(e.target.value) || 0; }));
    $('#st-prop-curve').addEventListener('input', (e) => updateLayer((l) => { l.curve = Number(e.target.value) || 0; }));
    $('#st-prop-asset').addEventListener('change', (e) => updateLayer((l) => { l.asset = e.target.value; }));
    $('#st-prop-orn-size').addEventListener('input', (e) => updateLayer((l) => { l.size = Math.max(12, Number(e.target.value) || 44); }));
    $('#st-prop-corners').addEventListener('change', (e) => updateLayer((l) => { l.repeatCorners = e.target.checked; }));
    $('#st-prop-x').addEventListener('input', (e) => updateLayer((l) => { l.x = Number(e.target.value) || 0; }));
    $('#st-prop-y').addEventListener('input', (e) => updateLayer((l) => { l.y = Number(e.target.value) || 0; }));
    $('#st-prop-rot').addEventListener('input', (e) => updateLayer((l) => { l.rotation = Number(e.target.value) || 0; }));
    $('#st-prop-opacity').addEventListener('input', (e) => updateLayer((l) => { l.opacity = Math.min(1, Math.max(0.1, Number(e.target.value) || 1)); }));
    $('#st-prop-color').addEventListener('change', (e) => updateLayer((l) => { l.color = e.target.value; }));

    document.querySelectorAll('[data-insert-var]').forEach((btn) => {
      btn.addEventListener('click', () => {
        updateLayer((l) => {
          l.value = `${l.value ?? ''}${btn.dataset.insertVar}`.slice(0, 80);
          $('#st-prop-value').value = l.value;
        });
      });
    });

    $('#st-prop-delete').addEventListener('click', () => mutate(() => {
      draft.layers = draft.layers.filter((l) => l.id !== selectedId);
      selectedId = draft.layers[0]?.id ?? null;
    }));

    // Toggle sample / session photos
    $('#st-toggle-sample').addEventListener('click', (e) => {
      useSessionShots = !useSessionShots;
      e.currentTarget.textContent = useSessionShots ? 'Pakai Foto Contoh' : 'Pakai Foto Sesi';
      render();
    });

    $('#st-duplicate').addEventListener('click', () => {
      loadBorder(draft, { asCopy: true });
      toast('Border diduplikat.');
    });

    $('#st-save').addEventListener('click', async () => {
      const check = validateBorder(draft);
      if (!check.valid) {
        toast(check.errors[0], 'error');
        return;
      }
      await onSaveBorder(check.border);
      draft = clone(check.border);
      toast(`Border "${check.border.name}" tersimpan di perangkat.`);
    });

    $('#st-use-now').addEventListener('click', async () => {
      const check = validateBorder(draft);
      if (!check.valid) {
        toast(check.errors[0], 'error');
        return;
      }
      await onSaveBorder(check.border);
      onUseBorder(check.border);
    });

    // Export .photoborder JSON
    $('#st-export-file').addEventListener('click', () => {
      const check = validateBorder(draft);
      if (!check.valid) {
        toast(check.errors[0], 'error');
        return;
      }
      const blob = new Blob([JSON.stringify(check.border, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const slug = check.border.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'border';
      a.href = url;
      a.download = `${slug}.photoborder`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast('Berkas .photoborder diunduh.');
    });

    // Import .photoborder JSON
    $('#st-import-file').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (file.size > MAX_ASSET_BYTES * 2) {
        toast('Ukuran berkas .photoborder terlalu besar.', 'error');
        return;
      }
      try {
        const parsed = JSON.parse(await file.text());
        const check = validateBorder(parsed);
        if (!check.valid) {
          toast(check.errors[0], 'error');
          return;
        }
        check.border.isBuiltin = false;
        loadBorder(check.border);
        toast(`Impor "${check.border.name}" berhasil.`);
      } catch {
        toast('Berkas .photoborder tidak dapat dibaca.', 'error');
      }
    });

    // Import Transparent PNG (Canva / Figma) with auto slot detection
    $('#st-import-png').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (file.size > MAX_ASSET_BYTES) {
        toast('Batas ukuran PNG adalah 5 MB.', 'error');
        return;
      }
      const dataUrl = await new Promise((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.readAsDataURL(file);
      });
      try {
        const detected = await detectTransparentSlots(dataUrl);
        mutate(() => {
          draft.canvas = { w: Math.min(2480, detected.width), h: Math.min(3508, detected.height) };
          if (detected.slots.length > 0) {
            const sx = draft.canvas.w / detected.width;
            const sy = draft.canvas.h / detected.height;
            draft.slots = detected.slots.map((s) => ({
              ...s,
              x: Math.round(s.x * sx),
              y: Math.round(s.y * sy),
              w: Math.round(s.w * sx),
              h: Math.round(s.h * sy),
            }));
          }
          draft.layers.push({
            id: `png-${Date.now().toString(36)}`,
            type: 'image',
            imageData: dataUrl,
            x: Math.round(draft.canvas.w / 2),
            y: Math.round(draft.canvas.h / 2),
            w: draft.canvas.w,
            h: draft.canvas.h,
            rotation: 0,
            opacity: 1,
            locked: true,
          });
        });
        toast(detected.slots.length
          ? `${detected.slots.length} slot transparan terdeteksi otomatis.`
          : 'PNG terpasang. Sesuaikan posisi slot foto secara manual.');
      } catch (err) {
        toast(err.message, 'error');
      }
    });

    // Import SVG / image ornament with sanitization
    $('#st-import-svg').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (file.size > MAX_ASSET_BYTES) {
        toast('Batas ukuran aset adalah 5 MB.', 'error');
        return;
      }
      try {
        let dataUrl;
        if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
          const clean = sanitizeSvg(await file.text());
          dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(clean)}`;
        } else {
          dataUrl = await new Promise((resolve) => {
            const r = new FileReader();
            r.onload = () => resolve(String(r.result));
            r.readAsDataURL(file);
          });
        }
        mutate(() => {
          const l = {
            id: `img-${Date.now().toString(36)}`,
            type: 'image',
            imageData: dataUrl,
            x: Math.round(draft.canvas.w / 2),
            y: Math.round(draft.canvas.h * 0.88),
            w: Math.round(draft.canvas.w * 0.25),
            h: Math.round(draft.canvas.w * 0.25),
            rotation: 0,
            opacity: 1,
          };
          draft.layers.push(l);
          selectedId = l.id;
        });
        toast('Aset ornamen berhasil ditambahkan dan diverifikasi.');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  bindControls();

  return {
    loadBorder,
    refresh: () => render(),
    getDraft: () => draft,
  };
}
