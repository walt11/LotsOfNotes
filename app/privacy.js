// A local screen-access policy. Only the main process can authorize an unlock.
(() => {
  'use strict';
  const channel = 'lotsofnotes:privacy';
  const failClosed = {appLocked:true, unavailable:true, folders:[], notes:[], openFolders:[], openNotes:[]};
  let ipc, state = failClosed;
  try {
    ipc = require('electron').ipcRenderer;
    state = ipc.sendSync(channel + '-status') || failClosed;
  } catch { /* A missing native service must keep the workspace closed. */ }
  let parents = new Map(), hiddenFolders, hiddenNotes, pending = true;
  const container = () => document.getElementById('lots-app');
  const maskId = 'lots-privacy-screen';
  const methods = {};
  function index() {
    hiddenFolders = new Set(state.folders || []);
    hiddenNotes = new Set(state.notes || []);
    for (const id of state.openFolders || []) hiddenFolders.delete(id);
    for (const id of state.openNotes || []) hiddenNotes.delete(id);
  }
  index();
  function canAccessFolder(id, folders) {
    if (state.appLocked) return false;
    if (!hiddenFolders.size) return true;
    const map = folders instanceof Map ? folders : folders ? parentMap(folders) : parents;
    const seen = new Set();
    while (id) {
      if (hiddenFolders.has(id) || !map.has(id) || seen.has(id)) return false;
      seen.add(id);
      id = map.get(id);
    }
    return !!seen.size;
  }
  function parentMap(folders) {
    return new Map(folders.map(f => [f.id, f.parentId || f.parent_id || '']));
  }
  function canAccessNote(id, folder, folders) {
    return !!id && !hiddenNotes.has(id) && canAccessFolder(folder, folders);
  }
  function filterSnapshot(snapshot) {
    const trash = snapshot.trashedNotebooks || [];
    parents = parentMap([...snapshot.notebooks, ...trash]);
    if (state.appLocked) return {...snapshot, notes:[], notebooks:[], trashedNotebooks:[]};
    const notebooks = [];
    for (const folder of snapshot.notebooks) {
      if (canAccessFolder(folder.id)) notebooks.push(folder);
      else if (hiddenFolders.has(folder.id) && (!folder.parentId || canAccessFolder(folder.parentId))) {
        notebooks.push({id:folder.id, parentId:folder.parentId || '', title:'Locked notebook',
          privacyLocked:true, readOnly:true, shared:false});
      }
    }
    const notes = [];
    for (const note of snapshot.notes) {
      if (!canAccessFolder(note.notebookId)) continue;
      if (hiddenNotes.has(note.id)) {
        if (!note.trashed) notes.push({id:note.id, notebookId:note.notebookId, title:'Locked note', body:'',
          tags:[], privacyLocked:true, readOnly:true, trashed:false, markupLanguage:2, createdAt:0, updatedAt:0});
      } else notes.push(note);
    }
    return {...snapshot, notes, notebooks, trashedNotebooks: trash.filter(f => canAccessFolder(f.id))};
  }
  function request(action, id) {
    if (!ipc) return Promise.reject(new Error('The native Mac authentication service is unavailable.'));
    return ipc.invoke(channel + '-act', action, id).then(next => { apply(next); return next; });
  }
  function cover() {
    let screen = document.getElementById(maskId);
    const workspace = container();
    const closed = !!state.appLocked || pending;
    document.documentElement.toggleAttribute('data-lots-private', closed);
    if (workspace) workspace.inert = closed;
    if (!closed) { screen?.remove(); return; }
    if (!screen) {
      screen = document.createElement('section'); screen.id = maskId;
      screen.setAttribute('role','dialog'); screen.setAttribute('aria-modal','true');
      screen.setAttribute('aria-label','Lots of Notes privacy');
      document.body.append(screen);
    }
    if (screen.dataset.mode === (state.appLocked ? 'locked' : 'pending')) return;
    screen.dataset.mode = state.appLocked ? 'locked' : 'pending';
    screen.replaceChildren();
    if (!state.appLocked) return;
    const card = document.createElement('div');
    const symbol = document.createElement('span'); symbol.className = 'lots-privacy-keyhole'; symbol.setAttribute('aria-hidden','true');
    const title = document.createElement('h1');
    title.textContent = state.unavailable ? 'Privacy service unavailable' : 'Lots of Notes is locked';
    const help = document.createElement('p');
    help.textContent = state.unavailable ? 'Reopen the app to reconnect to the local privacy service.'
      : state.recovery ? 'Authenticate to reset unreadable local lock settings on this Mac.'
      : 'Use Touch ID, Apple Watch, or your Mac password to unlock.';
    card.append(symbol,title,help); screen.append(card);
    if (state.unavailable) return;
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = state.recovery ? 'Authenticate and reset' : 'Unlock';
    const result = document.createElement('p'); result.setAttribute('role','alert');
    card.append(button, result);
    button.addEventListener('click', async () => {
      button.disabled = true; result.textContent = '';
      try { await request(state.recovery ? 'recover' : 'unlockApp'); }
      catch (error) {
        result.textContent = error.message.replace(/^Error invoking remote method .+?: Error: /,'');
        button.disabled = false; button.focus();
      }
    });
    button.focus();
  }
  function apply(next) {
    if (!next || (state.revision !== undefined && next.revision <= state.revision)) return;
    state = next; index(); pending = true;
    cover();
    window.dispatchEvent(new CustomEvent('lots-privacy-change'));
    // Sheets normally resolve and tear down in their own change handlers.
    // Never uncover a stale sheet if its feature stopped responding.
    for (const stale of container()?.querySelectorAll('.ln-dialog-wrap') || []) stale.remove();
  }
  function rendered() { pending = false; cover(); }
  for (const action of ['lockApp','enableApp','disableApp','protect','unprotect','lockNotebook','unlockNotebook',
    'protectNote','unprotectNote','lockNote','unlockNote','reviewLocks']) methods[action] = id => request(action, id);
  window.LotsPrivacy = Object.freeze({...methods, canAccessFolder, canAccessNote, filterSnapshot, rendered,
    ready:Promise.resolve(), status:() => ({...state, folders:[...(state.folders || [])], notes:[...(state.notes || [])],
      openFolders:[...(state.openFolders || [])], openNotes:[...(state.openNotes || [])]}),
    isProtected:id => (state.folders || []).includes(id), isNoteProtected:id => (state.notes || []).includes(id)});
  ipc?.on(channel + '-changed', (_event, next) => apply(next));
  if (state.appLocked || hiddenFolders.size || hiddenNotes.size) cover();
  else pending = false;
  window.addEventListener('lots-menu-action', e => {
    if (state.appLocked || pending) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  window.addEventListener('keydown', e => {
    if ((!state.appLocked && !pending) || e.target.closest?.('#' + maskId) && !e.metaKey && !e.ctrlKey && !e.altKey) return;
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);
})();
