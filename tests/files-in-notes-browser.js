// Exercise the shipped editor, Joplin resources, native PDF rasterizer, and autosave together.
async function runFilesInNotesBrowserRegression() {
  'use strict';
  const assert = require('node:assert/strict');
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const home = process.env.LOTSOFNOTES_TEST_HOME;
  assert.ok(home && (await fs.stat(path.join(home, '.lotsofnotes-test-home'))).isFile(),
    'This regression must run with a marked disposable profile');
  const api = window.notesAPI, bridge = window.lotsQAFileBridge;
  assert.equal(typeof bridge?.showOpenDialog, 'function', 'The test file picker was not attached');
  const originalPicker = bridge.showOpenDialog;
  const temp = await fs.mkdtemp(path.join(home, 'inline-files-'));
  const body = () => document.querySelector('.ln-editorpane .lon-rich');

  async function wait(read, message) {
    const deadline = performance.now() + 18000;
    while (performance.now() < deadline) {
      const value = await read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 45));
    }
    throw new Error(message);
  }

  // A complete PDF with a red first page and blue second page. No external fonts or fixtures.
  function twoPagePdf() {
    const page = content => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 80] /Resources << >> /Contents ' + content + ' 0 R >>';
    const drawing = color => {
      const stream = color + ' rg 0 0 100 80 re f\n';
      return '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream';
    };
    const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
                     page(4), drawing('1 0 0'), page(6), drawing('0 0 1')];
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((object, i) => {
      offsets.push(pdf.length);
      pdf += (i+1) + ' 0 obj\n' + object + '\nendobj\n';
    });
    const xref = pdf.length;
    pdf += 'xref\n0 ' + offsets.length + '\n0000000000 65535 f \n';
    for (const offset of offsets.slice(1)) pdf += String(offset).padStart(10, '0') + ' 00000 n \n';
    pdf += 'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    return Buffer.from(pdf, 'ascii');
  }

  async function selectNote(id) {
    const row = await wait(() => document.querySelector('.ln-row[data-note-id="' + id + '"]'), 'Cannot find fixture note in list');
    row.click();
    await wait(() => document.querySelector('.ln-row.selected')?.dataset.noteId === id, 'Wrong note opened');
  }
  async function pick(noteId, name, bytes) {
    const file = path.join(temp, name);
    await fs.writeFile(file, bytes);
    bridge.showOpenDialog = async () => [file];
    try {
      const resource = await api.pickRichAttachment(noteId);
      assert.ok(resource && /^[a-f0-9]{32}$/.test(resource.id), 'File picker did not create a Joplin resource');
      return resource.id;
    } finally { bridge.showOpenDialog = originalPicker; }
  }
  const occurrences = id => Array.from(body().querySelectorAll('[data-lon-href=":/' + id + '"]'));
  const widget = chip => chip.querySelector('[data-lon-attachment-ui]');
  async function verifyPage(chip, channel) {
    chip.scrollIntoView({block:'center'});
    await wait(() => {
      const img = widget(chip)?.querySelector('img[src^="data:image/png"]');
      if (!img?.complete || !img.naturalWidth) return false;
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d');
      // The colored fill extends to the edge of the page. Sampling the corners
      // also catches a smaller drawing centered on an oversized white raster.
      return [[0.05,0.05], [0.5,0.5], [0.95,0.95]].every(([x,y]) => {
        context.drawImage(img, Math.floor(img.naturalWidth*x), Math.floor(img.naturalHeight*y), 1, 1, 0, 0, 1, 1);
        const pixel = context.getImageData(0, 0, 1, 1).data;
        return pixel[channel] > 220 && pixel[channel === 0 ? 2 : 0] < 40 && pixel[3] > 220;
      });
    }, 'Expected native PDF page ' + (channel === 0 ? 1 : 2) + ' pixels in the editor');
  }
  async function setMode(chip, value) {
    chip.scrollIntoView({block:'center'});
    const selector = await wait(() => widget(chip)?.querySelector('select'), 'Attachment view selector missing');
    assert.deepEqual(Array.from(selector.options, o => o.value), ['text','thumbnail','small','medium','large']);
    selector.value = value;
    selector.dispatchEvent(new Event('change',{bubbles:true}));
    await wait(() => chip.dataset.lonAttachmentMode === value, 'Attachment display choice did not change');
  }
  try {
    const folder = await api.createNotebook('Attachment verification');
    const source = await api.createNote(folder, 'Field PDF and archive', '<p>Files</p>', 2);
    const linked = await api.createNote(folder, 'Related field note', '<p>Opened the other note.</p>', 2);
    const pdf = await pick(source, 'swatches.pdf', twoPagePdf());
    const zip = await pick(source, 'sample.zip', Buffer.from('504b0506000000000000000000000000000000000000', 'hex'));
    const note = (await api.snapshot()).notes.find(n => n.id === source);
    const firstLabel = 'First swatch sheet', secondLabel = 'Second swatch sheet';
    const markup = '<p><a href=":/' + pdf + '">' + firstLabel + '</a></p><p><a href=":/' + pdf + '">' + secondLabel +
      '</a></p><p><a href=":/' + zip + '">Archive original</a></p><p><a href=":/' + linked + '">Field guide</a></p>';
    await api.saveNote(source,{body:markup,markupLanguage:2},note.updatedAt);
    window.dispatchEvent(new Event('focus'));
    document.querySelector('.ln-sidebar [data-action="all"]').click();
    await selectNote(source);
    const refs = occurrences(pdf);
    assert.equal(refs.length, 2);
    await verifyPage(refs[0], 0);
    const next = await wait(() => widget(refs[0])?.querySelector('button[aria-label*="next" i]'), 'Next PDF page button missing');
    next.click();
    await verifyPage(refs[0], 2);
    const prev = widget(refs[0]).querySelector('button[aria-label*="previous" i]');
    assert.ok(prev && !prev.disabled, 'Previous PDF page button missing');
    prev.click();
    await verifyPage(refs[0], 0);
    await setMode(refs[0], 'large');
    await setMode(refs[1], 'text');
    const archive = occurrences(zip)[0];
    archive.scrollIntoView({block:'center'});
    await wait(() => [...(widget(archive)?.querySelectorAll('button') || [])].some(b =>
      !b.disabled && /open/i.test((b.getAttribute('aria-label') || '') + ' ' + b.textContent)), 'Unsupported file has no Open control');
    assert.equal(widget(occurrences(linked)[0]), null, 'Note link became an attachment');
    const wantedModes = async () => {
      const saved = (await api.snapshot()).notes.find(n => n.id === source);
      const template = document.createElement('template'); template.innerHTML = saved.body;
      const anchors = Array.from(template.content.querySelectorAll('a[href=":/' + pdf + '"]'));
      return anchors.length === 2 && anchors[0].dataset.lonAttachmentMode === 'large' &&
        anchors[1].dataset.lonAttachmentMode === 'text' && saved;
    };
    const saved = await wait(wantedModes, 'Normal autosave did not persist the two distinct views');
    assert.doesNotMatch(saved.body, /data:image|data-lon-attachment-ui|blob:|file:\/\/|<button|<select|<canvas/i);

    const range = document.createRange(); range.selectNode(refs[0]);
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
    const clipboard = new DataTransfer();
    body().dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:clipboard}));
    const copy = document.createElement('template'); copy.innerHTML = clipboard.getData('text/html');
    const copied = copy.content.querySelector('a');
    assert.ok(copied && copied.getAttribute('href') === ':/' + pdf && copied.dataset.lonAttachmentMode === 'large');
    assert.equal(copied.textContent, firstLabel);
    assert.doesNotMatch(clipboard.getData('text/html'), /data:image|data-lon-attachment-ui|blob:|file:\/\//i);
    selection.removeAllRanges();

    occurrences(linked)[0].dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,metaKey:true}));
    await wait(() => document.querySelector('.lon-title').value === 'Related field note', 'Original internal link was not followed');
    await selectNote(source);
    const reopened = occurrences(pdf);
    assert.deepEqual(reopened.map(n => n.dataset.lonAttachmentMode), ['large','text']);
    await verifyPage(reopened[0], 0);
    return 'Real PDFs rendered red and blue pages inline. Both placements, clipboard, native autosave, reopening, internal links and an unsupported original passed.';
  } finally {
    bridge.showOpenDialog = originalPicker;
    await fs.rm(temp,{recursive:true,force:true});
  }
}
