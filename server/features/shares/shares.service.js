import { mkdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { queries } from '../../core/database.js';
import { UPLOAD_DIR } from '../../core/storage.js';

export const MAX_ACTIVE_SHARES = Math.max(10, Number(process.env.MAX_ACTIVE_SHARES) || 200);
export const SHARE_TTL_MS = 24 * 60 * 60_000;
export const TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CANONICAL_MIME = {
  png: 'image/png',
  jpeg: 'image/jpeg',
};
export const ALLOWED_MIME = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
]);

const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[[0-9a-f:]+\])(?::\d{1,5})?$/i;

export const SHARES_DIR = join(UPLOAD_DIR, 'shares');
mkdirSync(SHARES_DIR, { recursive: true });

export const hashSecret = (value) => createHash('sha256').update(String(value ?? '')).digest('hex');

export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export function safeAbsolute(relative) {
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

export const relativeFromUpload = (filePath) =>
  resolve(filePath).slice(resolve(UPLOAD_DIR).length + 1).split('\\').join('/');

export function sanitizeLabel(raw, fallback, maxLen = 40) {
  const clean = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (clean || fallback).slice(0, maxLen);
}

export function shareIsExpired(row) {
  return !row || Date.parse(row.expires_at) <= Date.now();
}

export function buildPublicOrigin(req, config) {
  if (config?.publicOrigin) return config.publicOrigin;
  const rawProto = req.secure
    ? 'https'
    : String(req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim().toLowerCase();
  const proto = rawProto === 'https' ? 'https' : 'http';
  const rawHost = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  const fallbackHost = `localhost:${config?.port ?? 3000}`;
  const host = HOST_RE.test(rawHost) ? rawHost : fallbackHost;
  try {
    const parsed = new URL(`${proto}://${host}`);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return `http://${fallbackHost}`;
    return parsed.origin;
  } catch {
    return `http://${fallbackHost}`;
  }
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
