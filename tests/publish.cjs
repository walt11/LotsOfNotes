'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {backend} = require('../app/publish.js');

const noteId = 'a'.repeat(32), folderId = 'b'.repeat(32);
function fixture() {
  const note = { id:noteId, title:'Trip notes', parent_id:folderId, markup_language:2, updated_time:887 };
  const folder = { id:folderId, parent_id:'' };
  const settings = { 'encryption.allowUnencryptedUploads':false };
  const state = { shareService:{}, syncReport:{ errors:[] }, locked:false, readonly:false, encrypted:false };
  const links = [], owners = [], changes = [];
  const reg = {
    async waitForSyncFinishedThenSync() { changes.push('sync'); },
    scheduleSync() { changes.push('scheduled'); },
  };
  const share = {
    enabled:true, userId:'current-user',
    async refreshShares() { return [...owners,...links]; },
    async loadSharesByItem() { return [...links]; },
    shareUrl(userId, link) { return 'https://content.example.test/' + userId + '/shares/' + link.id; },
    async shareNote(id, recursive) {
      changes.push(['publish',id,recursive]);
      links.push({id:'public_share',user:{id:this.userId},note_id:id,recursive});
      note.is_shared = 1;
    },
    async unshareNote(id) { changes.push(['revoke',id]); links.length = 0; note.is_shared = 0; },
  };
  const service = backend({Note:{ load:async id => note.id === id && {...note} }, Folder:{ all:async () => [folder] },
    Setting:{value:key=>settings[key]}, share, reg, syncInfo:{getEncryptionEnabled:()=>state.encrypted},
    store:{getState:()=>state}, isReadOnly:()=>state.readonly, accessible:() => !state.locked});
  return { note, folder, settings, state, links, owners, changes, reg, share, service };
}

test('checking status is read-only; publishing one note and revoking it are explicit and idempotent', async () => {
  const {service, changes} = fixture();
  const original = await service.state(noteId);
  assert.deepEqual(original.links, []);
  assert.deepEqual(changes, []);
  const published = await service.publish(noteId, original);
  assert.deepEqual(changes, ['sync',['publish',noteId,false],'sync']);
  assert.equal(published.links[0].url, 'https://content.example.test/current-user/shares/public_share');
  await service.publish(noteId, original);
  assert.equal(changes.filter(entry => Array.isArray(entry) && entry[0] === 'publish').length, 1);
  const result = await service.unpublish(noteId, published);
  assert.deepEqual(result.links, []);
  assert.deepEqual(changes.slice(-2), [['revoke',noteId],'scheduled']);
  await service.unpublish(noteId, result);
  assert.equal(changes.filter(entry=>Array.isArray(entry) && entry[0]==='revoke').length,1);
});

test('encrypted, read-only, missing, locked and non-owner shared content cannot be newly published', async () => {
  for (const configure of [
    f => { f.state.locked = true; }, f => { f.state.readonly = true; },
    f => { f.note.encryption_applied = 1; }, f => { f.note.is_locked = 1; },
    f => { f.note.deleted_time = 1; }, f => { f.folder.deleted_time = 1; },
    f => { f.folder.share_id = 'shared-notebook'; f.owners.push({id:'shared-notebook', user:{id:'peer'}}); },
    f => { f.share.enabled = false; }, f => { f.state.encrypted = true; },
  ]) {
    const f=fixture();
    const before=await f.service.state(noteId);
    configure(f);
    await assert.rejects(f.service.publish(noteId,before));
    assert.deepEqual(f.changes, []);
  }
  const f = fixture();
  f.state.encrypted = true;
  f.settings['encryption.allowUnencryptedUploads'] = true;
  f.folder.share_id = 'shared-notebook'; f.owners.push({id:'shared-notebook',user:{id:'current-user'}});
  const result=await f.service.publish(noteId,await f.service.state(noteId));
  assert.equal(result.links.length,1);
  f.settings['encryption.allowUnencryptedUploads'] = false;
  assert.deepEqual((await f.service.unpublish(noteId,result)).links,[]);
});

test('a lock, remote edit, or failed synchronization during preflight causes no external write', async () => {
  for (const change of [
    f => { f.state.locked = true; }, f => { f.note.updated_time++; }, f => { f.state.syncReport.errors = ['offline']; },
  ]) {
    const f=fixture();
    const before=await f.service.state(noteId);
    f.reg.waitForSyncFinishedThenSync=async()=>change(f);
    await assert.rejects(f.service.publish(noteId,before));
    assert.deepEqual(f.changes, []);
  }
});

test('a new local note can publish after its first sync; uncertain outcomes must be observed before retry', async () => {
  const f=fixture();
  f.share.loadSharesByItem=async()=>{throw Object.assign(new Error('unsynced note'),{code:404});};
  const before=await f.service.state(noteId);
  let calls=0;
  f.reg.waitForSyncFinishedThenSync=async()=>{ if (++calls===2) throw Error('offline'); };
  await assert.rejects(f.service.publish(noteId,before),/may have updated/);
  const after=await f.service.state(noteId);
  assert.equal(after.links.length,1);
  assert.equal(f.changes.filter(entry => entry[0] === 'publish').length,1);
  const foreign = {id:'other_public_link',note_id:noteId,user:{id:'current-user'}};
  f.links.push(foreign);
  await assert.rejects(f.service.unpublish(noteId,after),/changed/);
  assert.equal(f.links.length,2);
  foreign.user.id='another-account';
  await assert.rejects(f.service.state(noteId), /another account/);
});

test('cancelling after navigation or a privacy change leaves the note unpublished', async () => {
  const f=fixture();
  const before=await f.service.state(noteId);
  await assert.rejects(f.service.publish(noteId,before,()=>true), /cancelled/);
  assert.deepEqual(f.changes,['sync']);
  assert.deepEqual(f.links,[]);
});
