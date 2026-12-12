// Run last in the packaged regression. The destination is a fresh directory
// inside the marked QA home. No network service or production profile is used.
async function runAutoSyncBrowserRegression() {
  'use strict';
  const assert = require('node:assert/strict');
  const fs = require('node:fs/promises'), path = require('node:path');
  const {randomUUID} = require('node:crypto');
  const {settings, reg, store} = window.lotsQASyncRuntime;
  const home = await fs.realpath(process.env.LOTSOFNOTES_TEST_HOME);
  assert.ok((await fs.lstat(path.join(home,'.lotsofnotes-test-home'))).isFile());
  assert.equal(await fs.realpath(settings.value('profileDir')), path.join(home,'profile'));
  assert.equal(Number(settings.value('sync.target')),0,'The QA profile must start disconnected');
  assert.equal(settings.value('sync.interval'),300);
  assert.equal(settings.value('sync.resourceDownloadMode'),'manual');
  const remote = await fs.mkdtemp(path.join(home,'auto-sync-'));
  const previousPath = settings.value('sync.2.path'), previousContext = settings.value('sync.2.context');
  const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
  const body = () => document.querySelector('.ln-editorpane .lon-rich');
  const selected = () => document.querySelector('.ln-row.selected')?.dataset.noteId;
  async function wait(check, message) {
    const deadline = performance.now() + 65000;
    while (performance.now() < deadline) {
      const result = await check();
      if (result) return result;
      await sleep(175);
    }
    throw new Error(message + ' (sync errors: ' + (store.getState().syncReport?.errors?.length || 0) + ')');
  }
  async function readRemote(id) {
    try {return await fs.readFile(path.join(remote,id+'.md'),'utf8');}
    catch (err) {if (err.code === 'ENOENT') return '';throw err;}
  }
  function typeAtEnd(text) {
    const rich = body();
    const range = document.createRange();
    rich.focus();range.selectNodeContents(rich);range.collapse(false);
    const selection = getSelection();selection.removeAllRanges();selection.addRange(range);
    assert.ok(document.execCommand('insertText',false,text),'The rich editor rejected typing');
  }
  let synchronizer;
  try {
    settings.setValue('sync.2.path',remote);
    settings.setValue('sync.2.context','');
    settings.setValue('sync.target',2);
    await settings.saveAll();
    reg.resetSyncTarget(2);
    synchronizer = await reg.syncTarget(2).synchronizer();
    // Establish a v3 target, finish the initial full synchronization, and
    // restart its normal five-minute timer before making any test edits.
    await reg.waitForSyncFinishedThenSync();
    await synchronizer.waitForSyncToFinish();
    await fs.access(path.join(remote,'info.json'));
    assert.equal(store.getState().syncReport?.errors?.length || 0,0,'Initial filesystem sync failed');
    reg.setupRecurrentSync();
    const started = performance.now();
    const existing = new Set((await window.notesAPI.snapshot()).notes.map(n=>n.id));
    document.querySelector('.ln-compose[data-action="new-note"]').click();
    const id = await wait(() => {
      const id = selected();
      return id && !existing.has(id) && body()?.isContentEditable && id;
    },'A dedicated editor did not open');
    const original = 'Initial-'+randomUUID(), edited = 'Edited-'+randomUUID();
    typeAtEnd(original);
    await wait(async () => (await readRemote(id)).includes(original),'The newly typed note was not uploaded automatically');
    await synchronizer.waitForSyncToFinish();
    assert.equal(selected(),id);
    assert.ok(!(await readRemote(id)).includes(edited));
    typeAtEnd(' '+edited);
    await wait(async () => {
      const onDisk = await readRemote(id);
      return onDisk.includes(original) && onDisk.includes(edited);
    },'The second edit was not uploaded automatically');
    await synchronizer.waitForSyncToFinish();
    // Neither edit can have been uploaded by the periodic poll.
    assert.ok(performance.now()-started < 300000,'Unexpected periodic sync during the edit test');
    return 'Created and edited a note in the Mac editor. Both saves reached a fresh local Joplin sync target automatically, in separate cycles before the five-minute poll.';
  } finally {
    if (synchronizer) await synchronizer.waitForSyncToFinish();
    settings.setValue('sync.target',0);
    settings.setValue('sync.2.path',previousPath);
    settings.setValue('sync.2.context',previousContext);
    await settings.saveAll();
    reg.resetSyncTarget(2);
  }
}
