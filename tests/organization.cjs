// Runs inside the two-profile real Joplin model/synchronizer harness in joplin-backend.cjs.
'use strict';
const assert = require('node:assert/strict');
const fixture = {};
const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const view = async api => window.LotsOrganization.index(await api.snapshot());
async function verifyOrganization(core, api) {
  const {organization: data} = api;
  const parent = await api.createNotebook('Organization test primary');
  const child = await api.createNotebook('Organization test subfolder', parent);
  const secondary = await api.createNotebook('Organization test additional');
  const third = await api.createNotebook('Organization test third');
  const noteId = await api.createNote(child, 'Organization test note', '<p>One original</p>');
  const work = await data.createSpace('Work space');
  const off = await data.createSpace('After hours');
  await assert.rejects(() => data.createSpace('WORK SPACE'), /already/);
  await data.assignNotebook(parent, work);
  await data.assignNotebook(secondary, off);
  let result = await view(api);
  assert.equal(result.spaceId(child), work);
  await data.assignNotebook(child, 'personal');
  assert.equal((await view(api)).spaceId(child), 'personal');
  await data.assignNotebook(child, null);
  assert.equal((await view(api)).spaceId(child), work);
  const before = await core.Note.load(noteId);
  await Promise.all([data.setMembership(noteId, secondary, true), data.setMembership(noteId, third, true)]);
  await data.setMembership(noteId, secondary, true);
  const after = await core.Note.load(noteId);
  assert.deepEqual(
      before, after, 'Organization preserves note identity, contents, primary and modification time.');
  let snapshot = await api.snapshot();
  result = window.LotsOrganization.index(snapshot);
  const note = snapshot.notes.find(n => n.id === noteId);
  assert.equal(snapshot.notes.filter(n => n.title === 'Organization test note').length, 1);
  assert.deepEqual(new Set(result.notebookIds(note)), new Set([child, secondary, third]));
  assert.equal(result.noteInSpace(note, work), true);
  assert.equal(result.noteInSpace(note, off), true);
  assert.equal(result.noteInSpace(note, 'personal'), true);
  const [catalog] = snapshot.notebooks.filter(b => b.organization?.catalog);
  assert.ok(catalog);
  assert.ok(!result.notebooks.some(b => b.id === catalog.id));
  const colliding = await core.Folder.load(catalog.id);
  const namespace = 'net.lotsofnotes.organization.v1';
  const metadata = JSON.parse(colliding.user_data);
  metadata['other.plugin'] = {userSetting: {t: 2, v: 'untouched'}};
  await core.Folder.save({id: colliding.id, user_data: JSON.stringify(metadata)});
  await data.setMembership(noteId, third, false);
  const latest = JSON.parse((await core.Folder.load(catalog.id)).user_data);
  assert.deepEqual(latest['other.plugin'], metadata['other.plugin']);
  assert.equal(latest[namespace]['member.' + noteId + '.' + third].d, 1);
  assert.equal((await view(api)).noteInSpace(note, 'personal'), false);
  await assert.rejects(() => data.setMembership(noteId, child, false), /primary/);

  // Existing associations disappear immediately if a notebook begins sharing.
  const shareId = '12345678901234567890123456789012';
  await core.Folder.save({id: secondary, share_id: shareId});
  assert.ok(!(await view(api)).notebookIds(note).includes(secondary));
  await assert.rejects(() => data.setMembership(noteId, secondary, true), /same sharing/);
  await core.Folder.save({id: secondary, share_id: ''});
  window.LotsPrivacy = {canAccessFolder: id => id !== parent && id !== child, canAccessNote: () => true};
  try {
    await assert.rejects(() => data.setMembership(noteId, third, true), /unavailable/);
    await assert.rejects(() => data.assignNotebook(parent, off), /unavailable/);
    await assert.rejects(() => data.cover(child,photo), /unavailable/);
    window.LotsPrivacy = {canAccessFolder: () => true, canAccessNote: id => id !== noteId};
    await assert.rejects(() => data.setMembership(noteId, third, true), /unavailable/);
    window.LotsPrivacy.status = () => ({appLocked: true});
    await assert.rejects(() => data.createSpace('Locked library edit'), /Unlock your library/);
  } finally {
    delete window.LotsPrivacy;
  }
  const pendingRename = data.renameSpace(work, 'Obsolete dialog');
  window.dispatchEvent(new Event('lots-privacy-change'));
  await assert.rejects(pendingRename, /Privacy settings changed/);
  assert.equal((await view(api)).spaces.find(s => s.id === work).title, 'Work space');
  await data.renameSpace(work, 'Studio');
  await assert.rejects(() => data.renameSpace('personal', 'Changed'), /default/);
  const next = await api.createNote(child,'Order test','<p>Second</p>');
  await data.cover(child,'book-grid',true);
  await data.cover(child,photo);
  await data.cover(child,'folder-sage',true);
  await data.cover(secondary,'book-field');
  assert.throws(()=>data.cover(parent,'data:text/html;base64,AAAA'), /Invalid/);
  await data.sort('default','title:asc');
  await data.sort('book:'+child,'created:asc');
  await data.arrange(child,[next,noteId],undefined);
  await assert.rejects(()=>data.arrange(child,[noteId,next],undefined), /changed/);
  assert.equal((await view(api)).entries.get('sort.book:'+child).d,1);
  await data.sort('book:'+child,'updated:desc');
  Object.assign(fixture, {parent, child, secondary, third, noteId, next, work, off});
}
async function verifyOfflineOrganization(api) {
  await api.organization.assignNotebook(fixture.third, fixture.off);
}
async function verifySyncedOrganization(core, api) {
  const index = await view(api);
  assert.deepEqual(index.spaces.filter(s => s.id === fixture.work), [{id: fixture.work, title: 'Studio'}]);
  assert.equal(index.spaceId(fixture.child), fixture.work);
  assert.equal(index.entries.get('cover.'+fixture.child).v,photo);
  assert.equal(index.entries.get('cover.'+fixture.secondary).v,'book-field');
  assert.equal(index.entries.get('sort.default').v,'title:asc');
  assert.equal(index.entries.get('sort.book:'+fixture.child).v,'updated:desc');
  assert.equal(index.entries.get('order.'+fixture.child).v,[fixture.next,fixture.noteId].join(','));
  await api.organization.sort('book:'+fixture.child,undefined);
  await api.organization.cover(fixture.child,'folder-ice');
  const original = await core.Note.load(fixture.noteId);
  assert.equal(original.parent_id, fixture.child);
  assert.deepEqual(
      new Set(index.notebookIds({id: original.id, notebookId: original.parent_id, shareId: ''})),
      new Set([fixture.child, fixture.secondary]));
  // This peer has not received the offline change to "third".
  assert.equal(index.spaceId(fixture.third), 'personal');
  await api.organization.renameSpace(fixture.work, 'Design studio');
  await api.organization.setMembership(fixture.noteId, fixture.secondary, false);
}
async function verifyReturnedOrganization(api) {
  const snapshot = await api.snapshot();
  const index = window.LotsOrganization.index(snapshot);
  assert.equal(index.spaceId(fixture.third), fixture.off);
  assert.equal(index.spaces.find(s => s.id === fixture.work).title, 'Design studio');
  assert.deepEqual(index.notebookIds(snapshot.notes.find(n => n.id === fixture.noteId)), [fixture.child]);
  assert.equal(index.entries.get('cover.'+fixture.child).v,'folder-ice');
  assert.equal(index.entries.get('sort.book:'+fixture.child).d,1);
  assert.equal(index.entries.get('order.'+fixture.child).v,[fixture.next,fixture.noteId].join(','));
  // Other portable-restore fixtures have their own per-notebook cover catalogs.
  const catalogs = snapshot.notebooks.filter(b => b.organization?.catalog);
  const covers = catalogs.filter(b => b.organization.client.v.includes('.cover.'));
  assert.equal(catalogs.length - covers.length, 2);
  assert.equal(covers.filter(b=>b.organization['cover.'+fixture.child]).length,2);
  assert.equal(covers.filter(b=>b.organization['cover.'+fixture.secondary]).length,1);
  console.log('PASS: Two-profile cover, thumbnail, manual rank and sort reset round trip.');
  for (const catalog of snapshot.notebooks.filter(b => b.organization?.catalog)) {
    assert.ok(
        !index.notebooks.includes(catalog), 'Each private metadata notebook stays out of the listing.');
  }
  console.log(
      'PASS: native Joplin space and membership sync, divergent offline changes, share and privacy boundaries.');
}
module.exports = {
  verifyOrganization,
  verifyOfflineOrganization,
  verifySyncedOrganization,
  verifyReturnedOrganization
};
