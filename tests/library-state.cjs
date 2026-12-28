'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const source = readFileSync(join(__dirname, '..', 'app', 'library-state.js'), 'utf8');
class Storage {
  values = new Map();
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index]; }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, value); }
  removeItem(key) { this.values.delete(key); }
}
function harness(storage, saveNote, namespace = 'primary', draftDigest) {
  const window = { localStorage: storage, lotsDraftNamespace: namespace };
  const timers = new Set();
  vm.runInNewContext(source, { window, setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); } });
  const errors = [];
  const drafts = window.LotsDrafts.create({ saveNote, draftDigest }, { onError: (_id, err) => errors.push(err.code) });
  return { drafts, timers, errors };
}
function note(body, updatedAt, id = 'a') { return { id, title: 'Title', body, updatedAt }; }
function waiting() { let finish; const promise = new Promise(resolve => { finish = resolve; }); return { promise, finish }; }

test('typing during an asynchronous save keeps the latest edit and advances its expected revision', async () => {
  const disk = new Storage(); const calls = []; const first = waiting(); const started = waiting();
  const { drafts } = harness(disk, async (_id, sent, revision) => {
    calls.push([sent.body, revision]);
    if (calls.length === 1) { started.finish(); return first.promise; }
    return 14;
  });
  drafts.edit(note('First', 12), 12);
  const pending = drafts.flush('a'); await started.promise;
  drafts.edit(note('Second', 12), 12);
  assert.equal(drafts.overlay(note('Original',12)).body, 'Second');
  assert.equal(JSON.parse(disk.getItem(disk.key(0))).sent.body, 'First');
  first.finish(13); await pending;
  assert.deepEqual(calls, [['First', 12], ['Second', 13]]);
  assert.equal(disk.length, 0); assert.equal(drafts.pending('a'), false);
});

test('restart recognizes a committed intermediate save and keeps subsequent uncommitted typing', async () => {
  const disk = new Storage(); const started = waiting();
  const old = harness(disk, () => { started.finish(); return new Promise(() => {}); }).drafts;
  old.edit(note('Saved just before crash', 20),20); void old.flush('a'); await started.promise;
  old.edit(note('Latest typed sentence',20),20);
  let guarded;
  const current = harness(disk, async (_id, sent, rev) => { guarded = [sent.body, rev]; return 22; }).drafts;
  current.reconcileOnRefresh([note('Saved just before crash',21)]);
  await current.flush('a'); assert.deepEqual(guarded, ['Latest typed sentence',21]); assert.equal(disk.length,0);
});

test('a persisted conflict survives reopening and prevents retry from overwriting a remote edit', async () => {
  const disk = new Storage(); const neverWrite = () => assert.fail('Conflict must stop writes');
  let { drafts, errors } = harness(disk, neverWrite);
  drafts.edit(note('Local', 30),30); drafts.reconcileOnRefresh([note('Remote',31)]);
  assert.deepEqual(errors, ['NOTE_CHANGED']);
  ({ drafts } = harness(disk, neverWrite));
  assert.equal(drafts.all()[0].body, 'Local');
  assert.equal(drafts.canRetry('a'),false);
  await assert.rejects(drafts.retry('a'), { code: 'NOTE_CHANGED' });
  await assert.rejects(drafts.flush('a'), { code: 'NOTE_CHANGED' });
  drafts.discard('a'); assert.equal(disk.length,0);
});

test('a temporary error allows a guarded retry, and separate profiles see independent drafts', async () => {
  const disk = new Storage(); let attempts = 0;
  const { drafts } = harness(disk, async (_id, _sent, rev) => { assert.equal(rev,40); if (++attempts === 1) throw Error('Interrupted'); return 41; });
  drafts.edit(note('Recover me', 40),40); await assert.rejects(drafts.flush('a'), /Interrupted/);
  assert.equal(harness(disk, () => {}, 'other').drafts.all().length, 0);
  assert.equal(drafts.pending('a'), true); assert.equal(drafts.canRetry('a'),true);
  await drafts.retry('a'); assert.equal(disk.length,0); assert.equal(drafts.canRetry('a'),false);
});

test('draft writes preserve the original sharing scope across restarts', async () => {
  for (const shareId of ['','shared-group']) {
    const disk = new Storage();
    const original = {...note('Edit',30),origin:{book:'book',shared:!!shareId,shareId}};
    harness(disk,()=>assert.fail()).drafts.edit(original,30);
    const {drafts} = harness(disk,async(_,changes)=>{
      assert.equal(changes.expectedShare,shareId);
      return 31;
    });
    await drafts.flush(original.id);
  }
});

