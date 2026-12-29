import { shareIsExpired } from './shares.service.js';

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
