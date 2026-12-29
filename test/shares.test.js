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
const { loadConfig } = await import('../server/core/config.js');
const { default: db, queries } = await import('../server/core/database.js');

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
  assert.equal(metaRes.headers.get('x-robots-tag'), 'noindex, nofollow');
  const meta = await metaRes.json();
  assert.equal(meta.borderName, 'Batik Kawung');

  const pageRes = await fetch(`${base}/s/${created.token}`);
  assert.equal(pageRes.status, 200);
  assert.equal(pageRes.headers.get('x-robots-tag'), 'noindex, nofollow');
  const html = await pageRes.text();
  assert.match(html, /Unduh Foto Resolusi Penuh/);
  assert.match(html, /Batik Kawung/);

  const dlRes = await fetch(`${base}/api/shares/${created.token}/download`);
  assert.equal(dlRes.status, 200);
  const dlBuf = Buffer.from(await dlRes.arrayBuffer());
  assert.equal(dlBuf.length, TINY_PNG.length);

  // Hapus tanpa secret atau dengan secret salah wajib ditolak
  const unauthDel = await fetch(`${base}/api/shares/${created.token}`, { method: 'DELETE' });
  assert.equal(unauthDel.status, 403);
  const wrongDel = await fetch(`${base}/api/shares/${created.token}`, {
    method: 'DELETE',
    headers: { 'X-Share-Secret': 'salah-secret' },
  });
  assert.equal(wrongDel.status, 403);

  const delRes = await fetch(`${base}/api/shares/${created.token}`, {
    method: 'DELETE',
    headers: { 'X-Share-Secret': created.deleteSecret },
  });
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
    deleteHash: null,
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

test('POST /api/shares menolak spoofing MIME dan header X-Forwarded-Host berbahaya', async () => {
  // Klaim image/jpeg tetapi isi byte sebenarnya PNG
  const spoofForm = new FormData();
  spoofForm.append('file', new Blob([TINY_PNG], { type: 'image/jpeg' }), 'fake.jpg');
  const spoofRes = await fetch(`${base}/api/shares`, { method: 'POST', body: spoofForm });
  assert.equal(spoofRes.status, 415);

  // Header X-Forwarded-Host cacat ditolak di middleware keamanan
  const badHostForm = new FormData();
  badHostForm.append('file', new Blob([TINY_PNG], { type: 'image/png' }), 'real.png');
  const badHostRes = await fetch(`${base}/api/shares`, {
    method: 'POST',
    body: badHostForm,
    headers: {
      'X-Forwarded-Proto': 'javascript',
      'X-Forwarded-Host': 'evil.example/phish?x=1',
    },
  });
  assert.equal(badHostRes.status, 400);
  const badBody = await badHostRes.json();
  assert.equal(badBody.code, 'INVALID_HOST');
});

test('perlindungan CSRF, XXE XML, honeypot spam bot, dan payload SQLi bekerja', async () => {
  // CSRF: Origin lintas situs ditolak
  const csrfOriginRes = await fetch(`${base}/api/shares`, {
    method: 'POST',
    headers: {
      Origin: 'https://evil.example',
      'X-Forwarded-Host': 'evil.example',
    },
  });
  assert.equal(csrfOriginRes.status, 403);
  assert.equal((await csrfOriginRes.json()).code, 'FORBIDDEN_ORIGIN');

  // CSRF: Sec-Fetch-Site cross-site ditolak
  const csrfFetchSiteRes = await fetch(`${base}/api/shares`, {
    method: 'POST',
    headers: { 'Sec-Fetch-Site': 'cross-site' },
  });
  assert.equal(csrfFetchSiteRes.status, 403);
  assert.equal((await csrfFetchSiteRes.json()).code, 'FORBIDDEN_ORIGIN');

  // XXE: payload XML mentah ditolak di /api
  const xmlRes = await fetch(`${base}/api/shares`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/xml' },
    body: '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><foo>&xxe;</foo>',
  });
  assert.equal(xmlRes.status, 415);
  assert.equal((await xmlRes.json()).code, 'UNSUPPORTED_MEDIA_TYPE');

  // Honeypot spam bot: field tersembunyi "website" terisi
  const botForm = new FormData();
  botForm.append('file', new Blob([TINY_PNG], { type: 'image/png' }), 'bot.png');
  botForm.append('website', 'https://spam.example');
  const botRes = await fetch(`${base}/api/shares`, { method: 'POST', body: botForm });
  assert.equal(botRes.status, 400);
  assert.equal((await botRes.json()).code, 'BOT_DETECTED');

  // Payload SQL injection pada token QR tidak menghasilkan 500
  const sqli = encodeURIComponent("' OR '1'='1");
  const sqliApi = await fetch(`${base}/api/shares/${sqli}`);
  assert.equal(sqliApi.status, 404);
  const sqliPage = await fetch(`${base}/s/${sqli}`);
  assert.equal(sqliPage.status, 410);
});

test('shareBurstLimit membatasi lonjakan unggahan QR beruntun (429)', async () => {
  const burstServer = createApp({ ...loadConfig(), logRequests: 'off', shareBurstMax: 2 }).listen(0, '127.0.0.1');
  await once(burstServer, 'listening');
  const burstBase = `http://127.0.0.1:${burstServer.address().port}`;
  try {
    const createdSecrets = [];
    for (let i = 0; i < 2; i += 1) {
      const form = new FormData();
      form.append('file', new Blob([TINY_PNG], { type: 'image/png' }), `ok-${i}.png`);
      const res = await fetch(`${burstBase}/api/shares`, { method: 'POST', body: form });
      assert.equal(res.status, 201);
      createdSecrets.push(await res.json());
    }

    const blockedForm = new FormData();
    blockedForm.append('file', new Blob([TINY_PNG], { type: 'image/png' }), 'blocked.png');
    const blockedRes = await fetch(`${burstBase}/api/shares`, { method: 'POST', body: blockedForm });
    assert.equal(blockedRes.status, 429);

    for (const item of createdSecrets) {
      await fetch(`${burstBase}/api/shares/${item.token}`, {
        method: 'DELETE',
        headers: { 'X-Share-Secret': item.deleteSecret },
      });
    }
  } finally {
    await new Promise((resolve) => burstServer.close(resolve));
  }
});
