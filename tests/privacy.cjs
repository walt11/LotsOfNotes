'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {EventEmitter} = require('node:events');
const {pathToFileURL} = require('node:url');
const {controller, install} = require('../scripts/runtime/privacy-main.js');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lots-privacy-'));
const f = 'a'.repeat(32), n = 'b'.repeat(32), child = 'c'.repeat(32), other = 'd'.repeat(32), lockedNote = 'e'.repeat(32);
const foreground = () => true;
const config = path.join(temp,'privacy.json');

function renderer(initialState) {
  class Element {
    constructor() { this.dataset = {}; }
    toggleAttribute() {} setAttribute() {} addEventListener() {} replaceChildren() {}
    append() {} focus() {} remove() {}
  }
  const document = {body:new Element(), documentElement:new Element(), createElement:() => new Element(),
    getElementById:() => null};
  const window = new EventTarget();
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../app/privacy.js'),'utf8'), {
    window, document, Set, Map, CustomEvent,
    require:() => ({ipcRenderer:{sendSync:() => initialState, on() {}}}),
  });
  return window.LotsPrivacy;
}

async function verifyMainFrameBoundary() {
  const app = new EventEmitter(), ipcMain = new EventEmitter();
  app.whenReady = () => new Promise(() => {});
  const handlers = new Map();
  ipcMain.handle = (name, handler) => handlers.set(name, handler);
  const indexFile = path.join(temp,'app.asar','index.html');
  const sender = new EventEmitter(), messages = [];
  sender.mainFrame = {url:pathToFileURL(indexFile).href};
  sender.send = (name, payload) => messages.push({name, payload});
  sender.isDestroyed = () => false;
  const BrowserWindow = {fromWebContents:() => ({isDestroyed:() => false, isFocused:() => true})};
  const oldResources = process.resourcesPath;
  process.resourcesPath = temp;
  try { install({app, ipcMain, BrowserWindow, profile:temp, indexFile}); }
  finally { if (oldResources === undefined) delete process.resourcesPath; else process.resourcesPath = oldResources; }
  const frame = {sender, senderFrame:sender.mainFrame};
  const embedded = {sender, senderFrame:{url:pathToFileURL(indexFile).href}};
  ipcMain.emit('lotsofnotes:privacy-status',embedded);
  assert.equal(embedded.returnValue.unavailable,true);
  const act = handlers.get('lotsofnotes:privacy-act');
  await assert.rejects(act(embedded,'lockApp'),/cannot change/);
  ipcMain.emit('lotsofnotes:privacy-status',frame);
  assert.equal(frame.returnValue.appLocked,false);
  await act(frame,'lockApp');
  assert.equal(messages.at(-1).payload.appLocked,true);
  sender.mainFrame.url = 'https://example.invalid/';
  await assert.rejects(act(frame,'unlockApp'),/cannot change/);
}

