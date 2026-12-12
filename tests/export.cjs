'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const nativeOutput = require('../scripts/runtime/export-main.js');
const renderer = fs.readFileSync(path.join(__dirname, '../app/export.js'), 'utf8');

function rendererFixture({choose, access = () => true, source = {}} = {}) {
  const calls = [];
  const note = {id:'1'.repeat(32), notebookId:'2'.repeat(32), title:'../Travel: June', body:'Hello'};
  const window = {
    notesAPI:{ready:Promise.resolve()},
    LotsPrivacy:{canAccessNote:access},
    lotsRuntime:{
      Note:{load:async () => ({parent_id:note.notebookId, markup_language:2, body:note.body, ...source})},
      bridge:{showSaveDialog:async options => {calls.push(options); return choose?.(options);}}
    },
    addEventListener() {}
  };
  vm.runInNewContext(renderer, {window});
  return {api:window.LotsExport, note, calls};
}

test('the print service accepts only the active top-level Lots of Notes frame', async () => {
  let handle;
  const frame = {}, calls = [];
  const sender = {mainFrame:frame, printToPDF:opts => {calls.push(opts); return Buffer.from('%PDF-test');},
    print:(opts, done) => {calls.push(opts); done(false,'Print job canceled');}};
  nativeOutput.install({ipcMain:{handle:(_, fn) => {handle = fn;}}, shellWindows:new Set([sender])});
  assert.equal((await handle({sender,senderFrame:frame}, 'pdf')).toString(), '%PDF-test');
  assert.equal(await handle({sender,senderFrame:frame}, 'print'), false);
  assert.equal(calls[1].silent, false);
  assert.equal(calls[0].printBackground, true);
  await assert.rejects(handle({sender,senderFrame:{}}, 'pdf'), /Open the note/);
  await assert.rejects(handle({sender:{mainFrame:frame},senderFrame:frame}, 'print'), /Open the note/);
  await assert.rejects(handle({sender,senderFrame:frame}, 'other'), /Unknown/);
});

test('canceling the Mac file chooser writes nothing and suggests a safe, single filename', async () => {
  const {api,note,calls} = rendererFixture();
  assert.equal(await api.open(note,'txt'), false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].defaultPath, '-Travel- June.txt');
  assert.equal(calls[0].filters[0].extensions[0], 'txt');
});

test('unavailable, locked or encrypted notes are rejected before opening the save dialog', async () => {
  for (const options of [{access:() => false}, {source:{encryption_applied:1}}, {source:{is_locked:1}},
    {source:{parent_id:'other notebook'}}]) {
    const {api,note,calls} = rendererFixture(options);
    await assert.rejects(api.open(note,'html'), /Unlock|unavailable/);
    assert.equal(calls.length, 0);
  }
});

test('a privacy change while choosing the filename cancels the export', async () => {
  let unlocked = true;
  const {api,note} = rendererFixture({
    access:() => unlocked, choose:() => {unlocked=false; return '/tmp/chosen-test.pdf';}
  });
  await assert.rejects(api.open(note,'pdf'), /Unlock/);
});
