// Run in the packaged test window with a marked, disposable profile.
async function runExportRegression() {
  'use strict';
  const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
  const assert = require('node:assert/strict'), crypto = require('node:crypto');
  assert.equal(typeof window.lotsQAExport, 'function', 'Run the disposable Mac integration bundle.');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lots-export-fixture-'));
  try {
    const imageId = 'a'.repeat(32), fileId = 'b'.repeat(32), missingId = 'c'.repeat(32);
    const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4FBzsmtHKsHnVNB5lVwAo2gUykfRi6QAAAABJRU5ErkJggg==', 'base64');
    await fs.writeFile(path.join(root,imageId), pixel);
    await fs.writeFile(path.join(root,fileId), 'attachment bytes');
    const note = {id:'d'.repeat(32), notebookId:'e'.repeat(32), title:'North trail', body:
      '<p>Take <strong>waterproof</strong> matches.</p><ul><li><input type="checkbox" checked> Packed</li></ul>' +
      '<p><span class="joplin-editable"><span class="joplin-source" hidden data-joplin-language="katex">x^2</span></span></p>' +
      '<img alt="Map thumbnail" src=":/' + imageId + '"><a href=":/' + fileId + '">Readings</a>' +
      '<img alt="Missing photo" src=":/' + missingId + '"><img alt="External" src="https://example.invalid/map.png">' +
      '<img alt="'+('Long description '.repeat(25))+'" src=":/'+missingId+'">'+
      '<script>throw new Error("bad script")</script>'};
    let destination;
    const runtime = {
      Note:{load:async id => id === note.id ? {id, body:note.body, parent_id:note.notebookId, markup_language:2} : null},
      Resource:{load:async id => id === imageId ? {id,mime:'image/png',title:'Map.png'} :
        id === fileId ? {id,mime:'text/plain',filename:'readings.txt'} : null,
        fullPath:item => path.join(root,item.id), isReady:async () => true},
      bridge:{showSaveDialog:async () => destination}, fs, path, crypto
    };
    const windowServices = {lotsRuntime:runtime, notesAPI:{...window.notesAPI,permittedResource:id=>runtime.Resource.load(id)}, LotsEditor:window.LotsEditor, LotsFormula:window.LotsFormula,
      addEventListener:window.addEventListener.bind(window), removeEventListener:window.removeEventListener.bind(window),
      LotsPrivacy:{canAccessNote:() => true}};
    const api = window.lotsQAExport(windowServices);
    destination = path.join(root, 'test.html');
    assert.equal(await api.open(note,'html'), true);
    const html = await fs.readFile(destination,'utf8');
    assert.ok(html.includes('data:image/png;base64,' + pixel.toString('base64')));
    assert.ok(html.includes('download="readings.txt"') && html.includes('data:application/octet-stream;base64,'));
    assert.ok(html.includes('Missing photo (attachment unavailable on this Mac)'));
    assert.ok(!html.includes('Long description '.repeat(5)));
    assert.ok(html.includes('<strong>waterproof</strong>'));
    assert.ok(html.includes('<math') && html.includes('<msup>'));
    assert.ok(html.includes('href="https://example.invalid/map.png"') && !html.includes('src="https://'));
    assert.ok(!html.includes('<script') && !html.includes('data-lon-') && !html.includes('file://'));
    destination = path.join(root, 'test.txt');
    assert.equal(await api.open(note,'txt'), true);
    const plain = await fs.readFile(destination,'utf8');
    assert.ok(plain.includes('North trail\n') && plain.includes('Take waterproof matches.') && plain.includes('[x]'));
    assert.ok(plain.includes('Map thumbnail') && !plain.includes('base64') && !plain.includes('<strong>'));
    assert.ok(plain.includes('x^2'));
    destination = path.join(root, 'test.pdf');
    assert.equal(await api.open(note,'pdf'), true);
    const bytes = await fs.readFile(destination);
    assert.ok(bytes.subarray(0,5).equals(Buffer.from('%PDF-')));
    const pdfText = require('node:child_process').execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e',
      'function run(argv) { ObjC.import("PDFKit"); const doc=$.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0])); return ObjC.unwrap(doc.string); }',
      destination], {encoding:'utf8'});
    assert.ok(pdfText.includes('North trail') && pdfText.includes('waterproof'));
    assert.ok(!pdfText.includes('image preview unavailable'));
    assert.ok(!pdfText.includes('Quick Access') && !pdfText.includes('New Note') && !pdfText.includes('Shared Notebooks'));
    assert.equal(document.querySelector('.ln-print-document'), null);
    return 'HTML, plain text and native PDF export passed with an inline image, downloadable attachment, remote image and missing resource.';
  } finally {
    await fs.rm(root, {recursive:true, force:true});
  }
}