test('copying an older recovery draft cannot discard newer typing', () => {
  const disk = new Storage();
  const {drafts} = harness(disk, () => assert.fail('No write expected'));
  drafts.edit(note('First',30),30);
  const prior = drafts.all()[0];
  drafts.edit(note('Newer',30),30);
  assert.throws(()=>drafts.discard('a',prior),{code:'DRAFT_CHANGED'});
  assert.equal(drafts.all()[0].body,'Newer');
  assert.equal(disk.length,1);
  drafts.discard('a',drafts.all()[0]);
  assert.equal(disk.length,0);
});

test('remote trash blocks edits and preserves the original text', async () => {
  const { drafts } = harness(new Storage(), () => assert.fail('Trashed note must not be written'));
  drafts.edit(note('Draft',35),35); drafts.reconcileOnRefresh([{...note('Server',36), trashed:true}]);
  await assert.rejects(drafts.flush('a'), {code:'NOTE_UNAVAILABLE'}); assert.equal(drafts.all()[0].body,'Draft');
});

test('HTML drafts survive a restart and keep their format in the outgoing write and recovery copy', async () => {
  const disk = new Storage();
  const rich = { ...note('<p>Paste <strong>formatted</strong> text</p>', 3), markupLanguage: 2 };
  harness(disk, () => assert.fail('Deferred until relaunch')).drafts.edit(rich, 3);
  let sent;
  const restored = harness(disk, async (_, edit) => { sent = edit; return 4; }).drafts;
  const previous = { ...note('<p>Previous</p>', 3), markupLanguage: 2 };
  restored.reconcileOnRefresh([previous]);
  assert.equal(restored.all()[0].markupLanguage, 2);
  assert.equal(restored.overlay(previous).markupLanguage, 2);
  await restored.flush(rich.id);
  assert.equal(sent.body, rich.body); assert.equal(sent.markupLanguage, 2);
});

test('an older journal retains Markdown and treats a remote format change as a conflict', async () => {
  const disk = new Storage();
  disk.setItem('lots.draft.v1.primary.a', JSON.stringify({
    id: 'a', title: 'Title', body: 'Local', expectedUpdatedAt: 3,
  }));
  const { drafts, errors } = harness(disk, () => assert.fail('Never rewrite a note with a different format'));
  const remotelyConverted = { ...note('Local', 4), markupLanguage: 2 };
  drafts.reconcileOnRefresh([remotelyConverted]);
  assert.deepEqual(errors, ['NOTE_CHANGED']);
  assert.equal(drafts.all()[0].markupLanguage, 1);
});


test('a rich body draft on an original Markdown note resumes after relaunch and never overlays a read-only record', async () => {
  const disk = new Storage();
  const original = {...note('Original Markdown', 12), markupLanguage: 1};
  const edit = {...original, markupLanguage: 2, body: '<p>Edited in place</p>'};
  harness(disk, () => assert.fail('Save was deferred')).drafts.edit(edit, original.updatedAt);
  let sent;
  const restored = harness(disk, async (id, changes, base) => { sent = {id, changes, base}; return 13; }).drafts;
  const protectedNote = {...original, readOnly:true};
  restored.reconcileOnRefresh([protectedNote]);
  assert.equal(restored.overlay(protectedNote).body, original.body);
  assert.equal(restored.overlay(protectedNote).markupLanguage, 1);
  assert.equal(restored.all()[0].body, edit.body);
  restored.reconcileOnRefresh([original]);
  await restored.flush(original.id);
  assert.equal(sent.id, original.id); assert.equal(sent.base, 12);
  assert.equal(sent.changes.markupLanguage, 2); assert.equal(sent.changes.body, edit.body);
  assert.equal(disk.length, 0);
});

test('photo drafts tolerate timestamp updates only within the original notebook and share', async () => {
  for (const change of [{}, {body:'different crop'}, {shareId:'other'}, {notebookId:'other'}]) {
    const calls = [];
    const { drafts, errors } = harness(new Storage(), async (_id, edit, time) => {
      calls.push([edit.body,time]);
      return 12;
    }, 'primary', n => JSON.stringify([n.title,n.body,n.markupLanguage]));
    const original = {...note('photo',10), markupLanguage:2, notebookId:'book', shareId:'share'};
    drafts.edit({...original,body:'crop',origin:{book:'book',shared:true,shareId:'share'}},10,original);
    drafts.reconcileOnRefresh([{...original, updatedAt:11, ...change}]);
    if (Object.keys(change).length) {
      assert.deepEqual(errors,['NOTE_CHANGED']);
      assert.ok(drafts.pending('a'));
    } else {
      await drafts.flush('a');
      assert.deepEqual(calls,[['crop',11]]);
    }
  }
});
