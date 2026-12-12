// Run in a disposable browser profile with app/notebook-covers.js loaded.
async function runNotebookCoversBrowserRegression() {
  const assert = (ok, message) => { if (!ok) throw Error(message); };
  const {thumbnail, markup, open} = window.LotsCovers;
  function fixture(background, ink = '#183858', type = 'image/png', matte = false, cutout = false) {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 100;
    const context = canvas.getContext('2d');
    if (background) {
      context.fillStyle = background;
      context.fillRect(0, 0, 160, 100);
    }
    context.fillStyle = ink;
    context.fillRect(10, 28, 140, 44);
    if (matte) {
      context.fillStyle = '#8c9cac';
      context.fillRect(9, 40, 1, 1);
    }
    context.fillStyle = '#fff';
    context.fillRect(60, 35, 40, 30);
    if (cutout) context.clearRect(12, 34, 5, 5);
    return new Promise(resolve => canvas.toBlob(resolve, type, 0.85));
  }
  async function sample(image) {
    const bitmap = new Image();
    bitmap.src = image;
    await bitmap.decode();
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const pixel = (x, y) => [...context.getImageData(x, y, 1, 1).data];
    return {width: canvas.width, height: canvas.height, pixel};
  }

  const source = await fixture('#f8f8f8');
  const art = await thumbnail(source);
  assert(markup(art).includes('ln-cover-art'), 'White-backed logo should be artwork');
  const {width, height, pixel} = await sample(art);
  assert(width === 142 && height === 46, 'Trim only empty margins and keep the full logo');
  assert(pixel(0, 0)[3] === 0 && pixel(1, 1)[3] === 255, 'Preserve sharp edges on transparent paper');
  assert(pixel(71, 23).every(c => c === 255), 'Keep enclosed white lettering');
  const edge = await sample(await thumbnail(await fixture('white', '#183858', 'image/png', true)));
  const [r, g, b, a] = edge.pixel(1, 13);
  assert(r < 28 && g < 60 && b < 92 && Math.abs(a - 127) <= 2, 'Remove the white fringe on softened edges');
  const alpha = await sample(await thumbnail(await fixture(null), false));
  assert(alpha.pixel(0, 0)[3] === 0 && alpha.pixel(71, 23)[3] === 255, 'Retain PNG transparency');
  const jpeg = await thumbnail(await fixture('white', '#113355', 'image/jpeg'));
  assert(markup(jpeg).includes('ln-cover-art'), 'Handle compressed white backgrounds');
  for (const blob of [await fixture('#569baa'), await fixture('#fff', '#eee'), await fixture('#fff', '#fff')]) {
    const full = await thumbnail(blob);
    const photo = await sample(full);
    assert(!markup(full).includes('ln-cover-art') && photo.width === 220 && photo.height === 270, 'Avoid clearing full-bleed or pale photos');
  }
  assert(!markup('data:image/png;base64,X" onload="alert()') && !markup('data:image/svg+xml;base64,AA'), 'Reject unsafe image URLs');

  const original = await thumbnail(source, false);
  assert(!markup(original).includes('ln-cover-art'), 'Allow keeping white');
  const mixed = await window.LotsCovers.preview(await fixture('white', 'purple', 'image/png', false, true));
  const kept = await sample(mixed.original);
  assert(kept.pixel(14, 36)[3] === 0 && kept.pixel(0, 0)[3] === 255, 'Opt-out should preserve existing transparent pixels');
  const profile = 'cover-test-' + crypto.randomUUID();
  const store = open(profile), db = await store.ready;
  let second;
  try {
    await store.save('art', art);
    await store.save('opaque', original);
    await new Promise((resolve, reject) => {
      const tx = db.transaction('covers', 'readwrite');
      tx.objectStore('covers').put({id: 'old', image: original});
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    const reloaded = open(profile);
    second = await reloaded.ready;
    assert(reloaded.image('art') === markup(art), 'Transparent image should survive reload');
    assert(reloaded.image('opaque') === markup(original), 'Keep-background should survive reload');
    assert(reloaded.image('old').includes('ln-cover-art'), 'Clean legacy JPEGs on display');
    const old = await new Promise((resolve, reject) => {
      const row = db.transaction('covers').objectStore('covers').get('old');
      row.onsuccess = () => resolve(row.result);
      row.onerror = () => reject(row.error);
    });
    assert(old.image === original && !old.prepared, 'Keep the old original intact');
    await reloaded.save('art', null);
    assert(!reloaded.has('art') && !reloaded.image('art'), 'Removing a custom photo should clear it');
  } finally {
    db.close();
    second?.close();
    indexedDB.deleteDatabase('lots-covers.' + profile);
  }
  return 'Passed cover transparency, framing, white detail, photo fallback, opt-out, persistence and legacy display.';
}
