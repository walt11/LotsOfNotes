'use strict';
const path = require('node:path');

// The standard Sparkle controller owns scheduling, prompts, installation and
// relaunch. Electron only supplies preferences and a chance to flush drafts.
function install({app,ipcMain,trustedWorkspace,writingPanes,shellWindows,current,prefs,enabled,setRestart}) {
  const {BrowserWindow,dialog,Menu} = require('electron');
  let native, timer, saving = false, approved = false, restarting = false;
  let notified = false;
  let message = 'Automatic updates require a distribution build installed in Applications.';
  const command = (...args) => JSON.parse(native(...args));
  const windows = () => BrowserWindow.getAllWindows().filter(w => shellWindows.has(w.webContents));
  const state = () => ({
    ...prefs,version:current.version,build:current.build,enabled:!!native,sparkle:true,message,
    ...(native ? command('status') : {})
  });
  function refreshMenu() {
    const info = state();
    const menu = Menu.getApplicationMenu();
    for (const key of ['automatic','download']) {
      const item = menu?.getMenuItemById('lots-update-'+key);
      if (!item) continue;
      item.checked = info[key];
      item.enabled = info.enabled && (key !== 'download' || info.automatic);
    }
  }
  async function prepare(relaunch) {
    if (saving || restarting) return;
    saving = true;
    clearTimeout(timer);
    try {
      const initial = windows();
      if (!initial.length || writingPanes.size) throw Error();
      for (const win of initial) {
        if (!await win.webContents.executeJavaScript('window.lotsPrepareUpdate?.()')) throw Error();
      }
      const remaining = windows();
      if (writingPanes.size || !remaining.length || remaining.some(w => !initial.includes(w))) throw Error();
      if (relaunch) {
        if (!state().waiting) return;
        notified = false;
        restarting = true;
        setRestart(true);
        command('resume');
        // Electron can veto termination if a workspace changed during close.
        setTimeout(() => { restarting = false; setRestart(false); },30000).unref();
      } else {
        approved = true;
        try { app.quit(); } finally { approved = false; }
      }
    } catch {
      if (relaunch && state().waiting) {
        if (!notified) {
          notified = true;
          void dialog.showMessageBox({type:'info',message:'Update waiting for your notes',
            detail:'Close detached notes and finish saving, syncing or backing up. Lots of Notes will then restart automatically.'});
        }
        timer = setTimeout(() => prepare(true),3000);
        timer.unref();
      } else {
        dialog.showMessageBox({type:'info',message:'Finish saving before updating',
          detail:'Wait for sync and backups, save drafts, and close detached notes.'});
      }
    } finally { saving = false; }
  }
  function action(key,value) {
    if (!native) return state();
    if (['automatic','download'].includes(key) && typeof value === 'boolean') {
      command(key,value);
      refreshMenu();
    }
    if (key === 'check' || key === 'menu') {
      const info = state();
      if (info.waiting) void prepare(true);
      else command(key === 'menu' || info.available || info.staged ? 'check' : 'probe');
    }
    return state();
  }
  ipcMain.handle('lots:updates',(event,key,value) => {
    if (trustedWorkspace(event)) return action(key,value);
  });
  if (enabled) app.whenReady().then(() => {
    try {
      native = require(path.join(process.resourcesPath,'../Frameworks/LotsUpdates.node'));
      command('start',prefs.automatic,prefs.download,() => void prepare(true));
      refreshMenu();
    } catch {
      native = null;
      message = 'Unable to start Software Updates. Reopen Lots of Notes from Applications.';
      return;
    }
    app.on('before-quit',event => {
      if (approved || restarting || !windows().length) return;
      const info = state();
      if (info.staged || info.waiting || info.restarting) {
        event.preventDefault();
        void prepare(info.waiting);
      }
    });
    app.on('browser-window-focus',refreshMenu);
  });
  function check() {
    if (native) action('menu');
    else dialog.showMessageBox({type:'info',message:'Software Updates',detail:message});
  }
  check.menu = () => {
    const info = state();
    return {label:'Software Updates',submenu:[
      ...['automatic','download'].map(key => ({id:'lots-update-'+key,type:'checkbox',
        label:key === 'automatic' ? 'Check Daily' : 'Download Automatically',
        enabled:info.enabled && (key !== 'download' || info.automatic),checked:info[key],
        click:item => action(key,item.checked)}))
    ]};
  };
  return check;
}
module.exports = {install};
