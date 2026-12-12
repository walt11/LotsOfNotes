// Local window protection. Authentication and persistent policy changes belong
// to the main process; the renderer never handles a password or an LAContext.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { fileURLToPath } = require('node:url');
const uuid = /^[a-f0-9]{32}$/;
const operations = new Set(['enableApp','disableApp','unlockApp','lockApp','recover','reviewLocks',
  'protect','unprotect','unlockNotebook','lockNotebook','protectNote','unprotectNote','unlockNote','lockNote']);

const blank = () => ({ version: 1, appEnabled: false, manualLocked: false, folders: [], notes: [] });
function load(file) {
  try {
    const model = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (model.version !== 1 || typeof model.appEnabled !== 'boolean' || typeof model.manualLocked !== 'boolean'
      || ![model.folders, model.notes].every(items => Array.isArray(items) && items.every(id => uuid.test(id)))) {
      throw new Error('Unreadable');
    }
    return model;
  } catch (error) {
    return error.code === 'ENOENT' ? blank() : null;
  }
}
function controller(file, authenticate, changed) {
  let policy = load(file), appLocked = !policy || policy.appEnabled || policy.manualLocked;
  const opened = { folders: new Set(), notes: new Set() };
  let challenge = false, epoch = 0, revision = 0;
  function status() {
    return { appEnabled: !!policy?.appEnabled, appLocked, recovery: !policy, revision,
      folders: [...(policy?.folders || [])], notes: [...(policy?.notes || [])],
      openFolders: [...opened.folders], openNotes: [...opened.notes] };
  }
  function emit() { revision++; changed(status()); }
  function persist(next) {
    const temp = file + '.new';
    fs.writeFileSync(temp, JSON.stringify(next), {mode: 0o600});
    fs.renameSync(temp, file);
    policy = next;
  }
  function background(invalidate = false) {
    if (invalidate) epoch++;
    const locked = appLocked || !policy || policy.appEnabled || policy.manualLocked;
    const transitioned = appLocked !== locked || opened.folders.size || opened.notes.size;
    appLocked = locked;
    opened.folders.clear(); opened.notes.clear();
    if (transitioned) emit();
  }
  async function act(action, id, foreground) {
    if (!operations.has(action)) throw new Error('Unknown privacy action.');
    if (action === 'lockApp') {
      epoch++;
      if (policy && !policy.manualLocked) persist({...policy, manualLocked: true});
      appLocked = true; opened.notes.clear(); opened.folders.clear(); emit(); return status();
    }
    if (!foreground()) throw new Error('Bring Lots of Notes to the front first.');
    if (!policy && action !== 'recover') throw new Error('Authenticate to recover the local lock settings.');
    if (appLocked && !['unlockApp','recover'].includes(action)) throw new Error('Unlock Lots of Notes first.');
    const group = action.endsWith('Note') ? 'notes' : 'folders';
    const isItem = /^(protect|unprotect|lockNotebook|unlockNotebook|lockNote|unlockNote)/.test(action);
    if (isItem && (typeof id !== 'string' || !uuid.test(id))) throw new Error('Choose an existing note or notebook.');
    const protectedItem = isItem && policy[group].includes(id);
    if (isItem && !protectedItem && !['protect','protectNote'].includes(action)) throw new Error('This item has no local lock.');
    if (['lockNotebook','lockNote'].includes(action)) {
      epoch++; opened[group].delete(id); emit(); return status();
    }
    if (action === 'recover' && policy) throw new Error('The privacy settings are readable.');
    if (challenge) throw new Error('Finish the open Mac authentication prompt first.');
    challenge = true;
    const start = epoch, previouslyOpen = !appLocked;
    try {
      await authenticate(action);
      // Authentication can briefly take window focus. If it has not returned,
      // the success must never reveal content behind another app.
      for (let i = 0; i < 8 && !foreground(); i++) await new Promise(r => setTimeout(r, 75));
      if (start !== epoch || !foreground()) throw new Error('Return to Lots of Notes and authenticate again.');
      if (action === 'recover') { persist(blank()); appLocked = false; }
      else if (action === 'unlockApp') {
        if (policy.manualLocked) persist({...policy, manualLocked: false});
        appLocked = false;
      } else {
        if (previouslyOpen && !policy.manualLocked) appLocked = false;
        if (action === 'reviewLocks') {
          // The current renderer may show the names in its foreground sheet.
          // Do not open any protected item or modify the on-disk policy.
        } else if (action === 'enableApp' || action === 'disableApp') {
          persist({...policy, appEnabled: action === 'enableApp'});
        } else if (action === 'protect' || action === 'protectNote') {
          persist({...policy, [group]: [...new Set([...policy[group], id])]});
          opened[group].delete(id);
        } else if (action === 'unprotect' || action === 'unprotectNote') {
          persist({...policy, [group]: policy[group].filter(item => item !== id)});
          opened[group].delete(id);
        } else opened[group].add(id);
      }
      emit(); return status();
    } finally { challenge = false; }
  }
  return { status, act, background };
}
function install({app, ipcMain, BrowserWindow, profile, indexFile}) {
  const clients = new Set();
  const channel = 'lotsofnotes:privacy';
  const helper = path.join(process.resourcesPath, '..', 'MacOS', 'LotsPrivacyAuth');
  function notify(state) {
    for (const client of clients) if (!client.isDestroyed()) client.send(channel + '-changed', state);
  }
  function authenticate(action) {
    return new Promise((resolve, reject) => {
      execFile(helper, [action], {timeout: 120000, windowsHide: true}, error => {
        if (!error) return resolve();
        const message = error.code === 1 ? 'Authentication was canceled or declined.'
          : error.code === 2 ? 'Device-owner authentication is unavailable on this Mac.'
          : 'The Mac authentication prompt could not be completed.';
        reject(new Error(message));
      });
    });
  }
  const lock = controller(path.join(profile,'lots-local-privacy.json'), authenticate, notify);
  function authorized(event) {
    try {
      return event.senderFrame === event.sender.mainFrame && fileURLToPath(event.senderFrame.url) === indexFile;
    } catch { return false; }
  }
  ipcMain.on(channel + '-status', event => {
    if (!authorized(event)) { event.returnValue = {appLocked:true, unavailable:true}; return; }
    const client = event.sender;
    if (!clients.has(client)) {
      clients.add(client);
      client.once('destroyed', () => { clients.delete(client); lock.background(true); });
      client.on('did-start-navigation', (_e, _url, inPlace, mainFrame) => {
        if (mainFrame && !inPlace) lock.background(true);
      });
    }
    event.returnValue = lock.status();
  });
  ipcMain.handle(channel + '-act', async (event, action, id) => {
    if (!authorized(event)) throw new Error('This window cannot change local locks.');
    const window = BrowserWindow.fromWebContents(event.sender);
    return lock.act(action, id, () => !!window && !window.isDestroyed() && window.isFocused() && authorized(event));
  });
  app.on('browser-window-blur', (_event, window) => {
    if (clients.has(window.webContents)) lock.background();
  });
  app.on('browser-window-created', (_event, window) => {
    window.on('hide', () => { if (clients.has(window.webContents)) lock.background(); });
    window.on('minimize', () => { if (clients.has(window.webContents)) lock.background(); });
  });
  app.whenReady().then(() => {
    const {powerMonitor} = require('electron');
    for (const name of ['suspend','lock-screen']) powerMonitor.on(name, () => lock.background(true));
  });
}
module.exports = {install, controller};