async function run() {
  let permit = true, calls = 0;
  const auth = async () => { calls++; if (!permit) throw new Error('Canceled'); };
  const service = controller(config, auth, () => {});
  const act = (op,id) => service.act(op,id,foreground);
  assert.equal(service.status().appLocked, false);
  permit = false; await assert.rejects(act('protect', f), /Canceled/);
  assert.equal(fs.existsSync(config), false);
  permit = true;
  await act('protect',f); await act('protectNote',lockedNote);
  assert.equal(fs.statSync(config).mode & 0o777, 0o600);
  assert.deepEqual(service.status().openFolders,[]);
  const snap = {
    sync:{}, notebooks:[{id:f,title:'Hidden notebook'},{id:child,parentId:f,title:'Private nested folder'},{id:other,title:'Visible'}],
    trashedNotebooks:[{id:'trashLocked',parentId:child,title:'Hidden trash'}, {id:'trashOpen',parentId:other,title:'Visible trash'}],
    notes:[{id:n,title:'Hidden by folder',body:'secret one',notebookId:child},
      {id:lockedNote,title:'Private personal note',body:'secret two',tags:['secret tag'],notebookId:other},
      {id:'ordinary',title:'Read me',body:'public text',notebookId:other}],
  };
  permit = false;
  await assert.rejects(act('reviewLocks'), /Canceled/);
  permit = true;
  const policyBefore = fs.readFileSync(config,'utf8');
  const reviewed = await act('reviewLocks');
  assert.deepEqual(reviewed.openNotes,[]);
  assert.deepEqual(reviewed.openFolders,[]);
  assert.equal(fs.readFileSync(config,'utf8'), policyBefore);
  const ui = renderer(service.status());
  const filtered = ui.filterSnapshot(snap);
  assert.ok(!JSON.stringify(filtered).includes('secret'));
  assert.ok(!JSON.stringify(filtered).includes('Hidden'));
  assert.ok(!JSON.stringify(filtered).includes(child));
  assert.deepEqual(Array.from(filtered.trashedNotebooks,b=>b.id),['trashOpen']);
  assert.equal(filtered.notebooks.find(x=>x.id===f).privacyLocked,true);
  assert.equal(filtered.notes.find(x=>x.id===lockedNote).privacyLocked,true);
  assert.equal(filtered.notes.find(x=>x.id==='ordinary').body,'public text');
  assert.equal(ui.canAccessNote(n,child),false);
  assert.equal(ui.canAccessNote(lockedNote,other),false);
  assert.equal(ui.canAccessFolder('missing'),false);
  assert.equal(ui.canAccessFolder(other),true);
  assert.equal(ui.canAccessFolder(child,new Map([[child,f],[f,'']])),false);
  permit = false; await assert.rejects(act('unprotectNote',lockedNote), /Canceled/);
  assert.equal(service.status().notes[0],lockedNote);
  permit = true;
  await act('unlockNotebook',f); await act('unlockNote',lockedNote);
  assert.equal(renderer(service.status()).filterSnapshot(snap).notes[0].body,'secret one');
  service.background();
  assert.deepEqual(service.status().openNotes,[]); assert.deepEqual(service.status().openFolders,[]);
  await act('enableApp'); service.background();
  assert.equal(service.status().appLocked,true);
  assert.equal(renderer(service.status()).filterSnapshot(snap).notes.length,0);
  await assert.rejects(act('unprotect',f),/Unlock Lots/);
  await assert.rejects(act('reviewLocks'),/Unlock Lots/);
  await act('unlockApp'); await act('disableApp');
  await act('unprotect',f); await act('unprotectNote',lockedNote);
  assert.equal(calls,13);
  await act('lockApp');
  const restarted = controller(config,auth,()=>{});
  assert.equal(restarted.status().appLocked,true,'A manual lock survives quitting.');
  await restarted.act('unlockApp',null,foreground);
  assert.equal(controller(config,auth,()=>{}).status().appLocked,false);
  await restarted.act('enableApp',null,foreground);
  assert.equal(controller(config,auth,()=>{}).status().appLocked,true);
  fs.writeFileSync(config,'invalid');
  const corrupt = controller(config,auth,()=>{});
  assert.equal(corrupt.status().appLocked,true);
  assert.equal(corrupt.status().recovery,true);
  permit = false; await assert.rejects(corrupt.act('recover',null,foreground),/Canceled/);
  assert.equal(corrupt.status().appLocked,true);
  permit = true; await corrupt.act('recover',null,foreground);
  assert.equal(corrupt.status().recovery,false);
  let finish;
  const stalled = controller(config, () => new Promise(resolve => {finish = resolve;}), () => {});
  const challenge = stalled.act('protect',f,foreground);
  await stalled.act('lockApp',null,foreground);
  finish(); await assert.rejects(challenge,/authenticate again/);
  assert.equal(stalled.status().appLocked,true);
  await assert.rejects(stalled.act('unlockApp',null,()=>false),/to the front/);
  await verifyMainFrameBoundary();
  console.log('PASS: authenticating local privacy changes, persistent and background locks, protected subtree and note filtering.');
}
run().catch(error => { console.error(error); process.exitCode=1; }).finally(() => fs.rmSync(temp,{recursive:true,force:true}));
