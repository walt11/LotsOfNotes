'use strict';
const fs = require('node:fs');
const path = require('node:path');
const stable = require('./stable-update.js');

// Shared with the pinned Mac window close handler in main.bundle.js.
let restartPending = false;
function install({app, ipcMain, trustedWorkspace, root, writingPanes, shellWindows}) {
  const {autoUpdater, BrowserWindow, dialog} = require('electron');
  const current = require('./mac-version.json');
  const enabled = current.distribution && !process.env.LOTSOFNOTES_TEST_HOME &&
    process.arch === 'arm64' && !process.execPath.includes('/AppTranslocation/');
  const file = path.join(root,'software-updates.json');
  const prefs = {automatic:true, download:!current.sparkle, checked:0};
  try {
    const stored = JSON.parse(fs.readFileSync(file,'utf8'));
    for (const k of Object.keys(prefs)) if (typeof stored[k] === typeof prefs[k]) prefs[k] = stored[k];
  } catch (err) {
    if (err.code !== 'ENOENT') prefs.automatic = false;
  }
  if (current.sparkle) {
    return require('./sparkle-main.js').install({app,ipcMain,trustedWorkspace,writingPanes,shellWindows,
      current,prefs,enabled,setRestart:flag => { restartPending = flag; }});
  }
  const save = () => {
    fs.writeFileSync(file + '.tmp',JSON.stringify(prefs),{mode:0o600});
    fs.renameSync(file + '.tmp',file);
  };
  let available, busy = false, ready = false, lastAttempt = 0;
  let message = enabled ? 'Ready to check for updates.' :
    'Automatic updates require a distribution build installed in Applications.';
  const status = () => ({...prefs,enabled,version:current.version,build:current.build,
    busy:busy || quitting || restartPending,ready,
    message:restartPending ? 'Installing the update… Lots of Notes will reopen automatically.' :
      quitting ? 'Preparing to restart…' : message,available:available?.version});
  function workspace() {
    return BrowserWindow.getAllWindows().filter(w => shellWindows.has(w.webContents));
  }
  function alert(text) {
    dialog.showMessageBox({type:'info',message:'Software Updates',detail:text,buttons:['OK']});
  }
  let quitting = false, approvedQuit = false, stopProgress;
  async function quit(restart) {
    if (quitting || restartPending) return;
    quitting = true;
    try {
      const windows = workspace();
      if (writingPanes.size || !windows.length) throw Error();
      for (const w of windows) {
        if (!await w.webContents.executeJavaScript('window.lotsPrepareUpdate?.()')) throw Error();
      }
      // Editors and workspaces can open while another window flushes drafts.
      const checked = new Set(windows.map(w => w.webContents));
      const currentWindows = workspace();
      if (writingPanes.size || !currentWindows.length ||
          currentWindows.some(w => !checked.has(w.webContents))) throw Error();
      approvedQuit = true;
      if (restart) {
        restartPending = true;
        stopProgress = require('./update-progress.js').start(root,available);
        const attempt = stopProgress;
        autoUpdater.quitAndInstall();
        // A cancelled quit can leave this process running. Allow a fresh safety check.
        setTimeout(() => {
          if (!restartPending || stopProgress !== attempt) return;
          restartPending = false;
          stopProgress?.();
          message = 'Restart interrupted. Please try again.';
        },15000).unref();
      } else app.quit();
    } catch {
      if (restartPending) {
        stopProgress?.();
        restartPending = false;
        alert('The update could not start. Please try again.');
        return;
      }
      alert('Finish syncing, backups and restores, save any drafts and close detached writers before updating.');
    } finally { quitting = approvedQuit = false; }
  }
  async function prompt() {
    if (!available || busy) return;
    // A second check can finish while this dialog is still open.
    const release = available, restart = ready;
    const {response} = await dialog.showMessageBox({type:'info',
      message:'Lots of Notes ' + available.version + ' (build ' + available.build + ')',
      detail:ready ? 'The update is ready. It will install when you quit.' : 'A stable update is available.',
      buttons:[ready ? 'Restart and Update' : 'Download Update','Later'],cancelId:1,defaultId:1});
    if (response !== 0 || busy || release !== available || restart !== ready) return;
    await (restart ? quit(true) : check('download',true));
  }
  async function check(source, requested = false) {
    const manual = source !== 'automatic';
    if (!enabled || busy) { if (manual) alert(message); return; }
    if (ready) return prompt();
    busy = true;
    lastAttempt = Date.now();
    message = 'Checking for updates…';
    let failure = 'Could not check GitHub for a signed release. Try again later.';
    try {
      available = await stable.latest(current);
      failure = 'Could not save update settings. Check available disk space and folder permissions.';
      prefs.checked = Date.now();
      save();
      if (!available) {
        message = 'You’re up to date.';
        if (source === 'settings') return;
      } else if (requested || (prefs.automatic && prefs.download)) {
        failure = 'Could not create a temporary update folder. Check available disk space.';
        const folder = fs.mkdtempSync(path.join(app.getPath('temp'),'lots-stable-'));
        try {
          const zip = path.join(folder,'update.zip');
          failure = 'The update download failed or its checksum did not match. Retry the download.';
          message = 'Downloading update…';
          await stable.download(available,zip,n => { message = 'Downloading update · ' + n + '%'; });
          failure = 'The downloaded app did not pass verification. Nothing was installed.';
          message = 'Checking application signature…';
          await stable.verifyBundle(available,zip,current);
          message = 'Preparing update for installation…';
          failure = 'macOS could not prepare the verified update. Check that Lots of Notes is in Applications and that you can update it.';
          await stable.stage(autoUpdater,available,zip);
          ready = true;
          message = available.version + ' will install when you quit.';
        } finally {
          // A cleanup failure cannot undo a successful handoff to Squirrel
          // or tell us why a download or signature check failed.
          try { stable.removeTemporaryTree(folder); }
          catch { console.warn('Could not clean up temporary update files.'); }
        }
      } else message = 'Version ' + available.version + ' is available.';
    } catch (error) {
      available = undefined;
      message = error?.code === 'ENOSPC' ? 'Free up disk space and retry the update.' : failure;
    } finally { busy = false; }
    if (available && (manual || prefs.automatic)) await prompt();
    else if (manual) alert(message);
  }
  ipcMain.handle('lots:updates',(event,action,value) => {
    if (!trustedWorkspace(event)) return;
    if (enabled) {
      if (['automatic','download'].includes(action) && typeof value === 'boolean') {
        prefs[action] = value;
        save();
      }
      if (action === 'check') void check('settings',!!available);
      if (action === 'restart' && ready) void quit(true);
    }
    return status();
  });
  if (enabled) {
    autoUpdater.on('error',() => {
      stopProgress?.();
      restartPending = false;
      message = 'Update failed. Please try again.';
    });
    app.on('before-quit',event => {
      if (ready && !approvedQuit && !restartPending && workspace().length) {
        event.preventDefault();
        void quit(false);
      }
    });
    const tick = () => {
      const now = Date.now();
      if (prefs.automatic && !ready && !busy && workspace().length &&
          (now - prefs.checked >= 86400000 || now < prefs.checked) && now - lastAttempt >= 3600000)
        void check('automatic');
    };
    app.whenReady().then(() => {
      setTimeout(tick,30000).unref();
      setInterval(tick,300000).unref();
    });
  }
  return () => check('menu');
}
module.exports = {install, isRestartPending: () => restartPending};
