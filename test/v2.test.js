import test from 'node:test';
import assert from 'node:assert/strict';

import { BUILTIN_BORDERS } from '../public/js/features/borders/borders-catalog.js';
import {
  auditBorder,
  contrastRatio,
  expandTemplate,
  readableInk,
  sanitizeSvg,
  scaleBorderToCanvas,
  validateBorder,
} from '../public/js/features/borders/border-schema.js';
import { computeMultiTiles, defaultSlotsFor, paperById } from '../public/js/features/papers/papers.js';

test('BUILTIN_BORDERS contains 36 valid borders passing schema v1', () => {
  assert.equal(BUILTIN_BORDERS.length, 36);
  const ids = new Set();
  for (const border of BUILTIN_BORDERS) {
    assert.ok(!ids.has(border.id), `duplicate border id: ${border.id}`);
    ids.add(border.id);
    const result = validateBorder(border);
    assert.equal(result.valid, true, `border "${border.id}" failed: ${result.errors.join(', ')}`);
    assert.ok(result.border.slots.length >= 1 && result.border.slots.length <= 6);
  }
});

test('validateBorder rejects invalid schema, dimensions, and slot counts', () => {
  assert.equal(validateBorder(null).valid, false);
  assert.equal(validateBorder({ schema: 99, name: 'Bad', canvas: { w: 1000, h: 1000 }, slots: [{ x: 0, y: 0, w: 100, h: 100 }] }).valid, false);
  assert.equal(validateBorder({ schema: 1, name: 'Tiny', canvas: { w: 50, h: 50 }, slots: [{ x: 0, y: 0, w: 20, h: 20 }] }).valid, false);
  assert.equal(validateBorder({ schema: 1, name: 'NoSlots', canvas: { w: 1200, h: 1800 }, slots: [] }).valid, false);
  assert.equal(validateBorder({ schema: 1, name: '', canvas: { w: 1200, h: 1800 }, slots: [{ x: 10, y: 10, w: 200, h: 200 }] }).valid, false);
});

test('sanitizeSvg strips active scripts, handlers, foreignObject, and external links', () => {
  const dirty = `<?xml version="1.0"?>
    <svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">
      <script>alert('xss')</script>
      <foreignObject><div onclick="evil()">bad</div></foreignObject>
      <style>body{background:url(https://evil.example/a.png)}</style>
      <a href="https://evil.example"><path d="M0 0 L10 10" onerror="x()" fill="#111"/></a>
      <image xlink:href="https://evil.example/track.png"/>
      <rect x="0" y="0" width="10" height="10" fill="url(https://evil.example/g)"/>
    </svg>`;
  const clean = sanitizeSvg(dirty);
  assert.ok(clean.startsWith('<svg'));
  assert.doesNotMatch(clean, /<script/i);
  assert.doesNotMatch(clean, /<foreignObject/i);
  assert.doesNotMatch(clean, /<style/i);
  assert.doesNotMatch(clean, /onload|onerror|onclick/i);
  assert.doesNotMatch(clean, /https:\/\/evil\.example/i);
  assert.match(clean, /<path\b/i);
});

test('sanitizeSvg rejects non-SVG input', () => {
  assert.throws(() => sanitizeSvg('<html><body>not svg</body></html>'));
});

test('contrastRatio, readableInk, and auditBorder catch low contrast, edge margin, and slot overlap', () => {
  assert.ok(contrastRatio('#FFFFFF', '#000000') >= 20);
  assert.equal(readableInk('#FFFFFF', '#EEEEEE'), '#161614');
  assert.equal(readableInk('#111111', '#222222'), '#FAF9F5');

  const warnings = auditBorder({
    schema: 1,
    canvas: { w: 1200, h: 1800 },
    background: { type: 'solid', color: '$paper' },
    tokens: { paper: '#FFFFFF', ink: '#E5E5E5', accent: '#B83B28' },
    slots: [{ x: 100, y: 100, w: 1000, h: 1000 }],
    layers: [
      { id: 't1', type: 'text', value: 'Pudar', x: 600, y: 4, color: '$ink' },
      { id: 'o1', type: 'sticker', asset: 'star', x: 500, y: 500, size: 48 },
    ],
  });
  const codes = warnings.map((w) => w.code);
  assert.ok(codes.includes('LOW_CONTRAST'));
  assert.ok(codes.includes('NEAR_EDGE'));
  assert.ok(codes.includes('COVERS_SLOT'));
});

