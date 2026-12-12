// Runs inside the two-profile real Joplin model/synchronizer harness in joplin-backend.cjs.
'use strict';
const assert = require('node:assert/strict');
const fixture = {};
const view = async api => window.LotsOrganization.index(await api.snapshot());
function orderedIds(listing,space,parent = '') {
  const items = listing.notebooksIn(space);
  const ids = new Set(items.map(b => b.id));
  return listing.treeSiblings(space,parent,
    items.filter(b => (ids.has(b.parentId) ? b.parentId : '') === parent)).map(b => b.id);
}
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
  // The visible root also includes an explicitly assigned subnotebook whose
  // physical parent is in another space. Reordering never reparents it.
  const left = await api.createNotebook('Organization test alpha');
  const right = await api.createNotebook('Organization test zulu', secondary);
  const nested = await api.createNotebook('Organization test zulu child', parent);
  await data.assignNotebook(left,work);
  await data.assignNotebook(right,work);
  const roots = [left,parent,right], manual = [parent,right,left];
  const original = await core.Folder.load(right);
  assert.deepEqual(orderedIds(await view(api),work),roots);
  await data.reorderNotebooks(work,'',roots,manual);
  await data.reorderNotebooks(work,parent,[child,nested],[nested,child]);
  assert.deepEqual(orderedIds(await view(api),work),manual);
  assert.deepEqual(orderedIds(await view(api),work,parent),[nested,child]);
  assert.deepEqual(await core.Folder.load(right),original);
  await assert.rejects(data.reorderNotebooks(work,'',roots,manual), /list changed/);
  await assert.rejects(data.reorderNotebooks(work,'',manual,[left,left,parent]), /list changed/);
  await assert.rejects(data.reorderNotebooks(work,'',manual,[left,child,parent]), /list changed/);
  window.LotsPrivacy = {canAccessFolder:id => id !== right};
  try {
    await assert.rejects(data.reorderNotebooks(work,'',manual,roots), /list changed/);
    await data.reorderNotebooks(work,'',[parent,left],[left,parent]);
  } finally { delete window.LotsPrivacy; }
  assert.deepEqual(orderedIds(await view(api),work),[left,right,parent],'the hidden sibling retained its slot');
  const added = await api.createNotebook('Organization test aardvark');
  await data.assignNotebook(added,work);
  const expected = [left,right,parent,added];
  assert.deepEqual(orderedIds(await view(api),work),expected,'new notebooks follow ranked siblings');
  const pending = data.reorderNotebooks(work,'',expected,expected.slice().reverse());
  window.dispatchEvent(new Event('lots-privacy-change'));
  await assert.rejects(pending,/Privacy settings changed/);
  Object.assign(fixture,{expected,nested});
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
  Object.assign(fixture, {parent, child, secondary, third, noteId, work, off});
}
async function verifyOfflineOrganization(api) {
  await api.organization.assignNotebook(fixture.third, fixture.off);
}
async function verifySyncedOrganization(core, api) {
  const index = await view(api);
  assert.deepEqual(index.spaces.filter(s => s.id === fixture.work), [{id: fixture.work, title: 'Studio'}]);
  assert.equal(index.spaceId(fixture.child), fixture.work);
  assert.deepEqual(orderedIds(index,fixture.work),fixture.expected);
  assert.deepEqual(orderedIds(index,fixture.work,fixture.parent),[fixture.nested,fixture.child]);
  await api.organization.reorderNotebooks(fixture.work,'',fixture.expected,fixture.expected.slice().reverse());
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
  assert.deepEqual(orderedIds(index,fixture.work),fixture.expected.slice().reverse());
  assert.deepEqual(orderedIds(index,fixture.work,fixture.parent),[fixture.nested,fixture.child]);
  assert.equal(index.spaces.find(s => s.id === fixture.work).title, 'Design studio');
  assert.deepEqual(index.notebookIds(snapshot.notes.find(n => n.id === fixture.noteId)), [fixture.child]);
  assert.equal(snapshot.notebooks.filter(b => b.organization?.catalog).length, 2);
  for (const catalog of snapshot.notebooks.filter(b => b.organization?.catalog)) {
    assert.ok(
        !index.notebooks.includes(catalog), 'Each private metadata notebook stays out of the listing.');
  }
  console.log(
      'PASS: native Joplin space, sibling order and membership sync, divergent offline changes, share and privacy boundaries.');
}
module.exports = {
  verifyOrganization,
  verifyOfflineOrganization,
  verifySyncedOrganization,
  verifyReturnedOrganization
};
