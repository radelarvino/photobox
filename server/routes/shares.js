import { Router } from 'express';
import multer from 'multer';
import { mkdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { queries } from '../db.js';
import { MAX_FILE_BYTES, UPLOAD_DIR } from '../storage.js';
import { readImageSize } from '../image-size.js';

const router = Router();

const TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHARE_TTL_MS = 24 * 60 * 60_000;
const ALLOWED_MIME = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
]);

const SHARES_DIR = join(UPLOAD_DIR, 'shares');
mkdirSync(SHARES_DIR, { recursive: true });

function safeAbsolute(relative) {
  const base = resolve(UPLOAD_DIR);
  const full = resolve(base, relative);
  if (!full.startsWith(`${base}${sep}`)) {
    const err = new Error('Path berkas tidak valid.');
    err.status = 400;
    err.code = 'INVALID_PATH';
    throw err;
  }
  return full;
}

const httpError = (status, message, code) =>
  Object.assign(new Error(message), { status, code });

const storage = multer.diskStorage({
  destination(_req, _file, cb) {
    try {
      mkdirSync(SHARES_DIR, { recursive: true });
      cb(null, SHARES_DIR);
    } catch (err) {
      cb(err);
    }
  },
  filename(_req, file, cb) {
    const ext = ALLOWED_MIME.get(file.mimetype) ?? '.png';
    cb(null, `${randomUUID()}${ext}`);
  },
});

const uploadShare = multer({
  storage,
  limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 8 },
  fileFilter(_req, file, cb) {
    if (!ALLOWED_MIME.has(file.mimetype)) {
      return cb(httpError(415, 'Format berkas harus PNG atau JPG.', 'UNSUPPORTED_MEDIA_TYPE'));
    }
    cb(null, true);
  },
}).single('file');

const runUpload = (req, res) =>
  new Promise((resolvePromise, reject) => {
    uploadShare(req, res, (error) => (error ? reject(error) : resolvePromise()));
  });

const relativeFromUpload = (filePath) =>
  resolve(filePath).slice(resolve(UPLOAD_DIR).length + 1).split('\\').join('/');

function sanitizeLabel(raw, fallback, maxLen = 40) {
  const clean = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (clean || fallback).slice(0, maxLen);
}

function shareIsExpired(row) {
  return !row || Date.parse(row.expires_at) <= Date.now();
}

