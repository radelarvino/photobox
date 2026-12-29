import { Router } from 'express';
import multer from 'multer';
import { mkdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { extname } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { queries } from '../../core/database.js';
import { MAX_FILE_BYTES } from '../../core/storage.js';
import { readImageSize } from '../../core/image-size.js';
import { rateLimit } from '../../core/rate-limit.js';
import {
  ALLOWED_MIME,
  CANONICAL_MIME,
  MAX_ACTIVE_SHARES,
  SHARES_DIR,
  SHARE_TTL_MS,
  TOKEN_RE,
  buildPublicOrigin,
  hashSecret,
  purgeExpiredShares,
  relativeFromUpload,
  safeAbsolute,
  safeEqualHex,
  sanitizeLabel,
  shareIsExpired,
} from './shares.service.js';

export { purgeExpiredShares } from './shares.service.js';
export { escapeHtml, renderSharePage } from './shares.view.js';

const router = Router();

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

export function createShareRoutes(config) {
  const r = Router();
  r.use('/shares', (_req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });

  const shareBurstLimit = rateLimit({
    windowMs: 30_000,
    max: Math.max(1, Number(config?.shareBurstMax) || 5),
  });
  const shareUploadLimit = rateLimit({
    windowMs: 60 * 60_000,
    max: Math.min(20, Number(config?.rateLimitWriteMax) || 20),
  });

  r.post('/shares', shareBurstLimit, shareUploadLimit, async (req, res, next) => {
    let savedPath = null;
    try {
      await runUpload(req, res);
      // Honeypot anti-spam bot: field "website" harus selalu kosong.
      if (String(req.body?.website ?? '').trim() !== '') {
        savedPath = req.file?.path ?? null;
        throw httpError(400, 'Permintaan ditolak.', 'BOT_DETECTED');
      }
      const file = req.file;
      if (!file) throw httpError(400, 'Berkas foto wajib dikirim.', 'FILE_REQUIRED');
      savedPath = file.path;

      // Batas global untuk mencegah botnet menghabiskan ruang disk.
      if (queries.countShares() >= MAX_ACTIVE_SHARES) {
        purgeExpiredShares();
        if (queries.countShares() >= MAX_ACTIVE_SHARES) {
          throw httpError(503, 'Penyimpanan tautan QR sementara sedang penuh. Coba lagi nanti.', 'STORAGE_FULL');
        }
      }

      const size = await readImageSize(file.path);
      if (!size) throw httpError(415, 'Berkas gambar tidak dapat dibaca atau dimensinya melebihi batas aman.', 'INVALID_IMAGE');
      const verifiedMime = CANONICAL_MIME[size.type];
      if (!verifiedMime || verifiedMime !== file.mimetype) {
        throw httpError(415, 'Isi berkas tidak cocok dengan tipe gambar yang dikirim.', 'MIME_MISMATCH');
      }

      const token = randomUUID();
      const deleteSecret = randomBytes(32).toString('hex');
      const createdAt = new Date();
      const expiresAt = new Date(createdAt.getTime() + SHARE_TTL_MS);
      const paperName = sanitizeLabel(req.body.paperName, 'Cetakan', 32);
      const borderName = sanitizeLabel(req.body.borderName, 'Custom', 48);

      queries.insertShare({
        token,
        filePath: relativeFromUpload(file.path),
        mimeType: verifiedMime,
        widthPx: size.width,
        heightPx: size.height,
        paperName,
        borderName,
        deleteHash: hashSecret(deleteSecret),
        createdAt: createdAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
      });

      const origin = buildPublicOrigin(req, config);
      res.status(201).json({
        token,
        deleteSecret,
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
    const supplied = String(req.get('x-share-secret') ?? '');
    if (!row.delete_hash || !supplied || !safeEqualHex(hashSecret(supplied), row.delete_hash)) {
      return next(httpError(403, 'Kunci penghapusan tautan tidak valid.', 'FORBIDDEN'));
    }
    queries.deleteShare(token);
    await unlink(safeAbsolute(row.file_path)).catch(() => {});
    res.status(204).end();
  });

  return r;
}

export default router;
