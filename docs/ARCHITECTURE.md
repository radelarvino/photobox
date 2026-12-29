# Arsitektur & Scaffolding Vinbox

Vinbox memakai struktur **Hybrid Layer-Based + Feature-Based** agar fondasi teknis terpisah jelas dari modul fitur bisnis sehingga mudah dikembangkan dan di-debug.

## Prinsip Pemisahan
- **`core/` (Layer-Based / Teknis)**: infrastruktur lintas fitur yang tidak bergantung pada tampilan atau alur bisnis tertentu (konfigurasi, database, keamanan, rate limit, storage, kamera, audio, ekspor berkas).
- **`features/` (Feature-Based / Domain)**: setiap fitur dikelompokkan dalam foldernya sendiri beserta rute, service, view, atau logika domainnya.
- **`app/` (Composition Root)**: menyatukan seluruh fitur dan core menjadi aplikasi utuh.
- **`legacy/`**: modul versi lama yang tetap disimpan agar kompatibel dengan tes lama (`multi.test.js`) tanpa mencemari kode aktif.

## Backend (`server/`)
```text
server/
  index.js                        # Bootstrap server & graceful shutdown
  app.js                          # Express composition root (middleware & mounting fitur)
  core/                           # Layer teknis / infrastruktur
    config.js                     # Validasi environment runtime
    database.js                   # Koneksi SQLite, skema, migrasi, & prepared queries
    logger.js                     # Request ID & log terstruktur JSON
    security.js                   # CSP, HSTS, HTTPS redirect, same-origin CSRF/host guard
    rate-limit.js                 # Pembatas laju in-memory dengan batas entri
    storage.js                    # Manajemen direktori unggahan aman & Multer
    image-size.js                 # Verifikasi tanda tangan byte PNG/JPEG & batas dimensi
  features/                       # Modul berbasis fitur
    catalog/
      catalog.data.js             # Data awal katalog (border, filter, kertas)
      catalog.routes.js           # Endpoint GET /api/catalog, /borders, /filters, /paper-sizes
    photos/
      photos.routes.js            # Endpoint /api/photos (validasi sesi & unggah foto)
    shares/
      shares.routes.js            # Endpoint HTTP /api/shares (routing saja)
      shares.service.js           # Aturan bisnis, secret hash, purge kedaluwarsa, URL aman
      shares.view.js              # Template HTML halaman unduhan /s/:token (+ escapeHtml)
```

## Frontend (`public/js/`)
```text
public/js/
  app/
    main.js                       # Entry point aplikasi (dimuat oleh public/index.html)
  core/                           # Layer teknis / infrastruktur browser
    storage.js                    # IndexedDB, default settings, PBKDF2 PIN hash & lockout
    media/
      camera.js                   # WebRTC kamera & pesan error ramah pengguna
      audio.js                    # Sintesis suara rana & hitung mundur (Web Audio API)
    export/
      export.js                   # Ekspor PNG/JPG/PDF 300 DPI & pembuat thumbnail
      gif-export.js               # Ekspor GIF & Boomerang berbingkai
  features/                       # Modul berbasis fitur
    papers/
      papers.js                   # 6 ukuran kertas 300 DPI, multi-cetak, geometri slot
    borders/
      border-schema.js            # Skema JSON v1, validator, sanitasi SVG/XXE, audit kontras
      borders-catalog.js          # 36 definisi border bawaan
      slot-detect.js              # Deteksi slot otomatis dari PNG transparan
    filters/
      filters.js                  # Preset warna, slider penyesuaian, film grain
    renderer/
      overlays.js                 # Stiker, warna teks, hit-test & gambar hiasan
      renderer.js                 # Renderer tunggal Canvas 2D untuk pratinjau & cetak
    studio/
      studio.js                   # Controller Border Studio (layer, undo/redo, drag-drop)
  legacy/                         # Modul v1 (kompatibilitas mundur)
  vendor/                         # Pustaka pihak ketiga (qrcode.js, gifenc.esm.js)
```

## Panduan Debugging & Penambahan Fitur
1. **Masalah konfigurasi / header keamanan / rate limit / DB** → cek `server/core/`.
2. **Masalah endpoint atau alur QR 24 jam** → cek `server/features/shares/` (`routes` untuk HTTP, `service` untuk logika, `view` untuk HTML).
3. **Menambah border, kertas, atau filter baru** → ubah langsung di `public/js/features/<nama-fitur>/`.
4. **Build produksi** → jalankan `npm run build` (`scripts/build.js` otomatis mengikuti seluruh subfolder dan memberi hash pada berkas JS/CSS/aset kecuali `sw.js`).
