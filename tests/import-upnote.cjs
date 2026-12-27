'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const uuid = '0fd7ad6b-ce33-493e-ae3c-17d4696dea22';
let sourceNote, imageResource, primaryFolder;

async function verifyUpNote(core, api) {
  window.LotsPrivacy ??= {status:()=>({appLocked:false}),canAccessNote:()=>true,canAccessFolder:()=>true,
    isProtected:()=>false,isNoteProtected:()=>false};
  const root = path.join(core.Setting.value('profileDir'), 'UpNote_2026-10-23_10-30-00');
  const space = path.join(root, 'Work');
  for (const folder of ['Files', 'notebooks/Studio/Ideas', 'notebooks/Meetings', 'notebooks/Unused'])
    await fs.mkdir(path.join(space, folder), {recursive: true});
  const image = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jc7sAAAAASUVORK5CYII=', 'base64');
  await fs.writeFile(path.join(space, 'Files/diagram.png'), image);
  await fs.writeFile(path.join(space, 'Files/project.pdf'), Buffer.from('%PDF-1.4\nfixture'));
  const noteHtml = '<html><head><title>Paper</title><meta name="upnote-id" content="' + uuid +
      '"><style>unsafe</style></head><body><div class="shine-editor"><h2>Paper</h2><p><strong>Discuss</strong> <span style="color:#bc4646">today</span></p><ul><li data-checked="true">Outline</li></ul><p><a data-upnote-tag="#Draft">#Draft</a></p><img src="Files/diagram.png" onerror="invalid"><a href="Files/project.pdf">Slides</a><a href="Index.html">Index</a><img src="../../outside.png" alt="Outside image"><img src="https://invalid.example/test" alt="Remote image"><script>unsafe()</script></div></body></html>';
  await fs.writeFile(path.join(space, 'Paper.html'), noteHtml);
  await fs.writeFile(
      path.join(space, 'Index.html'), '<p><a data-note-id="' + uuid + '" href="Paper.html">Read paper</a></p>');
  await fs.writeFile(path.join(space, 'Readme.md'), 'Do not import me');
  await fs.symlink('../../../Paper.html', path.join(space, 'notebooks/Studio/Ideas/Paper.html'));
  await fs.writeFile(path.join(space, 'notebooks/Meetings/Paper.html.lnk'), Buffer.from([76, 0, 0, 0]));
  await fs.writeFile(
      path.join(space, 'notebooks/Meetings/Index.html'),
      '<meta http-equiv="refresh" content="0;url=../../Index.html">');
  await fs.symlink('/etc', path.join(space, 'linked-directory'));
  await fs.symlink('/tmp', path.join(space, 'Files/unsafe'));
  const resourceDir = path.join(core.Setting.value('profileDir'), 'import-test-resources');
  await fs.mkdir(resourceDir, {recursive: true});
  core.Setting.setValue('resourceDir', resourceDir);
  core.testBridge.showOpenDialog = async () => [root];
  const before = (await api.snapshot()).notes.length;
  const preview = await window.LotsUpNote.chooseExport();
  const compared = await window.LotsUpNote.compareExport(preview.token, preview.review.findIndex(n=>n.path.endsWith('Paper.html')));
  assert.equal(compared.original,noteHtml);
  assert.equal(compared.hashes.length,2);
  assert.equal(compared.memberships.length,2);
  assert.ok(compared.converted.includes('Discuss') && !compared.converted.includes('onerror'));
  assert.equal((await api.snapshot()).notes.length, before, 'Preview never writes notes');
  assert.equal(preview.newNotes, 2);
  const paperPreview=preview.review.find(n=>n.path==='Work/Paper.html');
  assert.deepEqual(paperPreview.exportPath,['Work']);
  assert.ok(paperPreview.destinations.some(parts=>parts.join('/')==='Work/Studio/Ideas'));
  assert.equal(paperPreview.missing.length,2);
  assert.equal(preview.missingFiles,2);
  assert.ok(preview.skippedSources.includes('Work/Readme.md'));
  assert.equal(preview.attachments, 2);
  assert.equal(preview.multipleMemberships, 1);
  assert.ok(preview.warnings.some(w => w.includes('Only HTML')));
  assert.ok(preview.warnings.some(w => w.includes('unavailable local link')));
  await assert.rejects(window.LotsUpNote.importExport('invalid-token'), /preview/);
  const result = await window.LotsUpNote.importExport(preview.token);
  assert.deepEqual([result.created, result.attachments], [2, 2]);
  const snapshot = await api.snapshot();
  const paper = snapshot.notes.find(n => n.title === 'Paper'),
        index = snapshot.notes.find(n => n.title === 'Index');
  sourceNote = paper.id;
  primaryFolder = paper.notebookId;
  assert.equal(paper.markupLanguage, 2);
  assert.deepEqual(paper.tags, ['Draft']);
  assert.equal(paper.body.includes('<h2>Paper'), false);
  assert.match(paper.body, /<strong>Discuss<\/strong>/);
  assert.match(paper.body, /type="checkbox" checked/);
  assert.match(paper.body, /color:#bc4646/);
  assert.doesNotMatch(paper.body, /unsafe|https:\/\/invalid|onerror|<script|\.\.\//);
  assert.ok(paper.body.includes(':/' + index.id));
  assert.ok(index.body.includes(':/' + paper.id));
  imageResource = /<img src=":\/([0-9a-f]{32})"/.exec(paper.body)[1];
  const resource = await core.Resource.load(imageResource);
  assert.equal(resource.title, 'diagram.png');
  assert.deepEqual(await fs.readFile(core.Resource.fullPath(resource)), image);
  const view = window.LotsOrganization.index(snapshot);
  assert.equal(view.notebookIds(paper).length, 2);
  assert.deepEqual(
      view.notebookIds(paper).map(id => snapshot.notebooks.find(f => f.id === id).title).sort(),
      ['Ideas', 'Meetings']);
  assert.ok(snapshot.notebooks.some(f => f.title === 'Unused'));
  const again = await window.LotsUpNote.chooseExport();
  assert.equal(again.newNotes, 0);
  assert.equal(again.changedNotes, 0);
  assert.equal((await window.LotsUpNote.importExport(again.token)).created, 0);
  await fs.mkdir(path.join(space,'notebooks','Empty after first import'));
  const extraFolder = await window.LotsUpNote.chooseExport();
  assert.equal(extraFolder.newNotes,0);
  assert.equal(extraFolder.emptyNotebooks,1);
  assert.equal((await window.LotsUpNote.importExport(extraFolder.token)).notebooks,1);
  const indexFile = path.join(space,'Index.html'), indexMarkup = await fs.readFile(indexFile,'utf8');
  await fs.writeFile(path.join(space,'Paper.html'),noteHtml.replace(/<meta name="upnote-id"[^>]+>/,''));
  await fs.writeFile(indexFile,indexMarkup.replace(/data-note-id="[^"]+"/,''));
  const withoutIds = await window.LotsUpNote.chooseExport();
  assert.equal(withoutIds.newNotes,0,'Removing a backlink UUID must not create a duplicate');
  await fs.writeFile(indexFile,indexMarkup);
  await api.saveNote(sourceNote, {title: 'Edited on this Mac'});
  await fs.writeFile(path.join(space, 'Paper.html'), noteHtml.replace('Discuss', 'Different'));
  const changed = await window.LotsUpNote.chooseExport();
  assert.equal(changed.changedNotes, 1);
  await window.LotsUpNote.importExport(changed.token);
  assert.equal((await core.Note.load(sourceNote)).title, 'Edited on this Mac');
  // Simulate an interrupted membership/tag write after the note itself is durable.
  await fs.writeFile(path.join(space, 'Retry.html'), '<p>Retry <a data-upnote-tag="#Retry">#Retry</a></p>');
  const add = core.Tag.addNote;
  core.Tag.addNote = async () => {
    throw new Error('Simulated interruption');
  };
  try {
    const p = await window.LotsUpNote.chooseExport();
    await assert.rejects(window.LotsUpNote.importExport(p.token), /Simulated interruption/);
  } finally {
    core.Tag.addNote = add;
  }
  const partial = await window.LotsUpNote.chooseExport();
  assert.equal(partial.resumableNotes, 1);
  await window.LotsUpNote.importExport(partial.token);
  assert.equal(
      (await api.snapshot()).notes.filter(n => n.title === 'Retry' && n.tags.includes('Retry')).length, 1);
  const previous = window.LotsPrivacy;
  window.LotsPrivacy = {
    ...previous,
    canAccessFolder: () => true,
    canAccessNote: id => id !== sourceNote,
    status: () => ({folders: [], notes: [sourceNote]})
  };
  try {
    const masked = await window.LotsUpNote.chooseExport();
    assert.equal(masked.changedNotes, 0);
    await assert.rejects(api.noteTags(sourceNote), /unavailable/);
    assert.ok(!(await api.linkChoices('')).some(n => n.id === sourceNote));
    const otherTags = await api.noteTags(index.id);
    assert.ok(!otherTags.tags.some(t => t.title === 'Draft'));
    assert.equal(await api.resourceURL(imageResource, sourceNote), null);
    await assert.rejects(api.openResource(imageResource, sourceNote), /unavailable/);
  } finally {
    window.LotsPrivacy = previous;
  }
  const categories = '---\r\ndate: 2026-01-03 10:25:00\r\ncreated: 2026-01-02 10:25:00\r\n' +
    'categories:\r\n- Studio / Ideas\r\n- Journal\r\n- Studio / Ideas\r\n' +
    'tags:\r\n- Work\r\n- "#Draft"\r\n- Work\r\n---\r\n\r\n## Draft\r\n';
  await fs.writeFile(path.join(space, 'Draft.md'), categories);
  const withCategories = await window.LotsUpNote.chooseExport();
  const draftIndex = withCategories.review.findIndex(n => n.path === 'Work/Draft.md');
  const draft = await window.LotsUpNote.compareExport(withCategories.token, draftIndex);
  assert.deepEqual(draft.memberships, ['Work / Studio / Ideas', 'Work / Journal']);
  assert.ok(!draft.converted.includes('categories:'));
  const imported = await window.LotsUpNote.importExport(withCategories.token);
  assert.equal(imported.created,1);
  const md = (await api.snapshot()).notes.find(n=>n.id===imported.firstNote);
  assert.deepEqual(md.tags.sort(),['Draft','Work']);
  const saved = await core.Note.load(md.id);
  assert.equal(saved.user_created_time,Date.parse('2026-01-02T10:25:00'));
  assert.equal(saved.user_updated_time,Date.parse('2026-01-03T10:25:00'));
  assert.ok(saved.updated_time>saved.user_updated_time);
  console.log(
      'PASS: UpNote HTML preview, actual copied image/PDF resources, notebook shortcuts, tags, internal links, repeatable import, interruption recovery, and private-note guards.');
}
async function verifySyncedUpNote(core) {
  const paper = await core.Note.load(sourceNote);
  assert.equal(paper.parent_id, primaryFolder);
  assert.equal(paper.markup_language, 2);
  assert.ok(paper.body.includes(':/' + imageResource));
  assert.equal((await core.Resource.load(imageResource)).title, 'diagram.png');
  assert.equal(JSON.parse(paper.user_data)['net.lotsofnotes.mac-desktop'].upNoteImport.v.complete, true);
}
module.exports = {
  verifyUpNote,
  verifySyncedUpNote
};
