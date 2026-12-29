/**
 * Penyimpanan lokal berdaya tahan (IndexedDB) untuk Photobox v2.
 * Menyimpan galeri foto, border kustom, preset acara, dan pengaturan ter-hash.
 */
const DB_NAME = 'photobox-v2';
const DB_VERSION = 1;
const SETTINGS_FALLBACK_KEY = 'photobox.v2.settings';

const STORES = ['photos', 'borders', 'presets', 'kv'];

export const DEFAULT_SETTINGS = Object.freeze({
  themeMode: 'light', // light | dark
  accent: '#B83B28',
  eventName: 'Vinbox Studio',
  eventDate: '',
  quote: 'simpan momen terbaik',
  welcomeText: 'Sentuh untuk memulai sesi. Hasil resolusi penuh 300 DPI siap diunduh dan dicetak.',
  logoDataUrl: '',
  shots: 4,
  countdown: 3,
  allowRetake: true,
  soundEnabled: true,
  mirrorCamera: true,
  screenLight: true,
  idleSeconds: 90,
  retentionDays: 30,
  defaultPaperId: '4r',
  defaultMultiMode: 'single',
  defaultBorderId: 'ivory-letterpress',
  disabledBorderIds: [],
  favoriteBorderIds: ['ivory-letterpress', 'batik-kawung', 'polaroid'],
  pinHash: null, // { salt, hash } — dibuat operator pada akses pertama
  sessionCounter: 1,
});

function openDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB tidak tersedia.'));
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('photos')) {
        const s = db.createObjectStore('photos', { keyPath: 'id' });
        s.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains('borders')) {
        db.createObjectStore('borders', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('presets')) {
        db.createObjectStore('presets', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('kv')) {
        db.createObjectStore('kv', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let dbPromise = null;
function getDb() {
  if (!dbPromise) dbPromise = openDb();
  return dbPromise;
}

function tx(storeName, mode, fn) {
  return getDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, mode);
        const store = transaction.objectStore(storeName);
        let result;
        try {
          result = fn(store);
        } catch (err) {
          reject(err);
          return;
        }
        transaction.oncomplete = () => resolve(result?.result ?? result);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      }),
  );
}

/** Hash PIN menggunakan Web Crypto SHA-256 + salt acak (tidak pernah teks polos). */
export async function hashPin(pin, existingSalt = null) {
  const saltBytes = existingSalt
    ? Uint8Array.from(atob(existingSalt), (c) => c.charCodeAt(0))
    : crypto.getRandomValues(new Uint8Array(16));
  const enc = new TextEncoder();
  const data = new Uint8Array(saltBytes.length + enc.encode(pin).length);
  data.set(saltBytes, 0);
  data.set(enc.encode(pin), saltBytes.length);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return {
    salt: btoa(String.fromCharCode(...saltBytes)),
    hash: btoa(String.fromCharCode(...new Uint8Array(digest))),
  };
}

export async function verifyPin(pin, record) {
  if (!record?.salt || !record?.hash) return false;
  const check = await hashPin(String(pin ?? ''), record.salt);
  return check.hash === record.hash;
}

export const localStore = {
  async loadSettings() {
    let saved = null;
    try {
      const row = await tx('kv', 'readonly', (store) => store.get('settings'));
      saved = row?.value ?? null;
    } catch {
      try {
        saved = JSON.parse(localStorage.getItem(SETTINGS_FALLBACK_KEY) ?? 'null');
      } catch {
        saved = null;
      }
    }
    return { ...DEFAULT_SETTINGS, ...(saved && typeof saved === 'object' ? saved : {}) };
  },

  async saveSettings(settings) {
    try {
      await tx('kv', 'readwrite', (store) => store.put({ key: 'settings', value: settings }));
    } catch {
      // Fallback ringan tanpa data URL besar
      const light = { ...settings, logoDataUrl: '' };
      try {
        localStorage.setItem(SETTINGS_FALLBACK_KEY, JSON.stringify(light));
      } catch {
        // Abaikan jika storage penuh
      }
    }
    return settings;
  },

  async listPhotos() {
    try {
      const rows = await tx('photos', 'readonly', (store) => store.getAll());
      return (rows ?? []).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    } catch {
      return [];
    }
  },

  async savePhoto(record) {
    await tx('photos', 'readwrite', (store) => store.put(record));
    return record;
  },

  async deletePhoto(id) {
    await tx('photos', 'readwrite', (store) => store.delete(id));
  },

  async purgeExpiredPhotos(retentionDays = 30) {
    if (!retentionDays || retentionDays <= 0) return 0;
    const cutoff = Date.now() - retentionDays * 86_400_000;
    const photos = await this.listPhotos();
    let count = 0;
    for (const p of photos) {
      if (Date.parse(p.createdAt) < cutoff) {
        await this.deletePhoto(p.id);
        count += 1;
      }
    }
    return count;
  },

  async listCustomBorders() {
    try {
      const rows = await tx('borders', 'readonly', (store) => store.getAll());
      return (rows ?? []).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    } catch {
      return [];
    }
  },

  async saveCustomBorder(border) {
    await tx('borders', 'readwrite', (store) => store.put({ ...border, isBuiltin: false, updatedAt: new Date().toISOString() }));
    return border;
  },

  async deleteCustomBorder(id) {
    await tx('borders', 'readwrite', (store) => store.delete(id));
  },

  async listPresets() {
    try {
      const rows = await tx('presets', 'readonly', (store) => store.getAll());
      return (rows ?? []).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    } catch {
      return [];
    }
  },

  async savePreset(preset) {
    await tx('presets', 'readwrite', (store) => store.put(preset));
    return preset;
  },

  async deletePreset(id) {
    await tx('presets', 'readwrite', (store) => store.delete(id));
  },

  async clearAll() {
    const db = await getDb();
    await Promise.all(
      STORES.map(
        (name) =>
          new Promise((resolve, reject) => {
            const t = db.transaction(name, 'readwrite');
            t.objectStore(name).clear();
            t.oncomplete = resolve;
            t.onerror = () => reject(t.error);
          }),
      ),
    );
    try {
      localStorage.removeItem(SETTINGS_FALLBACK_KEY);
    } catch {
      // Abaikan
    }
  },
};