function buildPublicOrigin(req, config) {
  if (config?.publicOrigin) return config.publicOrigin;
  const proto = req.secure ? 'https' : (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  const host = (req.get('x-forwarded-host') || req.get('host') || `localhost:${config?.port ?? 3000}`).split(',')[0].trim();
  return `${proto}://${host}`;
}

export function createShareRoutes(config) {
  const r = Router();

  r.post('/shares', async (req, res, next) => {
    let savedPath = null;
    try {
      await runUpload(req, res);
      const file = req.file;
      if (!file) throw httpError(400, 'Berkas foto wajib dikirim.', 'FILE_REQUIRED');
      savedPath = file.path;

      const size = await readImageSize(file.path);
      if (!size) throw httpError(415, 'Berkas gambar tidak dapat dibaca.', 'INVALID_IMAGE');

      const token = randomUUID();
      const createdAt = new Date();
      const expiresAt = new Date(createdAt.getTime() + SHARE_TTL_MS);
      const paperName = sanitizeLabel(req.body.paperName, 'Cetakan', 32);
      const borderName = sanitizeLabel(req.body.borderName, 'Custom', 48);

      queries.insertShare({
        token,
        filePath: relativeFromUpload(file.path),
        mimeType: file.mimetype,
        widthPx: size.width,
        heightPx: size.height,
        paperName,
        borderName,
        createdAt: createdAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
      });

      const origin = buildPublicOrigin(req, config);
      res.status(201).json({
        token,
        url: `${origin}/s/${token}`,
        path: `/s/${token}`,
        downloadUrl: `/api/shares/${token}/download`,
        widthPx: size.width,
        heightPx: size.height,
        paperName,
        borderName,
        expiresAt: expiresAt.toISOString(),
      });
    } catch (error) {
      if (savedPath) unlink(savedPath).catch(() => {});
      if (error?.name === 'MulterError') {
        if (error.code === 'LIMIT_FILE_SIZE') {
          return next(httpError(413, 'Berkas terlalu besar (maksimal 20 MB).', 'FILE_TOO_LARGE'));
        }
        return next(httpError(400, 'Unggahan gagal diproses.', error.code));
      }
      next(error);
    }
  });

  r.get('/shares/:token', (req, res, next) => {
    const token = String(req.params.token ?? '');
    if (!TOKEN_RE.test(token)) return next(httpError(404, 'Tautan tidak ditemukan.', 'NOT_FOUND'));

    const row = queries.shareByToken(token);
    if (shareIsExpired(row)) {
      if (row) {
        queries.deleteShare(token);
        unlink(safeAbsolute(row.file_path)).catch(() => {});
      }
      return next(httpError(410, 'Tautan QR sudah kedaluwarsa (berlaku 24 jam).', 'EXPIRED'));
    }

    res.json({
      token: row.token,
      paperName: row.paper_name,
      borderName: row.border_name,
      widthPx: row.width_px,
      heightPx: row.height_px,
      mimeType: row.mime_type,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      downloadUrl: `/api/shares/${row.token}/download`,
    });
  });

  r.get('/shares/:token/download', (req, res, next) => {
    const token = String(req.params.token ?? '');
    if (!TOKEN_RE.test(token)) return next(httpError(404, 'Tautan tidak ditemukan.', 'NOT_FOUND'));

    const row = queries.shareByToken(token);
    if (shareIsExpired(row)) {
      if (row) {
        queries.deleteShare(token);
        unlink(safeAbsolute(row.file_path)).catch(() => {});
      }
      return next(httpError(410, 'Tautan QR sudah kedaluwarsa.', 'EXPIRED'));
    }

    const filePath = safeAbsolute(row.file_path);
    const ext = extname(row.file_path).toLowerCase() || (row.mime_type === 'image/jpeg' ? '.jpg' : '.png');
    const slug = row.paper_name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'foto';
    const filename = `vinbox-${slug}-${token.slice(0, 8)}${ext}`;

    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (req.query.inline === '1') {
      res.type(row.mime_type);
      return res.sendFile(filePath, (err) => {
        if (err && !res.headersSent) next(err);
      });
    }
    res.download(filePath, filename, (err) => {
      if (err && !res.headersSent) next(err);
    });
  });

  r.delete('/shares/:token', async (req, res, next) => {
    const token = String(req.params.token ?? '');
    if (!TOKEN_RE.test(token)) return next(httpError(404, 'Tautan tidak ditemukan.', 'NOT_FOUND'));
    const row = queries.shareByToken(token);
    if (!row) return next(httpError(404, 'Tautan tidak ditemukan.', 'NOT_FOUND'));
    queries.deleteShare(token);
    await unlink(safeAbsolute(row.file_path)).catch(() => {});
    res.status(204).end();
  });

  return r;
}

export function purgeExpiredShares() {
  const rows = queries.expiredShares(new Date().toISOString());
  if (rows.length === 0) return 0;
  for (const row of rows) {
    queries.deleteShare(row.token);
    try {
      unlink(safeAbsolute(row.file_path)).catch(() => {});
    } catch {
      // Abaikan path tidak valid
    }
  }
  console.log(`[vinbox] ${rows.length} tautan QR kedaluwarsa dihapus.`);
  return rows.length;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderSharePage(row) {
  if (!row || shareIsExpired(row)) {
    return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Tautan Kedaluwarsa — Vinbox</title>
  <style>
    body{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px;background:#f7f7f5;color:#161614;font:15px/1.6 system-ui,-apple-system,sans-serif}
    main{max-width:420px;width:100%;background:#fff;border:1px solid #e2e2de;border-radius:14px;padding:32px;text-align:center}
    h1{margin:0 0 8px;font-size:22px;font-weight:600}
    p{margin:0 0 24px;color:#5a5a54}
    a{display:inline-block;padding:12px 20px;background:#161614;color:#fff;text-decoration:none;border-radius:8px;font-weight:500}
  </style>
</head>
<body>
  <main>
    <h1>Tautan tidak tersedia</h1>
    <p>Foto ini sudah melewati masa simpan 24 jam atau telah dihapus oleh pemiliknya.</p>
    <a href="/">Buka Vinbox</a>
  </main>
</body>
</html>`;
  }

  const paper = escapeHtml(row.paper_name);
  const border = escapeHtml(row.border_name);
  const token = escapeHtml(row.token);
  const dims = `${Number(row.width_px)} × ${Number(row.height_px)} px · 300 DPI`;
  const expiresLabel = escapeHtml(
    new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(row.expires_at)),
  );

  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Unduh Foto — Vinbox</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;min-height:100svh;padding:24px 16px;background:#f7f7f5;color:#161614;font:15px/1.5 system-ui,-apple-system,sans-serif;display:flex;flex-direction:column;align-items:center}
    main{max-width:480px;width:100%}
    header{display:flex;justify-content:space-between;align-items:center;padding:8px 0 20px;border-bottom:1px solid #e2e2de;margin-bottom:24px}
    .brand{font-family:Georgia,serif;font-size:20px;font-weight:700;letter-spacing:-0.02em}
    .meta{font-size:13px;color:#5a5a54}
    .frame{background:#fff;border:1px solid #e2e2de;border-radius:12px;padding:12px;margin-bottom:20px}
    .frame img{display:block;width:100%;height:auto;border-radius:4px;background:#efefed}
    .info{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:13px;color:#5a5a54;margin-bottom:20px}
    .info strong{color:#161614;font-weight:600}
    .btn{display:block;width:100%;text-align:center;padding:14px 20px;background:#161614;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:15px}
    .btn:hover{background:#2d2d29}
    .note{margin-top:12px;text-align:center;font-size:12px;color:#5a5a54}
  </style>
</head>
<body>
  <main>
    <header>
      <span class="brand">Vinbox</span>
      <span class="meta">Unduhan resolusi penuh</span>
    </header>
    <div class="frame">
      <img src="/api/shares/${token}/download?inline=1" alt="Hasil foto Vinbox ${paper} dengan border ${border}">
    </div>
    <div class="info">
      <span><strong>${paper}</strong> · ${border}</span>
      <span>${escapeHtml(dims)}</span>
    </div>
    <a class="btn" href="/api/shares/${token}/download" download>Unduh Foto Resolusi Penuh</a>
    <p class="note">Tautan aktif sampai ${expiresLabel}. Foto otomatis dihapus setelah 24 jam.</p>
  </main>
</body>
</html>`;
}

export default router;
