// Retain the original local thumbnails as migration inputs. PNG denotes artwork with transparency.
(() => {
  'use strict';
  const valid = data => typeof data === 'string' && /^data:image\/(jpeg|png);base64,[0-9a-z+/=]+$/i.test(data);
  const isArt = data => /^data:image\/png;/i.test(data);
  function markup(image) {
    if (!valid(image)) return '';
    return '<img class="ln-cover-photo' + (isArt(image) ? ' ln-cover-art' : '') +
        '" alt="" draggable="false" src="' + image + '">';
  }

  function canvas(width, height) {
    const result = document.createElement('canvas');
    result.width = width;
    result.height = height;
    return result;
  }

  // Only clear neutral white reachable from the outside. This leaves white
  // lettering and other enclosed details intact, even against a dark cover.
  function clearPaper({data, width, height}) {
    const count = width * height;
    const contrast = new Uint8Array(count);
    const marks = new Uint8Array(count);
    const queue = new Uint32Array(count);
    const WHITE = 1, PAPER = 2, FRINGE = 3;
    let end = 0, edges = 0, ink = 0;
    for (let i = 0; i < count; i++) {
      const p = i * 4, alpha = data[p + 3];
      const low = Math.min(data[p], data[p + 1], data[p + 2]);
      contrast[i] = 255 - low;
      if (alpha >= 128 && low <= 200) ink++;
      if (low >= 235 && Math.max(data[p], data[p + 1], data[p + 2]) - low <= 12 && alpha >= 235)
        marks[i] = WHITE;
      if (i < width || i >= count - width || i % width === 0 || i % width === width - 1) {
        edges++;
        if (marks[i] === WHITE) {
          marks[i] = PAPER;
          queue[end++] = i;
        }
      }
    }
    // Don't erase a pale photo, a blank cover, or white art already on alpha.
    if (end < edges * 0.7 || ink < count * 0.005) return false;

    function neighbors(i, visit) {
      if (i >= width) visit(i - width);
      if (i + width < count) visit(i + width);
      if (i % width) visit(i - 1);
      if (i % width < width - 1) visit(i + 1);
    }
    function extend(i) {
      if (marks[i] === WHITE) {
        marks[i] = PAPER;
        queue[end++] = i;
      } else if (!marks[i]) marks[i] = FRINGE;
    }
    for (let start = 0; start < end; start++) {
      const i = queue[start];
      data[i * 4 + 3] = 0;
      neighbors(i, extend);
    }

    // Undo the white matte on antialiased edge pixels using the closest ink.
    // Solid colors with no darker neighbor retain their original opacity.
    for (let i = 0; i < count; i++) {
      const p = i * 4;
      if (marks[i] !== FRINGE || contrast[i] >= 207 || data[p + 3] < 235) continue;
      let strongest = contrast[i];
      neighbors(i, j => {
        if (!marks[j] && data[j * 4 + 3] >= 235) strongest = Math.max(strongest, contrast[j]);
      });
      if (strongest > contrast[i]) {
        const opacity = contrast[i] / strongest;
        for (let c = p; c < p + 3; c++) data[c] = 255 - (255 - data[c]) / opacity;
        data[p + 3] *= opacity;
      }
    }
    return true;
  }

  function artwork(image, removeWhite) {
    // Analyze the whole image before cropping. Bound memory even on large uploads.
    const scale = Math.min(1, 560 / Math.max(image.width, image.height));
    const w = Math.max(1, Math.round(image.width * scale)), h = Math.max(1, Math.round(image.height * scale));
    const source = canvas(w, h);
    const context = source.getContext('2d');
    context.drawImage(image, 0, 0, w, h);
    const pixels = context.getImageData(0, 0, w, h);
    const cleaned = removeWhite && clearPaper(pixels);
    let left = w, top = h, right = -1, bottom = -1, transparent = false;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const alpha = pixels.data[(y * w + x) * 4 + 3];
        if (alpha < 255) transparent = true;
        if (alpha === 0) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
    if (!transparent) return null;
    context.putImageData(pixels, 0, 0);
    if (right < 0) throw new Error('Choose an image with visible artwork.');

    // Trim excess blank margins without stretching or clipping wide logos.
    const x = Math.max(0, left - 1), y = Math.max(0, top - 1);
    const width = Math.min(w, right + 2) - x, height = Math.min(h, bottom + 2) - y;
    const fit = Math.min(1, 220 / width, 270 / height);
    const output = canvas(Math.max(1, Math.round(width * fit)), Math.max(1, Math.round(height * fit)));
    output.getContext('2d').drawImage(source, x, y, width, height, 0, 0, output.width, output.height);
    return {image: output.toDataURL('image/png'), cleaned};
  }

  async function preview(file, removeWhite = true) {
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type) || file.size > 20 * 1024 * 1024)
      throw new Error('Choose a PNG, JPEG, WebP, or GIF image under 20 MB.');
    const image = await createImageBitmap(file);
    try {
      const art = artwork(image, removeWhite);
      if (art && !art.cleaned) return {image: art.image};
      // A logo may contain both a white border and transparent regions.
      // Keep its existing alpha when the user switches off cleanup.
      const originalArt = art && artwork(image, false);
      if (originalArt) return {image: art.image, original: originalArt.image};
      const output = canvas(220, 270);
      const scale = Math.max(output.width / image.width, output.height / image.height);
      const width = output.width / scale, height = output.height / scale;
      output.getContext('2d').drawImage(image, (image.width - width) / 2, (image.height - height) / 2,
                        width, height, 0, 0, output.width, output.height);
      const original = output.toDataURL('image/jpeg', 0.86);
      return art ? {image: art.image, original} : {image: original};
    } finally {
      image.close();
    }
  }

  async function thumbnail(file, removeWhite = true) {
    return (await preview(file, removeWhite)).image;
  }

  function open(profile) {
    const cache = new Map(), originals = new Map();
    const ready = new Promise((resolve, reject) => {
      const request = indexedDB.open('lots-covers.' + profile, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('covers', {keyPath: 'id'});
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const all = db.transaction('covers').objectStore('covers').getAll();
        all.onerror = () => reject(all.error);
        all.onsuccess = () => resolve({db, rows: all.result});
      };
    }).then(async ({db, rows}) => {
      for (const {id, image, prepared} of rows) {
        const html = markup(image);
        if (!html) continue;
        originals.set(id, image);
        cache.set(id, html);
        // Older builds flattened all covers onto white. Clean up these JPEGs
        // only in memory, once per profile load. Never undo a new opt-out.
        if (!prepared && !isArt(image)) {
          try {
            const legacy = new Image();
            legacy.src = image;
            await legacy.decode();
            const art = artwork(legacy, true);
            if (art) { originals.set(id, art.image); cache.set(id, markup(art.image)); }
          } catch { /* Keep the stored thumbnail if conversion fails. */ }
        }
      }
      return db;
    });
    return {
      ready,
      original: id => originals.get(id),
      has: id => cache.has(id),
      image: id => cache.get(id) || '',
      async save(id, image) {
        const db = await ready;
        const html = markup(image);
        if (image && !html) throw new Error('This cover image could not be saved.');
        await new Promise((resolve, reject) => {
          const transaction = db.transaction('covers', 'readwrite');
          const store = transaction.objectStore('covers');
          if (image) store.put({id, image, prepared: true}); else store.delete(id);
          transaction.oncomplete = resolve;
          transaction.onabort = () => reject(transaction.error || new Error('The cover could not be saved.'));
        });
        if (image) { originals.set(id,image); cache.set(id, html); } else { originals.delete(id); cache.delete(id); }
      }
    };
  }
  window.LotsCovers = {open, thumbnail, markup, preview};
})();
