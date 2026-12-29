/**
 * Header keamanan dan pengalihan HTTPS.
 *
 * HSTS hanya dikirim pada permintaan yang sudah HTTPS agar tidak mengunci
 * pengguna ke skema yang salah saat uji lokal.
 */

const CSP_BASE = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "worker-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'self' https://aistudio.google.com https://*.google.com https://*.run.app",
  "manifest-src 'self'",
].join('; ');

export function securityHeaders(config) {
  return (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=()');
    res.setHeader(
      'Content-Security-Policy',
      req.secure ? `${CSP_BASE}; upgrade-insecure-requests` : CSP_BASE,
    );

    if (config.hsts && req.secure) {
      res.setHeader(
        'Strict-Transport-Security',
        `max-age=${config.hstsMaxAge}; includeSubDomains`,
      );
    }
    next();
  };
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const SAFE_HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[[0-9a-f:]+\])(?::\d{1,5})?$/i;

/**
 * Perlindungan CSRF & DNS-rebinding pada endpoint mutasi (`/api/*`).
 * Memblokir permintaan lintas-situs dari browser (`Origin` tidak cocok atau
 * `Sec-Fetch-Site: cross-site`) serta menolak header `Host` yang cacat.
 */
export function sameOriginGuard(config) {
  const configuredHost = config?.publicOrigin ? new URL(config.publicOrigin).host.toLowerCase() : null;

  const trustProxy = config?.trustProxy !== false && Boolean(config?.trustProxy);

  return (req, res, next) => {
    const hostHeader = String(req.get('host') || '').trim().toLowerCase();
    const fwdHostHeader = String(req.get('x-forwarded-host') || '').split(',')[0].trim().toLowerCase();
    if ((hostHeader && !SAFE_HOST_RE.test(hostHeader)) || (fwdHostHeader && !SAFE_HOST_RE.test(fwdHostHeader))) {
      return res.status(400).json({
        error: 'Host permintaan tidak valid.',
        code: 'INVALID_HOST',
        requestId: req.id,
      });
    }

    if (SAFE_METHODS.has(req.method)) return next();

    const fetchSite = String(req.get('sec-fetch-site') || '').toLowerCase();
    if (fetchSite === 'cross-site') {
      return res.status(403).json({
        error: 'Permintaan lintas-situs ditolak.',
        code: 'FORBIDDEN_ORIGIN',
        requestId: req.id,
      });
    }

    const originHeader = req.get('origin');
    if (originHeader) {
      let originHost = '';
      try {
        originHost = new URL(originHeader).host.toLowerCase();
      } catch {
        return res.status(403).json({
          error: 'Origin permintaan tidak valid.',
          code: 'FORBIDDEN_ORIGIN',
          requestId: req.id,
        });
      }
      const allowed = new Set([hostHeader].filter(Boolean));
      if (trustProxy && fwdHostHeader) allowed.add(fwdHostHeader);
      if (configuredHost) allowed.add(configuredHost);
      if (!allowed.has(originHost)) {
        return res.status(403).json({
          error: 'Origin permintaan tidak diizinkan.',
          code: 'FORBIDDEN_ORIGIN',
          requestId: req.id,
        });
      }
    }

    return next();
  };
}

/**
 * Redirect 308 ke HTTPS saat berjalan di belakang reverse proxy.
 * `app.set('trust proxy', ...)` harus sudah aktif agar `req.secure` benar.
 */
export function httpsRedirect(config) {
  if (!config.forceHttps) return (_req, _res, next) => next();

  return (req, res, next) => {
    if (req.secure) return next();

    const host = config.publicOrigin ? new URL(config.publicOrigin).host : req.get('host');
    if (!host) {
      return res.status(400).json({
        error: 'Host permintaan tidak valid.',
        code: 'INVALID_HOST',
        requestId: req.id,
      });
    }

    const target = config.publicOrigin ?? `https://${host}`;
    return res.redirect(308, `${target}${req.originalUrl}`);
  };
}
