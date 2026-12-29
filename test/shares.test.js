import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = await mkdtemp(join(tmpdir(), 'photobox-shares-'));
process.env.PHOTOBOX_DB = join(root, 'photobox.db');
process.env.PHOTOBOX_UPLOAD_DIR = join(root, 'uploads');

const { createApp, purgeExpiredPhotos } = await import('../server/app.js');
const { loadConfig } = await import('../server/config.js');
const { default: db, queries } = await import('../server/db.js');

// Valid 1×1 PNG buffer
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

let server;
let base;

before(async () => {
  server = createApp({ ...loadConfig(), logRequests: 'off' }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

test('POST /api/shares membuat tautan QR resolusi penuh 24 jam, melayani halaman /s/:token, dan bisa dihapus', async () => {
  const form = new FormData();
  form.append('file', new Blob([TINY_PNG], { type: 'image/png' }), 'strip.png');
  form.append('paperName', '4R');
  form.append('borderName', 'Batik Kawung');

  const createRes = await fetch(`${base}/api/shares`, { method: 'POST', body: form });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.match(created.token, /^[0-9a-f-]{36}$/i);
  assert.ok(created.url.endsWith(`/s/${created.token}`));
  assert.equal(created.widthPx, 1);
  assert.equal(created.heightPx, 1);

  const metaRes = await fetch(`${base}/api/shares/${created.token}`);
  assert.equal(metaRes.status, 200);
  const meta = await metaRes.json();
  assert.equal(meta.borderName, 'Batik Kawung');

  const pageRes = await fetch(`${base}/s/${created.token}`);
  assert.equal(pageRes.status, 200);
  const html = await pageRes.text();
  assert.match(html, /Unduh Foto Resolusi Penuh/);
  assert.match(html, /Batik Kawung/);

  const dlRes = await fetch(`${base}/api/shares/${created.token}/download`);
  assert.equal(dlRes.status, 200);
  const dlBuf = Buffer.from(await dlRes.arrayBuffer());
  assert.equal(dlBuf.length, TINY_PNG.length);

  const delRes = await fetch(`${base}/api/shares/${created.token}`, { method: 'DELETE' });
  assert.equal(delRes.status, 204);

  const afterDel = await fetch(`${base}/api/shares/${created.token}`);
  assert.equal(afterDel.status, 410);
});

test('POST /api/shares menolak berkas non-gambar dan token kedaluwarsa dibersihkan', async () => {
  const form = new FormData();
  form.append('file', new Blob(['bukan gambar'], { type: 'text/plain' }), 'evil.txt');
  const badRes = await fetch(`${base}/api/shares`, { method: 'POST', body: form });
  assert.equal(badRes.status, 415);

  const expiredToken = crypto.randomUUID();
  queries.insertShare({
    token: expiredToken,
    filePath: `shares/${expiredToken}.png`,
    mimeType: 'image/png',
    widthPx: 1,
    heightPx: 1,
    paperName: '4R',
    borderName: 'XSS <script>alert(1)</script>',
    createdAt: new Date(Date.now() - 48 * 3600_000).toISOString(),
    expiresAt: new Date(Date.now() - 3600_000).toISOString(),
  });

  const pageRes = await fetch(`${base}/s/${expiredToken}`);
  assert.equal(pageRes.status, 410);
  const html = await pageRes.text();
  assert.match(html, /Tautan tidak tersedia/);
  assert.ok(!html.includes('<script>'));

  const purged = purgeExpiredPhotos();
  assert.ok(purged >= 1);
  assert.equal(queries.shareByToken(expiredToken), null);
});
