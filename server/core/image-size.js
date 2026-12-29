import { readFile } from 'node:fs/promises';

/**
 * Membaca dimensi PNG/JPG tanpa dependensi gambar.
 * Dipakai untuk memastikan berkas yang diunggah benar-benar beresolusi 300 DPI
 * sesuai ukuran kertas yang diklaim klien.
 */
const MAX_DIMENSION = 12_000;
const MAX_PIXELS = 60_000_000;

function validDims(width, height) {
  return Number.isInteger(width) && Number.isInteger(height) &&
    width >= 1 && height >= 1 &&
    width <= MAX_DIMENSION && height <= MAX_DIMENSION &&
    width * height <= MAX_PIXELS;
}

export async function readImageSize(filePath) {
  const buffer = await readFile(filePath);

  if (
    buffer.length > 24 &&
    buffer[0] === 0x89 && buffer[1] === 0x50 &&
    buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a &&
    buffer[6] === 0x1a && buffer[7] === 0x0a
  ) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    if (!validDims(width, height)) return null;
    return { type: 'png', width, height };
  }

  if (buffer.length > 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) { offset += 1; continue; }
      const marker = buffer[offset + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const length = buffer.readUInt16BE(offset + 2);
      const isSof = marker >= 0xc0 && marker <= 0xcf &&
        marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) {
        const height = buffer.readUInt16BE(offset + 5);
        const width = buffer.readUInt16BE(offset + 7);
        if (!validDims(width, height)) return null;
        return { type: 'jpeg', height, width };
      }
      if (length < 2) break;
      offset += 2 + length;
    }
  }

  return null;
}
