'use strict';

const assert = require('node:assert/strict');
let syncedExample;

async function verifyHistory(core, api) {
  const previousEnabled = core.Setting.value('revisionService.enabled');
  const previousPrivacy = window.LotsPrivacy;
  core.Setting.setValue('revisionService.enabled', true);
  window.lotsHistoryRuntime = {
    revisions: core.Revision, service: core.RevisionService.instance(), note: core.Note, settings: core.Setting,
  };
  require('../app/history.js');

  const expected = async id => (await api.snapshot()).notes.find(note => note.id === id);
  const history = window.LotsHistory;
  const ancestor = await api.createNotebook('Version tests');
  const folder = await api.createNotebook('Versions', ancestor);
  const markdown = 'An **original** note with [an attachment](:/' + '9'.repeat(32) + ')';
  const id = await api.createNote(folder, 'Original breakfast', markdown, 1);
  try {
    const source = await api.createNote(folder, 'First conversion', markdown, 1);
    const original = await expected(source);
    await api.saveNote(source,{markupLanguage:2,body:'<p>Rich text edit</p>'},original.updatedAt);
    const checkpoint = (await history.revisions(source))[0];
    assert.ok(checkpoint,'First Markdown conversion must save the original source');
    assert.equal((await history.readVersion(source,checkpoint.id)).body,markdown);
    assert.deepEqual(await history.revisions(id), []);
    const initial = await expected(id);
    const first = await api.checkpointNoteVersion(id, initial);
    assert.equal(await api.checkpointNoteVersion(id, initial), first);
    assert.deepEqual(await history.readVersion(id, first), {title:initial.title, body:markdown, markupLanguage:1});
    const copy = await history.copyVersion(id, first, folder);
    assert.notEqual(copy, id);
    assert.equal((await core.Note.load(copy)).markup_language, 1);
    assert.equal((await core.Note.load(copy)).body, markdown);
    await assert.rejects(() => history.readVersion(copy, first), /no longer available/);

    const other = await api.createNotebook('Outside version tests');
    window.LotsPrivacy = {canAccessFolder:()=>true, canAccessNote:()=>true, isProtected:key=>key===ancestor};
    await assert.rejects(history.copyVersion(id, first, other), /same access/);
    const safe = await history.copyVersion(id, first, folder);
    assert.equal((await core.Note.load(safe)).body, markdown);
    window.LotsPrivacy = previousPrivacy;
    const originalLoad = core.Folder.load;
    core.Folder.load = async function(key, ...args) {
      const row = await originalLoad.call(this, key, ...args);
      return key === other ? {...row, share_id:'c'.repeat(32)} : row;
    };
    try { await assert.rejects(history.copyVersion(id, first, other), /sharing changed/); }
    finally { core.Folder.load = originalLoad; }
    assert.deepEqual(await core.Folder.noteIds(other), []);

    // This external change also simulates a change of format by a second client.
    const rich = '<h2>Later breakfast</h2><p>Cold <em>coffee</em>.</p>';
    await core.Note.save({id, title:'Later breakfast', body:rich, markup_language:2, updated_time:Date.now()+60000},
      {autoTimestamp:false});
    await assert.rejects(() => api.restoreNoteVersion(id, first, initial), /changed/);
    assert.equal((await core.Note.load(id)).body, rich);
    const edited = await expected(id);
    await api.restoreNoteVersion(id, first, edited);
    const restored = await core.Note.load(id);
    assert.equal(restored.title, initial.title);
    assert.equal(restored.body, markdown);
    assert.equal(restored.markup_language, 1);
    assert.equal(restored.parent_id, folder);
    assert.ok(restored.updated_time > edited.updatedAt, 'Restore must supersede a version from a fast clock');
    const backups = await history.revisions(id);
    const beforeRestore = backups.find(revision => revision.id !== first);
    assert.ok(beforeRestore, 'Restore must preserve the previous current note');
    assert.deepEqual(await history.readVersion(id, beforeRestore.id), {title:edited.title, body:rich, markupLanguage:2});
    syncedExample = {id, revisionId:beforeRestore.id, body:rich};

    core.Setting.setValue('revisionService.enabled', false);
    const latest = await expected(id);
    await assert.rejects(() => api.restoreNoteVersion(id, beforeRestore.id, latest), /disabled/);
    await assert.rejects(() => api.checkpointNoteVersion(id, latest), /disabled/);
    assert.equal((await core.Note.load(id)).body, markdown);
    core.Setting.setValue('revisionService.enabled', true);
    window.LotsPrivacy = {canAccessFolder: () => true, canAccessNote: noteId => noteId !== id};
    await assert.rejects(() => history.readVersion(id, first), /Unlock/);
    await assert.rejects(() => history.copyVersion(id, first, folder), /Unlock/);
    await assert.rejects(() => api.checkpointNoteVersion(id, edited), /unavailable/);
    window.LotsPrivacy = previousPrivacy;
    await core.Note.save({ id, is_locked:1 });
    await assert.rejects(() => history.revisions(id), /Unlock/);
    // Keep the shared sync fixture free of artificial ciphertext.
    await core.Note.save({ id, is_locked:0 });
    console.log('PASS: real Joplin version reconstruction, original formats, restored copies, backed-up restores, stale edit and protected-note rejection.');
  } finally {
    window.LotsPrivacy = previousPrivacy;
    core.Setting.setValue('revisionService.enabled', previousEnabled);
  }
}

async function verifySyncedHistory() {
  const {id, revisionId, body} = syncedExample;
  const revision = await window.LotsHistory.readVersion(id, revisionId);
  assert.equal(revision.body, body);
  assert.equal(revision.markupLanguage, 2);
  console.log('PASS: a second Joplin profile downloaded and reconstructed the saved revision.');
}

module.exports = { verifyHistory, verifySyncedHistory };
