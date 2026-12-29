/**
 * Deteksi otomatis area transparan pada berkas PNG (Canva / Figma)
 * menggunakan connected components sederhana pada alpha channel.
 */
export async function detectTransparentSlots(dataUrl) {
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('PNG gagal dimuat.'));
    el.src = dataUrl;
  });

  const targetW = img.naturalWidth;
  const targetH = img.naturalHeight;
  const sampleMax = 240;
  const scale = Math.min(1, sampleMax / Math.max(targetW, targetH));
  const sw = Math.max(16, Math.round(targetW * scale));
  const sh = Math.max(16, Math.round(targetH * scale));

  const c = document.createElement('canvas');
  c.width = sw;
  c.height = sh;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, sw, sh);
  const { data } = ctx.getImageData(0, 0, sw, sh);

  const visited = new Uint8Array(sw * sh);
  const boxes = [];
  const minPixels = Math.round(sw * sh * 0.025);

  const isTransparent = (x, y) => data[(y * sw + x) * 4 + 3] < 40;

  for (let y = 1; y < sh - 1; y += 1) {
    for (let x = 1; x < sw - 1; x += 1) {
      const idx = y * sw + x;
      if (visited[idx] || !isTransparent(x, y)) continue;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let count = 0;
      const queue = [x, y];
      visited[idx] = 1;

      while (queue.length) {
        const qy = queue.pop();
        const qx = queue.pop();
        count += 1;
        if (qx < minX) minX = qx;
        if (qx > maxX) maxX = qx;
        if (qy < minY) minY = qy;
        if (qy > maxY) maxY = qy;

        const neighbors = [[qx - 1, qy], [qx + 1, qy], [qx, qy - 1], [qx, qy + 1]];
        for (const [nx, ny] of neighbors) {
          if (nx < 0 || ny < 0 || nx >= sw || ny >= sh) continue;
          const nidx = ny * sw + nx;
          if (!visited[nidx] && isTransparent(nx, ny)) {
            visited[nidx] = 1;
            queue.push(nx, ny);
          }
        }
      }

      // Skip background outer border region touching canvas corners
      const touchesOuterEdge = minX <= 1 && maxX >= sw - 2 && minY <= 1 && maxY >= sh - 2;
      if (count >= minPixels && !touchesOuterEdge) {
        boxes.push({
          x: Math.round((minX / sw) * targetW),
          y: Math.round((minY / sh) * targetH),
          w: Math.round(((maxX - minX + 1) / sw) * targetW),
          h: Math.round(((maxY - minY + 1) / sh) * targetH),
          radius: 8,
          shape: 'rect',
          rotation: 0,
          shadow: false,
        });
      }
    }
  }

  return {
    width: targetW,
    height: targetH,
    slots: boxes.slice(0, 6).sort((a, b) => a.y - b.y || a.x - b.x),
  };
}