test('expandTemplate replaces all supported variables including quote', () => {
  const out = expandTemplate('{acara} · {tanggal} · {jam} #{nomor} — {quote}', {
    acara: 'Raka & Nara',
    tanggal: '12 Mei 2027',
    jam: '19.30',
    nomor: '007',
    quote: 'Selamanya',
  });
  assert.equal(out, 'Raka & Nara · 12 Mei 2027 · 19.30 #007 — Selamanya');
});

test('computeMultiTiles, defaultSlotsFor, and scaleBorderToCanvas preserve geometry', () => {
  const layout4r2 = computeMultiTiles(paperById('4r'), paperById('2x6'), 2, 1, 1);
  assert.equal(layout4r2.tiles.length, 2);
  assert.equal(layout4r2.width, 1200);
  assert.equal(layout4r2.height, 1800);

  const layoutA4 = computeMultiTiles(paperById('a4'), paperById('4r'), 2, 1, 1);
  assert.equal(layoutA4.tiles.length, 2);

  const slots4 = defaultSlotsFor(1200, 1800, 4);
  assert.equal(slots4.length, 4);
  for (const s of slots4) {
    assert.ok(s.x >= 0 && s.y >= 0 && s.x + s.w <= 1200 && s.y + s.h <= 1800);
  }

  const scaled = scaleBorderToCanvas(BUILTIN_BORDERS[0], 600, 1800);
  assert.equal(scaled.canvas.w, 600);
  assert.equal(scaled.canvas.h, 1800);
  assert.equal(scaled.slots.length, BUILTIN_BORDERS[0].slots.length);
});

test('sanitizeSvg strips embedded objects, animation tags, and javascript/data URIs', () => {
  const dirty = `<svg xmlns="http://www.w3.org/2000/svg">
    <object data="https://evil.example/x.swf"></object>
    <embed src="https://evil.example/x.svg"/>
    <link rel="stylesheet" href="https://evil.example/x.css"/>
    <animate attributeName="href" values="javascript:alert(1)"/>
    <set attributeName="onmouseover" to="alert(1)"/>
    <a href="data:text/html,<script>alert(1)</script>"><circle cx="5" cy="5" r="4"/></a>
  </svg>`;
  const clean = sanitizeSvg(dirty);
  assert.doesNotMatch(clean, /<object|<embed|<link|<animate|<set/i);
  assert.doesNotMatch(clean, /javascript:|vbscript:|data:/i);
  assert.match(clean, /<circle\b/i);
});

test('validateBorder rejects objects with prototype-pollution keys', () => {
  const evil = JSON.parse('{"schema":1,"name":"Evil","canvas":{"w":1200,"h":1800},"slots":[{"x":10,"y":10,"w":200,"h":200}],"__proto__":{"polluted":true}}');
  const res = validateBorder(evil);
  assert.equal(res.valid, false);
});

test('hashPin and verifyPin use PBKDF2-HMAC-SHA-256 and reject wrong PINs', async () => {
  const { hashPin, verifyPin } = await import('../public/js/core/storage.js');
  const record = await hashPin('4829');
  assert.equal(record.alg, 'pbkdf2-sha256');
  assert.equal(record.iter, 120_000);
  assert.equal(await verifyPin('4829', record), true);
  assert.equal(await verifyPin('0000', record), false);
});

test('sanitizeSvg rejects SVG containing XML ENTITY declarations (XXE)', () => {
  const xxeSvg = '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg">&xxe;</svg>';
  assert.throws(() => sanitizeSvg(xxeSvg));
});
