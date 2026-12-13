// Main window for Lots of Notes. Native Joplin workflows remain available from
// the sidebar while the library and editor use the same local model objects.
(() => {
  'use strict';
  const escape = value =>
      String(value ?? '')
          .replace(
              /[&<>"']/g,
              char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;'}[char]));
  const icon = name => '<span aria-hidden="true" class="ln-i ln-i-' + name + '"></span>';
  const button = (action, symbol, label, extra = '') => '<button type="button" class="ln-icon ' + extra +
      '" data-action="' + action + '" title="' + escape(label) + '" aria-label="' + escape(label) + '">' +
      icon(symbol) + '</button>';
  const colors = ['blue', 'teal', 'amber', 'violet', 'green', 'coral', 'slate', 'rose'];
  // Store the old landscape keys as-is. New styles are explicit choices only.
  const solidColors = ['ruby', 'orange', 'gold', 'emerald', 'lagoon', 'cobalt', 'iris', 'graphite',
                       'blush', 'peach', 'butter', 'mint', 'seafoam', 'ice', 'lilac', 'silver'];
  const folders = ['folder-sky', 'folder-manila', 'folder-sage', 'folder-coral',
                   'folder-plum', 'folder-projects', 'folder-archive', 'folder-canvas',
                   ...solidColors.map(color => 'folder-' + color)];
  const notebooks = ['book-spiral', 'book-leather', 'book-navy', 'book-linen',
                     'book-marble', 'book-field', 'book-cherry', 'book-grid',
                     ...solidColors.map(color => 'book-' + color)];
  const coverGroups = [['Folders', folders], ['Notebooks', notebooks], ['Landscapes', colors]];
  const coverStyles = new Set([...folders, ...notebooks, ...colors]);
  function coverName(style) {
    if (style === 'book-marble') return 'Composition';
    if (style === 'book-field') return 'Field notes';
    const name = style.split('-').pop();
    return name[0].toUpperCase() + name.slice(1);
  }
  function coverStyle(id) {
    const chosen = prefs.colors?.[id];
    return coverStyles.has(chosen) ? chosen : colors[(parseInt(id.slice(0, 3), 16) || 0) % colors.length];
  }
  function coverMarkup(style, photo = '') {
    if (!coverStyles.has(style)) style = 'blue';
    const design = !photo && !colors.includes(style);
    const image = design ? '<img class="ln-cover-design" alt="" draggable="false" src="lots/covers/' + style + '.png">' : photo;
    return '<span class="ln-cover" aria-hidden="true" data-color="' + style + '">' + image + '</span>';
  }

  async function pickCover(id) {
    const store = covers;
    await store.ready;
    const canEdit = () => store === covers && !root.hidden && book(id) && !book(id).privacyLocked;
    if (!canEdit() || id !== state.book) return;
    const current = store.image(id);
    const initial = current ? 'custom' : coverStyle(id);
    const choices = coverGroups.map(([label, options]) =>
        '<section aria-label="' + label + '"><h3>' + label + '</h3><div class="ln-cover-grid">' +
        options.map(style => '<label class="ln-cover-option">' +
          '<input type="radio" name="color" value="' + style + '" aria-label="' + coverName(style) + ', ' + label +
          '"' + (initial === style ? ' checked' : '') + '>' +
          coverMarkup(style) + '<span>' + coverName(style) + '</span></label>').join('') +
        '</div></section>').join('');
    let pending = null, request = 0;
    const close = modal('Notebook cover',
      '<div class="ln-cover-picker">' + choices +
      '<div class="ln-cover-upload">' +
        '<label class="ln-cover-option ln-cover-custom"' + (current ? '' : ' hidden') + '>' +
        '<input type="radio" name="color" value="custom"' + (current ? ' checked' : '') + '>' +
        '<span data-preview>' + coverMarkup('blue', current) + '</span><span data-caption>Current photo</span></label>' +
        '<div><input id="ln-cover-file" name="photo" type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden>' +
        '<button class="ln-button" type="button" data-photo>Choose a photo…</button>' +
        '<label class="ln-cover-clean" hidden><input type="checkbox" checked>Remove white background</label>' +
        '<div role="status" data-status></div></div></div></div>',
      'Save', async data => {
        if (!canEdit()) throw new Error('Unlock this notebook to change its cover.');
        const style = data.get('color');
        if (style === 'custom') {
          if (pending) await store.save(id, pending);
        } else if (coverStyles.has(style)) {
          if (current) await store.save(id, null);
          prefs.colors ??= {};
          prefs.colors[id] = style;
          stored();
        }
        renderSidebar();
        renderShelf();
      }, {onClose: () => { request++; }});
    const form = $('.ln-cover-picker').closest('form');
    const file = form.querySelector('#ln-cover-file');
    const custom = form.querySelector('.ln-cover-custom');
    const radio = custom.querySelector('input');
    const submit = form.querySelector('[type=submit]');
    const clean = form.querySelector('.ln-cover-clean');
    const toggle = clean.querySelector('input');
    const status = form.querySelector('[data-status]');
    const choose = form.querySelector('[data-photo]');
    choose.onclick = () => file.click();
    file.onchange = async () => {
      const selected = file.files[0];
      if (!selected) return;
      file.value = '';
      const ticket = ++request;
      submit.disabled = true;
      status.textContent = 'Preparing preview…';
      try {
        const preview = await window.LotsCovers.preview(selected);
        if (ticket !== request || !form.isConnected) return;
        custom.hidden = false;
        custom.querySelector('[data-caption]').textContent = 'Your photo';
        clean.hidden = !preview.original;
        toggle.checked = true;
        toggle.onchange = () => {
          pending = toggle.checked || !preview.original ? preview.image : preview.original;
          custom.querySelector('[data-preview]').innerHTML = coverMarkup('blue', window.LotsCovers.markup(pending));
          radio.checked = true;
        };
        toggle.onchange();
        status.textContent = '';
      } catch (error) {
        if (ticket === request) status.textContent = error.message || 'Choose a different image.';
      } finally {
        if (ticket === request) submit.disabled = false;
      }
    };
    // Automatic landscape defaults sit at the end of the list. Show the new
    // choices first on pointer opens, but keep keyboard focus visible.
    const checked = form.querySelector('input:checked');
    if (!current && !coverStyles.has(prefs.colors?.[id]) && !checked?.matches(':focus-visible')) {
      form.querySelector('.ln-cover-picker').scrollTop = 0;
    }
    return close;
  }
  const calendarDate = new Intl.DateTimeFormat(undefined,{month:'short', day:'numeric'});
  const priorYear = new Intl.DateTimeFormat(undefined,{month:'numeric', day:'numeric', year:'2-digit'});
  const timeToday = new Intl.DateTimeFormat(undefined,{hour:'numeric', minute:'2-digit'});
  const timestamp = new Intl.DateTimeFormat(undefined,{dateStyle:'long',timeStyle:'short'});
  function dateMarkup(value, label, now) {
    const date = new Date(value);
    if (!value || !Number.isFinite(+date)) return '';
    const formatter = date.getFullYear() !== now.getFullYear() ? priorYear :
        date.toDateString() === now.toDateString() ? timeToday : calendarDate;
    const full = escape(label + ' ' + timestamp.format(date));
    return '<time datetime="'+date.toISOString()+'" title="'+full+'" aria-label="'+full+'">'+escape(formatter.format(date))+'</time>';
  }
  const pretty = value => value || 'Untitled';
  const {noteName, plainMarkdown} = window.LotsSearches;
  const previews = new Map();
  // Derive search text, pictures, and tasks from content. Never put a note’s
  // original HTML into the live window merely to generate a list preview.
  function preview(note) {
    const cached = previews.get(note.id);
    if (cached && cached.nativeTask===note.nativeTask && cached.body === note.body && cached.language === note.markupLanguage)
      return cached;
    const body = note.body || '';
    const rich = note.markupLanguage === 2;
    // Preserve the spelling of attachment labels for search. The Markdown
    // preview strips images and formatting characters, including underscores.
    const labels = rich ? [] : Array.from(body.matchAll(/!?\[([^\[\]\n]+)\]\(:\/[a-f0-9]{32}\)/gi), match => match[1]);
    const text = rich ? api.textFromHtml(body) : plainMarkdown(body);
    let imageId, hasTask;
    if (rich) {
      const template = document.createElement('template');
      template.innerHTML = body;
      const img = [...template.content.querySelectorAll('img[src]')].find(
          el => /^:\/[a-f0-9]{32}$/i.test(el.getAttribute('src')));
      imageId = img?.getAttribute('src').slice(2);
      hasTask = !!template.content.querySelector('input[type="checkbox"]:not([checked]),ul.joplin-checklist > li:not(.checked):not(:has(input[type="checkbox"])),li[data-checked="false"],li[data-list="unchecked"]');
    } else {
      imageId = /!\[[^\]\n]*\]\(:\/([a-f0-9]{32})\)/i.exec(body)?.[1];
      hasTask = /(^|\n)[^\n]*[-*+]\s+\[ \]/.test(body) &&
        !!window.LotsEditor.previewFragment(api.renderMarkdown(body)).querySelector('input[type=checkbox]:not([checked])');
    }
    hasTask ||= note.nativeTask;
    const value =
        {body, labels, nativeTask:note.nativeTask, language: note.markupLanguage, text: text.replace(/\s+/g, ' ').trim(), imageId, hasTask};
    previews.set(note.id, value);
    return value;
  }
  const api = window.notesAPI;
  const $ = selector => root.querySelector(selector);
  let prefsKey, prefs = {};
  const pinned = new Set(), starred = new Set();
  const flagUpdates = new Set();
  const stored = () => {
    try {
      localStorage.setItem(prefsKey, JSON.stringify({...prefs, pins: [...pinned], stars: [...starred]}));
    } catch {
      notify('Window preferences could not be saved.');
    }
  };
  const state = {
    notes: [],
    notebooks: [],
    trashedNotebooks: [],
    templateFolders: new Set(),
    spaceId: 'personal',
    spaceTitle: 'Personal',
    sync: {},
    view: 'all',
    selected: '',
    book: '',
    tag: '',
    query: '',
    closed: new Set(prefs.closed || []),
    focus: false,
    sidebar: true,
    drawer: false,
    busy: true
  };
  let organization, inspector, writingSettings, finder, covers, editor, drafts, openedVersion = '', menu = null, toastTimer, updateListTimer;
  let refreshSerial = 0, saveRevision = 0, loadingView = null, snapshotToken = null;
  const navigation = [];
  const narrow = window.matchMedia('(max-width: 939px)');
  const searches = window.LotsSearches;
  const PAGE_SIZE = 140;
  let searchStart = null, editedSelection = '', shownMatches = '';
  // Notes chosen for a group action, and the list they were chosen in.
  const picked = new Set();
  const discarding = new Set();
  let pickedIn = '', pickRange = null, fresh = null;
  let historyIndex = -1;
  let visitingHistory = false;
  const root = document.createElement('main');
  root.id = 'lots-app';
  root.setAttribute('aria-label', 'Lots of Notes');
  root.innerHTML = '<header class="ln-titlebar" aria-label="Workspace toolbar">' +
      button('sidebar', 'sidebar', 'Hide sidebar') +
      '<div class="ln-history" aria-label="Note navigation">' + button('history-back', 'back', 'Go back') +
      button('history-forward', 'chevron', 'Go forward') + '</div>' + '<div class="ln-title-spacer"></div>' +
      '<label class="ln-search">' + icon('search') +
      '<input type="search" placeholder="Search" aria-label="Search current space" data-action="search" autocomplete="off" spellcheck="false"></label>' +
      button('filters', 'list', 'Choose search location and filters') +
      '<div class="ln-title-spacer"></div>' + button('sync', 'sync', 'Set up synchronization') +
      '<button class="ln-sync-status" type="button" data-action="sync-status" aria-live="polite"></button>' +
      '<button class="ln-compose" data-action="new-note" title="New note (⌘N)">' + icon('compose') + 'New Note</button>' +
      button('settings', 'settings', 'Settings (⌘,)') + '</header>' +
      '<aside class="ln-sidebar" aria-label="Library"><div class="ln-space">' +
      '<button class="ln-space-switch" data-action="spaces" aria-label="Switch space (⌘J)" title="Switch space (⌘J)">' +
      '<span class="clip" data-space-label>Personal</span>' + icon('down') + '</button>' +
      button('library-menu', 'more', 'Library actions') + '</div>' +
      '<div class="ln-tree-search" hidden>' + icon('search') +
      '<input type="search" placeholder="Filter notebooks" aria-label="Filter notebooks" data-action="tree-filter" autocomplete="off" spellcheck="false">' +
      button('close-tree-filter','close','Close notebook filter') + '</div>' +
      '<nav class="ln-side-scroll" aria-label="Notebooks and shortcuts"></nav>' +
      '<div class="ln-resizer" data-resize="sidebar" tabindex="0" role="separator" aria-orientation="vertical" aria-label="Resize notebook pane"></div></aside>' +
      '<section class="ln-list" aria-label="Note list"><div class="ln-listbar"><span class="ln-list-title clip">All Notes</span>' +
      '<button type="button" class="ln-empty-trash" data-action="empty-trash" hidden>Empty Trash…</button>' +
      '<span class="ln-search-shortcut" style="margin-left:auto" hidden></span>' + button('sort', 'sort', 'Sort and display notes') +
      '<span class="ln-book-shortcut" hidden>' + button('book-actions','more','Notebook actions') + '</span></div>' +
      '<div class="ln-chips" role="group" aria-label="Search filters" hidden></div>' +
      '<div class="ln-outside" hidden><span role="status">Outside these results</span>' +
      '<button type="button" data-action="show-notebook">Show in notebook</button></div>' +
      '<div class="ln-picked" role="group" aria-label="Selected notes" hidden></div>' +
      '<div class="ln-results" tabindex="-1"></div><div class="ln-listfoot"></div><div class="ln-resizer" data-resize="list" tabindex="0" role="separator" aria-orientation="vertical" aria-label="Resize notes list"></div></section>' +
      '<section class="ln-editorpane" aria-label="Note editor"><div class="ln-editorbar"><div class="ln-actions"></div></div>' +
      '<div class="ln-find" hidden></div>' +
      '<div class="ln-write" hidden></div><div class="ln-empty"><strong>Opening your notebooks…</strong></div></section>' +
      '<section class="ln-shelf" aria-label="Notebook gallery" hidden></section>' +
      '<div class="ln-toast" hidden><div class="ln-notice" role="status" hidden></div>' +
      '<div class="ln-undo" role="status" hidden></div></div>';
  document.body.append(root);
  document.getElementById('react-root')?.setAttribute('inert', '');
  window.lotsSetShellActive?.(true);
  const paneIPC = typeof require === "function" ? require("electron").ipcRenderer : null;
  let paneNote = null;
  function dismissPane() {
    if (paneNote) paneIPC.send("lots:writing-pane",null);
    paneNote=null;
  }
  paneIPC?.on("lots:editor-closed",(_,id)=>{
    if(paneNote?.id!==id)return;
    paneNote=null;
    refresh(undefined,true).catch(report);
  });
  paneIPC?.on("lots:editor-change",(_,change)=>{
    const n=paneNote;
    if (!n || change?.id!==n.id || !window.LotsPrivacy.canAccessNote(n.id,n.notebookId))return;
    try {
      drafts.edit({...change,origin:{book:n.notebookId,shared:false}},n.updatedAt);
      paneIPC.send("lots:writing-pane",{message:drafts.failure(n.id) || "Draft saved locally"});
    } catch(error){ paneIPC.send("lots:writing-pane",{message:error.message});report(error); }
  });
  paneIPC?.on('lots:writer-command',async (_,action) => {
    const note = paneNote;
    if (!note || root.hidden || !window.LotsPrivacy.canAccessNote(note.id,note.notebookId)) return;
    try {
      if (action === 'save') await drafts.flush(note.id);
      else if (action === 'sync') {
        if (!state.sync.configured) throw Error('Set up sync in the main window first.');
        await act('sync');
      } else return;
      if (paneNote === note) paneIPC.send('lots:writing-pane',{message:action === 'sync' ? syncSummary().label : 'Saved on this Mac'});
    } catch (error) {
      if (paneNote === note) paneIPC.send('lots:writing-pane',{message:error.message});
      report(error);
    }
  });
  window.addEventListener("lots-privacy-change",dismissPane);
  document.title = 'Lots of Notes';
  // Short-lived Trash actions are independent of clipboard and sync notices.
  // Each entry keeps only the note IDs and deletion versions, never note text.
  const trashUndos = [];
  function renderUndo() {
    const entry = trashUndos.at(-1);
    const action = $('.ln-undo');
    action.hidden = !entry;
    $('.ln-toast').hidden = !entry && $('.ln-notice').hidden;
    if (!entry) return action.replaceChildren();
    const control = document.createElement('button');
    control.type = 'button'; control.dataset.action = 'undo-toast'; control.textContent = 'Undo';
    action.replaceChildren(notesLabel(entry.rows.length) + ' moved to Trash' + entry.suffix, control);
  }
  function offerTrashUndo(notes, suffix) {
    const deleted = new Map([...state.linkSources, ...state.notes]
      .filter(n => n.trashed && !n.privacyLocked).map(n => [n.id,n.deletedAt]));
    const rows = notes.filter(n => deleted.has(n.id)).map(n => ({id:n.id, deletedAt:deleted.get(n.id)}));
    if (!rows.length) return notify(notesLabel(notes.length) + ' moved to Trash' + suffix);
    clearTimeout(toastTimer);
    $('.ln-notice').hidden = true;
    $('.ln-notice').replaceChildren();
    const entry = {rows, suffix};
    trashUndos.push(entry);
    renderUndo();
    function expire() {
      const index = trashUndos.indexOf(entry);
      if (index < 0) return;
      const current = entry === trashUndos.at(-1);
      if (current && $('.ln-undo').matches(':hover,:focus-within')) {
        entry.timer = setTimeout(expire,1500);
        return;
      }
      trashUndos.splice(index,1);
      if (current) renderUndo();
    }
    entry.timer = setTimeout(expire,8000);
  }
  function reconcileUndo(notes) {
    if (!trashUndos.length) return;
    const deleted = new Map(notes.filter(n => n.trashed && !n.privacyLocked).map(n => [n.id,n.deletedAt]));
    const before = trashUndos.at(-1), count = before.rows.length;
    for (let i=trashUndos.length-1; i>=0; i--) {
      const entry = trashUndos[i];
      entry.rows = entry.rows.filter(n => deleted.has(n.id) && deleted.get(n.id) === n.deletedAt);
      if (!entry.rows.length) {
        clearTimeout(entry.timer);
        trashUndos.splice(i,1);
      }
    }
    if (before !== trashUndos.at(-1) || count !== before.rows.length) renderUndo();
  }
  function notify(message) {
    const toast = $('.ln-toast');
    const notice = $('.ln-notice');
    toast.hidden = false;
    clearTimeout(toastTimer);
    notice.textContent = String(message);
    notice.hidden = false;
    toastTimer = setTimeout(() => {
      notice.hidden = true;
      toast.hidden = !trashUndos.length;
    }, 4700);
  }
  function report(error) {
    console.warn('[Lots of Notes]', error?.message || 'Action failed');
    notify(error?.message || 'The action could not be completed.');
  }
  function rawNote() {
    return state.notes.find(n => n.id === state.selected);
  }
  function shownNote() {
    const n = rawNote();
    return n && !n.privacyLocked ? drafts.overlay(n) : n || null;
  }
  function book(id) {
    return state.notebooks.find(b => b.id === id);
  }
  function activeSearch(where = state) {
    if (!where.query) return null;
    const {query, scope} = searches.shortcut(where);
    return searches.match(prefs, state.spaceId, query, scope);
  }
  function viewName() {
    return ({
             all: 'All Notes',
             unavailable: 'Unavailable search',
             quick: 'Quick Access',
             shelf: 'Notebooks',
             templates: 'Templates',
             tasks: 'To-do',
             conflicts: 'Conflict copies',
             attachments: 'With attachments',
             pending: 'Pending sync',
             trash: 'Trash',
             shared: 'Shared Notebooks',
             book: book(state.book)?.title,
             tag: '#' + state.tag
           })[state.view] ||
        'All Notes';
  }
  const isShelf = (view = state.view) => view === 'shelf' || view === 'shared';
  function searchScope() {
    return state.view === 'all' || isShelf() ? state.spaceTitle : viewName();
  }
  function matchesQuery(n, {keys,words}, path) {
    if (n.privacyLocked || n.protected) return false;
    if (keys.has('is:pinned') && !pinned.has(n.id)) return false;
    if (keys.has('is:starred') && !starred.has(n.id)) return false;
    if (keys.has('is:conflict') && !n.conflict) return false;
    if (keys.has('is:pending') && !(drafts.pending(n.id) || state.pendingIds?.has(n.id))) return false;
    if (keys.has('is:task') && !preview(n).hasTask) return false;
    if (keys.has('has:attachment') && !hasAttachment(n)) return false;
    if (!words.length) return true;
    const {text,labels} = preview(n);
    return searches.includes(words,[noteName(n),text,...labels,...(n.tags || []),path]);
  }
  function visibleNotes(query = searches.parse(state.query)) {
    if (isShelf() || state.view === 'unavailable')
      return [];
    const manual = state.view==='book' && organization?.entries.get('order.'+state.book);
    const ranks = new Map((typeof manual?.v==='string' ? manual.v.split(',') : []).map((id,i)=>[id,i]));
    const compare=window.LotsSearches.comparator(window.LotsSearches.sort(prefs,state),pinned);
    return state.notes.filter(n => state.view === 'trash' ? n.trashed : !n.trashed)
        .map(n => n.privacyLocked ? n : drafts.overlay(n))
        .filter(n => {
          if (n.privacyLocked && (state.view !== 'book' || state.query)) return false;
          if (state.view !== 'trash' && state.templateFolders.has(n.notebookId) !== (state.view === 'templates')) return false;
          if (state.view === 'book' && !notebookIds(n).includes(state.book))
            return false;
          if (state.view === 'conflicts' && !n.conflict) return false;
          if (state.view === 'pending' && (n.protected || n.conflict || !(drafts.pending(n.id) || state.pendingIds?.has(n.id)))) return false;
          if (state.view === 'attachments' && (n.protected || !hasAttachment(n))) return false;
          if (state.view === 'quick' && !starred.has(n.id))
            return false;
          if (state.view === 'tasks' && !preview(n).hasTask)
            return false;
          if (state.view === 'tag' && !(n.tags || []).includes(state.tag))
            return false;
          return !state.query || matchesQuery(n, query);
        })
        .sort((a,b)=>pinned.has(a.id)!==pinned.has(b.id)?compare(a,b):((ranks.get(a.id)??Infinity)-(ranks.get(b.id)??Infinity))||compare(a,b));
  }
  const disclosure = (id, label) => '<button class="ln-fold" data-section="'+escape(id)+
      '" aria-label="'+escape((branchSet(id).has(id)?'Expand ':'Collapse ')+label)+'" aria-expanded="'+!branchSet(id).has(id)+'">'+
      icon(branchSet(id).has(id)?'chevron':'down')+'</button>';
  function notebookIds(note) {
    return organization?.notebookIds(note) || [note.notebookId];
  }
  function noteCounts() {
    const counts = new Map();
    for (const note of state.notes) {
      if (note.trashed || note.privacyLocked) continue;
      for (const id of notebookIds(note)) counts.set(id, (counts.get(id) || 0) + 1);
    }
    return counts;
  }
  function preserveRowFocus(host) {
    const prior = document.activeElement;
    if (!host.contains(prior) || prior === host) return () => {};
    const key = node => JSON.stringify([node.dataset,node.classList.contains('ln-fold')]);
    const match = key(prior);
    return () => {
      const replacement = Array.from(host.querySelectorAll('button')).find(n => key(n) === match);
      (replacement || host.querySelector('.selected,button') || host).focus({preventScroll:true});
    };
  }
  // Filtering has its own disclosure state. Searching never rewrites a user's
  // collapsed branches or changes the scope of the open note search.
  let treeQuery = '', treeSpace = '', revealedNote = '', pendingBook = '';
  const filterClosed = new Set();
  function manualTree() {
    return prefs.manualTrees?.[state.spaceId] === true;
  }
  function branchSet(id) {
    return treeQuery && (id === 'notebooks' || pathIndex.has(id)) ? filterClosed : state.closed;
  }
  function saveBranches() {
    prefs.closed = [...state.closed];
    stored();
  }
  function resetTreeFilter() {
    treeQuery = '';
    filterClosed.clear();
    $('[data-action="tree-filter"]').value = '';
    $('.ln-tree-search').hidden = true;
  }
  function closeTreeFilter() {
    resetTreeFilter();
    renderSidebar();
    $('[data-action="filter-books"]').focus();
  }
  function expandBooks(expand) {
    const closed = treeQuery ? filterClosed : state.closed;
    closed.delete('notebooks');
    for (const b of state.notebooks) {
      if (!b.parentId) continue;
      if (expand) closed.delete(b.parentId);
      else closed.add(b.parentId);
    }
    if (!treeQuery) saveBranches();
    renderSidebar();
  }
  function noteNotebook() {
    const n = rawNote();
    if (!n || n.privacyLocked || n.trashed || state.templateFolders.has(n.notebookId)) return '';
    const ids = notebookIds(n);
    if (state.view === 'book' && ids.includes(state.book)) return state.book;
    return ids.find(id => { const b = book(id); return b && !b.privacyLocked; }) || '';
  }
  function revealNotebook(id) {
    pendingBook = '';
    const item = book(id);
    if (!item || item.privacyLocked) return;
    resetTreeFilter();
    pendingBook = id;
    const seen = new Set([id]);
    let changed = state.closed.delete('notebooks');
    for (let p = book(item.parentId); p && !seen.has(p.id); p = book(p.parentId)) {
      seen.add(p.id);
      if (state.closed.delete(p.id)) changed = true;
    }
    if (changed) saveBranches();
  }
  function revealNoteNotebook() {
    // Opening another note inside the active notebook should respect a
    // branch the reader just collapsed. Searches can still reveal it.
    if (state.view === 'book' && !state.query) return;
    revealedNote = state.selected;
    revealNotebook(noteNotebook());
  }
  function scrollToNotebook() {
    if (!pendingBook || root.classList.contains('no-sidebar')) return;
    const row = $('.ln-bookrow [data-book-id="' + CSS.escape(pendingBook) + '"]');
    if (row && row.offsetWidth) row.scrollIntoView({block:'nearest'});
    pendingBook = '';
  }
  function notebookTreeMarkup() {
    const counts = prefs.showNotebookCounts === false ? null : noteCounts();
    const groups = new Map(), items = new Map(state.notebooks.map(b => [b.id,b]));
    const visible = new Set(), matches = new Set();
    const words = treeQuery.toLocaleLowerCase().normalize('NFD').replace(/\p{M}+/gu,'').split(/\s+/).filter(Boolean);
    if (treeQuery) {
      for (const b of state.notebooks) {
        if (b.privacyLocked || !searches.includes(words,[pretty(b.title)])) continue;
        matches.add(b.id);
        for (let p = b; p && !visible.has(p.id); p = items.get(p.parentId)) visible.add(p.id);
      }
      if (!matches.size) return '<div class="ln-tree-empty" role="status">No matching notebooks</div>';
    }
    for (const item of state.notebooks) {
      if (treeQuery && !visible.has(item.id)) continue;
      const parent = items.has(item.parentId) ? item.parentId : '';
      if (!groups.has(parent)) groups.set(parent, []);
      groups.get(parent).push(item);
    }
    const revealed = revealedNote && revealedNote === state.selected ? noteNotebook() : '';
    const visited = new Set(), closed = treeQuery ? filterClosed : state.closed;
    const rows = [], stack = [];
    // Push siblings in reverse for depth-first display, carrying only the
    // guides that continue past this row. Don't recurse on imported trees.
    function pushChildren(parent, depth, guides) {
      const siblings = treeSiblings(parent, groups.get(parent) || []);
      const draggable = manualTree() && !treeQuery && siblings.filter(b=>!b.privacyLocked).length > 1;
      for (let i = siblings.length-1; i >= 0; i--) {
        stack.push({b:siblings[i], parent, depth, guides, draggable, last:i === siblings.length-1});
      }
    }
    pushChildren('',0,'');
    while (stack.length) {
      const {b,parent,depth,guides,draggable,last} = stack.pop();
      if (visited.has(b.id)) continue;
      visited.add(b.id);
      const child = groups.has(b.id), collapsed = closed.has(b.id);
      const color = prefs.colors?.[b.id];
      const photo = b.privacyLocked ? '' : covers?.image(b.id);
      const selected = state.view === 'book' && b.id === state.book;
      const title = pretty(b.title);
      const cover = b.privacyLocked ? icon('lock') : !color && !photo ? icon('book') : coverMarkup(color, photo);
      const context = parent ? '<span class="ln-tree-parent" aria-hidden="true">' + (depth+1) + ' · ' +
        escape(pretty(items.get(parent).title)) + '</span>' : '';
      const match = matches.has(b.id);
      const drag = draggable && !b.privacyLocked ? ' draggable="true" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"' : '';
      // CSS clips the guides to the available width, with at most 11 steps.
      const line = depth && depth <= 11 ? '<i style="left:' + ((depth-1)*14) + 'px"></i>' : '';
      const continuation = guides + (last ? '' : line);
      const lines = depth ? '<span class="ln-tree-lines" aria-hidden="true">' + continuation + '</span>' : '';
      rows.push('<div class="ln-bookrow" data-parent="' + escape(parent) + '" style="--depth:' + depth + '">' + lines +
        (child ? '<button class="disclose" data-section="' + escape(b.id) +
          '" aria-label="' + (collapsed ? 'Expand ' : 'Collapse ') + escape(title) + '" aria-expanded="' + !collapsed + '">' +
          icon(collapsed ? 'chevron' : 'down') + '</button>' : '<span class="ln-tree-spacer"></span>') +
        '<button class="ln-nav' + (selected ? ' selected' : b.id === revealed ? ' ln-revealed' : '') +
        (treeQuery ? match ? ' ln-tree-match' : ' ln-tree-ancestor' : '') +
        '" aria-current="' + (selected ? 'page' : 'false') + '"' + drag +
        ' data-book-id="' + escape(b.id) + '" title="' + escape(notebookPath(b.id) || title) + '">' +
        cover + '<span class="ln-tree-label">' + context + '<span class="clip">' +
        (match ? searches.marked(title,words) : escape(title)) + '</span></span>' +
        (b.shared ? icon('people') : '') +
        (!selected && counts?.get(b.id) ? '<span class="count">' + counts.get(b.id) + '</span>' : '') + '</button>' +
        (selected && !b.privacyLocked ? button('book-actions','more','Notebook actions','ln-book-options') : '') +
        '</div>');
      if (child && !collapsed) pushChildren(b.id, depth + 1, continuation);
    }
    return rows.join('');
  }
  function renderSidebar() {
    if (treeSpace !== state.spaceId) {
      treeSpace = state.spaceId;
      resetTreeFilter();
      revealedNote = pendingBook = '';
    }
    const restore = preserveRowFocus($('.ln-side-scroll'));
    const search = $('[data-action="search"]');
    search.placeholder = 'Search in ' + searchScope();
    search.title = search.placeholder + ' (⌥⌘F)';
    search.setAttribute('aria-label',search.placeholder);
    $('[data-space-label]').textContent = state.spaceTitle || 'Personal';
    const nav = (action, symbol, label, count, selected = state.view === action) => '<button class="ln-nav ' +
        (selected ? 'selected' : '') + '" data-action="' + action + '" aria-current="' +
        (selected ? 'page' : 'false') + '">' + icon(symbol) + '<span class="clip">' + escape(label) +
        '</span>' + (count ? '<span class="count">' + count + '</span>' : '') + '</button>';
    const group = (id, label, main, add = '') => '<div class="ln-group">' +
        disclosure(id,label) + main + add + '</div>';
    const tags = [...new Set(state.notes.filter(n => !n.trashed && !n.privacyLocked && !state.templateFolders.has(n.notebookId)).flatMap(n => n.tags || []))].sort();
    const quickLinks = state.notes.filter(n => starred.has(n.id) && !n.trashed && !n.privacyLocked && !state.templateFolders.has(n.notebookId))
                           .sort((a, b) => a.title.localeCompare(b.title));
    const shortcuts =
        quickLinks.slice(0, 8)
            .map(
                n => '<button class="ln-nav ln-subnav" data-quick-note="' + escape(n.id) + '" title="' + escape(noteName(n)) + '">' +
                    icon('notes') + '<span class="clip">' + escape(noteName(n)) + '</span></button>')
            .join('');
    const tagLinks = tags.map(t => '<button class="ln-nav ln-subnav ' +
        (state.view === 'tag' && state.tag === t ? 'selected' : '') + '" data-tag="' + escape(t) + '">' +
        icon('tags') + '<span class="clip">' + escape(t) + '</span></button>').join('');
    const current = activeSearch();
    const shortcutsByQuery = searches.saved(prefs, state.spaceId).map(item =>
      '<button class="ln-nav ln-subnav ' + (current?.id === item.id ? 'selected' : '') +
      '" data-saved-search="' + escape(item.id) + '" aria-current="' + (current?.id === item.id ? 'page' : 'false') +
      '" title="' + escape(item.query) + '">' + icon('search') + '<span class="clip">' + escape(item.name) + '</span></button>').join('');
    const quick = nav('quick','star','Quick Access');
    $('.ln-side-scroll').innerHTML =
        group('filters','All Notes',nav('all','notes','All Notes',state.notes.filter(n=>!n.trashed && !n.privacyLocked && !state.templateFolders.has(n.notebookId)).length)) +
        (state.closed.has('filters') ? '' :
          nav('tasks','tasks','To-do').replace('class="ln-nav ', 'class="ln-nav ln-subnav ') + shortcutsByQuery) +
        group('shortcuts','Quick Access',quick) + (state.closed.has('shortcuts') ? '' : shortcuts) +
        group('notebooks','Notebooks',nav('shelf','books','Notebooks'),
          button('filter-books','search','Filter notebooks','ln-tree-control') +
          button('new-book','new-book','New notebook (⇧⌘N)','ln-group-add') +
          button('tree-menu','more','Notebook list options','ln-tree-control')) +
        (branchSet('notebooks').has('notebooks') ? '' : '<div class="ln-tree">' + notebookTreeMarkup() + '</div>') +
        (tags.length ? '<div class="ln-group">' + disclosure('tags','Tags') + '<button class="ln-nav" data-section="tags" aria-expanded="' +
        !state.closed.has('tags')+'">'+icon('tags')+'<span>Tags</span></button></div>' + (state.closed.has('tags') ? '' : tagLinks) : '') +
        nav('shared','shared','Shared Notebooks') +
        (state.sync.pendingInvitations ? nav('invitations','envelope','Invitations',state.sync.pendingInvitations) : '') +
        (state.conflictCount ? nav('conflicts','copy','Conflict copies',state.conflictCount) : '') +
        nav('templates','copy','Templates') + nav('trash','trash','Trash');
    const filterButton = $('[data-action="filter-books"]');
    filterButton.setAttribute('aria-expanded', String(!$('.ln-tree-search').hidden));
    $('[data-action="tree-menu"]').setAttribute('aria-haspopup','menu');
    restore();
    renderSyncButton();
    updateSidebar();
  }
  function updateSidebar() {
    const visible = !state.focus && (narrow.matches ? state.drawer : state.sidebar);
    root.classList.toggle('no-sidebar', !visible);
    const toggle = $('[data-action="sidebar"]');
    toggle.title = visible ? 'Hide sidebar' : 'Show sidebar';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-expanded', String(visible));
    if (visible) scrollToNotebook();
  }
  function syncSummary() {
    const list = drafts ? accessibleDrafts() : [];
    const waiting = list.length;
    const blocked = list.find(d => drafts.failure(d.id));
    const localError = blocked && drafts.failure(blocked.id);
    const pending = state.pendingCount || 0;
    const count = state.conflictCount || 0;
    const problem = state.sync.error || state.syncIssue ||
      (state.sync.failed ? 'Check your connection and account settings, then retry.' : '');
    const paused = !state.sync.running && !!problem;
    const label = localError ? 'Save paused' : state.sync.running ? 'Syncing…' :
      paused ? (pending ? 'Upload paused' : 'Sync paused') :
      count ? 'Review '+count+(count === 1 ? ' conflict' : ' conflicts') :
      waiting ? waiting+(waiting === 1 ? ' draft waiting' : ' drafts waiting') :
      pending ? pending+(pending===1?' note waiting':' notes waiting') :
      state.busy ? 'Opening…' : !state.sync.configured ? 'On this Mac' :
      state.lastSync ? 'Synced '+new Date(state.lastSync).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}) :
      'Sync status';
    const summary = localError ? 'Local save paused' :
      state.sync.running ? 'Sync in progress' :
      paused && pending && !waiting ? 'Saved on this Mac · Upload paused' :
      paused ? 'Sync paused' : waiting ? 'Saving drafts on this Mac' :
      pending ? 'Saved on this Mac · Waiting to upload' :
      !state.sync.configured ? 'On this Mac only' :
      count ? 'Review conflicting copies' :
      !state.pendingKnown ? 'Upload queue unavailable' :
      state.lastSync ? 'No notes waiting to upload in this space' : 'Ready to sync';
    const reason = localError || (paused ? problem : '') ||
      (!state.sync.configured ? 'Connect your Joplin account to sync with other devices.' : '');
    return {label,summary,reason,localError,waiting,pending,count,paused};
  }
  function updateSyncPanel(info) {
    const panel = $('.ln-sync-info');
    if (!panel) return;
    const complete = state.lastSync ? 'Last successful sync '+new Date(state.lastSync).toLocaleString() :
      'No successful sync recorded this session.';
    panel.querySelector('strong').textContent = info.summary;
    panel.querySelector('p').textContent = info.reason;
    panel.querySelector('small').textContent = state.sync.configured ? complete : '';
    const choices = [
      ['recover',info.waiting && 'Recover a draft ('+info.waiting+')'],
      ['conflicts',info.count && 'Review local conflicts ('+info.count+')'],
      ['pending',info.pending && 'Review notes waiting for sync ('+info.pending+')'],
      ['sync',state.sync.configured && !info.localError &&
        (state.sync.running ? 'Syncing…' : info.paused ? 'Retry sync' : 'Sync now')],
      ['sync-settings','Sync settings…']
    ];
    for (const [id,label] of choices) {
      const option = $('[data-sync-option="'+id+'"]');
      option.hidden = !label;
      option.disabled = id==='sync' && !!state.sync.running;
      if (label && label !== option.textContent) option.textContent = label;
    }
  }
  function renderSyncButton() {
    const button = $('[data-action="sync"]');
    const label = state.sync.running ? 'Syncing…' : state.sync.configured ? 'Sync now' : 'Set up synchronization';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-busy', String(Boolean(state.sync.running)));
    const status = $('.ln-sync-status');
    const info = syncSummary();
    if (status.textContent !== info.label) status.textContent = info.label;
    status.classList.toggle('attention',Boolean(info.localError || info.count || info.paused));
    status.title = info.summary + '. Open sync and recovery';
    status.setAttribute('aria-label',status.title);
    updateSyncPanel(info);
  }
  const thumbnails = new Map();
  const observeImages = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting)
        continue;
      const image = entry.target;
      observeImages.unobserve(image);
      const id = image.dataset.resourceId;
      const noteId = image.closest('[data-note-id]')?.dataset.noteId;
      const cacheKey = noteId + ':' + id;
      if (!thumbnails.has(cacheKey))
        thumbnails.set(cacheKey, api.resourceURL(id, noteId, 320).catch(() => null));
      thumbnails.get(cacheKey).then(url => {
        if (!url) {
          thumbnails.delete(cacheKey);
          return;
        }
        if (!image.isConnected)
          return;
        image.onload = () => {
          image.hidden = false;
        };
        image.src = url;
      });
    }
  }, {root: $('.ln-results'), rootMargin: '100px'}) : null;
  function visibleTrashBooks() {
    if (state.view !== 'trash') return [];
    const {words, keys} = searches.parse(state.query);
    return keys.size ? [] : state.trashedNotebooks.filter(b => searches.includes(words,[b.title]));
  }
  function trashBookRow(b) {
    const action = b.parentTrashed ? '<small>Restore parent first</small>' : b.readOnly ? icon('lock') :
        '<button class="ln-button" data-action="restore-book" data-restore-id="' + escape(b.id) +
        '" aria-label="Restore notebook ' + escape(b.title) + '">Restore</button>';
    return '<div class="ln-trashed-book">' + icon('book') + '<span class="clip" title="' +
        escape(b.title) + '">' + escape(b.title) + '</span>' + action + '</div>';
  }
  function renderFilters(query) {
    const chips = $('.ln-chips');
    const label = searchScope();
    chips.hidden = !state.query;
    if (chips.hidden) {
      chips.replaceChildren();
      return;
    }
    const scope = '<button type="button" class="ln-scope" data-action="filters" title="Search in ' +
      escape(label) + '"><span class="clip">' + escape(label) + '</span>' + icon('down') + '</button>';
    const tokens = [...query.keys].map(key => '<button type="button" data-action="filter-' + key +
      '" aria-label="Remove filter ' + searches.filters[key] + '">' + searches.filters[key] + icon('close') + '</button>');
    chips.innerHTML = scope + tokens.join('') + '<button type="button" class="ln-clear" data-action="clear-search">Clear</button>';
  }
  // Keep the selected note in the rendered batch even when opened from outside the list.
  // For a distant link, render nearby pages and allow loading in either direction.
  function pageContaining(visible) {
    const selected = visible.findIndex(n => n.id === state.selected);
    const page = Math.max(0,Math.floor(selected / PAGE_SIZE)) * PAGE_SIZE;
    let from = state.listOffset || 0, to = state.listLimit || PAGE_SIZE;
    if ((selected >= 0 && (selected < from || selected >= to)) || from >= visible.length) {
      if (page > to + PAGE_SIZE || page + PAGE_SIZE < from || from >= visible.length) {
        from = Math.max(0, page - PAGE_SIZE);
        to = page + PAGE_SIZE;
      } else {
        from = Math.min(from,page);
        to = Math.max(to,page + PAGE_SIZE);
      }
    }
    state.listOffset = from;
    state.listLimit = to;
    return visible.slice(from,to);
  }
  // A local edit that stops matching a search must not silently move the caret
  // into the next note. Revalidate against the latest permitted snapshot each time.
  function keepEditing() {
    if (!editedSelection || state.selected !== editedSelection || openedVersion !== state.selected ||
        isShelf() || state.view === 'unavailable' || !(state.query || ['tasks','pending','attachments'].includes(state.view))) return false;
    const note = rawNote();
    return !!note && !note.trashed && !note.privacyLocked && !note.readOnly && !note.protected &&
      !note.conflict && window.LotsPrivacy.canAccessNote(note.id,note.notebookId);
  }
  function renderList() {
    const query = searches.parse(state.query);
    const visible = visibleNotes(query);
    if (editedSelection !== state.selected) editedSelection = '';
    $('.ln-outside').hidden = !keepEditing() || visible.some(n=>n.id===state.selected);
    const title = $('.ln-list-title');
    const saved = activeSearch();
    title.textContent = saved?.name || viewName();
    title.title = state.view === 'book' ? notebookPath(state.book,true) || title.textContent : title.textContent;
    $('.ln-book-shortcut').hidden = state.view !== 'book' || !book(state.book) || book(state.book).privacyLocked || !!state.query;
    renderFilters(query);
    const shortcut = $('.ln-search-shortcut');
    shortcut.hidden = !state.query;
    if (!shortcut.hidden) shortcut.innerHTML = saved
      ? button('saved-search-menu', 'more', 'Saved search actions')
      : button('save-search', 'star', 'Save this search');
    $('.ln-results').setAttribute('aria-label', viewName());
    root.classList.toggle('compact-list', !!prefs.compactList);
    const results = $('.ln-results');
    const restore = preserveRowFocus(results);
    const scroll = results.scrollTop;
    prunePicked(visible);
    const batch = pageContaining(visible);
    const created = searches.sort(prefs,state).field === 'created';
    const now = new Date();
    const searching = !!state.query;
    const hasPinned = batch.length > 0 && pinned.has(batch[0].id);
    observeImages?.disconnect();
    const trash = visibleTrashBooks();
    const empty = $('.ln-empty-trash');
    empty.hidden = state.view !== 'trash' || !!state.query.trim() || !(trash.length || visible.length);
    results.innerHTML = (trash.length ? '<h2 class="ln-list-group">Notebooks</h2>' +
        trash.map(trashBookRow).join('') + (batch.length && !hasPinned ? '<h2 class="ln-list-group">Notes</h2>' : '') : '') +
        (state.listOffset ? '<button class="ln-button" data-action="earlier-notes">Show earlier notes</button>' : '') +
        batch
            .map((n, index) => {
              let heading = '';
              if (hasPinned && index === 0) heading = 'Pinned';
              else if (index && pinned.has(batch[index - 1].id) && !pinned.has(n.id)) heading = 'Notes';
              const {text, imageId} = preview(n);
              const name = noteName(n);
              // A note named after its first line does not repeat it below.
              const rest = !n.title && text.startsWith(name) ? text.slice(name.length).trim() : text;
              const summary = searching ? searches.excerpt(query.words,text,n.tags || []) : rest.slice(0,260);
              const chosen = picked.size ? picked.has(n.id) : n.id === state.selected;
              const sameBook = state.view === 'book' && n.notebookId === state.book;
              const path = (searching && !sameBook) || state.view === 'conflicts' ? notebookPath(n.notebookId,true) : '';
              const status = n.privacyLocked || n.protected ? 'Locked' : n.conflict ? 'Conflict copy' :
                  n.readOnly && !n.trashed ? 'Read only' : '';
              const label = [name,status,pinned.has(n.id) && 'Pinned',starred.has(n.id) && 'Quick Access',path].filter(Boolean).join(' · ');
              let tasks = '';
              if (state.view==='tasks' && !n.privacyLocked) {
                const fragment=window.LotsEditor.previewFragment(n.markupLanguage===1?api.renderMarkdown(n.body):n.body);
                tasks = [...fragment.querySelectorAll('input[type=checkbox]:not([checked])')].map((box,i)=>{
                  const label=(box.closest('li,p,div')?.textContent || 'Open task').trim().slice(0,160);
                  return '<button class="ln-task-jump" data-task-note="'+escape(n.id)+'" data-task-index="'+i+'">☐ '+escape(label||'Open task')+'</button>';
                }).join('');
              }
              const thumbnail =
                  imageId ? '<img class="ln-thumb" data-resource-id="' + imageId + '" alt="" hidden>' : '';
              return (heading ? '<h2 class="ln-list-group">' + heading + '</h2>' : '') +
                  '<button class="ln-row ' + (n.id === state.selected ? 'selected' : '') + (picked.has(n.id) ? ' picked' : '') +
                  '" draggable="' + canMove(n) + '" data-note-id="' + escape(n.id) + '" aria-pressed="' + chosen + '">' +
                  thumbnail + '<strong title="' + escape(label) + '">' + searches.marked(name,query.words) + '</strong>' +
                  (path ? '<span class="ln-path" title="' + escape(path) + '">' + escape(path) + '</span>' : '') +
                  (summary ? '<div class="excerpt' + (searching ? ' match' : '') + '">' + searches.marked(summary,query.words) + '</div>' : '') +
                  '<div class="ln-meta">' +
                  (pinned.has(n.id) ? '<span role="img" aria-label="Pinned" title="Pinned">' + icon('pinned') + '</span>' : '') +
                  (starred.has(n.id) ? '<span role="img" aria-label="Quick Access" title="Quick Access">' + icon('starred') + '</span>' : '') +
                  (status ? '<span role="img" aria-label="'+status+'" title="'+status+'">' + icon(n.conflict ? 'warning' : 'lock') + '</span>' : '') +
                  dateMarkup(created ? n.createdAt : n.updatedAt, created ? 'Created' : 'Updated', now) +
                  '</div></button>' + tasks;
            })
            .join('') +
        (state.listLimit < visible.length ?
             '<button class="ln-button" data-action="more-notes">Show more notes</button>' :
             '');
    results.scrollTop = scroll;
    restore();
    for (const img of results.querySelectorAll('.ln-thumb'))
      observeImages?.observe(img);
    const foot = $('.ln-listfoot');
    const total = (trash.length ? trash.length + (trash.length === 1 ? ' notebook · ' : ' notebooks · ') : '') +
        visible.length + (visible.length === 1 ? ' note' : ' notes');
    const path = state.view === 'book' ? notebookPath(state.book) : '';
    if (path && book(state.book)?.parentId) {
      const open = foot.querySelector('details')?.open && foot.title === path;
      foot.innerHTML = '<details' + (open ? ' open' : '') + '><summary>' + total + ' · Notebook path</summary><span>' +
        escape(path) + '</span></details>';
    } else foot.textContent = total;
    foot.title = path;
  }
  function editorStatus(id, label) {
    renderSyncButton();
    if (id === state.selected)
      editor?.setStatus(label === 'Saved' ? 'Saved on this Mac' : label);
  }
  function renderEditor(force = false) {
    const selected = shownNote();
    api.viewAttachments(selected && !selected.privacyLocked && !isShelf() ?
        {id:selected.id, body:selected.body, markup_language:selected.markupLanguage} : null);
    if (!selected || selected.privacyLocked || selected.protected) finder?.close();
    if (selected?.protected && !selected.privacyLocked) {
      openedVersion = ''; editor?.clear(); inspector?.close(false);
      $('.ln-write').hidden = true; $('.ln-empty').hidden = false; $('.ln-actions').replaceChildren();
      const reason = selected.joplinLocked ?
        '<strong>Locked in Joplin</strong><p>Unlock this note in Joplin and sync both apps. A local privacy password cannot remove the Joplin lock.</p>' :
        '<strong>Waiting for decryption</strong><p>Make sure your Joplin encryption keys are available, then sync again.</p>';
      $('.ln-empty').innerHTML = icon('lock') + reason + '<button class="ln-button emphasis" data-action="sync">Sync now</button>';
      return;
    }
    if (selected?.privacyLocked) {
      openedVersion = ''; editor?.clear(); inspector?.close(false);
      $('.ln-write').hidden = true; $('.ln-empty').hidden = false; $('.ln-actions').replaceChildren();
      $('.ln-empty').innerHTML = icon('lock') + '<strong>Locked note</strong><button class="ln-button emphasis" data-action="unlock-note">Unlock note</button>';
      return;
    }
    const n = selected;
    $('.ln-write').hidden = !n;
    $('.ln-empty').hidden = !!n;
    if (!n) {
      openedVersion = '';
      editor?.clear();
      $('.lon-foot-notebook')?.replaceChildren();
      $('.ln-actions').innerHTML = '';
      const empty = $('.ln-empty');
      const firstRun = !state.notes.length && !state.trashedNotebooks.length && !state.notebooks.length &&
        state.spaceId === 'personal' && !state.sync.configured;
      const caughtUp = state.lastSync && state.sync.configured && !state.sync.running && !state.sync.failed &&
        !state.syncIssue && !state.conflictCount && !state.pendingCount && !drafts?.all().length && state.pendingKnown;
      const blank = {
        all: firstRun ? 'Write your first note' : 'No notes in this space',
        unavailable:'This search location is unavailable or locked.',
        quick:'Star a note to add it to Quick Access', tasks:'No open tasks', tag:'No notes with this tag',
        book:'This notebook is empty', trash:'Trash is empty', templates:'No templates yet',
        conflicts:'No conflict copies in this space', attachments:'No notes with attachments',
        pending:caughtUp ? 'All changes synced' : 'No pending changes'
      };
      const inTrash = visibleTrashBooks().length > 0;
      const title = state.busy ? 'Opening your notebooks…' : inTrash ? 'Restore a notebook from the list' :
        state.query ? 'No results in ' + searchScope() : blank[state.view] || 'No notes here';
      const actions = [];
      if (!state.busy && !inTrash) {
        if (state.view === 'unavailable') actions.push(['all','All Notes']);
        else if (state.query) actions.push(['clear-search','Clear filters']);
        else if (state.view === 'all' || state.view === 'book' && !book(state.book)?.readOnly) {
          actions.push(['new-note','New Note']);
          if (state.view === 'all') {
            actions.push(['import-upnote','Import from UpNote…']);
            if (!state.sync.configured) actions.push(['sync-settings','Connect to Joplin…']);
          }
        } else if (state.view === 'pending' && !state.sync.configured) actions.push(['sync-settings','Connect to Joplin…']);
      }
      const symbol = state.query ? 'search' :
        ({tasks:'tasks',pending:'sync',conflicts:'copy',trash:'trash',attachments:'attach',quick:'star',book:'book'})[state.view] || 'new-note';
      empty.innerHTML = icon(symbol) + '<strong>' + escape(title) + '</strong>' +
        (actions.length ? '<div class="ln-start-actions">' + actions.map(([key,label],i) =>
          '<button type="button" class="ln-button' + (!i ? ' emphasis' : '') + '" data-action="' + key + '">' +
          escape(label) + '</button>').join('') + '</div>' : '');
      return;
    }
    const notebookSlot = $('.lon-foot-notebook');
    if (notebookSlot) {
      const parents = notebookIds(n).map(book).filter(b => b && !b.privacyLocked);
      notebookSlot.innerHTML = (n.readOnly || n.trashed ? '' : button('memberships','new-book','Add to notebooks…')) +
          parents.map(b => '<button class="ln-crumb" data-book-id="' + escape(b.id) + '" title="' + escape(b.title) + '">' +
          icon(b.shared ? 'shared' : 'book') + '<span class="clip">'+escape(b.title)+'</span></button>').join('');
    }
    $('.ln-actions').innerHTML =
        button('pin', pinned.has(n.id) ? 'pinned' : 'pin', pinned.has(n.id) ? 'Unpin note' : 'Pin to top', pinned.has(n.id) ? 'on' : '') +
        button('star', starred.has(n.id) ? 'starred' : 'star', starred.has(n.id) ? 'Remove from Quick Access' : 'Add to Quick Access', starred.has(n.id) ? 'on' : '') +
        (!n.trashed && n.conflict ? '<button class="ln-button" data-action="keep-both">Compare</button>' : button('find', 'search', 'Find in note (⌘F)')) +
        button('note-menu', 'more', 'More note actions') +
        button('focus', state.focus ? 'unfocus' : 'focus', state.focus ? 'Exit focus mode (⇧⌘F)' : 'Focus mode (⇧⌘F)');
    const reopened = force || openedVersion !== n.id;
    if (reopened) {
      editor.open(
          {
            id: n.id,
            title: n.title,
            notebookId: n.notebookId,
            body: n.body,
            markup_language: n.markupLanguage,
            is_read_only: n.readOnly || n.trashed
          },
          {readOnly: n.readOnly || n.trashed || paneNote?.id===n.id});
      openedVersion = n.id;
      editor.setStatus(
          drafts.failure(n.id) ? 'Save paused' : drafts.pending(n.id) ? 'Draft saved on this Mac' :
              n.trashed        ? 'In Trash' :
              n.conflict       ? 'Local sync conflict · Read only' :
              n.readOnly       ? 'Read only' :
                                 'Saved on this Mac');
    }
    const words = searches.parse(state.query).words;
    const marks = JSON.stringify([n.id,words]);
    if (reopened || marks !== shownMatches) {
      if (words.length || !reopened) editor.showMatches?.(words);
      shownMatches = marks;
    }
    finder?.refresh();
  }
  function renderShelf() {
    const shelf = $('.ln-shelf');
    const open = isShelf();
    const shared = state.view === 'shared';
    root.classList.toggle('show-shelf', open);
    shelf.hidden = !open;
    $('.ln-editorpane').hidden = open;
    $('.ln-list').hidden = open;
    if (!open)
      return;
    const counts = noteCounts();
    const books = state.notebooks.filter(item=>!shared || item.shared).sort((a, b) => a.title.localeCompare(b.title));
    const cards = books
                      .map(item => {
                        const count = counts.get(item.id) || 0;
                        const cover = coverMarkup(coverStyle(item.id), item.privacyLocked ? '' : covers?.image(item.id));
                        const parent = book(item.parentId);
                        return '<button class="ln-book-card" data-book-id="' + escape(item.id) + '">' +
                            cover +
                            '<strong>' + escape(item.title) + '</strong><small>' +
                            (parent ? escape(parent.title) + ' · ' : '') + count + ' ' +
                            (count === 1 ? 'note' : 'notes') + '</small></button>';
                      })
                      .join('');
    const action = shared ? ['invitations','envelope','Invitations'] : ['new-book','new-book','New notebook'];
    shelf.innerHTML = '<header><h1>' + (shared ? 'Shared notebooks' : 'Notebooks') +
      ' <small>· ' + books.length + '</small></h1>' + button(...action) + '</header>' +
      (cards ? '<div class="ln-book-grid">' + cards + '</div>' :
        '<p class="ln-muted-message">' + (shared ? 'Choose Share notebook from a notebook’s menu to invite someone.' : 'Create your first notebook.') + '</p>');

  }
  function currentLocation() {
    return {view:state.view, book:state.view==='book' ? state.book : '', tag:state.view==='tag' ? state.tag : '',
      selected:state.selected, query:state.query};
  }
  function capturePosition() {
    return {scroll:$('.ln-results').scrollTop, offset:state.listOffset || 0, end:state.listLimit || PAGE_SIZE};
  }
  function rememberPosition() {
    const location = navigation[historyIndex];
    if (location && !visitingHistory) location.scroll = $('.ln-results').scrollTop;
  }
  function resetPages(position) {
    state.listOffset = position?.offset || 0;
    state.listLimit = position?.end || PAGE_SIZE;
  }
  function revealSelection() {
    const selected = $('.ln-row.selected');
    selected?.scrollIntoView({block:'nearest'});
    rememberPosition();
  }
  function trackLocation() {
    if (state.busy || visitingHistory) return;
    const location = currentLocation();
    const current = navigation[historyIndex];
    if (current && Object.keys(location).every(key=>current[key]===location[key])) {
      Object.assign(current,capturePosition());
      return;
    }
    Object.assign(location,capturePosition(),{searchStart});
    navigation.splice(historyIndex+1);
    if (current?.query && location.query && current.query !== location.query && current.view === location.view &&
        current.book === location.book && current.tag === location.tag && !activeSearch(current) && !activeSearch())
      navigation[historyIndex] = location;
    else {
      navigation.push(location);
      if (navigation.length>100) navigation.shift();
      historyIndex=navigation.length-1;
    }
  }
  function updateHistoryButtons() {
    for (const el of root.querySelectorAll('[data-action="history-back"]')) el.disabled=historyIndex<=0;
    for (const el of root.querySelectorAll('[data-action="history-forward"]')) el.disabled=historyIndex>=navigation.length-1;
  }
  function permittedScope(target) {
    if (!target) return false;
    if (target.view === 'book') return !!book(target.book) && !book(target.book).privacyLocked;
    if (target.view === 'tag') return state.notes.some(n => !n.privacyLocked && !n.protected && n.tags?.includes(target.tag));
    return true;
  }
  function restoreLocation(target) {
    resetPicked();
    resetPages(target);
    const {view,book,tag,selected,query,scroll} = target;
    Object.assign(state,{view,book,tag,selected,query});
    searchStart = target.searchStart || null;
    if (isShelf() && state.focus) focusMode();
    $('[data-action="search"]').value=query;
    const visible=visibleNotes();
    if (!visible.some(n=>n.id===selected)) {
      if (selected) notify('This note is unavailable, locked or outside the current results.');
      state.selected=visible[0]?.id || '';
    }
    if (view === 'book') revealNotebook(book);
    else revealNoteNotebook();
    render();
    $('.ln-results').scrollTop=scroll;
    revealSelection();
  }
  function visitHistory(direction) {
    rememberPosition();
    let index=historyIndex+direction;
    while (navigation[index] && !permittedScope(navigation[index])) {
      notify('This view is unavailable or locked.');
      navigation.splice(index,1);
      if (direction < 0) { historyIndex--; index--; }
    }
    if (!navigation[index]) return updateHistoryButtons();
    historyIndex=index;
    visitingHistory=true;
    try { restoreLocation(navigation[index]); } finally { visitingHistory=false; }
  }
  function render(force = false) {
    rememberPosition();
    if (!state.query) searchStart=null;
    discardFresh();
    renderSidebar();
    renderList();
    renderEditor(force);
    renderShelf();
    inspector?.refresh();
    trackLocation();
    updateHistoryButtons();
    const saved = activeSearch();
    if (!state.busy && state.view !== 'unavailable' && (!state.query || saved)) {
      const location = JSON.stringify(saved ? ['saved-search', '', '', state.selected, saved.id]
        : [state.view, state.book, state.tag, state.selected]);
      if (prefs.location !== location) {
        prefs.location = location;
        stored();
      }
    }
  }
  async function refresh(preferId, force = false) {
    const serial = ++refreshSerial;
    // A completed draft can make a snapshot stale without superseding the
    // user's request (e.g. refresh after applying a tag). Read again after a
    // save. A newer navigation or privacy transition still wins immediately.
    let token, snapshot, templateIds, pending, version;
    do {
      token = await api.changeToken?.();
      if (serial !== refreshSerial) return;
      version = saveRevision;
      [snapshot, templateIds, pending] = await Promise.all([api.snapshot(), window.LotsTemplates.folderIds(),
        api.pendingNoteIds?.().catch(() => null)]);
      if (serial !== refreshSerial) return;
    } while (version !== saveRevision);
    snapshotToken = token;
    state.pendingKnown = Array.isArray(pending);
    state.pendingIds = new Set(pending || []);
    state.noteIds = new Set(snapshot.notes.map(n=>n.id));
    const before = rawNote();
    const accessible = window.LotsPrivacy.filterSnapshot(snapshot);
    if (discarding.size) accessible.notes = accessible.notes.filter(n => !discarding.has(n.id));
    if (paneNote && !accessible.notes.some(n=>n.id===paneNote.id && n.notebookId===paneNote.notebookId &&
          !n.privacyLocked && !n.shareId && !n.trashed && !n.readOnly)) dismissPane();
    if (!prefs.writing?.showTutorials) {
      const foldersById = new Map(accessible.notebooks.map(b => [b.id, b]));
      accessible.notes = accessible.notes.filter(n => !window.LotsTutorial.isStock(n, foldersById.get(n.notebookId)));
    }
    organization = window.LotsOrganization.index(accessible);
    pathIndex = new Map(organization.notebooks.map(b => [b.id,b]));
    for (const [key,entry] of organization.entries) {
      const [kind,id] = key.split('.');
      if (!id) continue;
      if (kind==='pin'||kind==='star') {
        const group = kind==='pin'?pinned:starred;
        if (!entry.d && entry.v==='1') group.add(id); else group.delete(id);
      }
      if (kind==='search') {
        prefs.savedSearches=(prefs.savedSearches||[]).filter(s=>s.id!==id);
        if (!entry.d) try {
          const s=JSON.parse(entry.v);
          if(s.id===id && typeof s.name==='string' && typeof s.query==='string') prefs.savedSearches.push(s);
        } catch {}
      }
    }
    if (!organization.spaces.some(s => s.id === state.spaceId)) {
      state.spaceId = prefs.spaceId = 'personal';
      state.view = 'all'; state.query = '';
      $('[data-action="search"]').value = '';
      navigation.length = 0; historyIndex = -1;
    }
    state.spaceTitle = organization.spaces.find(s => s.id === state.spaceId)?.title || 'Personal';
    state.templateFolders = new Set(templateIds);
    state.sync = accessible.sync;
    if (state.sync.lastComplete && state.sync.lastComplete > (state.observedSync || 0)) {
      state.observedSync = state.sync.lastComplete;
      if (state.sync.lastComplete > (state.syncIssueAt || 0)) {
        state.syncIssue = '';
        state.lastSync = state.sync.lastComplete;
      }
    }
    state.notebooks = organization.notebooksIn(state.spaceId).filter(b => !state.templateFolders.has(b.id));
    reconcileUndo(accessible.notes);
    state.linkSources = accessible.notes.filter(n=>!n.privacyLocked && !state.templateFolders.has(n.notebookId));
    const trash = accessible.trashedNotebooks || [];
    const trashIndex = trash.length ? window.LotsOrganization.index({
      notebooks: [...accessible.notebooks, ...trash], notes: accessible.notes
    }) : organization;
    const deleted = new Set(trash.map(b => b.id));
    state.trashedNotebooks = trash.filter(b => trashIndex.spaceId(b.id) === state.spaceId)
        .map(b => ({...b, parentTrashed: deleted.has(b.parentId)}));
    // Trash belongs to the owning notebook, never an extra membership.
    state.notes = accessible.notes.filter(n => n.trashed ? trashIndex.spaceId(n.notebookId) === state.spaceId :
        state.templateFolders.has(n.notebookId) || organization.noteInSpace(n, state.spaceId));
    state.pendingCount = state.notes.filter(n=>state.pendingIds.has(n.id) && !n.trashed && !n.protected && !n.privacyLocked && !n.conflict && !state.templateFolders.has(n.notebookId)).length;
    state.conflictCount = state.notes.filter(n => n.conflict && !n.trashed && !n.privacyLocked && !state.templateFolders.has(n.notebookId)).length;
    const pinnedBooks = prefs.offlineBooks || [];
    const pinnedFiles = new Set();
    for (const row of snapshot.notes) {
      if (!pinnedBooks.length || !notebookIds(row).some(id => pinnedBooks.includes(id))) continue;
      for(const id of api.referenceIds({id:row.id,body:row.body,markup_language:row.markupLanguage})) pinnedFiles.add(id);
    }
    api.configureCache(pinnedFiles,prefs.retention);
    const ids = new Set(state.notes.map(n => n.id));
    for (const id of previews.keys())
      if (!ids.has(id))
        previews.delete(id);
    state.busy = false;
    if (searchStart && searchStart.spaceId !== state.spaceId) searchStart=null;
    if (state.query && !permittedScope(state)) {
      state.view = 'unavailable';
      state.query = '';
      $('[data-action="search"]').value = '';
    } else if (state.view === 'book' && !book(state.book)) state.view = 'all';
    drafts.reconcileOnRefresh(snapshot.notes);
    const recovery = $('#ln-draft');
    if (recovery) {
      const allowed = new Set(accessibleDrafts().map(d=>d.id));
      if ([...recovery.options].some(option=>!allowed.has(option.value)))
        recovery.closest('.ln-dialog-wrap').dismiss();
    }
    const visible = visibleNotes();
    if (preferId && visible.some(n => n.id === preferId))
      state.selected = preferId;
    else if (!visible.some(n => n.id === state.selected) && !keepEditing())
      state.selected = visible[0]?.id || '';
    const after = rawNote();
    const changed = after && before && after.id === before.id && (
        after.readOnly !== before.readOnly || after.conflict !== before.conflict || after.trashed !== before.trashed ||
        (!drafts.pending(after.id) && (after.body !== before.body || after.title !== before.title ||
          after.markupLanguage !== before.markupLanguage)));
    render(force || changed);
    if (preferId || !before || after?.id !== before.id) revealSelection();
    window.LotsPrivacy.rendered();
  }
  async function openBook(id) {
    if (book(id)?.privacyLocked) {
      if (!await window.LotsPrivacy.unlockNotebook(id)) return;
      await refresh();
      if (!book(id) || book(id).privacyLocked) return;
    }
    selectView('book', id);
  }
  function selectView(view, id = '') {
    if (state.busy)
      return;
    resetPicked();
    if (isShelf(view) && state.focus)
      focusMode();
    state.view = view;
    state.query = '';
    resetPages();
    $('[data-action="search"]').value = '';
    revealedNote = pendingBook = '';
    if (view === 'book') {
      state.book = id;
      revealNotebook(id);
    }
    if (view === 'tag')
      state.tag = id;
    const visible = visibleNotes();
    state.selected = visible.find(n => n.id === state.selected)?.id || visible[0]?.id || '';
    render();
    $('.ln-results').scrollTop = 0;
    revealSelection();
  }
  async function openAppLink(kind,id) {
    const target = kind === 'note' ? state.linkSources?.find(n => n.id === id && !n.trashed &&
        window.LotsPrivacy.canAccessNote(id,n.notebookId)) : organization.notebooks.find(b =>
        b.id === id && !b.privacyLocked && !state.templateFolders.has(b.id));
    if (!target) return notify('This item is unavailable or locked.');
    const space = organization.spaceId(kind === 'note' ? target.notebookId : target.id);
    if (space !== state.spaceId) {
      state.spaceId = prefs.spaceId = space;
      navigation.length = 0;
      historyIndex = -1;
      stored();
      await refresh();
    }
    if (kind === 'note') findNote(id);
    else if (book(id) && !book(id).privacyLocked) selectView('book',id);
  }
  function findNote(id) {
    const n = state.notes.find(n => n.id === id);
    if (!n || n.privacyLocked || n.trashed) {
      notify('This note is unavailable, locked or in Trash.');
      return;
    }
    resetPicked();
    state.view = state.templateFolders.has(n.notebookId) ? 'templates' : 'all';
    state.query = '';
    resetPages();
    $('[data-action="search"]').value = '';
    state.selected = id;
    revealNoteNotebook();
    render();
    revealSelection();
  }
  function openSavedSearch(id) {
    const item = searches.saved(prefs, state.spaceId).find(search => search.id === id);
    const target = item && searches.location(item.scope);
    if (!permittedScope(target)) {
      notify('This saved search is unavailable or locked.');
      return false;
    }
    if (state.focus) focusMode();
    $('[data-action="search"]').value = item.query;
    searchChanged(target);
    return true;
  }
  function searchDialog(editing) {
    const current = editing ? activeSearch() : null;
    if (editing && !current) return;
    const space = state.spaceId;
    const {scope, query} = searches.shortcut(state);
    return modal(current ? 'Edit saved search' : 'Save search',
      '<p>Search in ' + escape(scope ? searchScope() : state.spaceTitle) + '</p>' +
      '<label for="ln-search-name">Name</label><input id="ln-search-name" name="name" required value="' +
      escape(current?.name || state.query.trim()) + '">' +
      '<label for="ln-saved-query">Search text</label><input id="ln-saved-query" name="query" required value="' +
      escape(current?.query || query.trim()) + '">', 'Save', async data => {
        if (state.spaceId !== space) throw new Error('Return to the original space to save this search.');
        const saved = searches.put({...prefs}, space, current?.id, data.get('name'), data.get('query'), scope);
        await api.organization.preference('search.'+saved.id,JSON.stringify(saved));
        if (state.spaceId !== space || window.LotsPrivacy.status().appLocked) return;
        searches.remove(prefs,space,saved.id);
        prefs.savedSearches = [...(prefs.savedSearches || []),saved];
        state.closed.delete('filters');
        prefs.closed = [...state.closed];
        stored(); openSavedSearch(saved.id);
      });
  }
  const searchMenu = (anchor, point) => openMenu(anchor, [
    ['edit-search', 'text', 'Edit saved search…'], ['remove-search', 'trash', 'Remove saved search…']
  ], point);
  let menuTrigger = null, detachMenu = null;
  function closeMenu(restoreFocus = false) {
    const trigger = menuTrigger;
    detachMenu?.(); detachMenu = null;
    menu?.remove(); menu = null;
    trigger?.removeAttribute('aria-expanded'); menuTrigger = null;
    if (restoreFocus && trigger?.isConnected) trigger.focus({preventScroll:true});
  }
  function openMenu(anchor, items, point) {
    closeMenu();
    const box = document.createElement('div');
    menu = box;
    // Sync can replace the selected note while a context menu is open.
    // Never let a click intended for the old row act on a new selection.
    const context = currentLocation(), space = state.spaceId;
    box.isCurrent = () => {
      const now = currentLocation();
      return space === state.spaceId && Object.keys(context).every(k=>context[k]===now[k]);
    };
    box.className = 'ln-menu';
    box.setAttribute('role', 'menu');
    // Drill into a group in the same anchored panel, including in a narrow window.
    const path = [];
    const draw = (entries,label,focus) => {
      box.replaceChildren();
      box.setAttribute('aria-label',label);
      box.scrollTop = 0;
      for (const item of entries.filter(Boolean)) {
        const [key,symbol,title,value] = item;
        const b = document.createElement('button');
        b.type = 'button';
        b.tabIndex = -1;
        b.dataset.action = key;
        b.setAttribute('role', typeof value === 'boolean' ? 'menuitemradio' : 'menuitem');
        if (typeof value === 'boolean') b.setAttribute('aria-checked', String(value));
        b.innerHTML = icon(symbol) + '<span>' + escape(title) + '</span>';
        if (Array.isArray(value)) {
          b.setAttribute('aria-haspopup','menu');
          b.insertAdjacentHTML('beforeend',icon('chevron'));
          b.onclick = event => {
            event.stopPropagation();
            path.push(() => draw(entries,label,key));
            draw([['menu-back','back',title],...value],title);
          };
        } else if (key === 'menu-back') {
          b.setAttribute('aria-label','Back to previous menu');
          b.onclick = event => { event.stopPropagation(); box.goBack(); };
        }
        box.append(b);
      }
      if (box.isConnected) {
        const active = [...box.children].find(b=>b.dataset.action===focus);
        (active || box.children[path.length ? 1 : 0])?.focus({preventScroll:true});
      }
    };
    box.goBack = () => {
      if (!path.length) return false;
      path.pop()();
      return true;
    };
    draw(items,anchor?.getAttribute('aria-label') || 'Actions');
    root.append(box);
    menuTrigger = anchor?.isConnected ? anchor : $('[data-action="library-menu"]');
    menuTrigger.setAttribute('aria-haspopup', 'menu');
    menuTrigger.setAttribute('aria-expanded', 'true');
    detachMenu = window.LotsPopovers.attach(box, menuTrigger, {point, boundary:root, dismiss:closeMenu});
    box.querySelector('button')?.focus({preventScroll:true});
  }
  function modal(title, content, accept, action, {destructive = false, onClose, onStop} = {}) {
    root.querySelector('.ln-dialog-wrap')?.dismiss?.();
    const lastFocus = document.activeElement;
    const parentSettings = root.querySelector('.ln-settings-overlay');
    if (parentSettings) parentSettings.inert = true;
    const wrap = document.createElement('div');
    wrap.className = 'ln-dialog-wrap';
    wrap.innerHTML = '<form class="ln-dialog" role="dialog" aria-modal="true" aria-label="' + escape(title) +
        '"><h2>' + escape(title) + '</h2>' + content + '<footer>' +
        (action ? '<button type="button" class="ln-button" data-cancel>Cancel</button>' : '') +
        '<button type="submit" class="ln-button emphasis">' + escape(accept) + '</button></footer></form>';
    root.append(wrap);
    const form = wrap.querySelector('form');
    const cancel = form.querySelector('[data-cancel]');
    const submit = form.querySelector('[type="submit"]');
    const controls = () => Array.from(form.querySelectorAll('input,textarea,select,button,summary,a[href],[tabindex]'))
      .filter(n => n.tabIndex >= 0 && !n.matches(':disabled,.ln-cover-option input:not(:checked)') &&
          !n.closest('[inert]') && n.getClientRects().length);
    let busy = false, stopped = false, closed = false;
    function stop() {
      if (!busy || stopped || !onStop) return;
      stopped = true;
      if (cancel) { cancel.disabled = true; cancel.textContent = 'Stopping…'; }
      form.focus({preventScroll:true});
      onStop();
    }
    const close = () => {
      if (closed) return;
      closed = true;
      stop();
      window.removeEventListener('lots-privacy-change', close);
      onClose?.();
      wrap.remove();
      if (parentSettings?.isConnected && !root.querySelector('.ln-dialog-wrap')) {
        parentSettings.inert = false;
        (lastFocus?.isConnected && parentSettings.contains(lastFocus) ? lastFocus : parentSettings.querySelector('[data-close]'))?.focus({preventScroll:true});
      } else if (!root.querySelector('[aria-modal="true"]')) lastFocus?.focus?.({preventScroll:true});
    };
    wrap.dismiss = close;
    window.addEventListener('lots-privacy-change', close, {once:true});
    form.onsubmit = async e => {
      e.preventDefault();
      if (busy || submit.disabled) return;
      busy = submit.disabled = true;
      if (cancel) {
        cancel.disabled = !onStop;
        if (onStop) cancel.textContent = 'Stop after current note';
      }
      form.tabIndex = -1;
      (onStop && cancel ? cancel : form).focus({preventScroll:true});
      try {
        if (action)
          await action(new FormData(form));
        busy = false;
        close();
      } catch (error) {
        if (!root.hidden) report(error);
        if (closed) return;
        stopped = busy = submit.disabled = false;
        if (cancel) { cancel.disabled = false; cancel.textContent = 'Cancel'; }
        if (destructive) close();
        else submit.focus();
      }
    };
    const dismiss = () => busy ? stop() : close();
    cancel?.addEventListener('click', dismiss);
    wrap.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        dismiss();
      }
      if (e.key === 'Tab') {
        const items = controls();
        const current = items.indexOf(document.activeElement);
        if (current < 0 || (e.shiftKey ? current === 0 : current === items.length - 1)) {
          e.preventDefault();
          (e.shiftKey ? items.at(-1) : items[0])?.focus();
        }
      }
    });
    if (destructive) {
      form.classList.add('ln-destructive');
      form.querySelector('[data-cancel]').focus();
    } else {
      const first = controls().find(n => n.matches('input,textarea,select,summary'));
      (first || submit).focus();
      if (first?.matches('input[type="text"],input:not([type])')) first.select();
    }
    return close;
  }
  let pathIndex = new Map();
  function notebookPath(id, includeSpace = false) {
    const parts = [], visited = new Set();
    for (let p = pathIndex.get(id); p && !p.privacyLocked && !visited.has(p.id); p = pathIndex.get(p.parentId)) {
      visited.add(p.id);
      parts.unshift(pretty(p.title));
    }
    if (includeSpace && parts.length) {
      const space = organization.spaceId(id);
      parts.unshift(organization.spaces.find(s => s.id === space)?.title || 'Personal');
    }
    return parts.join(' / ');
  }
  function notebookOptions(selected, rootOption = false) {
    return (rootOption ? '<option value="">Top level</option>' : '') +
        state.notebooks.filter(b => !b.readOnly && !b.privacyLocked)
            .map(b => [b, notebookPath(b.id)])
            .sort((a, b) => a[1].localeCompare(b[1]))
            .map(
                ([b, name]) => '<option value="' + escape(b.id) + '" ' +
                    (b.id === selected ? 'selected' : '') + '>' + escape(name) + '</option>')
            .join('');
  }
  const creatingDefault = new Map();
  async function defaultNotebook() {
    const current = state.notebooks.find(b => !b.parentId && !b.shared && !b.shareId && !b.readOnly && !b.privacyLocked && !window.LotsPrivacy.isProtected(b.id) && b.title === 'Inbox');
    if (current) return current.id;
    const activeSpace = state.spaceId;
    if (!creatingDefault.has(activeSpace)) {
      creatingDefault.set(activeSpace,api.createNotebook('Inbox').then(async id => {
        if (activeSpace !== 'personal') await api.organization.assignNotebook(id, activeSpace);
        return id;
      }).finally(() => creatingDefault.delete(activeSpace)));
    }
    return creatingDefault.get(activeSpace);
  }
  window.lotsDefaultNotebook = defaultNotebook;
  window.lotsCanUseNotebook = id => state.notebooks.some(b => b.id === id && !b.readOnly && !b.privacyLocked);
  window.lotsCanPickNote = id => state.linkSources?.some(n => n.id === id && !n.protected && !n.privacyLocked && !n.trashed) || false;
  window.lotsLinkPath = id => notebookPath(id,true);
  const emptyChecklist = '<ul class="joplin-checklist"><li><input type="checkbox"><br></li></ul>';
  // Leaving a note that was created here and never changed removes it.
  async function discardFresh() {
    const made = fresh;
    if (!made || state.selected === made.id) return;
    fresh = null;
    const row = state.notes.find(n => n.id === made.id);
    if (!api.discardNote || !row || row.title || row.body !== made.body || row.updatedAt !== made.updatedAt ||
        row.notebookId !== made.notebookId || notebookIds(row).length > 1 || row.trashed || row.shareId || row.readOnly || row.privacyLocked ||
        (row.tags || []).length !== (made.tag ? 1 : 0) || (made.tag && row.tags[0] !== made.tag) ||
        paneNote?.id === made.id || pinned.has(made.id) || starred.has(made.id) || drafts.pending(made.id)) return;
    // Retire the row before the first await. Neither Back nor a snapshot taken
    // while the write queue drains may reopen an editor for a disappearing ID.
    discarding.add(made.id);
    state.notes = state.notes.filter(n => n.id !== made.id);
    state.linkSources = state.linkSources.filter(n => n.id !== made.id);
    let removed = false;
    try {
      removed = await api.discardNote(made.id, made);
    } catch (error) {
      console.warn('[Lots of Notes]', error?.message || 'Empty note kept');
    } finally {
      discarding.delete(made.id);
      ++saveRevision;
    }
    if (removed) state.noteIds.delete(made.id);
    else refresh().catch(report); // An edit or changed permission kept the note.
  }
  async function newNote() {
    // Stay in views that will list the new note. Others open All Notes.
    const view = ['book','tasks','tag'].includes(state.view) ? state.view : 'all', tag = state.tag;
    let target = state.view === 'book' ? book(state.book) : null;
    if (target?.readOnly) {
      notify('Choose a writable notebook to add a note.');
      return;
    }
    const space = state.spaceId;
    const id = target?.id || await defaultNotebook();
    if (space !== state.spaceId) return;
    const body = view === 'tasks' ? emptyChecklist : '';
    const created = await api.createNote(id, '', body, 2, target?.shareId || '');
    if (view === 'tag') await api.changeTag(created,{title:tag},true);
    if (space !== state.spaceId) return;
    resetPicked();
    state.view = view;
    if (view === 'book') state.book = id;
    state.query = '';
    $('[data-action="search"]').value = '';
    await refresh(created);
    if (state.selected !== created) return;
    fresh = {id:created, body, notebookId:rawNote().notebookId, updatedAt:rawNote().updatedAt, tag:view === 'tag' ? tag : ''};
    editor.focusTitle();
  }
  function bookDialog(rename,parentId = '') {
    const current = book(state.book);
    modal(
        rename ? 'Rename notebook' : parentId ? 'New subnotebook' : 'New notebook',
        '<label for="ln-name">Name</label><input id="ln-name" name="title" required maxlength="255" autocomplete="off" placeholder="Notebook name" value="' +
            escape(rename ? current?.title : '') + '">' +
            (rename ? '' :
                      '<label for="ln-parent">Location</label><select id="ln-parent" name="parent">' +
                     notebookOptions(parentId, true) + '</select>'),
        rename ? 'Save' : 'Create', async data => {
          const name = String(data.get('title')).trim();
          if (!name)
            throw new Error('Enter a notebook name.');
          if (rename)
            await api.renameNotebook(current.id, name);
          else {
            state.book = await api.createNotebook(name, String(data.get('parent') || ''));
            if (!data.get('parent') && state.spaceId !== 'personal') await api.organization.assignNotebook(state.book, state.spaceId);
            state.view = 'book';
            resetTreeFilter();
            const parent = String(data.get('parent') || '');
            if (parent) revealNotebook(parent);
            state.closed.delete('notebooks');
            if (parent) state.closed.delete(parent);
            saveBranches();
            pendingBook = state.book;
          }
          state.query = '';
          $('[data-action="search"]').value = '';
          await refresh();
        });
  }
  async function openAccountSheet(open) {
    closeMenu();
    await open();
    await refresh();
    editor?.refreshAttachments();
  }
  function focusMode() {
    if (!state.focus && !shownNote()) return;
    state.focus = !state.focus;
    root.classList.toggle('focus-mode', state.focus);
    updateSidebar();
    updatePaneLimits();
    renderEditor();
  }
  function menuForBook(anchor, point) {
    const target = book(state.book);
    if (!target || target.privacyLocked) return;
    const local = window.LotsPrivacy.isProtected(target.id);
    const writable = !target.readOnly;
    return openMenu(anchor,[
      writable && ['new-note', 'new-note', 'New note'],
      writable && ['new-subbook', 'new-book', 'New subnotebook…'],
      canShiftNotebook(target.id,-1) && ['tree-up','move','Move up'],
      canShiftNotebook(target.id,1) && ['tree-down','move','Move down'],
      ['copy-book-link','link','Copy App Link'],
      ['organize-book','move','Organize',[
        writable && ['rename-book','text','Rename notebook…'],
        ['book-color','book','Notebook cover…'],
        privateNotebook(target) && ['move-book','move','Move notebook…'],
        ['book-space','books','Notebook space…'],
        privateNotebook(target) && ['capture-book','new-note','Set as capture default']
      ]],
      ['share', 'shared', 'Share notebook…'],
      ['export-notebook','export','Export',[
        ['export-book-md','text','Markdown only…'],
        ['export-portable','books','Markdown with files and folders…']
      ]],
      ['manage-book','lock','Access and storage',[
        ['offline-book','pin',(prefs.offlineBooks||[]).includes(target.id)?'Remove offline pin':'Keep notebook offline'],
        ['storage','settings','Attachment storage…'],
        ['book-lock','lock',local ? 'Lock notebook now' : 'Protect notebook…'],
        local && ['book-unprotect','lock','Remove notebook lock…']
      ]],
      writable && ['trash-book','trash','Move notebook to Trash…']
    ],point);
  }
  function menuForNote(anchor, point) {
    const n = shownNote();
    if (!n) return;
    if (paneNote?.id===n.id) return openMenu(anchor,[['return-window','window','Return to main window']],point);
    if (n.privacyLocked) return openMenu(anchor, [['unlock-note','lock','Unlock note…']], point);
    if (n.protected) return openMenu(anchor,[['sync','sync','Sync now'],['sync-settings','settings','Sync settings…']],point);
    if (n.trashed) return openMenu(anchor,[
      !state.trashedNotebooks.some(b=>b.id===n.notebookId) && ['restore','restore','Restore note'],
      ['info','info','Note information']
    ],point);
    const locked = window.LotsPrivacy.isNoteProtected(n.id);
    const writable = !n.readOnly;
    const context = !!anchor?.dataset.noteId;
    const pin = ['pin',pinned.has(n.id)?'pinned':'pin',pinned.has(n.id)?'Unpin note':'Pin to top'];
    const star = ['star',starred.has(n.id)?'starred':'star',starred.has(n.id)?'Remove from Quick Access':'Add to Quick Access'];
    return openMenu(anchor,[
      n.conflict && ['keep-both','copy','Compare conflict copies…'],
      ['copy-note-link','link','Copy App Link'],
      ['organize-note','move','Organize',[
        context && pin, context && star,
        writable && ['move','move','Move to notebook…'],
        writable && ['memberships','books','Add to notebooks…'],
        writable && ['edit-tags','tags','Edit tags…'],
        ['note-lock','lock',locked ? 'Lock note now' : 'Protect note…'],
        locked && ['note-unprotect','lock','Remove note lock…'],
        ['save-template','copy','Save as template…'],
        ['from-template','new-note','New from template…'],
        writable && !n.shareId && ['combine-notes','copy','Merge notes…'],
        writable && n.markupLanguage===1 && ['markdown-source','text','Edit Markdown source…'],
        ['editor-settings','settings','Line length…']
      ]],
      ['history','clock','Version history…'],
      paneIPC && writable && !n.shareId && !locked && !window.LotsPrivacy.status().appEnabled && ['new-window','window','Open in New Window'],
      ['info','info','Note information'],
      ['export-note','export','Export and print',[
        ['export-md','text','Markdown only…'],
        ['export-portable-note','books','Markdown with files and folders…'],
        ['export-html','notes','HTML…'],
        ['export-txt','text','Plain text…'],
        ['export-pdf','notes','PDF…'],
        ['print','print','Print or save PDF…'],
        writable && ['publish','globe','Publish to web…']
      ]],
      (writable || n.canManageConflict) && ['trash-note','trash',n.conflict ? 'Move conflict copy to Trash' : 'Move to Trash']
    ],point);
  }
  function accessibleDrafts() {
    return drafts.all().filter(d => {
      const current = state.notes.find(n=>n.id===d.id);
      // A note may have moved into a locked notebook or a different space
      // since the draft was recorded. Only use its old location for orphans.
      if (current) return !current.privacyLocked && !current.protected &&
        window.LotsPrivacy.canAccessNote(d.id,current.notebookId);
      if (state.noteIds?.has(d.id)) return false;
      const folder = book(d.origin?.book);
      return folder && !folder.shared && !folder.shareId && !d.origin.shared && !folder.privacyLocked &&
        window.LotsPrivacy.canAccessNote(d.id,folder.id);
    });
  }
  async function recover() {
    const pending = accessibleDrafts();
    if (!pending.length) {
      notify('No drafts are available in this space.');
      return;
    }
    const close = modal(
        'Recover a draft',
        '<label for="ln-draft">Draft</label><select id="ln-draft" name="draft">' +
            pending.map(d => '<option value="' + escape(d.id) + '">' + escape(noteName(d)) + '</option>')
                .join('') +
            '</select><p role="status" data-draft-message></p>' +
            '<label for="ln-to">Save a separate copy in</label><select id="ln-to" name="to"></select>' +
            '<div class="ln-comparison" data-draft-review></div>',
        'Save copy', async data => {
          if (retrying) throw Error('Wait for the current save to finish.');
          const id = String(data.get('draft')), d = drafts.all().find(d => d.id === id);
          if (!d)
            throw new Error('This draft has already been saved.');
          if (!accessibleDrafts().some(row=>row.id===id)) throw Error('Unlock the original notebook first.');
          const share = recoveryScope(d), choice = String(data.get('to') || '');
          if (share === null || (choice ? !canReceive(book(choice),share) : share !== ''))
            throw Error('Recover to a notebook with the same sharing permissions.');
          const target = choice || await defaultNotebook();
          if (!chooser.isConnected || !accessibleDrafts().some(row=>row.id===id) || recoveryScope(d)!==share) return;
          const copy =
              await api.createNote(target, pretty(d.title) + ' (recovered)', d.body, d.markupLanguage ?? 1,share);
          drafts.discard(id,d);
          if (!chooser.isConnected) return;
          selectView('all');
          await refresh(copy, true);
        });
    const chooser = $('#ln-draft');
    const submit = chooser.form.querySelector('[type="submit"]');
    const destination = $('#ln-to');
    const retry = document.createElement('button');
    retry.className = 'ln-button'; retry.type = 'button'; retry.dataset.retryDraft = ''; retry.textContent = 'Retry save';
    submit.before(retry);
    let retrying = false;
    function recoveryScope(d) {
      const current = state.notes.find(n=>n.id===d.id);
      const scope = current ? current.shareId || '' : '';
      if (d.origin && (!!d.origin.shared !== !!scope ||
          (d.origin.shared && (d.origin.shareId ?? pathIndex.get(d.origin.book)?.shareId) !== scope))) return null;
      return scope;
    }
    const canReceive = (b,share) => b && !b.readOnly && !b.privacyLocked && organization.scope(b.id)===share;
    retry.onclick = async () => {
      const id = chooser.value;
      if (retrying || submit.disabled || !drafts.canRetry(id) || !accessibleDrafts().some(d=>d.id===id)) return;
      retrying = retry.disabled = submit.disabled = chooser.disabled = destination.disabled = true;
      try {
        await drafts.retry(id);
        if (chooser.isConnected) close();
        await refresh();
      } catch (error) {
        if (!chooser.isConnected) return;
        retrying = retry.disabled = submit.disabled = chooser.disabled = destination.disabled = false;
        chooser.onchange();
        report(error);
      }
    };
    chooser.onchange = () => {
      const draft = accessibleDrafts().find(r=>r.id===chooser.value);
      const current = state.notes.find(r=>r.id===chooser.value && !r.protected && !r.privacyLocked);
      const share = draft ? recoveryScope(draft) : null;
      const target = destination;
      target.replaceChildren();
      if (share !== null) for (const folder of state.notebooks.filter(b=>canReceive(b,share))) {
        const selected = folder.id === (current?.notebookId || draft.origin?.book);
        target.add(new Option(notebookPath(folder.id),folder.id,selected,selected));
      }
      if (!target.options.length && share==='') target.add(new Option('Private Inbox',''));
      submit.disabled = !target.options.length;
      retry.hidden = submit.disabled || !draft || !current || current.readOnly || current.trashed || !drafts.canRetry(chooser.value);
      $('[data-draft-message]').textContent = submit.disabled ? 'No writable notebook has the original sharing permissions.' :
        drafts.failure(chooser.value);
      const side = (title,row) => {
        if (!row) return '<section><strong>'+title+'</strong><p>Unavailable or locked</p></section>';
        const lines = window.LotsInspector.paragraphsOf(window.LotsEditor.previewFragment(
          row.markupLanguage===1 ? api.renderMarkdown(row.body) : row.body));
        const count = fileIds(row).filter(id=>!state.noteIds.has(id)).length;
        return '<section><strong>'+title+'</strong><small> · '+count+' attachments</small>'+
          lines.map(line=>'<p>'+escape(line)+'</p>').join('')+'</section>';
      };
      $('[data-draft-review]').innerHTML=side('Draft',draft)+side('Current note',current);
    };
    chooser.onchange();
  }
  function upNotePlacements(notes) {
    // Keep the compact comparison on both sides about the same source files.
    // The complete paths stay available under Review individual notes.
    const sample = notes.filter(n=>n.pending && !n.skipped).sort((a,b)=>
      Number(b.repair)-Number(a.repair) || b.destinations[0].length-a.destinations[0].length).slice(0,3);
    if (!sample.length) return '';
    function tree(after) {
      const root = new Map();
      for (const row of sample) {
        const before = row.currentPath ? row.currentPath.split(' / ') : row.exportPath;
        for (const path of after ? row.destinations.slice(0,3) : [before]) {
          let branch = root;
          for(const title of [after ? 'Imported from UpNote' : row.currentPath ? null : 'UpNote export',...path]) {
            if (!title) continue;
            if (!branch.has(title)) branch.set(title,new Map());
            branch=branch.get(title);
          }
          branch.set(Symbol(row.path),row.path.split('/').at(-1));
        }
      }
      const display = (branch,depth=0)=>[...branch].map(([title,next])=>{
        const folder=next instanceof Map;
        return '<div style="--depth:'+Math.min(depth,5)+'">'+icon(folder?'book':'notes')+
          '<span>'+escape(folder?title:next)+'</span></div>'+(folder?display(next,depth+1):'');
      }).join('');
      return display(root);
    }
    return '<div class="ln-placement"><section><strong>Before</strong>'+tree(false)+'</section>'+
      '<section><strong>After import</strong>'+tree(true)+'</section></div>'+
      '<p>Sample paths. See all destinations under Review individual notes.</p>';
  }
  function showUpNotePreview(plan) {
    const importer=window.LotsUpNote, summary=plan.recovery;
    const rows=(title,entries)=>entries.length ? '<details><summary>'+escape(title)+'</summary><ul>'+
      entries.map(value=>'<li>'+escape(value)+'</li>').join('')+'</ul></details>' : '';
    const prompt=summary ?
      '<p><strong>'+summary.restored+' verified notebook matches</strong> · '+summary.retained+
      ' with exported paths · '+summary.unfiled+' unfiled</p>'+
      rows(summary.excluded.length+' locked or unmatched entries excluded',summary.excluded) :
      (plan.unfiled ? '<section class="ln-upnote-recover"><p><strong>'+plan.unfiled+
        (plan.unfiled===1?' note has':' notes have')+' no notebook path.</strong></p><p>Match this export against UpNote on this Mac. Recovery skips locked and unmatched entries.</p>'+
        '<button class="ln-button" type="button" data-recover>Recover notebook structure</button>'+
        '<p role="status"></p></section>' : '')+
      '<p>UpNote locks do not transfer. Check the selected files before importing.</p>';
    const changes=plan.review.filter(n=>n.repair).map(n=>n.path+' · '+n.currentPath+' → '+n.proposed.join(' + '));
    const undone=plan.review.filter(n=>n.undo).map(n=>n.path+' · '+n.currentPath);
    const unresolved=plan.review.flatMap(n=>n.unresolved.map(ref=>n.path+' · '+ref));
    const unfiled=plan.review.filter(n=>n.unfiled).map(n=>n.path+' · '+n.proposed.join(' + '));
    const missing=plan.review.flatMap(n=>n.missing.map(ref=>n.path+' · '+ref));
    const skipped=[
      ...plan.skippedSources.map(path=>path+' · Unsupported source'),
      ...plan.review.filter(n=>n.skipped).map(n=>n.path+' · '+n.disposition),
      ...(summary?.excluded || []).map(path=>path+' · Locked or unmatched')
    ];
    const filters=[['Unfiled',unfiled],['Missing files',missing],['Skipped',skipped]];
    const filterButtons=filters.map(([title,list],i)=>'<button type="button" data-warning="'+i+
      '" aria-pressed="false" aria-controls="ln-import-issues" '+(list.length?'':'disabled')+'>'+
      title+' <strong>'+list.length+'</strong></button>').join('');
    const estimate=plan.newNotes+' new · '+plan.resumableNotes+' resumable · '+changes.length+' repairs · '+skipped.length+' skipped';
    const pending=!!(plan.newNotes || plan.resumableNotes || plan.emptyNotebooks || changes.length);
    const label=plan.newNotes || plan.resumableNotes ? (changes.length?'Import and repair':'Import notes') :
      changes.length ? 'Repair placement' : pending ? 'Import notebooks' : 'Done';
    const stop=()=>importer.cancelExport(plan.token);
    const close=modal('Import from UpNote',
      '<div class="ln-import-filters">'+filterButtons+'</div>'+
      '<div class="ln-import-scroll"><div id="ln-import-issues" tabindex="-1" hidden></div>'+
      '<p>'+plan.notebooks+' notebooks · '+plan.attachments+' attachments · '+plan.correctNotes+
      ' already filed · '+plan.manualNotes+' manual placements preserved</p>'+
      prompt+upNotePlacements(plan.review)+rows('Review placement changes',changes)+
      (changes.length ? '<p>Placement repair keeps existing text, tags and attachments. Reopen recovery with this export to undo unchanged placements.</p>' : '')+
      (plan.linkRepairs ? '<label><input style="width:auto" type="checkbox" name="relink"> Restore verified links in '+
        plan.linkRepairs+' unchanged notes</label><p>Only notes identical to the original conversion qualify. Placement undo keeps restored links.</p>' : '')+
      (plan.resumableNotes ? '<p>'+plan.resumableNotes+' unfinished imports can resume.</p>' : '')+
      (plan.changedNotes || plan.blockedNotes ? '<p>'+plan.changedNotes+' changed sources · '+plan.blockedNotes+' unavailable entries. These will be skipped.</p>' : '')+
      (plan.multipleMemberships ? '<p>'+plan.multipleMemberships+' notes appear in multiple notebooks.</p>' : '')+
      rows(plan.unresolvedLinks+' unresolved links',unresolved)+
      rows('Review notebook paths',plan.paths)+
      '<details><summary>Review individual notes</summary><ul>'+plan.review.map((n,i)=>
        '<li><details data-compare="'+i+'"><summary>'+escape(n.path)+' · '+escape(n.disposition)+
        (n.linksAvailable?' · links available':'')+'</summary>'+
        (n.currentPath ? '<p>Current notebook · '+escape(n.currentPath)+'</p>' : '')+
        '<p>Path in export · '+escape(n.proposed.join(' + '))+'</p><p>'+
        n.attachments+' files · '+n.tasks+' input boxes · '+n.tables+' tables · '+n.links+' heading links</p><div></div></details></li>').join('')+'</ul></details>'+
      rows('Import warnings',plan.warnings)+
      (undone.length ? '<details><summary>Undo previous repairs</summary><p>Return these notes to the original flat notebook. Keep all edits and restored links. No other changes will be applied.</p><ul>'+
        undone.map(s=>'<li>'+escape(s)+'</li>').join('')+'</ul><label><input type="checkbox" name="undo" style="width:auto"> Undo '+undone.length+' placements only</label></details>' : '')+
      '</div><p data-progress role="status">'+estimate+'</p>',label,
      pending || plan.linkRepairs || undone.length ? async values=>{
        const undo=values.has('undo'), relink=values.has('relink') && !undo;
        if (!pending && !undo && !relink) return;
        const status=dialog.querySelector('[data-progress]');
        dialog.querySelectorAll('details').forEach(entry=>entry.open=false);
        dialog.querySelectorAll('[data-recover],[data-warning],input').forEach(control=>control.disabled=true);
        status.textContent='Preparing…';
        status.scrollIntoView({block:'nearest'});
        let result;
        try {
          result=await importer.importExport(plan.token,step=>{
            status.textContent='Processed '+step.done+' of '+step.total+' notes';
          },{undoRepairs:undo,repairLinks:relink,hasDraft:id=>drafts.pending(id)});
        } catch (error) {
          close();
          await refresh();
          throw new Error(error.message+' Select the same export again to resume unfinished work.');
        }
        if (!dialog.isConnected) return;
        await refresh();
        if (!dialog.isConnected) return;
        close();
        const first=result.firstNote;
        const body='<p>'+result.created+' created · '+result.resumed+' resumed · '+result.repaired+
          ' placements repaired · '+result.relinked+' notes relinked · '+result.reverted+' placements undone</p>'+
          '<p>'+result.notebooks+' notebooks created · '+result.attachments+' files added · '+result.skipped+' notes skipped</p>'+
          (result.stopped?'<p>Reselect the same export and recovery options to continue.</p>':'')+
          rows('Review warnings',result.warnings);
        modal(result.stopped?'Import stopped':'Import complete',body,first?'Open first note':'Done',first ? async()=>{
          const note=await api.snapshot().then(s=>s.notes.find(n=>n.id===first));
          if (!note || !window.LotsPrivacy.canAccessNote(first,note.notebookId)) throw new Error('This note is unavailable.');
          state.spaceId=prefs.spaceId=organization.spaceId(note.notebookId);
          state.view='book'; state.book=note.notebookId; state.query=''; $('[data-action="search"]').value='';
          stored();
          await refresh(first,true);
        } : undefined);
      } : undefined, {onClose:stop,onStop:stop});
    const dialog=root.querySelector('.ln-dialog');
    dialog.classList.add('ln-upnote-preview');
    const details=dialog.querySelector('#ln-import-issues');
    for (const button of dialog.querySelectorAll('[data-warning]')) {
      button.onclick=()=>{
        const on=button.getAttribute('aria-pressed')!=='true';
        for (const item of dialog.querySelectorAll('[data-warning]')) item.setAttribute('aria-pressed',String(on && item===button));
        const [title,entries]=filters[Number(button.dataset.warning)];
        details.hidden=!on;
        details.innerHTML=on ? '<strong>'+title+' · '+entries.length+'</strong><ul>'+
          entries.map(value=>'<li>'+escape(value)+'</li>').join('')+'</ul>' : '';
        details.parentElement.scrollTop=0;
        if (on) details.focus({preventScroll:true});
      };
    }
    const undo=dialog.querySelector('[name=undo]'), relink=dialog.querySelector('[name=relink]');
    dialog.onchange=()=>{
      if (relink) relink.disabled=!!undo?.checked;
      dialog.querySelector('[data-progress]').textContent=undo?.checked ?
        'Undo '+undone.length+' placement repairs only · Keep text and restored links' :
        estimate+(relink?.checked?' · '+plan.linkRepairs+' link repairs':'');
      dialog.querySelector('[type=submit]').textContent=undo?.checked?'Undo placement' :
        relink?.checked ? (pending?'Apply selected changes':'Restore links') : label;
    };

    const recover = dialog.querySelector('[data-recover]');
    if (recover) {
      recover.focus({preventScroll:true});
      recover.onclick = async () => {
        const submit = dialog.querySelector('[type=submit]'), status = dialog.querySelector('[role=status]');
        recover.disabled = submit.disabled = true;
        status.textContent = 'Checking local notebook paths…';
        try {
          const next = await window.LotsUpNote.recoverNotebooks(plan.token);
          if (!dialog.isConnected) {
            if (next) window.LotsUpNote.cancelExport(next.token);
            return;
          }
          if (!next) throw new Error('Preview expired. Choose the export again.');
          close();
          showUpNotePreview(next);
        } catch (error) {
          status.textContent = error.message;
          recover.disabled = submit.disabled = false;
        }
      };
    }
    dialog.querySelector('.ln-import-scroll').scrollTop=0;
    dialog.addEventListener('toggle',async event=>{
      const entry=event.target;
      if (!entry.matches('details[data-compare]')) return;
      const container=entry.querySelector('div');
      container.replaceChildren();
      if (!entry.open) return;
      try {
        const info=await window.LotsUpNote.compareExport(plan.token,Number(entry.dataset.compare));
        if (!entry.open || !dialog.isConnected) return;
        dialog.style.width='min(920px,94vw)';
        container.innerHTML='<p>'+escape(info.memberships.join(' · '))+'</p><div class="ln-comparison"><section>Original file<pre>'+escape(info.original)+'</pre></section><section>Converted HTML<pre>'+escape(info.converted)+'</pre></section></div><pre>'+escape(info.hashes.join('\n'))+'</pre>';
      } catch(error) {container.textContent=error.message;}
    },true);
  }
  async function flushDrafts(folderId) {
    // Include both main and detached writers, even after switching spaces.
    const pending = new Set(drafts.all().map(d => d.id));
    if (!pending.size) return;
    const books = folderId && notebookTree(folderId);
    const jobs = [];
    for (const n of state.linkSources || []) {
      if (!pending.has(n.id) || n.trashed || n.readOnly || !window.LotsPrivacy.canAccessNote(n.id,n.notebookId) ||
          (folderId && !notebookIds(n).some(id => books.has(id)))) continue;
      jobs.push(drafts.flush(n.id));
    }
    await Promise.all(jobs);
  }
  window.lotsFlushDrafts = () => flushDrafts();
  function searchSpaces() {
    const initial = state.query;
    modal('Search all accessible spaces',
      '<label for="ln-space-query">Search title, content, notebook or tag</label><input type="search" id="ln-space-query" value="'+escape(initial)+'">' +
      '<label for="ln-space-matches" id="ln-match-count" aria-live="polite">Matches</label>' +
      '<select class="ln-space-matches" name="target" id="ln-space-matches" required size="8"></select>',
      'Open note', data => openAppLink('note',String(data.get('target'))));
    const input = $('#ln-space-query'), matches = $('#ln-space-matches');
    function search() {
      const query = searches.parse(input.value);
      const options = [];
      for (const raw of state.linkSources || []) {
        if (raw.protected || raw.privacyLocked || raw.trashed || !window.LotsPrivacy.canAccessNote(raw.id,raw.notebookId)) continue;
        const n = drafts.overlay(raw);
        const path = notebookPath(n.notebookId,true);
        if (!matchesQuery(n,query,path)) continue;
        options.push('<option value="'+escape(n.id)+'">'+escape(noteName(n))+' — '+escape(path)+'</option>');
      }
      matches.innerHTML = options.join('');
      if (options.length) matches.selectedIndex = 0;
      $('#ln-match-count').textContent = options.length + (options.length === 1 ? ' note' : ' notes');
      matches.form.querySelector('[type=submit]').disabled = !options.length;
    }
    input.oninput = search;
    input.onkeydown = e => { if (e.key === 'ArrowDown') { e.preventDefault(); matches.focus(); } };
    matches.ondblclick = () => matches.form.requestSubmit();
    search();
    input.select();
  }
  function notebookTree(id) {
    const ids = new Set([id]);
    const children = new Map();
    for (const b of organization.notebooks) {
      if (!children.has(b.parentId)) children.set(b.parentId, []);
      children.get(b.parentId).push(b.id);
    }
    for (const key of ids) for (const child of children.get(key) || []) ids.add(child);
    return ids;
  }
  function treeSummary(tree) {
    const count = state.linkSources.filter(n=>tree.has(n.notebookId) && !n.trashed).length;
    return '<p>'+escape(state.spaceTitle)+' · '+tree.size+' notebooks · '+count+' visible notes in the tree.</p>';
  }
  function privateNotebook(folder) {
    if (!folder || folder.readOnly || folder.privacyLocked || organization.scope(folder.id) !== '') return false;
    const visited = new Set();
    for (let id=folder.id;id;id=pathIndex.get(id).parentId) {
      if (!pathIndex.has(id) || visited.has(id) || window.LotsPrivacy.isProtected(id)) return false;
      visited.add(id);
    }
    return true;
  }
  function fileIds(row) {
    return api.referenceIds({id:row.id,body:row.body,markup_language:row.markupLanguage});
  }
  function hasAttachment(row) {
    if (!row.body?.includes(':/')) return false;
    return fileIds(row).some(id => !state.noteIds.has(id));
  }
  // The native challenge authorizes the current sheet only. It never opens
  // a protected item or makes a protected title available to search.
  async function reviewLockNames() {
    const privacy = window.LotsPrivacy;
    const approved = await privacy.reviewLocks();
    let blurred = false;
    const invalidate = () => { blurred = true; };
    window.addEventListener('blur',invalidate,{once:true});
    try {
      const snapshot = await api.snapshot();
      if (blurred || !document.hasFocus() || privacy.status().revision!==approved.revision || privacy.status().appLocked)
        throw Error('Return to Lots of Notes and authenticate again.');
      const folders = new Map([...snapshot.notebooks,...snapshot.trashedNotebooks].map(b=>[b.id,b]));
      const notes = new Map(snapshot.notes.map(n=>[n.id,n]));
      const rows = [];
      for (const kind of ['folders','notes']) {
        const notebook = kind==='folders';
        for (const id of approved[kind]) {
          const row = (notebook?folders:notes).get(id);
          const label = notebook?'Notebook':'Note';
          const title = row?.protected ? 'Locked in Joplin' : row ? pretty(row.title) : 'Unavailable';
          const path = [], seen = new Set();
          for (let key=notebook?row?.parentId:row?.notebookId;key && !seen.has(key);key=folders.get(key)?.parentId) {
            seen.add(key);
            const folder=folders.get(key);
            if (!folder) break;
            path.unshift(pretty(folder.title));
          }
          rows.push({notebook,id,label:label+' · '+[...path,title].join(' / ')+(row?.trashed?' · In Trash':'')});
        }
      }
      const counts=new Map();
      for(const item of rows) counts.set(item.label,(counts.get(item.label)||0)+1);
      for(const item of rows) if(counts.get(item.label)>1) item.label+=' · '+item.id.slice(-6);
      return rows;
    } finally { window.removeEventListener('blur',invalidate); }
  }
  function lockSettings(items = []) {
    const policy = window.LotsPrivacy.status();
    const count = policy.notes.length + policy.folders.length;
    const choices = (items.length ?
      '<option value="unlock">Unlock a protected item</option><option value="unprotect">Remove protection from an item</option>' :
      count ? '<option value="review">Authenticate to review protected items</option>' : '') +
      (policy.appEnabled ? '<option value="app-lock">Lock app now</option><option value="disable-app-lock">Remove app lock</option>' :
        '<option value="app-lock">Set up app lock</option>');
    const select = items.length ? '<div data-items><label for="ln-locked-item">Protected item on this Mac</label><select id="ln-locked-item" name="item">' +
      items.map(({label},i)=>'<option value="'+i+'">'+escape(label)+'</option>').join('')+'</select><p data-current></p></div>' : '';
    let close;
    const hide = () => close();
    close = modal('Mac access locks',
      '<p>Use your Mac login or Touch ID. Local locks are separate from Joplin encryption and sharing permissions.</p>'+
      (count ? '<p>'+count+' protected '+(count===1?'item':'items')+' on this Mac. '+(items.length?
        'Unlocking lasts until the app leaves the foreground. Removing protection persists on this Mac.':
        'Authenticate to see names and paths without opening the items.')+'</p>' : '')+
      '<label for="ln-lock-action">Action</label><select name="mode" id="ln-lock-action">'+choices+'</select>'+select,
      'Continue',async data=>{
        const mode = String(data.get('mode'));
        if (mode === 'app-lock' || mode === 'disable-app-lock') return act(mode);
        if (mode === 'review') return lockSettings(await reviewLockNames());
        const item = items[Number(data.get('item'))];
        if (!item || !['unlock','unprotect'].includes(mode)) throw Error('Select a protected item.');
        const method = mode==='unlock' ? (item.notebook?'unlockNotebook':'unlockNote') : item.notebook?'unprotect':'unprotectNote';
        await window.LotsPrivacy[method](item.id);
        await refresh();
      },{onClose:()=>window.removeEventListener('blur',hide)});
    if (items.length) {
      window.addEventListener('blur',hide,{once:true});
      const form=$('#ln-lock-action').form;
      form.onchange=()=>{
        form.querySelector('[data-items]').hidden=!['unprotect','unlock'].includes(form.elements.mode.value);
        form.querySelector('[data-current]').textContent=items[Number(form.elements.item.value)]?.label || '';
      };
      form.onchange();
    }
  }
  async function reviewNotebookTrash(id, previousError) {
    const revision=window.LotsPrivacy.status().revision;
    const issues=await api.notebookTrashIssues(id);
    const target=book(id);
    if (!target || target.privacyLocked || root.hidden || target.id!==state.book ||
        window.LotsPrivacy.status().revision!==revision || !window.LotsPrivacy.canAccessFolder(id)) return;
    if (previousError || issues.some(item=>item.kind!=='conflict'))
      return deletionHelp(target,issues,previousError);
    const conflicts = issues.filter(item=>item.kind==='conflict');
    const notice = conflicts.length ? '<p>'+conflicts.length+' local conflict '+(conflicts.length===1?'copy':'copies')+
      ' will move with this notebook. You can review them first.</p>'+conflicts.map(({id},i)=>
        '<button class="ln-button" type="button" data-review="'+i+'">Review conflict · '+
        escape(noteName(state.linkSources.find(row=>row.id===id)))+'</button>').join('') : '';
    const close=modal('Move notebook to Trash?',treeSummary(notebookTree(id))+'<p>Move <strong>'+escape(target.title)+
      '</strong>, its notes and subnotebooks to Trash? You can restore them together.</p>'+notice+
      (target.shared ? '<p>This change will also affect everyone sharing the notebook.</p>' : ''),
      'Move to Trash', async () => {
        try {
          await api.trashNotebook(id,async ids=>{
            if (paneNote && ids.includes(paneNote.id)) dismissPane();
            await Promise.all(ids.filter(key=>drafts.pending(key)).map(key=>drafts.flush(key)));
          });
        } catch (error) {
          await refresh();
          if (!root.hidden && book(id) && !book(id).privacyLocked) return reviewNotebookTrash(id,error);
          throw error;
        }
        await refresh();
      }, {destructive:true});
    for (const button of root.querySelectorAll('.ln-dialog [data-review]')) {
      button.onclick=()=>{
        if (button.form.querySelector('[type=submit]').disabled) return;
        close();
        compareConflict(state.linkSources.find(row=>row.id===conflicts[button.dataset.review].id));
      };
    }
    return close;
  }
  function deletionHelp(target,issues,error) {
    const tree=notebookTree(target.id);
    const rows=state.linkSources.filter(n=>tree.has(n.notebookId) && !n.trashed);
    const choices = rows.filter(n=>!n.readOnly && !n.protected && !n.conflict && !n.shareId &&
      !window.LotsPrivacy.isNoteProtected(n.id) && privateNotebook(pathIndex.get(n.notebookId)));
    const destinations = state.notebooks.filter(b=>!tree.has(b.id) && privateNotebook(b));
    const move = choices.length && destinations.length;
    const reasons = {
      local:['Locked on this Mac','Authenticate to unlock one item. A locked notebook hides its contents. Review again to see any additional restrictions.'],
      joplin:['Locked in Joplin','Unlock these notes in Joplin, then sync Joplin and this Mac.'],
      encrypted:['Waiting for decryption','Sync to download the encryption keys and unlock them in Sync settings.'],
      permission:['Read only','Ask the notebook owner for editing access. Sync after they update your permissions.'],
      conflict:['Conflict copies','These local copies can move with their notebook. Review them before continuing.']
    };
    const byId=new Map(rows.map(row=>[row.id,row]));
    const indexed=issues.map((item,index)=>({...item,index}));
    const expand=new Set(issues.map(item=>item.kind)).size===1;
    const groups = Object.entries(reasons).map(([kind,[heading,message]])=>{
      const group=indexed.filter(item=>item.kind===kind);
      if (!group.length) return '';
      const list=group.map((item,i)=>{
        const row=item.folder ? pathIndex.get(item.id) : byId.get(item.id);
        const label = kind==='local' || kind==='encrypted' || kind==='joplin' || !row || row.privacyLocked ?
          (item.folder?'Notebook ':'Note ')+(i+1) : item.folder ? pretty(row.title) : noteName(row);
        const button = kind==='local' || kind==='conflict' ? '<button type="button" class="ln-button" data-issue="'+item.index+'">'+
          (kind==='local'?'Authenticate and unlock':'Review conflict')+'</button>' : '';
        return '<li><span>'+escape(label)+'</span>'+button+'</li>';
      }).join('');
      return '<details class="ln-reason"'+(expand?' open':'')+'><summary>'+heading+' · '+group.length+'</summary><p>'+message+'</p><ul>'+list+'</ul>'+
        (kind==='encrypted'?'<button type="button" class="ln-button" data-remedy="sync-settings">Open sync recovery</button>':
        ['joplin','permission'].includes(kind)?'<button type="button" class="ln-button" data-remedy="sync">Sync now</button>':'')+'</details>';
    }).join('');
    const content = '<div class="ln-restrictions"><p>Review restrictions on <strong>'+escape(target.title)+'</strong>. The protected items will stay in place.</p>'+
      (error?'<p>'+escape(error.message)+'</p>':'')+groups+
      '<button type="button" class="ln-button" data-remedy="review">Check again</button><p role="alert"></p>';
    const close=modal('Notebook cannot move to Trash',content+(move?
      '<label for="ln-evacuate">Move an eligible note instead</label><select id="ln-evacuate" name="note">'+choices.map(n=>
        '<option value="'+escape(n.id)+'">'+escape(noteName(n))+' — '+escape(notebookPath(n.notebookId))+'</option>').join('')+
      '</select><label for="ln-destination">Private destination</label><select id="ln-destination" name="to" required>'+
        '<option value="">Choose a private notebook…</option>'+destinations.map(b=>
        '<option value="'+escape(b.id)+'">'+escape(notebookPath(b.id))+'</option>').join('')+'</select>':'')+'</div>',
      move?'Move selected note':'Done',move?async data=>{
        const original = choices.find(n=>n.id===data.get('note'));
        const dest = destinations.find(b=>b.id===data.get('to'));
        if (!original || !dest || drafts.pending(original.id)) throw Error('Finish saving the selected note and try again.');
        const fresh = window.LotsPrivacy.filterSnapshot(await api.snapshot());
        const row=fresh.notes.find(n=>n.id===original.id), folder=fresh.notebooks.find(b=>b.id===dest.id);
        const org=window.LotsOrganization.index(fresh);
        if (!row || !folder || row.privacyLocked || row.protected || row.readOnly || row.shareId || folder.shared ||
            folder.privacyLocked || folder.readOnly || org.scope(folder.id)!=='' || row.notebookId!==original.notebookId ||
            row.updatedAt!==original.updatedAt || !privateNotebook(folder) || window.LotsPrivacy.isNoteProtected(row.id))
          throw Error('The note or destination changed. Review it again.');
        await api.saveNote(row.id,{notebookId:folder.id,privateMove:true},row.updatedAt);
        await refresh(); findNote(row.id);
      }:undefined);
    const form=$('.ln-dialog');
    form.classList.add('ln-deletion-help');
    form.querySelector('summary, [data-remedy]')?.focus({preventScroll:true});
    for(const action of form.querySelectorAll('[data-issue], [data-remedy]')) {
      action.onclick=async()=>{
        if (form.querySelector('[type=submit]').disabled) return;
        const item=issues[Number(action.dataset.issue)], remedy=action.dataset.remedy;
        if (item?.kind==='conflict') {
          close();
          return compareConflict(state.linkSources.find(n=>n.id===item.id));
        }
        const toggle=value=>form.querySelectorAll('button').forEach(el=>el.disabled=value);
        toggle(true);
        try {
          if(item?.kind==='local') {
            const method=item.folder?'unlockNotebook':'unlockNote';
            await window.LotsPrivacy[method](item.id);
          } else if (remedy!=='review') {
            close();
            await act(remedy);
            if (root.querySelector('[aria-modal="true"]')) return;
          }
          await refresh();
          if(!root.hidden && !window.LotsPrivacy.status().appLocked) await reviewNotebookTrash(target.id);
        } catch (problem) {
          if (!form.isConnected) return report(problem);
          toggle(false);
          form.querySelector('[role=alert]').textContent=problem.message || 'Could not check the notebook.';
          action.focus();
        }
      };
    }
    return close;
  }
  function compareConflict(note) {
    if (!note?.conflict || note.protected || note.privacyLocked || note.trashed) return;
    const current = state.linkSources.find(n=>n.id===note.conflictOriginalId && !n.trashed && !n.protected && !n.privacyLocked &&
      window.LotsPrivacy.canAccessNote(n.id,n.notebookId));
    const other = current && drafts.overlay(current);
    const paragraphs = row => row ? window.LotsInspector.paragraphsOf(window.LotsEditor.previewFragment(
      row.markupLanguage === 1 ? api.renderMarkdown(row.body) : row.body)) : [];
    const left = paragraphs(note), right = paragraphs(other);
    const diff = window.LotsConflict.compare(other ? right : left, left);
    const files = row => new Set(row ? fileIds(row).filter(id=>!state.noteIds.has(id)) : []);
    const localFiles = files(note), currentFiles = files(other);
    const ids = new Set([...localFiles,...currentFiles]);
    const labelFor = change => change.kind==='Moved' ?
      'Moved from paragraph '+(change.current+1)+' to '+(change.local+1) :
      change.kind+' at paragraph '+((change.local ?? change.current)+1);
    const changeNumbers = new Map(diff.changes.map((change,i)=>[change,i]));
    function side(label,row,lines,edits) {
      if (!row) return '<section><strong>'+label+'</strong><p>The original is unavailable, in Trash or locked. Check its permissions and sync again.</p></section>';
      return '<section><strong>'+label+'</strong><h3>'+escape(noteName(row))+'</h3><small>'+
        escape(new Date(row.updatedAt).toLocaleString())+'</small>'+lines.map((line,index)=>{
          const change = edits[index];
          if (!change) return '<p>'+escape(line)+'</p>';
          return '<p class="ln-changed" data-change="'+changeNumbers.get(change)+'"><span class="ln-change-label">'+
            labelFor(change)+'</span>'+escape(line)+'</p>';
        }).join('')+'</section>';
    }
    const allow = canKeepCopy(note);
    const eligible = row => row && !row.conflict && !row.shareId && !row.privacyLocked && !row.protected &&
      !row.trashed && !row.readOnly && !window.LotsPrivacy.isNoteProtected(row.id) && privateNotebook(book(row.notebookId)) &&
      row.notebookId===note.notebookId && row.markupLanguage===note.markupLanguage && !drafts.pending(row.id);
    const merge = allow && eligible(current);
    const controls = diff.changes.length ?
      '<div class="ln-change-nav"><span role="status" data-compare-index></span>'+
        (diff.changes.length>1?'<button type="button" class="ln-button" data-next-change>Next change</button>':'')+'</div>' :
      (other ? '<p>No paragraph changes.</p>' : '');
    modal('Review conflict', (other && note.title!==other.title?'<strong>Title changed</strong>':'')+controls+
      '<div class="ln-comparison">'+side(current && drafts.pending(current.id)?'Current draft':'Current note',other,right,diff.current)+
      side('Local copy',note,left,diff.local)+(ids.size?'<div class="ln-review-files"><strong>Attachments</strong><ul></ul></div>':'')+'</div><p>'+
      (allow?'Keep both creates a separate note in '+escape(notebookPath(note.notebookId))+'. Both originals stay intact.':
        'This notebook is shared, protected or read only. The originals will stay intact.')+'</p>'+
      (merge?'<label><input type="checkbox" name="merge-copy"> Combine both versions in the new note, current version first</label>':''),
      allow?'Keep both':'Done',allow?async data=>{
        const fresh=window.LotsPrivacy.filterSnapshot(await api.snapshot());
        const row = fresh.notes.find(r=>r.id===note.id);
        if (!row?.conflict || !canKeepCopy(row) || row.updatedAt !== note.updatedAt || row.notebookId !== note.notebookId ||
          row.privacyLocked || row.protected || row.trashed || row.body!==note.body || row.title!==note.title)
          throw Error('This conflict changed. Review it again.');
        let text=row.body, title=pretty(row.title)+' (recovered)';
        if (data.has('merge-copy')) {
          const other=fresh.notes.find(r=>r.id===row.conflictOriginalId);
          if (!merge || !eligible(other) || other.id!==current.id || other.body!==current.body ||
              other.title!==current.title || other.updatedAt!==current.updatedAt || row.markupLanguage!==note.markupLanguage)
            throw Error('The other version changed. Review both versions again.');
          text=other.body+(row.markupLanguage===1?'\n\n---\n\n## Local version\n\n':'<hr><h2>Local version</h2>')+row.body;
          title=pretty(other.title)+' (merged)';
        }
        const id=await api.createNote(row.notebookId,title,text,row.markupLanguage,'');
        await refresh(); findNote(id);
      }:undefined);
    const dialog = $('.ln-dialog');
    const choice = dialog.querySelector('[name="merge-copy"]');
    if (choice) choice.onchange = () => { dialog.querySelector('[type="submit"]').textContent=choice.checked?'Create merged copy':'Keep both'; };
    const label = dialog.querySelector('[data-compare-index]');
    if (label) {
      let index = 0;
      const highlight = () => {
        label.textContent='Text change '+(index+1)+' of '+diff.changes.length+' · '+labelFor(diff.changes[index]);
        for (const item of dialog.querySelectorAll('.ln-active-change')) item.classList.remove('ln-active-change');
        for (const item of dialog.querySelectorAll('[data-change="'+index+'"]')) {
          item.classList.add('ln-active-change');
          const box=item.parentElement;
          box.scrollTop += item.getBoundingClientRect().top - box.getBoundingClientRect().top - 12;
        }
      };
      const next = dialog.querySelector('[data-next-change]');
      if (next) next.onclick = () => { index = (index + 1) % diff.changes.length; highlight(); };
      highlight();
    }
    for (const id of ids) {
      const item = document.createElement('li');
      const label = !other ? 'Local copy' : !currentFiles.has(id) ? 'Added' :
        !localFiles.has(id) ? 'Removed' : 'Both';
      item.textContent = label+' · Checking file…';
      dialog.querySelector('.ln-review-files ul').append(item);
      api.permittedResource(id,localFiles.has(id) ? note.id : other.id).catch(()=>null).then(resource=>{
        if (item.isConnected) item.textContent=label+' · '+(resource?.title || 'Attachment unavailable');
      });
    }
  }
  function canKeepCopy(n) {
    const folder = book(n.notebookId);
    return n.canManageConflict && !n.shareId && privateNotebook(folder) &&
      !window.LotsPrivacy.isNoteProtected(n.id);
  }
  function sourceHistory(form) {
    const source = form.querySelector('textarea'), initial = source.value;
    const controls = ['undo', 'redo'].map(action => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ln-button';
      button.dataset.sourceHistory = action;
      button.textContent = action === 'undo' ? 'Undo' : 'Redo';
      button.title = button.textContent + (action === 'undo' ? ' (⌘Z)' : ' (⇧⌘Z)');
      button.style.paddingInline = '7px';
      button.disabled = true;
      button.onpointerdown = event => event.preventDefault();
      button.onclick = () => {
        if (form.querySelector('[type=submit]').disabled) return;
        source.focus({preventScroll:true});
        document.execCommand(action);
      };
      return button;
    });
    const [undo, redo] = controls;
    redo.style.marginRight = 'auto';
    form.querySelector('footer').prepend(...controls);
    // Chromium shares native editing history across the window. Stop at the
    // source sheet's opening value so another Undo cannot change the note.
    let pendingRedo = 0;
    source.addEventListener('input', event => {
      if (event.inputType === 'historyUndo') pendingRedo++;
      else if (event.inputType === 'historyRedo') pendingRedo = Math.max(0, pendingRedo - 1);
      else pendingRedo = 0;
      undo.disabled = event.inputType === 'historyUndo' && source.value === initial;
      redo.disabled = !pendingRedo;
    });
    source.addEventListener('beforeinput', event => {
      if ((event.inputType === 'historyUndo' && undo.disabled) ||
          (event.inputType === 'historyRedo' && redo.disabled)) event.preventDefault();
    });
    source.addEventListener('keydown', event => {
      if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && !(event.ctrlKey && !event.shiftKey && key === 'y')) return;
      event.preventDefault();
      (event.shiftKey || key === 'y' ? redo : undo).click();
    });
  }
  async function act(action, anchor) {
    const n = shownNote();
    if (action.startsWith('filter-') && Object.hasOwn(searches.filters,action.slice(7))) {
      const input = $('[data-action="search"]');
      input.value = searches.toggle(input.value,action.slice(7));
      searchChanged();
      input.focus();
      return;
    }
    switch (action) {
      case 'spaces': {
        const id = await window.LotsOrganization.chooseSpace(organization, state.spaceId);
        if (id) {
          state.spaceId = prefs.spaceId = id; stored();
          navigation.length = 0; historyIndex = -1;
          state.view = 'all'; state.selected = ''; state.query = ''; $('[data-action="search"]').value = '';
        }
        await refresh(); return;
      }
      case 'copy-note-link':
      case 'copy-book-link': {
        const note = action === 'copy-note-link';
        const item = note ? n : book(state.book);
        if (!item || item.privacyLocked || item.protected || item.trashed ||
            !(note ? window.LotsPrivacy.canAccessNote(item.id,item.notebookId) : window.LotsPrivacy.canAccessFolder(item.id)) ||
            !/^[a-f0-9]{32}$/i.test(item.id)) throw Error('This item is unavailable or locked.');
        const kind = note ? 'note' : 'notebook';
        require('electron').clipboard.writeText('lotsofnotes://'+kind+'/'+item.id.toLowerCase());
        if (note && fresh?.id === item.id) fresh = null;
        notify(note ? 'Note link copied.' : 'Notebook link copied.');
        return;
      }
      case 'retry-clip': return window.LotsClipper.retry();
      case 'capture-book': {
        const target = book(state.book);
        if (!target || !privateNotebook(target)) return;
        prefs.captureBooks = {...prefs.captureBooks,[state.spaceId]:target.id};
        stored(); notify('New captures in '+state.spaceTitle+' will default to '+notebookPath(target.id)+'.');
        return;
      }
      case 'move-book': {
        const target = book(state.book);
        if (!target || !privateNotebook(target)) return;
        const tree = notebookTree(target.id);
        const choices = state.notebooks.filter(b => !tree.has(b.id) && privateNotebook(b));
        return modal('Move notebook',treeSummary(tree)+'<label for="ln-parent">Move '+escape(target.title)+' to</label>'+
          '<select name="parent" id="ln-parent"><option value="">Top level</option>'+
          choices.map(b=>'<option value="'+escape(b.id)+'" '+(target.parentId===b.id?'selected':'')+'>'+escape(notebookPath(b.id))+'</option>').join('')+
          '</select><p>Notebooks without a space assignment inherit the new parent’s space.</p>','Move',async data=>{
            const parent=String(data.get('parent') || '');
            if(parent && !choices.some(b=>b.id===parent)) throw Error('Select an available notebook.');
            await api.moveNotebook(target.id,parent,target.parentId||'');
            await refresh(); await openAppLink('notebook',target.id);
          });
      }
      case 'book-space':
        if (book(state.book)) {
          const target = book(state.book);
          const tree = notebookTree(target.id);
          const count = state.linkSources.filter(n=>tree.has(n.notebookId) && !n.trashed).length;
          const summary = state.spaceTitle+' · '+tree.size+' notebooks · '+count+' visible notes. Subnotebooks with a separate space assignment stay in their current space.';
          if (await window.LotsOrganization.chooseNotebookSpace(organization,target,summary)) {
            await refresh(); await openAppLink('notebook',target.id);
          }
        }
        return;
      case 'memberships':
        if (n && !n.privacyLocked && await window.LotsOrganization.editMemberships({...organization,
          notebooks: organization.notebooks.filter(b => !state.templateFolders.has(b.id))}, n,
          id => notebookPath(id,true))) await refresh(n.id);
        return;
      case 'offline-book': {
        const id=state.book;
        const selected=new Set(prefs.offlineBooks||[]);
        const pin=!selected.has(id);
        if(pin)selected.add(id);else selected.delete(id);
        prefs.offlineBooks=[...selected];stored();await refresh();
        if(!pin)return;
        let count=0,failed=0;
        for(const row of state.notes.filter(x=>!x.privacyLocked&&!x.trashed&&notebookIds(x).includes(id))) {
          for(const key of api.referenceIds({id:row.id,body:row.body,markup_language:row.markupLanguage})) {
            if(!window.LotsPrivacy.canAccessNote(row.id,row.notebookId))return;
            try{
              const info=await api.attachmentInfo(key,row.id);
              if(!info)continue;
              if(!info.local)await api.downloadAttachment(key,row.id);
              count++;
            }catch{failed++;}
          }
        }
        notify(count+' files available offline · '+failed+' unavailable');
        return;
      }
      case 'storage': {
        let bytes=0;const seen=new Set();
        for(const row of state.notes.filter(x=>!x.privacyLocked&&!x.trashed)) {
          for(const id of api.referenceIds({id:row.id,body:row.body,markup_language:row.markupLanguage})) {
            if(seen.has(id))continue;
            const info=await api.attachmentInfo(id,row.id);
            if(info?.local){bytes+=info.size;seen.add(id);}
          }
        }
        if(window.LotsPrivacy.status().appLocked)return;
        return modal('Attachment storage','<p>'+seen.size+' local files in this space · '+(bytes/1048576).toFixed(1)+' MiB</p><label>Keep downloads for this many days<input name="days" type="number" min="1" max="90" required value="'+Number(prefs.retention||7)+'"></label><p>Only expired downloads verified on the server are eligible for cleanup.</p>','Save and check files',async values=>{
          prefs.retention=Number(values.get('days'));stored();await refresh();await api.sweepAttachmentCache();
        });
      }
      case 'book-lock':
        if (state.book) await window.LotsPrivacy[window.LotsPrivacy.isProtected(state.book) ? 'lockNotebook' : 'protect'](state.book);
        return;
      case 'book-unprotect': return window.LotsPrivacy.unprotect(state.book);
      case 'note-lock':
        if (n) { await drafts.flush(n.id); await window.LotsPrivacy[window.LotsPrivacy.isNoteProtected(n.id) ? 'lockNote' : 'protectNote'](n.id); }
        return;
      case 'note-unprotect': if (n) await window.LotsPrivacy.unprotectNote(n.id); return;
      case 'unlock-note': if (n) { await window.LotsPrivacy.unlockNote(n.id); await refresh(n.id, true); } return;
      case 'app-lock': {
        if (!window.LotsPrivacy.status().appEnabled) await window.LotsPrivacy.enableApp();
        if (window.LotsPrivacy.status().appEnabled) await window.LotsPrivacy.lockApp();
        return;
      }
      case 'disable-app-lock': return window.LotsPrivacy.disableApp();
      case 'privacy-settings': return lockSettings();
      case 'templates': return selectView('templates');
      case 'export-portable':
      case 'export-portable-note': {
        const folder = book(state.book);
        const collection = action === 'export-portable';
        if (collection) {
          if (!folder || folder.privacyLocked) return;
          await flushDrafts(folder.id);
        } else {
          if (!n || n.privacyLocked || n.protected) return;
          await drafts.flush(n.id);
        }
        const location = await window.LotsExport.portable(collection ? {notebookId:folder.id} : {noteId:n.id});
        if (location && !root.hidden) notify('Saved Markdown with files and folders in '+location+'.');
        return;
      }
      case 'import-portable': {
        const plan = await window.LotsExport.choosePortable();
        if (!plan) return;
        return modal('Import Markdown with files and folders','<p>Import '+Number(plan.count)+' notes and '+Number(plan.files)+
          ' files as a new private notebook?</p><p>Only import a trusted package. New notes will sync with your account.</p>'+
          (plan.external?'<p>'+Number(plan.external)+' link destinations outside the package will be disconnected.</p>':''),'Import',async () => {
            const folderId = await plan.restore();
            state.spaceId = prefs.spaceId = 'personal';
            stored();
            await refresh();
            selectView('book',folderId);
            notify('Imported '+plan.count+' notes and '+plan.files+' files.');
          });
      }
      case 'export-md':
      case 'export-html':
      case 'export-txt':
      case 'export-pdf':
      case 'print':
        if (!n || n.privacyLocked || n.protected) return;
        await drafts.flush(n.id);
        return action === 'print' ? window.LotsExport.print(shownNote()) : window.LotsExport.open(shownNote(), action.slice('export-'.length));
      case 'format-toolbar': if (n && !n.privacyLocked) editor?.toggleToolbar(); return;
      case 'edit-tags':
        if (n && !n.trashed) {
          await window.LotsNoteTools.editTags(n.id, {onTag: name => selectView('tag', name)});
          await refresh();
        }
        return;
      case 'save-template':
        if (n && !n.privacyLocked && !n.trashed) return modal('Save as template',
          '<label for="ln-template-name">Template name</label><input name="name" id="ln-template-name" maxlength="255" required value="' +
          escape(noteName(n)) + '">', 'Save template', async values => {
            await drafts.flush(n.id);
            await window.LotsTemplates.saveFromNote(n.id, String(values.get('name')).trim());
            await refresh();
            notify('Saved to Templates.');
          });
        return;
      case 'from-template': {
        const created = await window.LotsTemplates.choose(state.view === 'book' ? state.book : n?.notebookId);
        if (created) { await refresh(); findNote(created); editor.focusBody(); }
        return;
      }
      case 'web-clipper':
        return window.LotsClipper.installBookmark();
      case 'publish':
        if (!n || n.readOnly || n.trashed || n.privacyLocked) return;
        await drafts.flush(n.id);
        await window.LotsPublish.open(n.id);
        return;
      case 'export-book-md': {
        const target = book(state.book);
        if (!target || target.privacyLocked) return;
        const rows = state.notes.filter(row => !row.privacyLocked && !row.trashed && notebookIds(row).includes(target.id));
        if (!rows.length) return notify('No unlocked notes in this notebook.');
        return modal('Export Markdown only',
          '<p>Save '+rows.length+' unlocked notes from '+escape(target.title)+' in a new folder. Each file uses the note title. Attachments remain linked.</p>',
          'Choose location…', async () => {
            for (const row of rows) await drafts.flush(row.id);
            const folder = await window.LotsExport.collection(rows,target.title);
            if (folder) notify('Exported '+rows.length+' notes to '+folder+'.');
          });
      }
      case 'import-md': {
        const selected = state.view === 'book' ? book(state.book) : null;
        const documents = await api.chooseMarkdownFiles();
        if (!documents.length) return;
        const choices = state.notebooks.filter(b => !b.readOnly && !b.privacyLocked && !state.templateFolders.has(b.id));
        const target = choices.find(b=>b.id===selected?.id);
        const options = choices.map(b=>'<option value="'+escape(b.id)+'"'+(target===b?' selected':'')+'>'+
          escape(notebookPath(b.id,true) || b.title)+(b.shared?' (shared)':'')+'</option>').join('');
        let destination='', share='', stop=false;
        modal('Import Markdown',
          '<p>Create one new note per file. To resume a stopped or interrupted batch, choose the same files and notebook again.</p>'+
          '<label for="ln-md-book">Destination notebook</label><select id="ln-md-book" name="book">'+
          '<option value="">Private Inbox</option>'+options+'</select><p role="status"></p>',
          'Import '+documents.length+(documents.length===1?' note':' notes'), async values => {
            stop=false;
            const status=dialog.querySelector('[role=status]'), select=dialog.querySelector('select');
            const chosen = choices.find(b=>b.id===values.get('book'));
            select.disabled=true;
            let completed=0, result;
            try {
              if (!destination) {
                destination=chosen?.id || await defaultNotebook();
                share=chosen?.shareId || '';
              }
              if (!dialog.isConnected) return;
              result=await window.LotsUpNote.importMarkdown(documents,destination,share,{
                stop:()=>stop || !dialog.isConnected,
                onProgress:count=>{
                  completed=count;
                  status.textContent=count+' of '+documents.length+' notes ready.';
                }
              });
            } catch (error) {
              if (!dialog.isConnected) return;
              status.textContent=completed+' of '+documents.length+' notes ready. Retry to import the remaining files.';
              dialog.querySelector('[type=submit]').textContent='Retry remaining files';
              if (!completed) { destination=''; select.disabled=false; }
              await refresh();
              throw error;
            }
            if (!dialog.isConnected) return;
            state.view='book'; state.book=destination; state.query='';
            $('[data-action="search"]').value='';
            await refresh(result.first,true);
            notify((result.stopped?'Stopped. ':'')+result.imported+' imported · '+result.skipped+' already processed.'+
              (result.stopped?' Choose the same files and notebook to resume.':''));
          },{onStop:()=>{stop=true;}});
        const dialog=root.querySelector('.ln-dialog');
        return;
      }

      case 'import-upnote': {
        const plan = await window.LotsUpNote.chooseExport();
        if (plan) showUpNotePreview(plan);
        return;
      }
      case 'history':
        if (n && !n.privacyLocked) {
          await drafts.flush(n.id);
          await window.LotsHistory.open(n.id, {notebooks: state.notebooks, onRestored: async id => { await refresh(); findNote(id); }});
        }
        return;
      case 'library-menu':
        return openMenu(anchor,[['all','notes','All Notes'],['shelf','books','Notebooks'],
          window.LotsClipper.failedCount?.() && ['retry-clip','new-note','Retry failed clip ('+window.LotsClipper.failedCount()+')'],
          ['attachments','attach','With attachments'],['pending','sync','Pending sync'],['conflicts','copy','Conflict copies'],
          ['shared','shared','Shared Notebooks'],['templates','copy','Templates'],['from-template','new-note','New from template…'],
          ['import-md','text','Import Markdown files…'], ['import-portable','books','Import Markdown with files and folders…'], ['import-upnote','books','Import from UpNote…'],['app-lock','lock',window.LotsPrivacy.status().appEnabled ? 'Lock app now' : 'Set up app lock…'],
          window.LotsPrivacy.status().appEnabled && ['disable-app-lock','lock','Remove app lock…'],
          ['reset-layout','sidebar','Reset pane widths'], ['sync-settings','cloud','Sync settings…']]);
      case 'history-back': return visitHistory(-1);
      case 'history-forward': return visitHistory(1);
      case 'show-notebook': if (n && book(n.notebookId)) selectView('book',n.notebookId); return;
      case 'shelf':
      case 'all':
      case 'quick':
      case 'trash':
      case 'tasks':
      case 'pending':
      case 'attachments':
      case 'conflicts':
      case 'shared':
        return selectView(action);
      case 'new-note':
        return state.view === 'templates' ? act('from-template') : newNote();
      case 'filter-books': {
        const field = $('[data-action="tree-filter"]');
        $('.ln-tree-search').hidden = false;
        anchor.setAttribute('aria-expanded','true');
        field.focus();
        field.select();
        return;
      }
      case 'close-tree-filter': return closeTreeFilter();
      case 'tree-menu': {
        const target = state.view === 'book' && book(state.book);
        return openMenu(anchor, [
          ['new-book','new-book','New notebook…'],
          target && !target.privacyLocked && !target.readOnly && ['new-subbook','new-book','New subnotebook…'],
          ['expand-books','down','Expand all'],
          ['collapse-books','chevron','Collapse all'],
          ['tree-alpha',manualTree() ? 'sort' : 'check','Alphabetical',!manualTree()],
          ['tree-manual',manualTree() ? 'check' : 'move','Manual order',manualTree()],
          ['tree-counts','list',prefs.showNotebookCounts === false ? 'Show note counts' : 'Hide note counts']
        ]);
      }
      case 'expand-books': return expandBooks(true);
      case 'collapse-books': return expandBooks(false);
      case 'tree-counts':
        prefs.showNotebookCounts = prefs.showNotebookCounts === false;
        stored();
        return renderSidebar();
      case 'tree-manual':
      case 'tree-alpha':
        prefs.manualTrees = {...prefs.manualTrees,[state.spaceId]:action === 'tree-manual'};
        stored();
        renderSidebar();
        if (manualTree()) notify(treeQuery ? 'Clear the notebook filter to reorder notebooks.' :
          'Drag notebooks within a level or press Option ↑ or ↓.');
        return;
      case 'tree-up': return shiftNotebook(state.book,-1);
      case 'tree-down': return shiftNotebook(state.book,1);
      case 'new-subbook':
        if (state.view === 'book' && book(state.book) && !book(state.book).readOnly && !book(state.book).privacyLocked)
          return bookDialog(false,state.book);
        return;
      case 'new-book':
        return bookDialog(false);
      case 'trash-book':
        return reviewNotebookTrash(state.book);
      case 'restore-book': {
        const target = state.trashedNotebooks.find(b => b.id === anchor.dataset.restoreId);
        if (!target || target.parentTrashed || target.readOnly || anchor.disabled) return;
        anchor.disabled = true;
        try { await api.restoreNotebook(target.id); }
        finally { await refresh(); }
        return;
      }
      case 'rename-book':
        return bookDialog(true);
      case 'earlier-notes':
      case 'more-notes': {
        const earlier = action === 'earlier-notes';
        const previous = $('.ln-results').querySelectorAll('[data-note-id]').length;
        if (earlier) state.listOffset = Math.max(0,state.listOffset - PAGE_SIZE);
        else state.listLimit += PAGE_SIZE;
        renderList();
        trackLocation();
        const rows = $('.ln-results').querySelectorAll('[data-note-id]');
        const firstNew = rows[earlier ? rows.length - previous - 1 : previous];
        firstNew?.focus({preventScroll:true});
        firstNew?.scrollIntoView({block:earlier ? 'start' : 'nearest'});
        return;
      }
      case 'filters': {
        const {keys} = searches.parse(state.query);
        const start = searchStart && permittedScope(searchStart) && !isShelf(searchStart.view) ? searchStart : null;
        const symbols = {'is:task':'tasks','has:attachment':'attach','is:pinned':'pinned','is:starred':'starred','is:conflict':'copy','is:pending':'sync'};
        return openMenu(anchor,[
          state.view !== 'all' && !isShelf() && ['search-all','notes','Search in '+state.spaceTitle],
          start && start.view !== 'all' && state.view === 'all' && ['search-original','back','Return to original scope'],
          ['search-spaces','books','Search all accessible spaces…'],
          ...Object.entries(searches.filters).map(([key,label]) => ['filter-'+key, keys.has(key) ? 'check' : symbols[key],
            (keys.has(key) ? 'Remove ' : '') + label])
        ]);
      }
      case 'search-original':
      case 'search-all': {
        const start = action === 'search-original' ? searchStart : {view:'all'};
        if (!permittedScope(start)) return notify('This search location is unavailable or locked.');
        const {view,book,tag} = start;
        if (state.query) searchChanged({view,book,tag});
        else selectView(view);
        $('[data-action="search"]').focus();
        return;
      }
      case 'clear-search':
        clearSearch();
        $('[data-action="search"]').focus();
        return;
      case 'save-search': return searchDialog(false);
      case 'saved-search-menu': return searchMenu(anchor);
      case 'edit-search': return searchDialog(true);
      case 'remove-search': {
        const id = anchor?.dataset.searchId;
        const current = id ? searches.saved(prefs,state.spaceId).find(item => item.id === id) : activeSearch();
        if (!current) return;
        return modal('Remove saved search?', '<p>' + escape(current.name) + '</p>', 'Remove', async () => {
          await api.organization.preference('search.'+current.id,undefined);
          window.LotsSearches.remove(prefs, current.spaceId || 'personal', current.id);
          // Keep the current query and its results visible after removing its shortcut.
          if (prefs.location) {
            try {
              const location = JSON.parse(prefs.location);
              if (location[0] === 'saved-search' && location[4] === current.id) delete prefs.location;
            } catch {}
          }
          stored(); render();
        });
      }
      case 'sort': {
        const sort = window.LotsSearches.sort(prefs, state);
        const field = (id, symbol, label) => ['sort-' + id, sort.field === id ? 'check' : symbol, label, sort.field === id];
        const order = (id, label) => ['order-' + id, sort.direction === id ? 'check' : 'sort', label, sort.direction === id];
        return openMenu(anchor, [
          field('updated','clock','Last updated'), field('created','new-note','Date created'), field('title','text','Title'),
          order('asc', sort.field === 'title' ? 'A to Z' : 'Oldest first'),
          order('desc', sort.field === 'title' ? 'Z to A' : 'Newest first'),
          window.LotsSearches.hasSort(prefs,state) && ['sort-inherit', 'restore', 'Use default sort'],
          ['list-density', 'list', prefs.compactList ? 'Show note previews' : 'Show compact list']
        ]);
      }
      case 'list-density':
        prefs.compactList = !prefs.compactList;
        stored();
        return renderList();
      case 'sort-inherit':
        window.LotsSearches.resetSort(prefs, state);
        stored(); return renderList();
      case 'order-asc':
      case 'order-desc':
      case 'sort-updated':
      case 'sort-created':
      case 'sort-title': {
        const current = window.LotsSearches.sort(prefs, state);
        const field = action.startsWith('order-') ? current.field : action.slice(5);
        const direction = action.startsWith('order-') ? action.slice(6) :
          field === current.field ? current.direction : undefined;
        window.LotsSearches.setSort(prefs, state, field, direction);
        stored(); return renderList();
      }
      case 'book-actions':
        return menuForBook(anchor);
      case 'book-color': return pickCover(state.book);
      case 'return-window': dismissPane(); await refresh(undefined,true);return;
      case 'new-window': {
        if (!n || n.shareId || n.readOnly || n.trashed || n.privacyLocked || !paneIPC) return;
        const policy = window.LotsPrivacy.status();
        if (policy.appEnabled || policy.notes.includes(n.id)) throw Error('Use the main editor for protected notes.');
        const seen=new Set();
        for(let id=n.notebookId;id;id=book(id).parentId){
          if(!book(id)||seen.has(id)||policy.folders.includes(id)||book(id).shared)throw Error('Open a private, unprotected note.');
          seen.add(id);
        }
        await drafts.flush(n.id);
        const row=rawNote();
        if(!row||row.id!==n.id||row.readOnly||row.shareId||row.privacyLocked)return;
        const markup=row.markupLanguage===1?await api.renderMarkdown(row.body):'';
        if (api.referenceIds({id:row.id,body:row.body,markup_language:row.markupLanguage}).length ||
            /data-lon-formula|joplin-editable|katex|<img\b/i.test(markup || row.body))
          throw Error('Use the main editor for notes containing attachments or formulas.');
        if(!window.LotsPrivacy.canAccessNote(row.id,row.notebookId))return;
        paneNote={...row};
        paneIPC.send('lots:writing-pane',{id:row.id,title:row.title,body:row.body,markupLanguage:row.markupLanguage,markup,writing:prefs.writing});
        editor.setReadOnly(true);editor.setStatus('Editing in separate window');
        return;
      }
      case 'markdown-source': {
        if(!n||n.readOnly||n.markupLanguage!==1)return;
        await drafts.flush(n.id);
        const original=rawNote();
        if (original?.id!==n.id || original.markupLanguage!==1) return;
        const version=original.updatedAt;
        const close = modal('Markdown source','<textarea aria-label="Markdown source" name="body" style="width:100%;height:48vh;font-family:monospace"></textarea>','Save source',async values=>{
          await api.saveNote(n.id,{body:String(values.get('body')),markupLanguage:1},version);
          await refresh(n.id,true);
        });
        const dialog = $('.ln-dialog');
        const source = dialog.querySelector('textarea');
        source.value = original.body;
        source.setSelectionRange(0, 0);
        sourceHistory(dialog);
        return close;
      }
      case 'combine-notes': {
        if(!n||n.readOnly||n.shareId)return;
        const safe=row=>{
          if(!row||row.privacyLocked||row.readOnly||row.trashed||row.shareId||window.LotsPrivacy.isNoteProtected(row.id))return false;
          const seen=new Set();
          for(let id=row.notebookId;id;id=book(id)?.parentId){
            if(seen.has(id)||!book(id)||window.LotsPrivacy.isProtected(id)||book(id).shared)return false;
            seen.add(id);
          }
          return true;
        };
        if(!safe(n))throw Error('Choose an unprotected private note.');
        const items=visibleNotes().filter(safe);
        return modal('Merge into a new note','<p>Originals will be kept. Select private notes in list order.</p><input name="title" required value="Merged note"><div style="max-height:40vh;overflow:auto">'+items.map(row=>'<label><input type="checkbox" name="notes" value="'+escape(row.id)+'" '+(row.id===n.id?'checked':'')+'>'+escape(noteName(row))+' — '+escape(notebookPath(row.notebookId,true))+'</label>').join('')+'</div>','Merge',async values=>{
          const ids=values.getAll('notes');
          if(ids.length<2)throw Error('Select at least two notes.');
          await Promise.all(ids.map(id=>drafts.flush(id)));
          const snapshot=window.LotsPrivacy.filterSnapshot(await api.snapshot());
          const parts=[];
          for(const id of ids){
            const row=snapshot.notes.find(x=>x.id===id);
            if(!safe(row))throw Error('A note changed access. Reopen the list.');
            parts.push('<h2>'+escape(noteName(row))+'</h2>'+(row.markupLanguage===1?await api.renderMarkdown(row.body):row.body));
          }
          if(!safe(n) || !items.filter(x=>ids.includes(x.id)).every(x=>window.LotsPrivacy.canAccessNote(x.id,x.notebookId))) throw Error('Access changed.');
          const id=await api.createNote(n.notebookId,values.get('title'),parts.join('<hr>'),2);
          await refresh(id,true);
        });
      }
      case 'note-menu':
        return menuForNote(anchor);
      case 'pin':
      case 'star': {
        if (!n || n.privacyLocked || n.protected)
          return;
        const set = action === 'pin' ? pinned : starred;
        const key = action+'.'+n.id;
        if (flagUpdates.has(key)) return;
        const enable = !set.has(n.id);
        flagUpdates.add(key);
        try {
          await api.organization.preference(key,enable?'1':undefined);
          if (enable) set.add(n.id);
          else set.delete(n.id);
        } finally { flagUpdates.delete(key); }
        stored();
        if (state.selected === n.id && !enable && (action==='star' && state.view==='quick' ||
            searches.parse(state.query).keys.has(action==='star'?'is:starred':'is:pinned'))) {
          const visible = visibleNotes();
          if (!visible.some(item=>item.id===n.id)) state.selected = visible[0]?.id || '';
        }
        render();
        if (state.selected===n.id || !enable) revealSelection();
        return;
      }
      case 'info':
        if (n) inspector.toggle(anchor);
        return;
      case 'move':
        return canMove(n) && moveDialog([n], true);
      case 'empty-trash': {
        if (state.view !== 'trash' || state.query.trim()) return;
        const notes = state.notes.filter(row => row.trashed);
        const notebooks = state.trashedNotebooks;
        if (!notes.length && !notebooks.length) return;
        const counts = notes.length + (notes.length === 1 ? ' note and ' : ' notes and ') +
            notebooks.length + (notebooks.length === 1 ? ' notebook' : ' notebooks');
        return modal('Empty Trash?', '<p>Permanently delete ' + counts + ' listed in Trash in <strong>' +
            escape(state.spaceTitle) + '</strong>?</p><p>Only the listed items in this space are included. This cannot be undone. Deletions will sync to other devices and affect shared notebooks.</p>',
            'Delete Permanently', async () => {
              if (notes.some(row => drafts.pending(row.id))) throw Error('Recover unsaved drafts before emptying Trash.');
              try { await api.emptyTrash({notes, notebooks}); }
              finally { await refresh(undefined,true); }
            }, {destructive:true});
      }
      case 'trash-note':
        if (n) await trashNotes([n]);
        return;
      case 'undo-toast': return runToastUndo();
      case 'picked-trash': return trashNotes(pickedNotes());
      case 'picked-done': clearPicked(); return;
      case 'picked-move': return moveDialog(pickedNotes());
      case 'picked-tags': {
        const notes = pickedNotes();
        if (!notes.length) return;
        const known = [...new Set(state.notes.filter(row => !row.privacyLocked && !row.protected).flatMap(row => row.tags || []))].sort((a,b) => a.localeCompare(b));
        return modal('Add tags to ' + (notes.length === 1 ? 'note' : notes.length + ' notes'),
            '<label for="ln-picked-tags">Tags, separated by commas</label><input id="ln-picked-tags" name="tags" required autocomplete="off" list="ln-known-tags">' +
            '<datalist id="ln-known-tags">' + known.map(tag => '<option value="' + escape(tag) + '">').join('') + '</datalist>',
            'Add tags', async data => {
              const titles = [...new Set(String(data.get('tags')).split(',').map(tag => tag.trim().replace(/^#/,'')).filter(Boolean))];
              if (!titles.length) throw Error('Enter a tag name.');
              const {done, failure} = await changeEach(notes, async row => {
                for (const title of titles) await api.changeTag(row.id,{title},true);
              });
              await refresh();
              if (failure) throw failure;
              notify((titles.length === 1 ? 'Tag added to ' : 'Tags added to ') + (done.length === 1 ? 'note.' : done.length + ' notes.'));
            });
      }
      case 'restore':
        if (n) {
          await api.restoreNote(n.id);
          await refresh();
        }
        return;
      case 'share': {
        const folderId = state.view === 'book' ? state.book : n?.notebookId;
        if (!folderId)
          return;
        if (!state.sync.server)
          return modal(
              'Share notebook',
              '<p>Connect this profile to your Joplin Server to invite people to a notebook.</p>',
              'Open sync settings', () => openAccountSheet(() => window.LotsAccount.openSettings()));
        await flushDrafts(folderId);
        const folder = book(folderId);
        if (folder?.parentId && !folder.shared) {
          return modal(
              'Share this subnotebook?',
              '<p>Joplin moves this notebook to the top level when you share it. Its notes and subnotebooks go with it.</p>',
              'Continue', () => openAccountSheet(() => window.LotsAccount.openShare(folderId)));
        }
        if (folder?.parentId && folder.shared) {
          notify('Manage sharing from the parent notebook.');
          return;
        }
        return openAccountSheet(() => window.LotsAccount.openShare(folderId));
      }
      case 'settings':
      case 'editor-settings':
        writingSettings.open(action === 'editor-settings' ? 'writing' : undefined);
        if (action === 'editor-settings') root.querySelector('#ln-line-length')?.focus();
        return;
      case 'keep-both': return compareConflict(n);
      case 'search-spaces': return searchSpaces();
      case 'sync-status': {
        const actions = ['recover','conflicts','pending','sync','sync-settings'];
        const close = modal('Sync and recovery',
          '<div class="ln-sync-info" role="status"><strong></strong><p></p><small></small></div>'+
          '<div class="ln-compact-summary">'+actions.map(id =>
            '<button type="button" class="ln-button" data-sync-option="'+id+'" hidden></button>').join('')+'</div>', 'Done');
        updateSyncPanel(syncSummary());
        for (const button of root.querySelectorAll('[data-sync-option]')) button.onclick = () => {
          if (button.dataset.syncOption === 'sync') {
            button.disabled = true;
            act('sync').catch(error => {
              if (!syncSummary().localError && !syncSummary().paused) report(error);
            }).finally(renderSyncButton);
            return;
          }
          close();
          act(button.dataset.syncOption).catch(report);
        };
        return;
      }
      case 'sync-settings':
        return openAccountSheet(() => window.LotsAccount.openSettings());
      case 'sync':
        await flushDrafts();
        if (!state.sync.configured)
          return openAccountSheet(() => window.LotsAccount.openSettings());
        try {
          await api.sync();
          state.lastSync = Date.now();
          state.syncIssue = '';
          state.syncIssueAt = 0;
        } catch (error) {
          state.syncIssueAt = Date.now();
          state.syncIssue = window.LotsAccount?.syncFailure?.({syncReport:{errors:[error]}}) || 'Sync did not finish.';
          throw error;
        } finally { await refresh(); }
        return;
      case 'invitations':
        return openAccountSheet(() => window.LotsAccount.openInvitations());
      case 'recover':
        return recover();
      case 'focus':
        return focusMode();
      case 'reset-layout':
        for (const key of ['sidebar','list']) {
          delete prefs[key + 'Width'];
          root.style.removeProperty('--' + key + '-width');
        }
        if (state.focus) focusMode();
        state.sidebar = true;
        state.drawer = false;
        stored(); updateSidebar(); updatePaneLimits();
        return;
      case 'sidebar': {
        const focused = state.focus;
        if (focused) focusMode();
        if (narrow.matches) state.drawer = focused || !state.drawer;
        else state.sidebar = focused || !state.sidebar;
        updateSidebar();
        updatePaneLimits();
        if (state.drawer) $('.ln-space-switch').focus({preventScroll:true});
        else if (!state.sidebar) $('[data-action="sidebar"]').focus();
        return;
      }
      case 'find': return finder.open(false);
      case 'replace': return finder.open(true);
      case 'close-find': return finder.close();
      case 'find-next': return $('.ln-find').hidden ? finder.open(false) : finder.next();
      case 'find-previous': return $('.ln-find').hidden ? finder.open(false) : finder.next(-1);
    }
  }
  function closeDrawer(restore = false) {
    if (!state.drawer) return;
    state.drawer = false;
    updateSidebar();
    if (restore) $('[data-action="sidebar"]').focus({preventScroll:true});
  }
  root.addEventListener('pointerdown', event => {
    if (!event.target.closest('.ln-sidebar,.ln-menu,[data-action="sidebar"],[aria-modal="true"]')) closeDrawer();
  }, true);
  root.addEventListener('focusin',event=>{
    if (event.target.closest('.ln-list,.ln-editorpane,.ln-search,.ln-shelf')) closeDrawer();
  });
  root.addEventListener('click', event => {
    // The upstream document listener cancels default clicks in the stock UI.
    event.stopPropagation();
    const target = event.target.closest('button');
    if (!target)
      return;
    if (menu && target.closest('.ln-menu') === menu && !menu.isCurrent()) {
      closeMenu();
      notify('The selection changed. Reopen the menu to continue.');
      return;
    }
    if (target === menuTrigger && !target.closest('.ln-menu')) return closeMenu(true);
    if (!target.closest('.ln-menu') && menu) closeMenu();
    if (target.dataset.section) {
      const id = target.dataset.section;
      const branches = branchSet(id);
      if (branches.has(id)) branches.delete(id);
      else branches.add(id);
      if (branches === state.closed) saveBranches();
      renderSidebar();
      return;
    }
    if (target.closest('.ln-sidebar') && target.matches('.ln-nav,[data-saved-search]')) closeDrawer(true);
    if (target.dataset.bookId) {
      openBook(target.dataset.bookId).catch(report);
      return;
    }
    if (target.dataset.tag) {
      selectView('tag', target.dataset.tag);
      return;
    }
    if (target.dataset.savedSearch) return openSavedSearch(target.dataset.savedSearch);
    if (target.dataset.quickNote)
      return findNote(target.dataset.quickNote);
    if(target.dataset.taskNote){
      resetPicked();
      state.selected=target.dataset.taskNote;
      revealNoteNotebook();
      render();
      requestAnimationFrame(()=>{
        if(state.selected!==target.dataset.taskNote)return;
        const box=root.querySelectorAll('.ln-write .lon-rich input[type=checkbox]:not(:checked)')[Number(target.dataset.taskIndex)];
        if(!box)return;
        for(let p=box.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;
        box.scrollIntoView({block:'center'});box.focus();
      });
      return;
    }
    if (target.dataset.noteId) {
      if ((event.metaKey || event.shiftKey) && state.view !== 'trash') return pick(target.dataset.noteId,event.shiftKey);
      resetPicked();
      state.selected = target.dataset.noteId;
      revealNoteNotebook();
      render();
      return;
    }
    if (target.dataset.action && !state.busy) {
      const action = target.dataset.action;
      if (target.closest('.ln-menu'))
        closeMenu(true);
      act(action, target).catch(report);
    }
  });
  const canMove = n => !!n && !n.readOnly && !n.trashed && !n.privacyLocked && !n.protected && !n.conflict && paneNote?.id !== n.id;
  const canTrash = n => canMove(n) || !!n && !n.trashed && !n.privacyLocked && !n.protected && n.canManageConflict && paneNote?.id !== n.id;
  function resetPicked() {
    picked.clear();
    pickRange = null;
  }
  function clearPicked() {
    if (!picked.size) return false;
    resetPicked();
    renderList();
    return true;
  }
  function prunePicked(visible) {
    const where = JSON.stringify([state.spaceId,state.view,state.book,state.tag,state.query]);
    if (where !== pickedIn || (picked.size && !picked.has(state.selected) && pickRange?.end !== state.selected)) resetPicked();
    pickedIn = where;
    if (picked.size) {
      const allowed = new Set(visible.filter(canMove).map(n => n.id));
      for (const id of picked) if (!allowed.has(id)) picked.delete(id);
    }
    const bar = $('.ln-picked');
    bar.hidden = !picked.size;
    const label = picked.size + (picked.size === 1 ? ' note selected' : ' notes selected');
    if (bar.hidden) { bar.replaceChildren(); return; }
    if (!bar.childElementCount) bar.innerHTML = '<span role="status"></span><span class="ln-picked-actions">' + button('picked-move','move','Move to notebook…') +
      button('picked-tags','tags','Add tags…') + button('picked-trash','trash','Move to Trash (⌫)') +
      button('picked-done','close','Clear selection (Esc)') + '</span>';
    bar.firstChild.textContent = label;
  }
  // Keep the original row and the Command-click selection while the user
  // extends or shrinks a range. Read-only rows still count as positions.
  function extendPicked(id, from, rows = visibleNotes()) {
    if (pickRange?.end !== from) pickRange = {anchor:from, base:[...picked]};
    pickRange.end = id;
    const first = rows.findIndex(n => n.id === pickRange.anchor);
    const last = rows.findIndex(n => n.id === id);
    if (first < 0 || last < 0) return resetPicked();
    picked.clear();
    for (const item of pickRange.base) picked.add(item);
    for (let i = Math.min(first,last); i <= Math.max(first,last); i++)
      if (canMove(rows[i])) picked.add(rows[i].id);
  }
  function pick(id, range) {
    const rows = visibleNotes();
    if (!canMove(rows.find(n => n.id === id))) return notify('This note cannot be changed.');
    if (range) {
      extendPicked(id, state.selected, rows);
    } else {
      pickRange = null;
      if (!picked.size && state.selected !== id && canMove(rows.find(n => n.id === state.selected))) picked.add(state.selected);
      if (picked.has(id)) {
        picked.delete(id);
        id = state.selected === id ? rows.find(n => picked.has(n.id))?.id || id : state.selected;
      } else picked.add(id);
    }
    state.selected = id;
    render();
    $('.ln-row.selected')?.focus({preventScroll:true});
  }
  const pickedNotes = () => visibleNotes().filter(n => picked.has(n.id) && canMove(n));
  const notesLabel = count => count === 1 ? 'Note' : count + ' notes';
  // Apply one change at a time, so an interruption reports exactly what finished.
  async function changeEach(notes, change) {
    const done = [];
    let failure = null;
    for (const n of notes) {
      try { await drafts.flush(n.id); await change(n); done.push(n); }
      catch (error) { failure = error; break; }
    }
    return {done, failure};
  }
  async function trashNotes(notes) {
    notes = notes.filter(canTrash);
    if (!notes.length) return;
    if (notes.some(n => notebookIds(n).length > 1)) {
      const homes = new Set(notes.map(n => organization.spaceId(n.notebookId)));
      const names = organization.spaces.filter(space => homes.has(space.id)).map(space => space.title);
      const location = names.length === 1 ? 'in <strong>' + escape(names[0]) + '</strong>' : 'in each primary notebook’s space';
      const message = notes.length === 1 ? 'This note appears in multiple notebooks.' : 'Some of these notes appear in multiple notebooks.';
      return modal('Move to Trash everywhere?', '<p>' + message +
        ' Moving to Trash removes ' + (notes.length === 1 ? 'it' : 'the selected notes') +
        ' from every notebook. Restore from Trash ' + location + '.</p>' +
        '<p>To remove a note from just one additional notebook, uncheck it in Organize → Add to notebooks.</p>',
        'Move to Trash everywhere', () => {
          const current = new Map(state.notes.map(n => [n.id,n]));
          if (notes.some(n => !canTrash(current.get(n.id)) || current.get(n.id).notebookId !== n.notebookId ||
              !homes.has(organization.spaceId(n.notebookId)))) throw Error('The notes changed. Review the selection again.');
          return performTrash(notes);
        }, {destructive:true});
    }
    return performTrash(notes);
  }
  async function performTrash(notes) {
    const gone = new Set(notes.map(n => n.id)), before = visibleNotes();
    const last = before.findLastIndex(n => gone.has(n.id));
    const next = before.slice(last + 1).find(n => !gone.has(n.id)) || before.slice(0,Math.max(last,0)).findLast(n => !gone.has(n.id));
    const inList = $('.ln-results').contains(document.activeElement) || $('.ln-picked').contains(document.activeElement);
    const {done, failure} = await changeEach(notes, n => api.trashNote(n.id));
    resetPicked();
    if (done.some(n => n.id === state.selected)) state.selected = next?.id || '';
    await refresh();
    if (inList) ($('.ln-row.selected') || $('.ln-results')).focus({preventScroll:true});
    if (done.length) offerTrashUndo(done, failure ? '. ' + (failure.message || 'The rest could not be moved.') : '');
    else if (failure) throw failure;
  }
  function moveDestination(b) {
    if (!b || b.readOnly || b.privacyLocked || state.templateFolders.has(b.id)) return null;
    const shareId = organization.scope(b.id);
    return shareId === null ? null : {id:b.id, title:b.title, shareId, path:notebookPath(b.id,true)};
  }
  const moveSource = ({id, notebookId, shareId = ''}) => ({id, notebookId, shareId});
  function moveDialog(notes, follow = false) {
    if (!notes.length) return;
    // Snapshot the source and destination permissions the user actually saw.
    const sources = notes.map(moveSource);
    const current = sources.every(n => n.notebookId === sources[0].notebookId) ? sources[0].notebookId : '';
    const destinations = state.notebooks.filter(b => b.id !== current).map(moveDestination)
      .filter(Boolean).sort((a,b) => a.path.localeCompare(b.path));
    if (!destinations.length) return notify('There are no other writable notebooks in this space.');
    return modal('Move ' + (sources.length === 1 ? 'note' : sources.length + ' notes'),
        '<label for="ln-to">Notebook</label><select name="to" id="ln-to" required>' +
        '<option value="" selected disabled>Choose a notebook…</option>' + destinations.map(d =>
          '<option value="' + escape(d.id) + '">' + (d.shareId ? 'Shared' : 'Private') + ' · ' + escape(d.path) + '</option>').join('') +
        '</select>', 'Move', data => {
          const dest = destinations.find(d => d.id === data.get('to'));
          if (!dest) throw Error('Choose a notebook.');
          return requestMove(sources.filter(n => n.notebookId !== dest.id), dest, follow);
        });
  }
  function requestMove(notes, dest, follow = false) {
    const changed = notes.filter(n => (n.shareId || '') !== dest.shareId);
    if (!changed.length) return moveNotes(notes,dest,{follow});
    const count = changed.length + (changed.length === 1 ? ' note' : ' notes');
    const message = dest.shareId
      ? 'People with access to this notebook will be able to read ' + count + ' and any attached files.' +
        (changed.some(n => n.shareId) ? ' Access through previous shared notebooks will end.' : '')
      : 'Moving ' + count + ' out of shared notebooks will remove access through those notebooks.';
    return modal('Change who can access ' + (changed.length === 1 ? 'this note?' : 'these notes?'),
      '<p>Move to <strong>' + escape(dest.path) + '</strong>?</p><p>' + message + '</p>',
      dest.shareId ? 'Move and share' : 'Move to private notebook',
      () => moveNotes(notes,dest,{follow}), {destructive:true});
  }
  async function moveNotes(notes, dest, {additional = false, follow = false} = {}) {
    const {done, failure} = await changeEach(notes, n => {
      const live = state.notes.find(row => row.id === n.id);
      const target = moveDestination(book(dest.id));
      if (!canMove(live) || live.notebookId !== n.notebookId || organization.noteScope(live) !== (n.shareId || '') ||
          target?.shareId !== dest.shareId || target.path !== dest.path)
        throw Error('The notebook or sharing changed. Review the move again.');
      return additional ? api.organization.setMembership(n.id,dest.id,true) :
        api.saveNote(n.id, {notebookId:dest.id, expectedNotebookId:n.notebookId,
          expectedShare:n.shareId || '', expectedDestinationShare:dest.shareId}, live.updatedAt);
    });
    if (follow && !failure) {
      selectView('book',dest.id);
      await refresh(notes[0].id,true);
    } else await refresh();
    if (failure) throw Error((done.length ? notesLabel(done.length) + ' done. ' : '') + (failure.message || 'The rest could not be moved.'));
    notify((done.length > 1 ? notesLabel(done.length) + (additional ? ' added to ' : ' moved to ') : additional ? 'Added to ' : 'Moved to ') + dest.title + '.');
  }
  async function runToastUndo() {
    const undo = trashUndos.pop();
    if (!undo) return;
    clearTimeout(undo.timer);
    renderUndo();
    const result = await changeEach(undo.rows, n => api.restoreNote(n.id, n.deletedAt));
    await refresh(result.done[0]?.id);
    if (result.failure) throw result.failure;
  }
  const contextTargets = '[data-book-id],[data-note-id],[data-saved-search]';
  function itemMenu(target, point) {
    // Selecting a row rebuilds its button. Anchor to the newly rendered row.
    if (target.dataset.savedSearch) {
      const id = target.dataset.savedSearch;
      if (!openSavedSearch(id)) {
        // An unavailable notebook must not widen the search or strand its shortcut.
        openMenu(target, [['remove-search', 'trash', 'Remove saved search…']], point);
        const remove = menu?.querySelector('[data-action="remove-search"]');
        if (remove) remove.dataset.searchId = id;
        return;
      }
      searchMenu(root.querySelector('[data-saved-search="' + CSS.escape(id) + '"]'), point);
    } else if (target.dataset.bookId) {
      const id = target.dataset.bookId;
      if (book(id)?.privacyLocked) { openBook(id).catch(report); return; }
      selectView('book', id);
      const row = root.querySelector('.ln-sidebar [data-book-id="' + CSS.escape(id) + '"]');
      if (row && window.LotsPopovers.visible(row,root)) menuForBook(row,point);
      else {
        const shortcut = $('.ln-book-shortcut [data-action=book-actions]');
        menuForBook(window.LotsPopovers.visible(shortcut,root) ? shortcut : $('.ln-list-title'));
      }
    } else {
      const group = picked.size > 1 && picked.has(target.dataset.noteId);
      if (!group) resetPicked();
      state.selected = target.dataset.noteId;
      render();
      if (group) return openMenu(root.querySelector('.ln-row[data-note-id="' + CSS.escape(state.selected) + '"]'),[
        ['picked-move','move','Move ' + picked.size + ' notes…'], ['picked-tags','tags','Add tags…'],
        ['picked-trash','trash','Move ' + picked.size + ' notes to Trash']],point);
      menuForNote(root.querySelector('[data-note-id="' + CSS.escape(state.selected) + '"]'), point);
    }
  }
  root.addEventListener('contextmenu', event => {
    const target = event.target.closest(contextTargets);
    if (!target || state.busy) return;
    event.preventDefault();
    const pointer = event.button === 2 || event.pointerType || event.clientX || event.clientY;
    itemMenu(target, pointer ? {x:event.clientX, y:event.clientY} : undefined);
  });
  root.addEventListener('keydown', event => {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    const target = event.target.closest(contextTargets);
    if (!target || state.busy) return;
    event.preventDefault(); event.stopPropagation(); itemMenu(target);
  });
  function treeSiblings(parent,items) {
    if (items.length < 2) return items;
    return organization.treeSiblings(state.spaceId,parent,items,manualTree());
  }
  let savingTree = false;
  function notebookPosition(id) {
    const source = book(id);
    if (!source || source.privacyLocked || savingTree || state.busy || root.hidden || !manualTree() || treeQuery) return null;
    const ids = new Set(state.notebooks.map(b => b.id));
    const parent = ids.has(source.parentId) ? source.parentId : '';
    const siblings = state.notebooks.filter(b => !b.privacyLocked && (ids.has(b.parentId) ? b.parentId : '') === parent);
    const previous = treeSiblings(parent,siblings).map(b => b.id);
    return {id, space:state.spaceId, parent, previous, index:previous.indexOf(id)};
  }
  function canShiftNotebook(id,delta) {
    const source = notebookPosition(id);
    return !!source && !!source.previous[source.index + delta];
  }
  async function shiftNotebook(id,delta) {
    const source = notebookPosition(id);
    if (source) await insertNotebook(source,source.index + delta);
  }
  async function insertNotebook(source,index) {
    const {id,space,parent,previous} = source;
    if (index === source.index || !previous[index]) return;
    const ordered = previous.slice();
    ordered.splice(source.index,1);
    ordered.splice(index,0,id);
    savingTree = true;
    try {
      try { await api.organization.reorderNotebooks(space,parent,previous,ordered); }
      finally { if (space === state.spaceId && !root.hidden) await refresh(); }
      if (space === state.spaceId && manualTree() && !treeQuery) {
        const row = $('.ln-bookrow [data-book-id="' + CSS.escape(id) + '"]');
        row?.scrollIntoView({block:'nearest'});
      }
    } finally { savingTree = false; }
  }
  const treeButton = '.ln-bookrow [data-book-id][draggable="true"]';
  const treeType = 'application/x-lotsofnotes-notebook';
  root.addEventListener('keydown', event => {
    if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.isComposing ||
        !['ArrowUp','ArrowDown'].includes(event.key)) return;
    const row = event.target.closest(treeButton);
    if (!row) return;
    event.preventDefault();
    event.stopPropagation();
    shiftNotebook(row.dataset.bookId,event.key === 'ArrowUp' ? -1 : 1).catch(report);
  });
  let draggingNote = '', draggingBook = null, dropTarget;
  function clearDrop() {
    dropTarget?.classList.remove('ln-drop-target','ln-insert-before','ln-insert-after');
    dropTarget = null;
  }
  function endDrag() {
    clearDrop();
    draggingBook = null;
    draggingNote = '';
  }
  window.addEventListener('lots-privacy-change',endDrag);
  root.addEventListener('dragstart', event => {
    endDrag();
    const notebook = event.target.closest(treeButton);
    if (notebook && event.dataTransfer) {
      const source = notebookPosition(notebook.dataset.bookId);
      if (!source || source.previous.length < 2) return event.preventDefault();
      draggingBook = source;
      event.dataTransfer.setData(treeType,source.id);
      event.dataTransfer.effectAllowed = 'move';
      return;
    }
    const row = event.target.closest('.ln-row[draggable="true"]');
    if (!row || !event.dataTransfer) return;
    draggingNote = row.dataset.noteId;
    event.dataTransfer.setData('application/x-lotsofnotes-note', draggingNote);
    event.dataTransfer.effectAllowed = 'copyMove';
  });
  function treeDrop(event) {
    const target = event.target.closest(treeButton);
    if (!target || !draggingBook || !event.dataTransfer?.types.includes(treeType) ||
        state.spaceId !== draggingBook.space || state.busy || !manualTree() || treeQuery) return null;
    const targetIndex = draggingBook.previous.indexOf(target.dataset.bookId);
    if (targetIndex < 0 || targetIndex === draggingBook.index) return null;
    const bounds = target.getBoundingClientRect();
    const after = event.clientY >= bounds.top + bounds.height / 2;
    // The insertion index is relative to the list with the source removed.
    const index = targetIndex + (after ? 1 : 0) - (draggingBook.index < targetIndex ? 1 : 0);
    if (index === draggingBook.index) return null;
    return {target,index,indicator:after ? 'ln-insert-after' : 'ln-insert-before'};
  }
  function notebookDrop(event) {
    const target = event.target.closest('.ln-bookrow [data-book-id], .ln-book-card[data-book-id]');
    if (!draggingNote || !target || !event.dataTransfer?.types.includes('application/x-lotsofnotes-note')) return null;
    const dest = moveDestination(book(target.dataset.bookId));
    if (!dest) return null;
    // Dragging one of several selected notes moves them all.
    const ids = picked.has(draggingNote) ? picked : new Set([draggingNote]);
    const notes = state.notes.filter(note => ids.has(note.id) && dest.id !== note.notebookId);
    if (notes.some(note => !canMove(note) || (event.altKey && !organization.eligible(note, dest.id)))) return null;
    return notes.length ? {target, notes, dest} : null;
  }
  root.addEventListener('dragover', event => {
    const drop = draggingBook ? treeDrop(event) : notebookDrop(event);
    const indicator = drop?.indicator || 'ln-drop-target';
    if (dropTarget !== drop?.target || !dropTarget?.classList.contains(indicator)) clearDrop();
    if (!drop) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = !draggingBook && event.altKey ? 'copy' : 'move';
    dropTarget = drop.target;
    dropTarget.classList.add(indicator);
  });
  root.addEventListener('dragleave', event => {
    if (dropTarget && !dropTarget.contains(event.relatedTarget)) clearDrop();
  });
  root.addEventListener('dragend',endDrag);
  root.addEventListener('drop', async event => {
    if (draggingBook) {
      const source = draggingBook, drop = treeDrop(event);
      endDrag();
      if (!drop || event.dataTransfer.getData(treeType) !== source.id) return;
      event.preventDefault(); event.stopPropagation();
      const current = notebookPosition(source.id);
      if (!current || current.parent !== source.parent || current.previous.length !== source.previous.length ||
          current.previous.some((id,i) => id !== source.previous[i]))
        return notify('The notebook list changed. Review the latest order and try again.');
      try { await insertNotebook(source,drop.index); }
      catch (error) { report(error); }
      return;
    }
    const drop = notebookDrop(event);
    clearDrop();
    if (!drop || event.dataTransfer.getData('application/x-lotsofnotes-note') !== draggingNote) return;
    event.preventDefault(); event.stopPropagation();
    draggingNote = '';
    try {
      if (event.altKey) await moveNotes(drop.notes,drop.dest,{additional:true});
      else await requestMove(drop.notes.map(moveSource),drop.dest);
    }
    catch (error) { report(error); }
  });
  function paneRange(which) {
    const sidebar = which === 'sidebar';
    const min = sidebar ? 180 : 205;
    const stacked = root.dataset.theme === 'mocha' && window.matchMedia('(min-height:620px)').matches;
    const reserved = sidebar ? 205 : narrow.matches || stacked ? 0 : $('.ln-sidebar').getBoundingClientRect().width;
    return {min, max:Math.max(min,Math.floor(Math.min(sidebar ? 330 : 490, root.clientWidth - reserved - 360)))};
  }
  const handles = [...root.querySelectorAll('[data-resize]')];
  function updatePaneLimits() {
    for (const handle of handles) {
      const width = Math.round(handle.parentElement.getBoundingClientRect().width);
      if (!width) continue;
      const {min,max} = paneRange(handle.dataset.resize);
      handle.setAttribute('aria-valuemin',String(min));
      handle.setAttribute('aria-valuemax',String(max));
      handle.setAttribute('aria-valuenow',String(width));
      handle.setAttribute('aria-valuetext',width+' pixels');
    }
  }
  function resizePane(which,value) {
    const {min,max} = paneRange(which);
    const width = Math.round(Math.min(max,Math.max(min,value)));
    root.style.setProperty('--' + which + '-width',width+'px');
    prefs[which+'Width'] = width;
    updatePaneLimits();
  }
  narrow.addEventListener('change', () => {
    state.drawer = false;
    updateSidebar();
    updatePaneLimits();
    revealSelection();
  });
  window.addEventListener('resize',updatePaneLimits);
  for (const handle of handles) {
    const which = handle.dataset.resize;
    const direction = () => which === 'list' && root.dataset.theme === 'olive' ? -1 : 1;
    handle.ondblclick = () => {
      delete prefs[which+'Width'];
      root.style.removeProperty('--'+which+'-width');
      stored(); updatePaneLimits();
    };
    handle.onkeydown = event => {
      const amount = direction() * (event.shiftKey ? 25 : 10);
      const current = handle.parentElement.getBoundingClientRect().width;
      const value = {ArrowLeft:current-amount,ArrowRight:current+amount,Home:0,End:Infinity}[event.key];
      if (value == null) return;
      event.preventDefault(); event.stopPropagation();
      resizePane(which,value);
      stored();
    };
    handle.onpointerdown = event => {
      if (event.button !== 0) return;
      const start = event.clientX, width = handle.parentElement.getBoundingClientRect().width;
      handle.setPointerCapture(event.pointerId);
      handle.onpointermove = e => resizePane(which,width + direction() * (e.clientX - start));
      handle.onlostpointercapture = () => {
        handle.onpointermove = handle.onlostpointercapture = null;
        stored();
      };
    };
  }
  function clearSearch() {
    const start = searchStart;
    searchStart = null;
    if (start && start.spaceId === state.spaceId && permittedScope(start)) restoreLocation(start);
    else selectView(state.view === 'unavailable' || !permittedScope(state) ? 'all' : state.view,
                    state.view === 'book' ? state.book : state.tag);
  }
  function searchChanged(target) {
    const value = $('[data-action="search"]').value.trim();
    if (!value) {
      if (state.query) clearSearch();
      return;
    }
    if (!state.query && !searchStart && state.view !== 'unavailable')
      searchStart = {...currentLocation(), ...capturePosition(),spaceId:state.spaceId};
    if (target) Object.assign(state,target);
    else if (isShelf() || state.view === 'unavailable') state.view='all';
    state.query = value;
    editedSelection = '';
    resetPages();
    const visible = visibleNotes();
    if (!visible.some(n => n.id === state.selected))
      state.selected = visible[0]?.id || '';
    render();
    $('.ln-results').scrollTop=0;
    revealSelection();
  }
  $('[data-action="search"]').oninput = () => searchChanged();
  $('[data-action="search"]').addEventListener('focus', () => {
    if (state.focus) focusMode();
  });
  const focusRow = (index, extendFrom) => {
    let rows = [...$('.ln-results').querySelectorAll('[data-note-id]')];
    if ((index >= rows.length && $('[data-action="more-notes"]')) || (index < 0 && state.listOffset)) {
      if (index < 0) state.listOffset = Math.max(0,state.listOffset - PAGE_SIZE);
      else state.listLimit += PAGE_SIZE;
      renderList();
      const previous = rows.length;
      rows = [...$('.ln-results').querySelectorAll('[data-note-id]')];
      if (index < 0) index += rows.length - previous;
    }
    const row = rows[Math.max(0, Math.min(index, rows.length - 1))];
    if (!row)
      return;
    if (extendFrom) extendPicked(row.dataset.noteId, extendFrom);
    else resetPicked();
    state.selected = row.dataset.noteId;
    revealNoteNotebook();
    render();
    const selected = root.querySelector('[data-note-id="' + CSS.escape(state.selected) + '"]');
    selected?.focus();
    selected?.scrollIntoView({block: 'nearest'});
  };
  const treeFilter = $('[data-action="tree-filter"]');
  treeFilter.addEventListener('input', () => {
    treeQuery = treeFilter.value.trim();
    filterClosed.clear();
    renderSidebar();
    $('.ln-tree-match,.ln-tree-empty')?.scrollIntoView({block:'nearest'});
  });
  treeFilter.addEventListener('keydown', event => {
    if (event.isComposing || !['Enter','ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const first = treeQuery ? $('.ln-tree-match') : $('.ln-bookrow [data-book-id]');
    if (!first) return;
    if (event.key === 'Enter') first.click();
    else first.focus();
  });
  $('.ln-side-scroll').addEventListener('keydown', event => {
    if (event.isComposing || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
    const row = event.target.closest('.ln-bookrow');
    if (!row || !['ArrowUp','ArrowDown','ArrowRight','ArrowLeft','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const current = row.querySelector('[data-book-id]');
    const fold = row.querySelector('[data-section]');
    const expanded = fold?.getAttribute('aria-expanded') === 'true';
    const rows = [...$('.ln-tree').querySelectorAll('[data-book-id]')];
    const index = rows.indexOf(current);
    let next;
    switch (event.key) {
      case 'ArrowUp': next = rows[index-1]; break;
      case 'ArrowDown': next = rows[index+1]; break;
      case 'Home': next = rows[0]; break;
      case 'End': next = rows.at(-1); break;
      case 'ArrowRight':
        if (expanded) next = rows[index+1];
        else fold?.click();
        break;
      case 'ArrowLeft':
        if (expanded) fold.click();
        else next = rows.find(button=>button.dataset.bookId === row.dataset.parent);
        break;
    }
    next?.focus();
  });
  $('[data-action="search"]').addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'Enter') {
      event.preventDefault();
      focusRow(0);
    }
  });
  $('.ln-results').addEventListener('keydown', event => {
    const target = event.target.closest('[data-note-id]');
    if (!target || event.isComposing)
      return;
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const visible = visibleNotes();
      const destination = event.key === 'Home' ? visible[0] : visible.at(-1);
      if (!destination) return;
      if (event.shiftKey && state.view !== 'trash') extendPicked(destination.id, target.dataset.noteId, visible);
      else resetPicked();
      state.selected = destination.id;
      revealNoteNotebook();
      render();
      $('.ln-row.selected')?.focus({preventScroll:true});
      revealSelection();
      return;
    }
    if ((event.key === 'Backspace' || event.key === 'Delete') && !event.altKey && !event.ctrlKey && !event.shiftKey) {
      event.preventDefault();
      if (event.repeat || state.busy) return;
      // Tab can move keyboard focus without opening the row in the editor.
      const id = target.dataset.noteId;
      const notes = picked.has(id) ? pickedNotes() : visibleNotes().filter(n => n.id === id && canTrash(n));
      if (notes.length) trashNotes(notes).catch(report);
      return;
    }
    if (event.metaKey && event.key.toLowerCase() === 'a' && state.view !== 'trash') {
      event.preventDefault();
      resetPicked();
      for (const n of visibleNotes()) if (canMove(n)) picked.add(n.id);
      if (picked.size && !picked.has(state.selected)) {
        state.selected = picked.values().next().value;
        render();
        $('.ln-row.selected')?.focus();
        revealSelection();
      } else renderList();
      return;
    }
    const results = $('.ln-results');
    const grid = getComputedStyle(results).display === 'grid';
    const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || (grid && horizontal)) {
      event.preventDefault();
      const rows = [...results.querySelectorAll('[data-note-id]')];
      const index = rows.indexOf(target);
      const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1;
      let next = index + step;
      if (grid && !horizontal) {
        // Group headings break a regular grid. Find the nearest card in the
        // next visual row, including a partial last row.
        while (rows[next] && rows[next].offsetTop === target.offsetTop) next += step;
        const top = rows[next]?.offsetTop;
        for (let i = next + step; rows[i] && rows[i].offsetTop === top; i += step) {
          if (Math.abs(rows[i].offsetLeft - target.offsetLeft) <
              Math.abs(rows[next].offsetLeft - target.offsetLeft)) next = i;
        }
      }
      focusRow(next,
          event.shiftKey && state.view !== 'trash' ? target.dataset.noteId : null);
    }
  });
  document.addEventListener('keydown', e => {
    if (root.hidden || state.busy || e.isComposing || root.querySelector('[aria-modal="true"]'))
      return;
    const key = e.key.toLowerCase();
    if (menu && key === 'tab') { closeMenu(true); return; }
    if (menu && !e.metaKey && !e.altKey && !e.ctrlKey) {
      const active = document.activeElement;
      if (key === 'arrowright' && active?.matches('.ln-menu [aria-haspopup="menu"]')) {
        e.preventDefault(); e.stopImmediatePropagation(); active.click(); return;
      }
      if ((key === 'arrowleft' || key === 'escape') && menu.goBack()) {
        e.preventDefault(); e.stopImmediatePropagation(); return;
      }
    }
    if (key === 'escape') {
      // The workspace listens in capture. Let the foreground editor popup
      // handle Escape before closing search, a drawer or Focus mode.
      const writer = e.target.closest?.('.lon-editor');
      if (writer?.querySelector('.lon-format-menu,.lon-link-dialog,.lon-formula-dialog,[data-lon-table-menu]:not([hidden])')) return;
      if (menu)
        closeMenu(true);
      else if (!$('.ln-tree-search').hidden && e.target.closest?.('.ln-sidebar'))
        closeTreeFilter();
      else if (!$('.ln-find').hidden)
        finder.close();
      else if (state.focus)
        focusMode();
      else if (state.drawer)
        closeDrawer(true);
      else if (clearPicked()) {}
      else if (state.query)
        clearSearch();
      else
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (menu && ['arrowdown', 'arrowup', 'home', 'end'].includes(key)) {
      e.preventDefault();
      const items = [...menu.children], index = items.indexOf(document.activeElement);
      const next = key === 'home' ? 0 : key === 'end' ? items.length - 1 :
        (index + (key === 'arrowdown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
      return;
    }
    // Option changes the typed character, so read the physical key.
    const searchKey = e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey && e.code === 'KeyF';
    if (!e.metaKey || e.altKey && !searchKey || e.ctrlKey)
      return;
    const action = searchKey ? 'global-search' :
        (e.shiftKey ? {g:'find-previous', a:'format-toolbar', i:'info', n: 'new-book', f: 'focus', s: 'star', p: 'pin', '|': 'sidebar', '\\': 'sidebar'} :
                      {j:'spaces', l:'app-lock', n: 'new-note', g: 'find-next', f: 'find', r:'replace', ',': 'settings', s: 'save'})[key];
    if (!action)
      return;
    if (menu) closeMenu(true);
    e.preventDefault();
    e.stopImmediatePropagation();
    if (action === 'global-search') {
      if (state.focus)
        focusMode();
      $('[data-action="search"]').focus();
      $('[data-action="search"]').select();
    } else if (action === 'save') {
      if (state.selected)
        drafts.flush(state.selected).catch(report);
    } else
      act(action).catch(report);
  }, true);
  window.addEventListener('lots-menu-action', event => {
    if (root.hidden || state.busy) return;
    // The Markdown source sheet and other dialogs still own their text edits.
    if (event.detail === 'undo' || event.detail === 'redo') {
      const source = $('.ln-dialog [data-source-history="' + event.detail + '"]');
      if (source) return source.click();
      // Undo belongs to the last list change until the caret is in a text field.
      if (event.detail === 'undo' && trashUndos.length && !document.activeElement?.closest('input,textarea,select,[contenteditable="true"],[aria-modal="true"]'))
        return runToastUndo().catch(report);
      return window.LotsEditor.menuHistory(event.detail);
    }
    if (root.querySelector('[aria-modal="true"]'))
      return;
    if (menu) closeMenu(true);
    if (event.detail === 'global-search') {
      if (state.focus)
        focusMode();
      $('[data-action="search"]').focus();
      $('[data-action="search"]').select();
    } else if (event.detail === 'save') {
      if (state.selected)
        drafts.flush(state.selected).catch(report);
    } else
      act(event.detail).catch(report);
  });
  // Keep keys inside the writing surface. The embedded stock UI has its own
  // document-level keymap and an independent selected notebook.
  for (const type of ['keydown', 'keyup', 'keypress'])
    root.addEventListener(type, e => e.stopPropagation());
  function setUpEditor() {
    let warnedId = null;
    drafts = window.LotsDrafts.create(api, {
      onStatus: editorStatus,
      onSaved(id, time, sent) {
        if (paneNote?.id===id) {
          paneNote.updatedAt=time;
          if (!drafts.pending(id)) paneIPC.send("lots:writing-pane",{message:"Saved on this Mac"});
        }
        const n = state.notes.find(n => n.id === id);
        if (!n || n.readOnly || n.trashed || n.updatedAt > time) return;
        if (state.selected === id && sent.body !== n.body && sent.body.includes(':/')) {
          const resourceRefs = /:\/[a-f0-9]{32}/gi;
          const previous = new Set((n.body || '').match(resourceRefs));
          if ((sent.body.match(resourceRefs) || []).some(ref => !previous.has(ref))) editor?.refreshAttachments();
        }
        Object.assign(n, {
          updatedAt: time,
          title: sent.title,
          body: sent.body,
          markupLanguage: sent.markupLanguage ?? n.markupLanguage
        });
        if (state.sync.configured && state.pendingIds && !state.pendingIds.has(id)) {
          state.pendingIds.add(id);
          state.pendingCount++;
        }
        ++saveRevision;
        warnedId = null;
      },
      onError(id, error) {
        if (paneNote?.id===id) paneIPC.send("lots:writing-pane",{message:error.message || "Save paused"});
        if (warnedId !== id) {
          warnedId = id;
          notify(
              (error.message || 'Save interrupted') + ' Use Settings → Recovery → Recover a draft for a separate copy.');
        }
      }
    });
    editor = window.LotsEditor.mount($('.ln-write'), {
      onChange(changes) {
        const row = state.notes.find(n => n.id === changes.id);
        if (!row || row.readOnly)
          return;
        if (fresh?.id === changes.id) fresh = null;
        if (row.id === state.selected) editedSelection = row.id;
        drafts.edit({...changes,origin:{book:row.notebookId,shared:!!row.shareId,shareId:row.shareId || ''}}, row.updatedAt);
        inspector?.refresh();
        clearTimeout(updateListTimer);
        updateListTimer = setTimeout(renderList, 180);
      },
      async onAttach() {
        const n = shownNote();
        if (!n || n.readOnly)
          return;
        try {
          const attachment = await api.pickRichAttachment(n.id);
          if (!attachment)
            return;
          if (state.selected === n.id)
            editor.insertAttachment(attachment);
          else
            notify('Reopen the note and attach the file again.');
        } catch (e) {
          report(e);
        }
      },
      resolveResource: id => api.resourceURL(id, state.selected),
      onOpenNote: findNote,
      async onProtectSource(id,body) {
        await drafts.flush(id);
        const current = rawNote();
        if (!current || current.id !== id || current.body !== body || current.readOnly || current.privacyLocked)
          throw Error('This note changed. Reopen it first.');
        await api.checkpointNoteVersion(id,current);
      },
      async onOpenReference(id,anchor) {
        try {
          if (!state.notes.some(n=>n.id===id)) {
            const snapshot=window.LotsPrivacy.filterSnapshot(await api.snapshot());
            const target=snapshot.notes.find(n=>n.id===id && !n.privacyLocked && !n.trashed);
            if (!target) return await api.openResource(id,state.selected);
            state.spaceId=prefs.spaceId=window.LotsOrganization.index(snapshot).spaceId(target.notebookId);
            stored(); await refresh(id,true);
          }
          findNote(id);
          if (anchor) requestAnimationFrame(()=> {
            const node=root.querySelector('.lon-rich [data-lon-anchor="'+CSS.escape(anchor)+'"]');
            if (state.selected !== id) return;
            if (node) window.LotsEditor.revealHeading(node); else notify('Heading not found in this note.');
          });
        } catch(error){report(error);}
      },
      onOpenExternal(url) {
        const link = /^lotsofnotes:\/\/(note|notebook)\/([a-f0-9]{32})\/?$/i.exec(url);
        if (link) return openAppLink(link[1].toLowerCase(),link[2].toLowerCase()).catch(report);
        return api.openExternal(url).catch(report);
      },
      onOpenResource: (id, noteId = state.selected) => api.openResource(id, noteId).catch(report)
    });
  }
  window.addEventListener('lots-privacy-change', () => {
    if (!drafts) return;
    refreshSerial++;
    resetTreeFilter();
    revealedNote = pendingBook = '';
    closeMenu(); inspector?.close(false);
    previews.clear(); thumbnails.clear(); observeImages?.disconnect();
    editedSelection = '';
    if (state.query) {
      state.query = '';
      searchStart = null;
      $('[data-action="search"]').value = '';
    }
    navigation.length = 0;
    historyIndex = -1;
    pathIndex.clear(); state.conflictCount = state.pendingCount = 0;
    state.linkSources = []; state.notes = []; state.notebooks = []; state.trashedNotebooks = []; openedVersion = '';
    clearTimeout(toastTimer);
    $('.ln-notice').hidden = true;
    $('.ln-notice').replaceChildren();
    reconcileUndo([]);
    $('.ln-toast').hidden = true;
    fresh = null; resetPicked();
    editor?.clear(); renderSidebar(); renderList(); renderEditor(); renderShelf();
    refresh(undefined, true).catch(report);
  });
  function scheduleRefresh() {
    if (root.hidden || document.hidden || state.busy || loadingView)
      return;
    loadingView = refresh().catch(report).finally(() => {
      loadingView = null;
    });
  }
  async function boot() {
    await api.ready;
    prefsKey = 'lots-ui-v1.' + encodeURIComponent(window.lotsDraftNamespace || 'primary');
    try {
      const saved = localStorage.getItem(prefsKey);
      prefs = JSON.parse(saved || '{}') || {};
      // Only a new library starts with a comfortable line length.
      if (saved === null) prefs.writing = window.LotsWritingSettings.starting();
      for (const id of prefs.stars || [])
        starred.add(id);
      for (const id of prefs.pins || [])
        pinned.add(id);
      state.closed = new Set(prefs.closed || []);
      prefs.compactList ??= true;
      state.spaceId = prefs.spaceId || 'personal';
      if (prefs.location) {
        const [view, bookId, tag, selected, savedId] = JSON.parse(prefs.location);
        if (view === 'saved-search') {
          const saved = window.LotsSearches.saved(prefs, state.spaceId).find(item => item.id === savedId);
          if (saved) {
            const target = searches.location(saved.scope);
            if (!target) state.view = 'unavailable';
            else {
              Object.assign(state, target, {query:saved.query, selected});
              $('[data-action="search"]').value = saved.query;
            }
          }
        }
        if (['all', 'quick', 'tasks', 'trash', 'shared', 'book', 'tag', 'shelf', 'templates'].includes(view))
          Object.assign(state, {view, book: bookId, tag, selected});
      }
    } catch {
      prefs = {};
    }
    covers = window.LotsCovers.open(prefsKey);
    covers.ready.then(() => { renderSidebar(); renderShelf(); }).catch(report);
    setUpEditor();
    finder = window.LotsFindReplace.mount($('.ln-find'), {
      getNote: shownNote, getBody: () => $('.ln-write:not([hidden]) .lon-rich')
    });
    writingSettings = window.LotsWritingSettings.mount(root, {
      get: () => prefs.writing, save: value => {
        const changeTutorials = !!value.showTutorials !== !!prefs.writing?.showTutorials;
        if (value.theme !== prefs.writing?.theme) {
          requestAnimationFrame(() => { updatePaneLimits(); revealSelection(); });
        }
        prefs.writing = value; stored();
        if (paneNote) paneIPC.send('lots:writing-pane', {action:'writing-settings', writing:value});
        if (changeTutorials) refresh().catch(report);
      },
      hasDraft: () => accessibleDrafts().length > 0,
      onAction: action => act(action).catch(report),
      onAccountChange: () => refresh().then(() => editor?.refreshAttachments()).catch(report)
    });
    inspector = window.LotsInspector.mount(root, {
      getNote: () => rawNote()?.privacyLocked ? null : shownNote(), getNotes: () => (state.linkSources || []).filter(n=>window.LotsPrivacy.canAccessNote(n.id,n.notebookId)).map(n => drafts.overlay(n)),
      openNote: async id => {
        try {
          if (!state.notes.some(n=>n.id===id)) {
            const target=state.linkSources?.find(n=>n.id===id);
            if (!target || !window.LotsPrivacy.canAccessNote(id,target.notebookId)) return;
            state.spaceId=prefs.spaceId=organization.spaceId(target.notebookId);
            stored(); await refresh(id,true);
          }
          findNote(id);
        } catch(error) {report(error);}
      }
    });
    for (const key of ['sidebar', 'list'])
      if (Number.isFinite(prefs[key + 'Width']))
        root.style.setProperty('--' + key + '-width', prefs[key + 'Width'] + 'px');
    updatePaneLimits();
    await refresh();
    root.dataset.ready = 'true';
    window.LotsClipper.start({
      openAppLink: (kind,id) => openAppLink(kind,id).catch(report),
      getNotebooks: () => state.notebooks,
      preferredNotebook: () => {
        const id = prefs.captureBooks?.[state.spaceId];
        return privateNotebook(book(id)) ? id : state.book;
      },
      ensureNotebook: async () => { const id = await defaultNotebook(); await refresh(); return id; },
      onSaved: async id => { await refresh(); findNote(id); }
    });
    if (accessibleDrafts().length)
      notify('Saved drafts are available under Settings → Recovery → Recover a draft.');
    window.addEventListener('focus', scheduleRefresh);
    document.addEventListener('visibilitychange', scheduleRefresh);
    window.addEventListener('lots-sync-state', event => {
      state.sync.running = event.detail;
      // Starting a retry does not prove that the preceding failure has cleared.
      renderSyncButton();
      if (!event.detail) {
        if (loadingView) loadingView.then(scheduleRefresh);
        else scheduleRefresh();
      }
    });
    setInterval(async () => {
      if (document.hidden || root.hidden || state.busy || loadingView) return;
      const token = await api.changeToken?.();
      if (token == null || token !== snapshotToken) scheduleRefresh();
    }, 30000);
    const sweep = () => api.sweepAttachmentCache().catch(() => {});
    setTimeout(sweep, 30000);
    setInterval(sweep, 60 * 60 * 1000);
  }
  function offerStartupDetails(text) {
    const empty = $('.ln-empty');
    empty.hidden = false;
    empty.replaceChildren();
    const message = document.createElement('strong');
    message.textContent = text;
    const details = document.createElement('button');
    details.className = 'ln-button';
    details.textContent = 'Retry';
    details.onclick = () => location.reload();
    empty.append(message, details);
  }
  const slowStartup = setTimeout(() => {
    if (state.busy)
      offerStartupDetails('Waiting for the local profile…');
  }, 15000);
  boot()
      .catch(error => {
        offerStartupDetails('The writing workspace could not open');
        report(error);
      })
      .finally(() => clearTimeout(slowStartup));
})();
