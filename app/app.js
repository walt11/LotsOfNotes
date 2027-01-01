// Main window for LotsOfNotes. Native Joplin workflows remain available from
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
  function chosenCover(id) {
    const entry = organization?.entries.get('cover.' + id);
    const style = entry ? entry.v : prefs.colors?.[id];
    return coverStyles.has(style) ? style : undefined;
  }
  function coverStyle(id) {
    return chosenCover(id) || colors[(parseInt(id.slice(0, 3), 16) || 0) % colors.length];
  }
  function coverPhoto(id) {
    const entry = organization?.entries.get('cover.'+id);
    if (!entry) return covers?.image(id) || '';
    return !entry.d && typeof entry.v === 'string' && entry.v.length <= 2000000 ? window.LotsCovers.markup(entry.v) : '';
  }
  function coverMarkup(style, photo = '') {
    if (!coverStyles.has(style)) style = 'blue';
    const design = !photo && !colors.includes(style);
    const image = design ? '<img class="ln-cover-design" alt="" draggable="false" src="lots/covers/' + style + '.webp">' : photo;
    return '<span class="ln-cover" aria-hidden="true" data-color="' + style + '">' + image + '</span>';
  }

  async function pickCover(id) {
    const store = covers;
    await store.ready;
    const canEdit = () => store === covers && !root.hidden && book(id) && !book(id).privacyLocked;
    if (!canEdit() || id !== state.book) return;
    const current = coverPhoto(id);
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
        const value = style === 'custom' ? pending : coverStyles.has(style) && style;
        if (!value) return;
        await api.organization.cover(id, value);
        await refresh();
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
    if (!current && !chosenCover(id) && !checked?.matches(':focus-visible')) {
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
    const text = rich ? api.textFromHtml(body) :
                        body.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
                            .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
                            .replace(/(^|\n)\s{0,3}[#>*-]+\s?/g, ' ')
                            .replace(/[*_`~]/g, '');
    let imageId, hasTask;
    if (rich && !/<img|<input|joplin-checklist|data-checked|data-list/i.test(body)) hasTask = false;
    else if (rich) {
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
  const notePin = id => pinned.has(id) ? '<span class="ln-note-pin" role="img" aria-label="Pinned" title="Pinned">' + icon('pinned') + '</span>' : '';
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
    closed: new Set(),
    expandedBooks: new Set(),
    focus: false,
    sidebar: true,
    drawer: false,
    busy: true
  };
  let organization, inspector, writingSettings, finder, covers, editor, drafts, openedVersion = '', menu = null, updateListTimer;
  let refreshSerial = 0, saveRevision = 0, loadingView = null, snapshotToken = null;
  const navigation = [];
  const narrow = window.matchMedia('(max-width: 939px)');
  const searches = window.LotsSearches;
  const PAGE_SIZE = 140;
  let searchStart = null, editedSelection = '';
  let historyIndex = -1;
  let visitingHistory = false;
  const root = document.createElement('main');
  root.id = 'lots-app';
  root.setAttribute('aria-label', 'LotsOfNotes');
  root.innerHTML = '<header class="ln-titlebar" aria-label="Workspace toolbar">' +
      button('sidebar', 'sidebar', 'Hide sidebar') +
      '<div class="ln-history" aria-label="Note navigation">' + button('history-back', 'back', 'Go back') +
      button('history-forward', 'chevron', 'Go forward') + '</div>' +
      '<label class="ln-search">' + icon('search') +
      '<input type="search" placeholder="Search" aria-label="Search current space" data-action="search" autocomplete="off" spellcheck="false"></label>' +
      button('filters', 'filter', 'Choose search location and filters') +
      '<div class="ln-title-spacer"></div>' + button('sync', 'sync', 'Set up synchronization') +
      '<button class="ln-sync-status" type="button" data-action="sync-status" aria-live="polite"></button>' +
      '<div class="ln-compose-group" role="group" aria-label="Create a note">' +
      '<button type="button" class="ln-compose" data-action="new-note" title="New note (⌘N)">' + icon('compose') + 'New Note</button>' +
      '<button type="button" data-action="compose-options" title="More ways to create a note" aria-label="More ways to create a note">' +
      icon('down') + '</button></div>' +
      button('settings', 'settings', 'Settings (⌘,)') + '</header>' +
      '<aside class="ln-sidebar" aria-label="Library"><div class="ln-space">' +
      '<button class="ln-space-switch" data-action="spaces" aria-label="Switch space (⌘J)" title="Switch space (⌘J)">' +
      '<span class="clip" data-space-label>Personal</span>' + icon('down') + '</button>' +
      button('library-menu', 'more', 'Library actions') + '</div>' +
      '<nav class="ln-side-scroll" aria-label="Notebooks and shortcuts"></nav>' +
      '<div class="ln-resizer" data-resize="sidebar" tabindex="0" role="separator" aria-orientation="vertical" aria-label="Resize notebook pane"></div></aside>' +
      '<section class="ln-list" aria-label="Note list"><div class="ln-listbar">' +
      button('parent-book','back','Parent notebook','ln-parent-book') + '<span class="ln-list-title clip">All Notes</span>' + button('book-path','down','Notebook path','ln-path-picker') +
      '<button type="button" class="ln-empty-trash" data-action="empty-trash" hidden>Empty Trash…</button>' +
      '<span class="ln-search-shortcut" style="margin-left:auto" hidden></span>' + button('toggle-density', 'list', 'List appearance') + button('sort', 'sort', 'Sort notes') +
      '<span class="ln-book-shortcut" hidden>' + button('book-actions','more','Notebook actions') + '</span></div>' +
      '<div class="ln-chips" role="group" aria-label="Search filters" hidden></div>' +
      '<div class="ln-outside" hidden><span role="status">Outside these results</span>' +
      '<button type="button" data-action="show-notebook">Show in notebook</button></div>' +
      '<div class="ln-results" tabindex="-1"></div><div class="ln-listfoot"></div><div class="ln-resizer" data-resize="list" tabindex="0" role="separator" aria-orientation="vertical" aria-label="Resize notes list"></div></section>' +
      '<section class="ln-editorpane" aria-label="Note editor"><div class="ln-editorbar"><div class="ln-actions"></div></div>' +
      '<div class="ln-find" hidden></div>' +
      '<div class="ln-write" hidden></div><div class="ln-empty"><strong>Opening your notebooks…</strong></div></section>' +
      '<section class="ln-shelf" aria-label="Notebook gallery" hidden></section>' +
      '<div class="ln-toast" role="status" hidden></div><div class="ln-toast ln-undo" role="status" hidden></div>';
  document.body.append(root);
  document.getElementById('react-root')?.setAttribute('inert', '');
  window.lotsSetShellActive?.(true);
  const paneIPC = typeof require === "function" ? require("electron").ipcRenderer : null;
  if (paneIPC && process.resourcesPath) {
    const helper = require('path').join(process.resourcesPath,'..','MacOS','LotsAttachmentPreview');
    require('child_process').execFile(helper,['--font-families'],{timeout:8000},(error,result)=>{
      if (error) return;
      try { window.LotsFonts.set(JSON.parse(result)); }
      catch { return; }
      window.dispatchEvent(new Event('lots-fonts-ready'));
    });
  }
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
      drafts.edit({...change,origin:{book:n.notebookId,shared:false}},n.updatedAt,n);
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
  document.title = 'LotsOfNotes';
  function offerFilingUndo(previous, location, space, trashed) {
    const home = previous.notebookId;
    const row = state.notes.find(item=>item.id===previous.id);
    if (!row || row.trashed!==trashed || space!==state.spaceId || row.shareId || row.conflict ||
        row.privacyLocked || row.protected || !privateNotebook(book(home)) ||
        !privateNotebook(book(row.notebookId)) || (!trashed && home===row.notebookId)) return;
    const {id,updatedAt,deletedAt,notebookId} = row;
    notify(trashed ? 'Moved to Trash' : 'Moved to '+pretty(book(notebookId).title),async () => {
      if (!trashed) await drafts.flush(id);
      const live = state.notes.find(item=>item.id===id);
      if (space!==state.spaceId || !live || live.privacyLocked || live.protected || live.shareId ||
          live.updatedAt!==updatedAt || live.deletedAt!==deletedAt || live.notebookId!==notebookId ||
          !privateNotebook(book(home)) || !privateNotebook(book(notebookId)))
        throw Error('The note changed. Review its current location before moving it again.');
      if (trashed) await api.restoreNote(id,{deletedAt,updatedAt,notebookId});
      else await api.saveNote(id,{notebookId:home},updatedAt);
      await refresh(id,true);
      if (state.spaceId===space && permittedScope(location)) restoreLocation(location);
    });
  }
  function notify(message, undo) {
    const toast = $(undo ? '.ln-undo' : '.ln-toast');
    toast.textContent = String(message);
    if (typeof undo === 'function') {
      const action = document.createElement('button');
      action.textContent = 'Undo';
      action.title = 'Undo filing (⌥⌘Z)';
      action.setAttribute('aria-keyshortcuts','Alt+Meta+Z');
      action.onclick = () => {
        if (toast.hidden || action.disabled) return;
        action.disabled = true;
        toast.hidden = true;
        undo().catch(report);
      };
      toast.append(action);
    }
    toast.hidden = false;
    clearTimeout(toast.hideTimer);
    toast.hideTimer = setTimeout(() => {
      toast.hidden = true;
      toast.replaceChildren();
    }, undo ? 12000 : 4700);
  }
  window.addEventListener('keydown',event=>{
    if (!event.metaKey || !event.altKey || event.code!=='KeyZ' || menu || root.querySelector('[aria-modal="true"]')) return;
    const action = $('.ln-toast:not([hidden]) button');
    if (action) { event.preventDefault(); event.stopImmediatePropagation(); action.click(); }
  },true);
  function report(error) {
    console.warn('[LotsOfNotes]', error?.message || 'Action failed');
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
    if (keys.has('is:uncategorized')) {
      const home=pathIndex.get(n.notebookId);
      if (!home || home.shared || home.parentId || home.title!=='Inbox' || notebookIds(n).length!==1) return false;
    }
    if (keys.has('is:today') && new Date(n.editedAt || n.updatedAt).toDateString()!==new Date().toDateString()) return false;
    if (keys.has('is:untagged') && n.tags?.length) return false;
    if (keys.has('is:published') && sidebarValue('published.'+n.id)!=='1') return false;
    if (words.some(w=>w.startsWith('tag:'))) {
      const tags=(n.tags||[]).map(t=>t.toLocaleLowerCase().normalize('NFD').replace(/\p{M}+/gu,''));
      if (!words.filter(w=>w.startsWith('tag:')).every(w=>tags.includes(w.slice(4).replaceAll('%20',' ')))) return false;
      words=words.filter(w=>!w.startsWith('tag:'));
    }
    if (keys.has('is:pinned') && !pinned.has(n.id)) return false;
    if (keys.has('is:starred') && !starred.has(n.id)) return false;
    if (keys.has('is:conflict') && !n.conflict) return false;
    if (keys.has('is:pending') && !(drafts.pending(n.id) || state.pendingIds?.has(n.id))) return false;
    if (keys.has('is:task') && !preview(n).hasTask) return false;
    if (keys.has('has:attachment') && !hasAttachment(n)) return false;
    if (!words.length) return true;
    const entry = preview(n);
    entry.folded ??= searches.scan(entry.text);
    return searches.includes(words,[n.title,...entry.labels,...(n.tags || []),path],entry.folded);
  }
  function visibleNotes(query, viewState=state) {
    query ??= searches.parse(viewState.query);
    if (isShelf(viewState.view) || viewState.view === 'unavailable')
      return [];
    const manual = viewState.view==='book' && !searches.hasSort(prefs,viewState) && organization?.entries.get('order.'+viewState.book);
    const ranks = new Map((typeof manual?.v==='string' ? manual.v.split(',') : []).map((id,i)=>[id,i]));
    const compare=window.LotsSearches.comparator(window.LotsSearches.sort(prefs,viewState),pinned);
    return viewState.notes.filter(n => viewState.view === 'trash' ? n.trashed : !n.trashed)
        .map(n => n.privacyLocked ? n : drafts.overlay(n))
        .filter(n => {
          if (n.privacyLocked && (viewState.view !== 'book' || viewState.query)) return false;
          if (viewState.view !== 'trash' && viewState.templateFolders.has(n.notebookId) !== (viewState.view === 'templates')) return false;
          if (viewState.view === 'book' && !notebookIds(n).includes(viewState.book))
            return false;
          if (viewState.view === 'conflicts' && !n.conflict) return false;
          if (viewState.view === 'pending' && (n.protected || n.conflict || !(drafts.pending(n.id) || viewState.pendingIds?.has(n.id)))) return false;
          if (viewState.view === 'attachments' && (n.protected || !hasAttachment(n))) return false;
          if (viewState.view === 'quick' && !starred.has(n.id))
            return false;
          if (viewState.view === 'tasks' && !preview(n).hasTask)
            return false;
          if (viewState.view === 'tag' && !(n.tags || []).includes(viewState.tag))
            return false;
          return !viewState.query || matchesQuery(n, query);
        })
        .sort((a,b)=>pinned.has(a.id)!==pinned.has(b.id)?compare(a,b):((ranks.get(a.id)??Infinity)-(ranks.get(b.id)??Infinity))||compare(a,b));
  }
  const disclosure = (id, label) => '<button class="ln-fold" data-section="'+escape(id)+
      '" aria-label="'+escape((state.closed.has(id)?'Expand ':'Collapse ')+label)+'" aria-expanded="'+!state.closed.has(id)+'">'+
      icon(state.closed.has(id)?'chevron':'down')+'</button>';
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
  function sidebarValue(key) {
    const entry = organization?.entries.get(key);
    return !entry?.d && typeof entry?.v === 'string' ? entry.v : '';
  }
  function sidebarOrder(items, key, id) {
    const rank = new Map(sidebarValue(key).split(',').map((v,i)=>[v,i]));
    return items.slice().sort((a,b)=>(rank.get(id(a))??Infinity)-(rank.get(id(b))??Infinity));
  }
  // Use the same personal, top-level Inbox as capture. Do not rewrite
  // synchronized ranks or promote nested and shared namesakes.
  function isInbox(b) {
    return !b.parentId && !b.shared && !b.shareId && !b.privacyLocked && b.title === 'Inbox';
  }
  const inboxFirst = (a,b) => Number(isInbox(b)) - Number(isInbox(a));
  function orderedChildren(books, parent) {
    const ordered = sidebarOrder(books.filter(b=>sidebarValue('muted.'+b.id)!=='1')
      .sort((a,b)=>a.title.localeCompare(b.title)), 'tree.'+(parent||state.spaceId), b=>b.id);
    return parent ? ordered : ordered.sort(inboxFirst);
  }
  function sidebarOrganizer() {
    const space = state.spaceId;
    const groups = new Map();
    const ids = new Set(state.notebooks.map(b=>b.id));
    for (const b of state.notebooks.filter(b=>!b.privacyLocked)) {
      const key = 'tree.'+(ids.has(b.parentId)?b.parentId:space);
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push({id:b.id,label:notebookPath(b.id),view:'book',target:b.id,fixed:isInbox(b)});
    }
    const used = new Set(state.notes.filter(n=>!n.trashed && !n.privacyLocked).flatMap(n=>n.tags||[]));
    groups.set('labels.'+space,[...used].filter(t=>tagIds.has(t)).map(t=>({id:tagIds.get(t),label:'#'+t,view:'tag',target:t})));
    const close = modal('Organize sidebar','<input type="search" placeholder="Find notebook or tag" aria-label="Find notebook or tag"><div class="ln-arrange"></div>','Done');
    const panel = root.querySelector('.ln-arrange'), search = panel.previousElementSibling;
    let moving, busy = false;
    async function save(key,value) {
      if (busy || space !== state.spaceId) return;
      busy = true;
      try { await api.organization.preference(key,value); await refresh(); draw(); }
      catch (err) { report(err); } finally { busy = false; }
    }
    function draw() {
      panel.replaceChildren();
      for (const [key,items] of groups) {
        const rows = sidebarOrder(items.sort((a,b)=>a.label.localeCompare(b.label)),key,b=>b.id);
        rows.sort((a,b)=>Number(!!b.fixed)-Number(!!a.fixed));
        function move(from,to) {
          if (from===to || !rows[from] || !rows[to] || rows[from].fixed || rows[to].fixed) return;
          const order = rows.map(b=>b.id);
          order.splice(to,0,order.splice(from,1)[0]);
          const visible = new Set(order);
          let i = 0;
          const prior = sidebarValue(key).split(',').filter(x=>/^[a-f0-9]{32}$/.test(x));
          const merged = [...new Set(prior)].map(x=>visible.has(x)?order[i++]:x);
          save(key,merged.concat(order.slice(i)).join(','));
        }
        rows.forEach((b,index)=>{
          if (!b.label.toLowerCase().includes(search.value.toLowerCase())) return;
          const row = document.createElement('div');
          row.draggable = !b.fixed;
          row.ondragstart = e=>{ moving={key,index}; e.dataTransfer.setData('text/plain','Move sidebar entry'); };
          row.ondragend = ()=>{ moving=null; };
          row.ondragover = e=>{ if(!b.fixed && moving?.key===key) e.preventDefault(); };
          row.ondrop = e=>{ e.preventDefault(); if(moving?.key===key) move(moving.index,index); moving=null; };
          function add(text,fn,disabled=false) {
            const btn = document.createElement('button');
            btn.type='button'; btn.textContent=text; btn.onclick=fn; btn.disabled=disabled; row.append(btn);
          }
          add(b.label,()=>{close(); selectView(b.view,b.target);});
          add('↑',()=>move(index,index-1),!index || b.fixed || rows[index-1].fixed);
          add('↓',()=>move(index,index+1),b.fixed || index===rows.length-1);
          const hidden=sidebarValue('muted.'+b.id)==='1';
          add(hidden?'Show':'Hide',()=>save('muted.'+b.id,hidden?undefined:'1'));
          panel.append(row);
        });
      }
    }
    search.oninput=draw; draw();
  }
  function batchTags() {
    const writable = n => !n.trashed && !n.privacyLocked && !n.readOnly && !n.conflict && !state.templateFolders.has(n.notebookId);
    const names = [...new Set(state.notes.filter(writable).flatMap(n=>n.tags||[]))].sort();
    const scope = state.spaceId;
    let rows = [], retry = false;
    modal('Manage tags','<label>Action<select name="mode"><option value="add">Add to selected</option><option value="remove">Remove from selected</option><option value="rename">Rename across library</option><option value="delete">Delete across library</option></select></label>'+
      '<label>Existing tag<select name="old">'+names.map(t=>'<option>'+escape(t)+'</option>').join('')+'</select></label>'+
      '<label>New tag<input name="name"></label><p role="status" data-tag-result></p>'+
      '<div data-tag-rows style="max-height:32vh;overflow:auto;overflow-wrap:anywhere"></div>',
      'Apply', async data=>{
        if (scope!==state.spaceId) throw Error('Space changed. Reopen Manage tags.');
        const mode=data.get('mode'), title=data.get('name').trim(), old=data.get('old');
        const add=mode==='add', selected=new Set(data.getAll('ids'));
        if ((add || mode==='rename') && (!title || (!add && title.toLowerCase()===old?.toLowerCase())))
          throw Error('Choose a new tag name.');
        const id=tagIds.get(old);
        if (!add && !id) throw Error('Refresh tags and try again.');
        if (mode==='rename' || mode==='delete') {
          if (!rows.length) throw Error('No affected notes.');
          const verb = mode==='rename' ? 'Rename “'+old+'” to “'+title+'”' : 'Delete “'+old+'”';
          if (!window.confirm(verb+' on '+rows.length+' notes across all spaces?')) return;
          await api.manageTag(id,old,mode==='rename'?title:null,rows.map(n=>n.id));
          if (state.view==='tag' && state.tag===old) selectView('all');
          await refresh();
          return;
        }
        const targets=rows.filter(n=>selected.has(n.id) && (add || n.tags?.includes(old)));
        if (!targets.length) throw Error('No matching notes selected.');
        const completed=[];
        for (const n of targets) {
          try {
            const current=state.notes.find(row=>row.id===n.id);
            if (!current || !writable(current) || (!add && (!current.tags?.includes(old) || tagIds.get(old)!==id)))
              throw Error('Note or tag changed. Review the selection.');
            await api.changeTag(n.id,add ? {title} : {id},add);
            completed.push(pretty(n.title));
            const box = boxes.get(n.id);
            if (box) { box.checked=false; box.disabled=true; }
          } catch (error) {
            retry=true;
            submit.textContent='Retry remaining';
            status.textContent='Completed '+completed.length+' · Failed 1 · Untouched '+(targets.length-completed.length-1)+
              '. Failed on “'+pretty(n.title)+'”. Remaining notes stay selected.'+
              (completed.length ? ' Completed — '+completed.join(', ') : '');
            await refresh();
            throw error;
          }
        }
        await refresh();
        notify('Updated tags on '+targets.length+' notes.');
      });
    const form=root.querySelector('.ln-dialog');
    const {mode,old,name}=form.elements;
    const list=form.querySelector('[data-tag-rows]'), status=form.querySelector('[data-tag-result]');
    const submit=form.querySelector('[type=submit]'), boxes=new Map();
    function draw() {
      const bulk=['rename','delete'].includes(mode.value);
      const add=mode.value==='add';
      old.parentElement.hidden=add;
      name.parentElement.hidden=!add && mode.value!=='rename';
      rows=(bulk ? state.linkSources : state.notes.filter(writable)).filter(n=>add || n.tags?.includes(old.value));
      list.replaceChildren();
      boxes.clear();
      retry=false;
      status.textContent=bulk ? rows.length+' affected across all spaces' : 'Choose notes in '+state.spaceTitle;
      if (!rows.length) status.textContent='No matching notes.';
      const groups=new Map();
      for (const n of rows) {
        const space=organization.spaceId(n.notebookId);
        if (!groups.has(space)) groups.set(space,[]);
        groups.get(space).push(n);
      }
      for (const [space,notes] of groups) {
        if (bulk) {
          const heading=document.createElement('h3');
          heading.textContent=organization.spaces.find(s=>s.id===space)?.title || 'Personal';
          list.append(heading);
        }
        for (const n of notes) {
          const row=document.createElement(bulk ? 'p' : 'label');
          if (!bulk) {
            const box=document.createElement('input');
            box.type='checkbox'; box.name='ids'; box.value=n.id;
            boxes.set(n.id,box);
            row.append(box);
          }
          row.append(pretty(n.title)+' · '+notebookPath(n.notebookId));
          list.append(row);
        }
      }
      submit.disabled=!rows.length;
      submit.textContent=bulk ? (mode.value==='delete'?'Delete':'Rename')+' “'+old.value+'” on '+rows.length+' notes' : 'Apply';
    }
    mode.onchange=old.onchange=draw;
    name.oninput=()=>{ if (retry) draw(); };
    draw();
  }
  function renderSidebar() {
    const restore = preserveRowFocus($('.ln-side-scroll'));
    const search = $('[data-action="search"]');
    search.placeholder = 'Search in ' + searchScope();
    search.title = search.placeholder + ' (⌘G)';
    search.setAttribute('aria-label',search.placeholder);
    $('[data-space-label]').textContent = state.spaceTitle || 'Personal';
    const nav = (action, symbol, label, count, selected = state.view === action) => '<button class="ln-nav ' +
        (selected ? 'selected' : '') + '" data-action="' + action + '" aria-current="' +
        (selected ? 'page' : 'false') + '">' + icon(symbol) + '<span class="clip">' + escape(label) +
        '</span>' + (count ? '<span class="count">' + count + '</span>' : '') + '</button>';
    const group = (id, label, main, add = '') => '<div class="ln-group">' +
        disclosure(id,label) + main + add + '</div>';
    const counts = noteCounts();
    const groups = new Map();
    const ids = new Set(state.notebooks.map(b => b.id));
    for (const item of state.notebooks) {
      const parent = ids.has(item.parentId) ? item.parentId : '';
      if (!groups.has(parent))
        groups.set(parent, []);
      groups.get(parent).push(item);
    }
    const visited = new Set();
    const style = prefs.writing?.tree || 'classic';
    const path = new Set();
    if (style === 'explorer' && state.view === 'book') {
      for (let item = pathIndex.get(state.book); item && !item.privacyLocked && !path.has(item.id);
           item = pathIndex.get(item.parentId)) path.add(item.id);
    }
    const folder = '<svg class="ln-tree-folder" aria-hidden="true" viewBox="0 0 24 24">' +
      '<path d="M2 7V5q0-1 2-1h5l2 3h9q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V7h20"/></svg>';
    function tree(parent, depth, family = 0, lines = []) {
      return orderedChildren(groups.get(parent) || [], parent)
          .map((b, index, siblings) => {
            if (visited.has(b.id))
              return '';
            visited.add(b.id);
            const child = groups.has(b.id), closed = !state.expandedBooks.has(b.id);
            const selected = state.view === 'book' && b.id === state.book;
            const tone = depth ? family : (parseInt(b.id.slice(0,3),16) || 0) % 6;
            let cover;
            if (b.privacyLocked) cover = icon('lock');
            else if (style === 'classic' || style === 'premium') {
              const photo = coverPhoto(b.id), color = chosenCover(b.id);
              cover = style === 'premium' ? coverMarkup(color || coverStyle(b.id),photo) :
                color || photo ? coverMarkup(color,photo) : icon('book');
            } else if (style === 'native' || (child && style !== 'color')) cover = folder;
            else cover = icon(child ? 'books' : style === 'explorer' ? 'notes' : 'book');
            if (style === 'color') cover = '<span class="ln-tree-badge">' + cover + '</span>';
            // Each bit records whether a branch continues below this sibling.
            const guides = depth && ['minimal','explorer','color'].includes(style)
              ? [...lines, index < siblings.length-1].slice(-4) : [];
            const strokes = guides.map((continues, level) => {
              const tip = level === guides.length-1;
              if (!tip && !continues) return '';
              return '<span aria-hidden="true" class="ln-guide' + (tip ? ' tip' : '') +
                (!continues ? ' end' : '') + '" style="--level:' + level + '"></span>';
            }).join('');
            return '<div class="ln-bookrow' + (child ? ' branch' : '') + (path.has(b.id) ? ' on-path' : '') +
                '" data-family="' + tone + '" style="--depth:' + Math.min(depth,9) + '">' + strokes +
                (child ? '<button class="disclose" data-section="' + escape(b.id) +
                         '" aria-label="Toggle subnotebooks in ' + escape(pretty(b.title)) + '" aria-expanded="' + !closed + '">' +
                         icon(closed ? 'chevron' : 'down') + '</button>' :
                         '') +
                '<button class="ln-nav ' + (selected ? 'selected' : '') +
                '" aria-current="' + (selected ? 'page' : 'false') +
                '" data-book-id="' + escape(b.id) + '" title="' + escape(notebookPath(b.id) || b.title) + '">' +
                cover + '<span class="clip">' + escape(pretty(b.title)) + '</span>' +
                (b.shared ? icon('people') : '') +
                (selected || !counts.get(b.id) ? '' : '<span class="count">' + counts.get(b.id) + '</span>') + '</button>' +
                (selected && !b.privacyLocked ?
                  button('book-actions','more','Notebook actions','ln-book-options') : '') +
                '</div>' + (!closed ? tree(b.id, depth + 1, tone, guides) : '');
          })
          .join('');
    }
    const tags = [...new Set(state.notes.filter(n => !n.trashed && !n.privacyLocked && !state.templateFolders.has(n.notebookId)).flatMap(n => n.tags || []))].sort();
    const quickLinks = state.notes.filter(n => starred.has(n.id) && !n.trashed && !n.privacyLocked && !state.templateFolders.has(n.notebookId))
                           .sort((a, b) => a.title.localeCompare(b.title));
    const shortcuts =
        quickLinks.slice(0, 8)
            .map(
                n => '<button class="ln-nav ln-subnav" data-quick-note="' + escape(n.id) + '" title="' + escape(pretty(n.title)) + '">' +
                    notePin(n.id) + '<span class="clip">' + escape(pretty(n.title)) + '</span></button>')
            .join('');
    const tagLinks = sidebarOrder(tags.filter(t=>sidebarValue('muted.'+tagIds.get(t))!=='1'),'labels.'+state.spaceId,t=>tagIds.get(t)).map(t => '<button class="ln-nav ln-subnav ' +
        (state.view === 'tag' && state.tag === t ? 'selected' : '') + '" data-tag="' + escape(t) + '">' +
        icon('tags') + '<span class="clip">' + escape(t) + '</span></button>').join('');
    const current = activeSearch();
    const shortcutsByQuery = searches.saved(prefs, state.spaceId).map(item => {
      const view=searches.location(item.scope);
      const count=view && permittedScope(view) ? visibleNotes(searches.parse(item.query),{...state,...view,query:item.query}).length : null;
      return '<button class="ln-nav ln-subnav ' + (current?.id === item.id ? 'selected' : '') +
      '" data-saved-search="' + escape(item.id) + '" aria-current="' + (current?.id === item.id ? 'page' : 'false') +
      '" title="' + escape(item.query) + '">' + icon('search') + '<span class="clip">' + escape(item.name) + '</span>' +
      (count===null?'':'<small>'+count+'</small>')+'</button>';}).join('');
    const quick = nav('quick','star','Quick Access');
    $('.ln-side-scroll').innerHTML =
        group('filters','All Notes',nav('all','notes','All Notes',state.notes.filter(n=>!n.trashed && !n.privacyLocked && !state.templateFolders.has(n.notebookId)).length)) +
        (state.closed.has('filters') ? '' :
          nav('tasks','tasks','To-do').replace('class="ln-nav ', 'class="ln-nav ln-subnav ')) +
        group('smart','Smart notebooks','<button class="ln-nav" data-section="smart">'+icon('search')+'<span>Smart notebooks</span></button>',
          button('new-smart','new-book','New smart notebook','ln-group-add')) +
        (state.closed.has('smart')?'':shortcutsByQuery) +
        group('shortcuts','Quick Access',quick) + (state.closed.has('shortcuts') ? '' : shortcuts) +
        group('notebooks','Notebooks',nav('shelf','books','Notebooks'),
          button('new-book','new-book','New notebook (⇧⌘N)','ln-group-add')) +
        (state.closed.has('notebooks') ? '' : tree('',0) +
          (path.size ? '<div class="ln-tree-path">' + escape(notebookPath(state.book)) + '</div>' : '')) +
        (tags.length ? '<div class="ln-group">' + disclosure('tags','Tags') + '<button class="ln-nav" data-section="tags" aria-expanded="' +
        !state.closed.has('tags')+'">'+icon('tags')+'<span>Tags</span></button></div>' + (state.closed.has('tags') ? '' : tagLinks) : '') +
        nav('shared','shared','Shared Notebooks') +
        (state.sync.pendingInvitations ? nav('invitations','envelope','Invitations',state.sync.pendingInvitations) : '') +
        (state.conflictCount ? nav('conflicts','copy','Conflict copies',state.conflictCount) : '') +
        nav('templates','copy','Templates') + nav('trash','trash','Trash');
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
      state.busy ? 'Opening…' : !state.sync.configured ? 'Sync off' :
      !state.pendingKnown ? 'Check sync' :
      state.lastSync ? 'Synced '+new Date(state.lastSync).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}) :
      'Sync status';
    const summary = localError ? 'Local save paused' :
      state.sync.running ? 'Sync in progress' :
      paused && pending && !waiting ? 'Saved on this Mac · Upload paused' :
      paused ? 'Sync paused' : waiting ? 'Saving drafts on this Mac' :
      pending ? 'Saved on this Mac · Waiting to upload' :
      !state.sync.configured ? 'Saved on this Mac · Sync off' :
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
    const health=window.LotsHealthSync?.();
    const lines=[complete];
    if (health?.running) {
      lines.push(health.read+' of '+health.total+' known items checked · '+health.sent+' uploaded · '+health.received+' downloaded');
      if (health.stalled) lines.push('No progress for three minutes. You can stop and retry safely.');
      else if (health.read>=5 && health.started && health.total>health.read) {
        const seconds=(Date.now()-health.started)*(health.total-health.read)/health.read/1000;
        if (seconds>0) lines.push('About '+Math.ceil(seconds)+'s left in this batch');
      }
    } else if (health?.retryAt) lines.push('Automatic retry after '+new Date(health.retryAt).toLocaleTimeString());
    panel.querySelector('small').textContent = state.sync.configured ? lines.join(' · ') : '';
    const choices = [
      ['review-deletion',health?.pending && !state.sync.running && 'Review '+health.pending.count+' deletions'],
      ['stop-sync',health?.stalled && 'Stop stalled sync'],
      ['check-versions',state.sync.configured && !state.sync.running && !health?.pending && 'Check server copies…'],
      ['sync-log',health?.events.length && 'Recent sync activity…'],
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
  function parentNotebook() {
    if (state.view !== 'book') return null;
    const child = book(state.book);
    if (!child?.parentId || child.privacyLocked || child.parentId === child.id) return null;
    const parent = book(child.parentId);
    return parent && !parent.privacyLocked ? parent : null;
  }
  function subnotebookList() {
    if (state.view !== 'book' || state.query.trim() || !book(state.book) || book(state.book).privacyLocked) return '';
    const children = orderedChildren(state.notebooks.filter(b=>b.parentId===state.book && b.id!==state.book),state.book);
    if (!children.length) return '';
    if (state.closed.has('subnotebooks.' + state.book)) return '';
    const counts = noteCounts();
    return '<div class="ln-subbooks" role="group" aria-label="Subnotebooks">' + children.map(b=>{
      const count = counts.get(b.id) || 0;
      const cover = b.privacyLocked ? icon('lock') : coverMarkup(coverStyle(b.id),coverPhoto(b.id));
      return '<button class="ln-subbook" data-book-id="'+escape(b.id)+'">'+cover+
        '<span>'+escape(pretty(b.title))+'</span>'+(b.shared ? icon('people') : '')+
        (b.privacyLocked ? '' : '<small aria-label="'+count+(count===1?' note':' notes')+'">'+count+'</small>')+
        icon('chevron')+'</button>';
    }).join('') + '</div>';
  }
  function rowTitle(title,words) {
    if (!prefs.compactList || words.length || title.length < 28) return highlightMatch(title,words);
    // Split on whitespace so a long project prefix cannot hide a distinguishing suffix.
    const tail = title.match(/\s+\S.{0,13}$/u);
    if (!tail || tail.index < 12) return escape(title);
    return '<span class="ln-title-start">'+escape(title.slice(0,tail.index))+'</span><span class="ln-title-end">'+escape(tail[0])+'</span>';
  }
  function highlightMatch(text,words) {
    const hits = words.slice(0,32).filter(w=>!w.startsWith('tag:')).map(w=>w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
    if (!hits.length) return escape(text);
    return text.split(new RegExp('('+hits.join('|')+')','iu')).map((s,i)=>
      i%2 ? '<mark>'+escape(s)+'</mark>' : escape(s)).join('');
  }
  function renderList(matches) {
    const query = searches.parse(state.query);
    const visible = matches ?? visibleNotes(query);
    if (editedSelection !== state.selected) editedSelection = '';
    $('.ln-outside').hidden = !keepEditing() || visible.some(n=>n.id===state.selected);
    const parent = parentNotebook();
    const back = $('.ln-parent-book');
    back.hidden = !parent;
    const pathButton = $('.ln-path-picker');
    pathButton.hidden = !parent;
    pathButton.title = parent ? 'Notebook path · '+notebookPath(state.book,true) : 'Notebook path';
    back.title = parent ? 'Back to ' + pretty(parent.title) : 'Parent notebook';
    back.setAttribute('aria-label', back.title);
    const title = $('.ln-list-title');
    const saved = activeSearch();
    title.textContent = saved?.name || viewName();
    title.title = state.view === 'book' ? notebookPath(state.book,true) || title.textContent : title.textContent;
    $('.ln-book-shortcut').hidden = state.view !== 'book' || !book(state.book) || book(state.book).privacyLocked || !!state.query;
    renderFilters(query);
    $('[data-action="filters"]').setAttribute('aria-pressed', String(!!state.query));
    const shortcut = $('.ln-search-shortcut');
    shortcut.hidden = !state.query;
    if (!shortcut.hidden) shortcut.innerHTML = saved
      ? button('saved-search-menu', 'more', 'Saved search actions')
      : button('save-search', 'star', 'Save as smart notebook');
    $('.ln-results').setAttribute('aria-label', viewName());
    root.classList.toggle('compact-list', !!prefs.compactList);
    const layout = $('.ln-listbar [data-action="toggle-density"]');
    layout.title = prefs.compactList ? 'Switch to comfortable list' : 'Switch to compact list';
    layout.setAttribute('aria-label',layout.title);
    const results = $('.ln-results');
    const restore = preserveRowFocus(results);
    const scroll = results.scrollTop;
    const batch = pageContaining(visible);
    const created = searches.sort(prefs,state).field === 'created';
    const now = new Date();
    const searching = !!state.query;
    observeImages?.disconnect();
    const trash = visibleTrashBooks();
    const empty = $('.ln-empty-trash');
    empty.hidden = state.view !== 'trash' || !!state.query.trim() || !(trash.length || visible.length);
    const subnotebooks = subnotebookList();
    const emptyBook = !state.busy && !state.query && !visible.length && !subnotebooks &&
      state.view === 'book' && book(state.book) && !book(state.book).privacyLocked && !book(state.book).readOnly;
    results.innerHTML = subnotebooks +
        (emptyBook ? '<div class="ln-first-note"><button class="ln-button" data-action="new-note">Create first note</button><p>⌘N to start writing</p></div>' : '') +
        (trash.length ? '<h2 class="ln-list-group">Notebooks</h2>' +
        trash.map(trashBookRow).join('') + (batch.length ? '<h2 class="ln-list-group">Notes</h2>' : '') : '') +
        (state.listOffset ? '<button class="ln-button" data-action="earlier-notes">Show earlier notes</button>' : '') +
        batch
            .map(n => {
              const {text, imageId, labels} = preview(n);
              const file = searching && labels.find(label=>query.words.some(w=>label.toLocaleLowerCase().normalize('NFD').replace(/\p{M}/gu,'').includes(w)));
              const summary = searching ? (file ? 'File · '+file : searches.excerpt(query.words,text,n.tags || [],preview(n).folded)) :
                (imageId ? 'Image · ' : '')+text.slice(0,260);
              const sameBook = state.view === 'book' && n.notebookId === state.book;
              const path = (searching && !sameBook) || state.view === 'conflicts' ? notebookPath(n.notebookId,true) : '';
              const status = n.privacyLocked || n.protected ? 'Locked' : n.conflict ? 'Conflict copy' :
                  n.readOnly && !n.trashed ? 'Read only' : '';
              const label = [pretty(n.title),status,pinned.has(n.id) && 'Pinned',starred.has(n.id) && 'Quick Access',path].filter(Boolean).join(' · ');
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
              return '<button class="ln-row ' + (n.id === state.selected ? 'selected' : '') +
                  '" draggable="' + (!n.readOnly && !n.trashed && !n.privacyLocked) + '" data-note-id="' + escape(n.id) + '" aria-pressed="' + (n.id === state.selected) + '">' +
                  thumbnail + '<strong title="' + escape(label) + '">' + notePin(n.id) + rowTitle(pretty(n.title),query.words) + '</strong>' +
                  (path ? '<span class="ln-path" title="' + escape(path) + '">' + escape(path) + '</span>' : '') +
                  (summary ? '<div class="excerpt' + (searching ? ' match' : '') + '">' + highlightMatch(summary,query.words) + '</div>' : '') +
                  '<div class="ln-meta">' +
                  (status ? '<span role="img" aria-label="'+status+'" title="'+status+'">' + icon(n.conflict ? 'warning' : 'lock') + '</span>' : '') +
                  dateMarkup(created ? n.createdAt : (n.editedAt || n.updatedAt), created ? 'Created' : 'Updated', now) +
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
        book:$('.ln-results .ln-subbooks') ? 'Choose a subnotebook from the list' : 'No notes in this notebook', trash:'Trash is empty', templates:'No templates yet',
        conflicts:'No conflict copies in this space', attachments:'No notes with attachments',
        pending:caughtUp ? 'All changes synced' : 'No pending changes'
      };
      const inTrash = visibleTrashBooks().length > 0;
      const title = state.busy ? 'Opening your notebooks…' : inTrash ? 'Restore a notebook from the list' :
        state.query ? 'No results in ' + searchScope() : blank[state.view] || 'No notes here';
      const actions = [];
      if (!state.busy && !inTrash) {
        if (state.view === 'unavailable') actions.push(['all','All Notes']);
        else if (state.query) {
          if (['book','tag','tasks','quick'].includes(state.view))
            actions.push(['search-all','Search all notes in '+state.spaceTitle]);
          actions.push(['clear-search', searches.parse(state.query).words.length ? 'Clear search' : 'Clear filters']);
        }
        else if (state.view === 'all' || state.view === 'book' && !book(state.book)?.readOnly) {
          actions.push(['new-note','New Note']);
          if (state.view === 'all') {
            actions.push(['import-choices','Import notes…']);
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
    if (force || openedVersion !== n.id) {
      editor.open(
          {
            id: n.id,
            title: n.title,
            notebookId: n.notebookId,
            shareId: n.shareId || book(n.notebookId)?.shared,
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
    const books = state.notebooks.filter(item=>!shared || item.shared).sort((a, b) => inboxFirst(a,b) || a.title.localeCompare(b.title));
    const cards = books
                      .map(item => {
                        const count = counts.get(item.id) || 0;
                        const cover = coverMarkup(coverStyle(item.id), item.privacyLocked ? '' : coverPhoto(item.id));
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
    render(false,visible);
    $('.ln-results').scrollTop=scroll;
    if (!$('.ln-results .ln-subbooks')) revealSelection();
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
  function render(force = false, matches, keepSidebar = false) {
    rememberPosition();
    if (!state.query) searchStart=null;
    if (!keepSidebar) renderSidebar();
    renderList(matches);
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
  let tagIds = new Map();
  function sortScope(view) {
    if (view.view === 'book') return 'book:'+view.book;
    if (view.view === 'tag') {
      const id = tagIds.get(view.tag);
      if (!id) return null;
      return 'tag:'+view.spaceId+':'+id;
    }
    return 'default';
  }
  async function changeSorting(field, direction) {
    const scope = sortScope(state);
    if (!scope) throw Error('Refresh this tag before sorting.');
    const next = {...prefs,sortByView:{...prefs.sortByView}};
    if (field) searches.setSort(next,state,field,direction);
    const rule = searches.sort(next,state);
    await api.organization.sort(scope,field ? rule.field+':'+rule.direction : undefined);
    await refresh();
  }
  const migrating = new Set();
  function syncAppearance(snapshot) {
    const tags = new Map(snapshot.tagTitles || []);
    tagIds = new Map([...tags].map(([id,title])=>[title,id]));
    const entries = organization.entries;
    function seed(key, save) {
      if (entries.has(key) || migrating.has(key)) return;
      migrating.add(key);
      save().catch(report).finally(()=>migrating.delete(key));
    }
    for (const b of organization.notebooks) {
      if (b.privacyLocked) continue;
      const value = covers?.original(b.id) || prefs.colors?.[b.id];
      if (value) seed('cover.'+b.id,()=>api.organization.cover(b.id,value,true));
    }
    function migrateSort(view) {
      const key = sortScope(view);
      if (!key) return;
      const rule = searches.sort(prefs,view);
      seed('sort.'+key,()=>api.organization.sort(key,rule.field+':'+rule.direction,true));
    }
    if (prefs.sort || prefs.sortDirection) migrateSort({view:'all'});
    for (const local of Object.keys(prefs.sortByView || {})) {
      let parts;
      try { parts=JSON.parse(local); } catch { continue; }
      if (!Array.isArray(parts)) continue;
      const [type,id,title]=parts;
      if (type==='book' && pathIndex.has(id) && !pathIndex.get(id).privacyLocked) migrateSort({view:type,book:id});
      if (type==='tag' && title) migrateSort({view:type,spaceId:id,tag:title});
    }
    for (const [key,entry] of entries) {
      if (!key.startsWith('sort.')) continue;
      const [kind,id,tag]=key.slice(5).split(':');
      const view = kind==='default' ? {view:'all'} :
        kind==='book' && pathIndex.has(id) ? {view:'book',book:id} :
        kind==='tag' && tags.has(tag) ? {view:'tag',spaceId:id,tag:tags.get(tag)} : null;
      if (!view) continue;
      if (entry.d) searches.resetSort(prefs,view);
      else if (typeof entry.v==='string' && /^(updated|created|title):(asc|desc)$/.test(entry.v)) {
        const [field,direction]=entry.v.split(':');
        searches.setSort(prefs,view,field,direction);
      }
    }
  }
  function logActivity(id,action,version,time=Date.now()){
    const list=prefs.noteEvents||[];
    const first=list.find(e=>e.id===id);
    if(first && first.action===action && first.version===version)return;
    if(first && first.action===action && action==='Saved locally' && time-first.time<60000)list.splice(list.indexOf(first),1);
    prefs.noteEvents=[{id,action,time,version},...list.slice(0,1999)];
  }
  function activityFor(note){
    const receipt=state.receipts?.get(note.id);
    const status=note.conflict?'Local conflict copy':!state.sync.configured?'Sync not configured':
      !state.pendingKnown?'Sync status unavailable':state.pendingIds.has(note.id)||drafts.pending(note.id)?'Waiting to upload':'No pending changes';
    const row=(label,stamp)=>'<p><strong>'+escape(label)+'</strong><br>'+escape(new Date(stamp).toLocaleString())+'</p>';
    const events=(prefs.noteEvents||[]).filter(e=>e.id===note.id).slice(0,40);
    return modal('Sync activity','<p>'+escape(status)+'</p>'+row('Last edit',note.editedAt || note.updatedAt)+
      (receipt?row('Latest Joplin sync record',receipt):'')+'<h3>Recent activity on this Mac</h3>'+
      (events.map(e=>row(e.action,e.time)).join('')||'<p>Activity will appear after the next change.</p>'),'Done');
  }
  // A background refresh can overtake one that was asked to open a note. The note is
  // still opened, and callers wait until the library they asked for is on screen.
  let latestRefresh = null, wantedNote = null;
  const place = () => [state.spaceId,state.view,state.book,state.tag,state.query,state.selected].join('\n');
  async function refresh(preferId, force = false) {
    if (preferId) wantedNote = {id:preferId,place:place()};
    let run = latestRefresh = readLibrary(force);
    while (await run === false && latestRefresh !== run) run = latestRefresh;
  }
  async function readLibrary(force) {
    const serial = ++refreshSerial;
    // A completed draft can make a snapshot stale without superseding the
    // user's request (e.g. refresh after applying a tag). Read again after a
    // save. A newer navigation or privacy transition still wins immediately.
    let token, snapshot, templateIds, pending, version;
    do {
      token = await api.changeToken?.();
      if (serial !== refreshSerial) return false;
      version = saveRevision;
      [snapshot, templateIds, pending] = await Promise.all([api.snapshot(), window.LotsTemplates.folderIds(),
        api.pendingNoteIds?.().catch(() => null)]);
      if (serial !== refreshSerial) return false;
    } while (version !== saveRevision);
    snapshotToken = token;
    // Moving elsewhere in the meantime wins over the earlier request.
    const preferId = wantedNote?.place === place() ? wantedNote.id : '';
    wantedNote = null;
    state.pendingKnown = Array.isArray(pending);
    const earlier=state.receipts;
    state.pendingIds = new Set(pending || []);
    state.receipts = pending?.receipts;
    if(state.receipts && !snapshot.sync.running){
      const originalLog=prefs.noteEvents;
      const saved=new Map();
      for(const event of originalLog||[]) if(!saved.has(event.id))saved.set(event.id,event);
      const changes=[];
      for(const note of snapshot.notes){
        const stamp=state.receipts.get(note.id);
        if(!stamp || state.pendingIds.has(note.id) || note.conflict)continue;
        const prior=saved.get(note.id);
        if(prior?.action==='Saved locally' && prior.version===note.updatedAt)
          changes.push({id:note.id,action:'Upload confirmed',version:note.updatedAt,time:stamp});
        else if(earlier && stamp>(earlier.get(note.id)||0))
          changes.push({id:note.id,action:'Server sync recorded',version:note.updatedAt,time:stamp});
      }
      if(changes.length){
        prefs.noteEvents=changes.concat(originalLog||[]).sort((a,b)=>b.time-a.time).slice(0,2000);
        stored();
      }
    }
    state.noteIds = new Set(snapshot.notes.map(n=>n.id));
    const before = rawNote();
    const accessible = window.LotsPrivacy.filterSnapshot(snapshot);
    if (paneNote && !accessible.notes.some(n=>n.id===paneNote.id && n.notebookId===paneNote.notebookId &&
          !n.privacyLocked && !n.shareId && !n.trashed && !n.readOnly)) dismissPane();
    if (!prefs.writing?.showTutorials) {
      const foldersById = new Map(accessible.notebooks.map(b => [b.id, b]));
      accessible.notes = accessible.notes.filter(n => !window.LotsTutorial.isStock(n, foldersById.get(n.notebookId)));
    }
    organization = window.LotsOrganization.index(accessible);
    pathIndex = new Map(organization.notebooks.map(b => [b.id,b]));
    if (!window.LotsPrivacy.status().appLocked) syncAppearance(snapshot);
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
    const pins=offlineBranches(), pinnedFiles = new Set();
    if (pins.size) for (const row of snapshot.notes) {
      if (!pins.has(row.id) && !notebookIds(row).some(id => pins.has(id))) continue;
      for(const id of api.referenceIds({id:row.id,body:row.body,markup_language:row.markupLanguage})) pinnedFiles.add(id);
    }
    api.configureCache(pinnedFiles,prefs.retention);
    if (pins.size && !state.sync.running && state.offlineSync!==state.sync.lastComplete) {
      state.offlineSync=state.sync.lastComplete;
      scheduleOffline();
    }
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
    if (isShelf(view) && state.focus)
      focusMode();
    state.view = view;
    state.query = '';
    resetPages();
    $('[data-action="search"]').value = '';
    if (view === 'book')
      state.book = id;
    if (view === 'tag')
      state.tag = id;
    const visible = visibleNotes();
    state.selected = visible.find(n => n.id === state.selected)?.id || visible[0]?.id || '';
    render(false,visible);
    $('.ln-results').scrollTop = 0;
    if ($('.ln-results .ln-subbooks')) rememberPosition();
    else revealSelection();
  }
  async function openAppLink(kind,id) {
    if (kind==='action') {
      const url = new URL(id), params = url.searchParams;
      const title = (params.get('title')||'').slice(0,255);
      if (url.pathname==='/tag') {
        if (title && tagIds.has(title)) selectView('tag',title);
        return;
      }
      if (url.pathname==='/filter') return openSavedSearch(params.get('id'));
      if (url.pathname==='/new-notebook') return bookDialog(false,title);
      if (url.pathname!=='/new-note') return;
      const bookID=params.get('notebook'), target=book(bookID);
      if (!target || !privateNotebook(target) || target.readOnly) return notify('Choose a writable private notebook.');
      return modal('Review incoming note','<p>'+escape(notebookPath(bookID))+'</p><label>Title<input name="title" value="'+escape(title)+'"></label><textarea name="body">'+escape(params.get('text')||'')+'</textarea>','Create',async data=>{
        if (!privateNotebook(book(bookID))) throw Error('Notebook access changed.');
        const created=await api.createNote(bookID,data.get('title'),'<p>'+escape(data.get('body')).replace(/\n/g,'<br>')+'</p>',2,'');
        await refresh(created,true);
      });
    }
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
    state.view = state.templateFolders.has(n.notebookId) ? 'templates' : 'all';
    state.query = '';
    resetPages();
    $('[data-action="search"]').value = '';
    state.selected = id;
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
  function searchDialog(editing,globalScope=false) {
    const current = editing ? activeSearch() : null;
    if (editing && !current) return;
    const space = state.spaceId;
    const {scope, query} = globalScope ? {scope:null,query:''} : searches.shortcut(state);
    return modal(current ? 'Edit smart notebook' : 'New smart notebook',
      '<p>Search in ' + escape(scope ? searchScope() : state.spaceTitle) + '</p>' +
      '<label for="ln-search-name">Name</label><input id="ln-search-name" name="name" required value="' +
      escape(current?.name || query.trim()) + '">' +
      '<label for="ln-saved-query">Match all rules or words</label><input id="ln-saved-query" name="query" required value="' +
      escape(current?.query || query.trim()) + '"><p>Updates automatically. Combine words with tag:work, has:attachment, is:today, is:task, is:pinned or is:untagged.</p>', 'Save', async data => {
        if (state.spaceId !== space) throw new Error('Return to the original space to save this search.');
        const saved = searches.put({...prefs}, space, current?.id, data.get('name'), data.get('query'), scope);
        await api.organization.preference('search.'+saved.id,JSON.stringify(saved));
        if (state.spaceId !== space || window.LotsPrivacy.status().appLocked) return;
        searches.remove(prefs,space,saved.id);
        prefs.savedSearches = [...(prefs.savedSearches || []),saved];
        state.closed.delete('smart');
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
            .sort((a, b) => inboxFirst(a[0],b[0]) || a[1].localeCompare(b[1]))
            .map(
                ([b, name]) => '<option value="' + escape(b.id) + '" ' +
                    (b.id === selected ? 'selected' : '') + '>' + escape(name) + '</option>')
            .join('');
  }
  function moveDialog(title, description, choices, current, onMove, topLevel = false) {
    const items = choices.slice().sort((a,b) => inboxFirst(a,b) || a.title.localeCompare(b.title))
        .map(b => ({id:b.id, title:pretty(b.title), parent:b.parentId, path:notebookPath(b.id,true),
                    shared:Boolean(organization.scope(b.id))}));
    if (topLevel) items.unshift({id:'',title:'Top level',path:'Top level'});
    let selection;
    const close = modal(title, description + '<div data-move-tree></div><p data-destination-path aria-live="polite"></p>',
        'Move', async () => {
          if (!selection || selection.id === current) throw Error('Select a destination.');
          await onMove(selection.id);
        });
    const form = $('.ln-dialog');
    const submit = form.querySelector('[type=submit]');
    submit.disabled = true;
    const search = window.LotsMoveTree(form.querySelector('[data-move-tree]'),items,current,b => {
      selection = b;
      form.querySelector('[data-destination-path]').textContent = b ? 'Move to ' + b.path : '';
      submit.disabled = !b;
    },true);
    search.focus();
    return close;
  }
  async function moveWithReview(id, target, done) {
    await drafts.flush(id);
    const live = state.notes.find(item => item.id === id), dest = book(target);
    if (!live || !dest || live.readOnly || dest.readOnly || live.privacyLocked || dest.privacyLocked)
      throw Error('Choose a writable notebook.');
    const from = organization.noteScope(live), to = organization.scope(target);
    if (from === null || to === null) throw Error('Sync before moving this note. Sharing details are incomplete.');
    const changes = {notebookId:target, expectedBook:live.notebookId, expectedShare:from, moveShare:to,
      expectedDigest:api.draftDigest?.(live)};
    const revision = live.updatedAt;
    const commit = async () => {
      await api.saveNote(id, changes, revision);
      await done(live, from === to);
    };
    if (from === to) return commit();
    const warning = (from ? 'People in the original notebook will lose access through that notebook. ' : '') +
        (to ? 'Everyone in the destination will see the note and its attachments.' : 'The note will become private.');
    return modal('Change notebook access?', '<p>Move “' + escape(live.title) + '” to “' +
        escape(notebookPath(target)) + '”?</p><p>' + warning + '</p>', 'Move note', commit);
  }
  const creatingDefault = new Map();
  async function defaultNotebook() {
    const current = state.notebooks.find(b => isInbox(b) && !b.readOnly && !window.LotsPrivacy.isProtected(b.id));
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
  async function newNote(checklist = false) {
    let target = state.view === 'book' ? book(state.book) : null;
    if (target?.readOnly) {
      notify('Choose a writable notebook to add a note.');
      return;
    }
    const space = state.spaceId;
    const id = target?.id || await defaultNotebook();
    if (space !== state.spaceId) return;
    const body = checklist ? '<ul class="joplin-checklist"><li><input type="checkbox"> </li></ul>' : '';
    const created = await api.createNote(id, '', body, 2, target?.shareId || '');
    if (space !== state.spaceId) return;
    state.view = 'book';
    state.book = id;
    state.query = '';
    $('[data-action="search"]').value = '';
    await refresh(created);
    if (state.selected === created) editor.focusTitle();
  }
  function bookDialog(rename, initial = '') {
    const current = book(state.book);
    modal(
        rename ? 'Rename notebook' : 'New notebook',
        '<label for="ln-name">Name</label><input id="ln-name" name="title" required maxlength="255" autocomplete="off" placeholder="Notebook name" value="' +
            escape(rename ? current?.title : initial) + '">' +
            (rename ? '' :
                      '<label for="ln-parent">Location</label><select id="ln-parent" name="parent">' +
                     notebookOptions(state.view === 'book' ? state.book : '', true) + '</select>'),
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
            state.closed.delete('notebooks');
            let parent = book(String(data.get('parent')));
            const seen = new Set();
            while (parent && !seen.has(parent.id)) {
              seen.add(parent.id);
              state.expandedBooks.add(parent.id);
              parent = book(parent.parentId);
            }
            saveTreeState();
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
  window.LotsRecoverySecret=()=>prefs.backups?.library?.sealed;
  let backupRunning = false, backupProgress = '', stopBackup=false;
  function nextBackup(config) {
    return (config.last || config.scheduledAt || 0) + config.hours * 3600000;
  }
  function backupAdvice(error) {
    // Translate to fixed text. Native error strings can include personal paths.
    const message = String(error?.message || '');
    if (error?.code === 'BACKUP_SECRET') return 'Unlock Keychain or set a new backup password. No unencrypted backup was created.';
    if (error?.code === 'STOPPED') return 'Stopped safely. Previous copies are unchanged.';
    if (error?.code === 'BACKUP_MISSING') return 'Backup folder not found. Reconnect the drive or use Choose folder to set a new location.';
    if (error?.code === 'BACKUP_ACCESS') return 'Cannot access the backup folder. Check permissions or use Choose folder to set a new location.';
    if (error?.code === 'ENOSPC') return 'Free space on the backup disk and retry.';
    if (['EACCES','EPERM','ENOENT','EROFS'].includes(error?.code) || /destination|folder/i.test(message))
      return 'Reconnect the drive and choose a writable folder again.';
    if (/another share|sharing status/i.test(message)) return 'Sync and check shared notebook access.';
    if (/attachment|linked file/i.test(message)) return 'Sync and download missing attachments before retrying.';
    if (/changed/i.test(message)) return 'The library changed during backup. Retry after editing and sync finish.';
    if (/no eligible/i.test(message)) return 'No eligible notes. Check protected notebooks and conflicts.';
    if (/too large|transfer limit/i.test(message)) return 'Back up smaller notebook collections separately.';
    if (/another export|locked/i.test(message)) return 'Unlock the app and let any other export finish before retrying.';
    return 'Check the destination and run Back up now to review the failure.';
  }
  function showBackupStatus() {
    const status = root.querySelector('[data-backup-status]');
    if (!status) return;
    const config = prefs.backups?.library;
    const now = root.querySelector('[data-open="backup-now"]');
    now.hidden = !config?.folder;
    now.disabled = backupRunning;
    const stop=root.querySelector('[data-open="stop-backup"]');
    if(stop){stop.hidden=!backupRunning;stop.disabled=stopBackup;}
    const edit = root.querySelector('[data-open="library-backups"]');
    edit.disabled = backupRunning;
    edit.textContent = config?.folder ? 'Manage backups…' : 'Set up backups…';
    const lines = [({1:'Hourly',24:'Daily',168:'Weekly'})[config?.hours] || 'Off'];
    if (config?.folder) {
      lines.push(config.sealed?'Password protected':'Unencrypted');
      if(config.tested)lines.push('Restore checked · '+new Date(config.tested).toLocaleString());
      lines.push("Destination set · View folder in Manage backups");
      if (config.last) {
        lines.push('Last backup · '+new Date(config.last).toLocaleString());
        if (config.summary) lines.push(config.summary);
      }
      if (config.warning) lines.push(config.warning);
      if (config.hours && !config.failed) {
        const next = nextBackup(config);
        lines.push(next <= Date.now() ? 'Due now' : 'Next backup · '+new Date(next).toLocaleString());
      }
      if (config.failed) lines.push('Failed · '+new Date(config.attempt).toLocaleString()+'\n'+
        (config.advice || 'Review the backup destination.')+
        (config.hours ? ' Retrying automatically.' : ''));
    }
    if (backupRunning) lines.unshift('Backup in progress · '+backupProgress+'\nYou can close Settings. Keep the app open and unlocked.');
    status.textContent = lines.join('\n');
  }
  async function runBackup(id,config) {
    if (backupRunning) throw Error('A backup is already in progress.');
    backupRunning = true;
    stopBackup=false;
    let heartbeat=Date.now();
    const watchdog=setInterval(()=>{
      if(Date.now()-heartbeat>120000&&!stopBackup){
        backupProgress='Waiting for a response. Check the drive or network, or stop after the current file.';
        showBackupStatus();
      }
    },15000);
    let lastUpdate = 0, lastStage;
    const progress = (stage,index,total) => {
      if(stopBackup)throw Object.assign(Error('Backup stopped.'),{code:'STOPPED'});
      heartbeat=Date.now();
      const now = Date.now();
      if (stage === lastStage && index !== total && now-lastUpdate < 300) return;
      lastStage = stage;
      lastUpdate = now;
      backupProgress = total ? stage+' '+index+' of '+total : stage+'…';
      showBackupStatus();
    };
    try {
      progress('Preparing');
      // Reserve the job immediately, but let Save dismiss the modal before export.
      await new Promise(resolve=>setTimeout(resolve,0));
      const library = id === 'library';
      await flushDrafts(library ? undefined : id);
      let status={};
      const result = await window.LotsExport.backup(id,{...config,progress},value=>{status=value});
      delete config.warning;
      if(status.missing)config.warning='Incomplete backup · '+status.missing+' unavailable file or link target(s). Note text was saved. Sync and download missing files, then back up again. Earlier copies were retained.';
      else if(status.archivePending)config.warning='Backup verified. Older copies could not be archived. Check the Archived snapshots folder and its permissions.';
      const name = library ? result.name : result;
      if (library) config.summary = result.notes+' notes · '+result.files+' attachments · '+result.sharedBooks+' shared notebooks · '+result.skipped+' notes excluded';
      if (library && result.exclusions) {
        const counts = result.exclusions;
        if (counts.conflict) config.summary += '\nConflicts · '+counts.conflict+' — review conflict copies.';
        if (counts.protected) config.summary += '\nProtected or locked · '+counts.protected+' — omitted for privacy.';
        if (counts.membership) config.summary += '\nUnavailable notebook paths · '+counts.membership+' — sync and check memberships.';
        if (!config.attachments) config.summary += '\nAttachments were turned off for this backup.';
      }
      delete config.advice;
      config.last = Date.now();
      config.tested=config.last;
      config.name = name;
      config.failed = false;
      const history=[name,...(config.history||[])];
      config.history = config.warning ? history : history.slice(0,config.keep);
      if(config.warning)notify(config.warning);
    } catch (error) {
      config.failed = true;
      config.advice = backupAdvice(error);
      throw error;
    } finally {
      clearInterval(watchdog);
      backupRunning = false;
      config.attempt = Date.now();
      stored();
      showBackupStatus();
    }
  }
  async function scheduledBackups() {
    if (backupRunning || !root.dataset.ready || window.LotsPrivacy.status().appLocked) return;
    for (const [id,config] of Object.entries(prefs.backups||{})) {
      if (!config.hours || !config.folder || (id !== 'library' && !backupNotebook(pathIndex.get(id)))) continue;
      if (Date.now()<nextBackup(config) || Date.now()-(config.attempt||0)<300000) continue;
      const retrying = config.failed;
      try { await runBackup(id,config); } catch {
        if (!retrying) notify(id === 'library' ? 'Backup failed. Check Settings → Backups.' : 'Backup paused. Check Local backups in notebook settings.');
      }
    }
  }
  function backupSettings(id) {
    if (backupRunning) throw Error('A backup is already in progress.');
    const library = id === 'library';
    if (!library && !backupNotebook(book(id))) throw Error('Choose an accessible, unprotected notebook.');
    const existing = prefs.backups?.[id] || {};
    let destination = existing;
    const status = existing.last ? new Date(existing.last).toLocaleString() : 'No completed backup';
    const scope = library ? 'Private and shared notebooks across all spaces' : escape(notebookPath(id))+' and nested notebooks';
    const close = modal(library ? 'Automatic backups' : 'Local backups','<p>'+scope+'. Choose a private local folder.</p>'+
      (existing.warning?'<p role="alert">'+escape(existing.warning)+'</p>':'')+
      '<p>Last snapshot · '+escape(status)+(existing.failed?' · Latest attempt failed':'')+'</p>'+
      '<p role="alert" data-folder-error'+(existing.failed && existing.advice?'':' hidden')+'>'+escape(existing.advice||'')+'</p>'+
      '<p data-destination role="status" style="overflow-wrap:anywhere">'+escape(existing.folder||'No destination selected')+'</p>'+
      '<button type="button" class="ln-button" data-folder>Choose folder…</button>'+
      '<label>While open and unlocked<select name="hours">'+[[0,'Off'],[1,'Hourly'],[24,'Daily'],[168,'Weekly']].map(([v,t])=>'<option value="'+v+'" '+(v===(existing.hours ?? (library ? 24 : 0))?'selected':'')+'>'+t+'</option>').join('')+'</select></label>'+
      '<label>Recent copies before archiving<select name="keep">'+[3,10,30,90].map(v=>'<option '+(v===(existing.keep||10)?'selected':'')+'>'+v+'</option>').join('')+'</select></label>'+
      '<label><input type="checkbox" name="attachments" '+(existing.attachments===false?'':'checked')+'> Include attachments (otherwise restored file links will be disconnected)</label>'+
      '<label><input type="checkbox" name="encrypt" '+(existing.sealed?'checked':'')+'> Password protect new copies</label>'+
      '<div data-password hidden><p>Save the password separately. Keychain protects the saved password on this Mac. Earlier copies keep their original protection.</p>'+
      '<label>'+(existing.sealed?'New password (leave blank to keep)':'Password (12 or more characters)')+'<input name="secret" type="password" autocomplete="new-password" maxlength="512"></label>'+
      '<label>Repeat password<input name="repeat" type="password" autocomplete="new-password" maxlength="512"></label></div>'+
      '<label><input type="checkbox" name="now" '+(library&&!existing.folder?'checked':'')+'> Back up now</label>'+
      '<details><summary>Recent copies</summary>'+ (existing.history||[]).map(name=>'<p>'+escape(name)+'</p>').join('')+
      '<p>Older copies move to Archived snapshots and stay on disk.</p></details>'+
      '<button type="button" class="ln-button" id="ln-restore-local">Restore a dated folder…</button>',
      'Save', async values=>{
        const hours=Number(values.get('hours'));
        const keep=Number(values.get('keep')), attachments=values.has('attachments');
        if (!destination.folder && (hours || values.get('now'))) throw Error('Choose a backup folder before saving.');
        if (backupRunning) throw Error('Wait for the current backup to finish.');
        const config={...destination,hours,keep,attachments};
        if(values.has('encrypt')){
          const secret=values.get('secret');
          if(secret!==values.get('repeat'))throw Error('The passwords must match.');
          if(secret.length<12&&(secret||!existing.sealed))throw Error('Use at least 12 characters.');
          config.sealed=secret?await window.LotsExport.protectBackup(secret):existing.sealed;
          if(!config.sealed)throw Error('Unlock Keychain and try again. Backup settings have not changed.');
        }else{
          if(existing.sealed&&!window.confirm('Save future copies without password protection?'))throw Error('Settings unchanged.');
          delete config.sealed;
        }
        if(backupRunning||!form.isConnected)throw Error('Open backup settings again.');
        // Respect an unchecked “Back up now” on first setup.
        if (hours && !config.last && !values.has('now') && (!existing.hours || !config.scheduledAt))
          config.scheduledAt = Date.now();
        prefs.backups ||= {};
        prefs.backups[id]=config; stored(); showBackupStatus();
        if (values.has('now')) {
          notify('Backup started. Keep the app open and unlocked.');
          void runBackup(id,config).then(()=>{
            if(!config.warning)notify(library ? 'Library backup saved.' : 'Notebook backup saved.');
          },error=>notify('Backup failed. '+backupAdvice(error)));
        }
      });
    const form = root.querySelector('.ln-dialog');
    form.classList.add('ln-backup-settings');
    const picker = form.querySelector('[data-folder]');
    const save = form.querySelector('[type=submit]');
    function validate() {
      form.querySelector('[data-password]').hidden=!form.elements.encrypt.checked;
      save.disabled = picker.disabled || (!destination.folder && (form.elements.hours.value !== '0' || form.elements.now.checked));
    }
    form.onchange = validate;
    validate();
    picker.onclick = async () => {
      picker.disabled = true;
      validate();
      try {
        const dest = await window.LotsExport.chooseBackupFolder();
        if (!dest || !form.isConnected) return;
        destination = dest.device === existing.device && dest.inode === existing.inode ? {...existing,...dest} : dest;
        form.querySelector('[data-destination]').textContent = dest.folder;
        form.querySelector('[data-folder-error]').hidden=true;
      } catch (error) { report(error); }
      finally { picker.disabled = false; validate(); }
    };
    root.querySelector('#ln-restore-local').onclick=()=>{close();act('import-portable').catch(report);};
  }
  function menuForBook(anchor, point) {
    const target = book(state.book);
    if (!target || target.privacyLocked) return;
    const local = window.LotsPrivacy.isProtected(target.id);
    const writable = !target.readOnly;
    return openMenu(anchor,[
      writable && ['new-note', 'new-note', 'New note'],
      writable && ['new-book', 'new-book', 'New subnotebook…'],
      state.notebooks.some(b=>b.parentId===target.id && sidebarValue('muted.'+b.id)!=='1') &&
        ['toggle-subnotebooks','books',state.closed.has('subnotebooks.'+target.id) ? 'Show subnotebooks' : 'Hide subnotebooks'],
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
        backupNotebook(target) && ['backup','settings','Local backups…'],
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
      writable && ['move','move','Move to notebook…'],
      ['copy-note-link','link','Copy App Link'],
      ['offline-note','pin',prefs.offlineBooks?.includes(n.id)?'Remove offline pin':'Keep note offline'],
      ['organize-note','move','Organize',[
        context && pin, context && star,
        state.view==='book' && !state.query && !book(state.book)?.readOnly && ['rank-up','sort','Move up in notebook'],
        state.view==='book' && !state.query && !book(state.book)?.readOnly && ['rank-down','sort','Move down in notebook'],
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
      ['sync-activity','sync','Sync activity…'],
      !n.conflict && ['compare-server','copy','Compare with server…'],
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
            pending.map(d => '<option value="' + escape(d.id) + '">' + escape(pretty(d.title)) + '</option>')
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
  window.lotsPrepareUpdate = async () => {
    const busy = () => state.busy || state.sync.running || backupRunning || paneNote ||
      root.querySelector('[aria-modal="true"]:not(.ln-settings-panel)');
    if (busy()) return false;
    await flushDrafts();
    return !busy() && drafts.all().length === 0;
  };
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
        options.push('<option value="'+escape(n.id)+'">'+escape(pretty(n.title))+' — '+escape(path)+'</option>');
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
  function saveTreeState() {
    prefs.closed = [...state.closed];
    prefs.expandedBooks = [...state.expandedBooks];
    stored();
  }
  function offlineBranches() {
    const ids=new Set(prefs.offlineBooks||[]);
    for(const id of prefs.offlineBooks||[]) for(const child of notebookTree(id)) ids.add(child);
    return ids;
  }
  let offlineTimer, offlineJob=Promise.resolve();
  function scheduleOffline(){
    clearTimeout(offlineTimer);
    if (!prefs.offlineBooks?.length) return;
    offlineTimer=setTimeout(()=>{
      // The sync completion event will schedule a fresh scan after the
      // snapshot has been updated. Don't compete with incoming files.
      if (state.sync.running) { state.offlineSync = undefined; return; }
      fillOffline().catch(()=>{});
    },750);
  }
  function fillOffline(target){
    const run=async()=>{
      if(!prefs.offlineBooks?.length || window.LotsPrivacy.status().appLocked) return;
      const pins=target ? notebookTree(target) : offlineBranches();
      const saved=new Set(), failed=new Set();
      for(const row of state.linkSources || []){
        if(row.trashed || (!pins.has(row.id) && !notebookIds(row).some(id=>pins.has(id)))) continue;
        for(const key of api.referenceIds({id:row.id,body:row.body,markup_language:row.markupLanguage})){
          if(saved.has(key))continue;
          if(window.LotsPrivacy.status().appLocked || (target && !prefs.offlineBooks.includes(target))) return;
          if(!window.LotsPrivacy.canAccessNote(row.id,row.notebookId))break;
          try{
            const info=await api.attachmentInfo(key,row.id);
            if(!info)continue;
            if(!info.local)await api.downloadAttachment(key,row.id);
            saved.add(key);failed.delete(key);
          }catch{failed.add(key);}
        }
      }
      if(target)notify(saved.size+' files available offline · '+failed.size+' unavailable');
    };
    offlineJob=offlineJob.catch(()=>{}).then(run);
    return offlineJob;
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
    return backupNotebook(folder) && !folder.readOnly && organization.scope(folder.id) === '';
  }
  function backupNotebook(folder) {
    if (!folder || folder.privacyLocked || organization.scope(folder.id) === null) return false;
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
        throw Error('Return to LotsOfNotes and authenticate again.');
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
        escape(pretty(state.linkSources.find(row=>row.id===id)?.title))+'</button>').join('') : '';
    const close=modal('Move notebook to Trash?',treeSummary(notebookTree(id))+'<p>Move <strong>'+escape(target.title)+
      '</strong>, its notes and subnotebooks to Trash? You can restore them together.</p>'+notice+
      (target.shared ? '<p>This change will also affect everyone sharing the notebook.</p>' : ''),
      'Move to Trash', async () => {
        try {
          await window.LotsReliability?.checkpoint('notebook');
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
          (item.folder?'Notebook ':'Note ')+(i+1) : pretty(row.title);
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
        '<option value="'+escape(n.id)+'">'+escape(pretty(n.title))+' — '+escape(notebookPath(n.notebookId))+'</option>').join('')+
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
  async function compareConflict(note) {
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
      return '<section><strong>'+label+'</strong><h3>'+escape(pretty(row.title))+'</h3><small>'+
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
    const base = merge && await api.conflictBase(note.id,current.id);
    if (!window.LotsPrivacy.canAccessNote(note.id,note.notebookId) || (current && !window.LotsPrivacy.canAccessNote(current.id,current.notebookId))) return;
    const combined=merge && window.LotsConflict.mergeIndependent(base,current,note);
    const controls = diff.changes.length ?
      '<div class="ln-change-nav"><span role="status" data-compare-index></span>'+
        (diff.changes.length>1?'<button type="button" class="ln-button" data-next-change>Next change</button>':'')+'</div>' :
      (other ? '<p>No paragraph changes.</p>' : '');
    modal('Review conflict', (other && note.title!==other.title?'<strong>Title changed</strong>':'')+controls+
      '<div class="ln-comparison">'+side(current && drafts.pending(current.id)?'Current draft':'Current note',other,right,diff.current)+
      side('Local copy',note,left,diff.local)+(ids.size?'<div class="ln-review-files"><strong>Attachments</strong><ul></ul></div>':'')+'</div><p>'+
      (allow?'Keep both creates a separate note in '+escape(notebookPath(note.notebookId))+'. Both originals stay intact.':
        'This notebook is shared, protected or read only. The originals will stay intact.')+'</p>'+
      (merge?'<label><input type="checkbox" name="merge-copy"> '+(combined?'Merge independent edits into a new copy':'Combine both versions in the new note, current version first')+'</label>':''),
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
          text=combined ? combined.body : other.body+(row.markupLanguage===1?'\n\n---\n\n## Local version\n\n':'<hr><h2>Local version</h2>')+row.body;
          title=pretty(combined ? combined.title : other.title)+' (merged)';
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
      if (event.key === 'Tab' && !event.shiftKey && !event.isComposing &&
          !event.ctrlKey && !event.altKey && !event.metaKey && !source.readOnly) {
        event.preventDefault();
        event.stopPropagation();
        document.execCommand('insertText', false, '\t');
        return;
      }
      if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && !(event.ctrlKey && !event.shiftKey && key === 'y')) return;
      event.preventDefault();
      (event.shiftKey || key === 'y' ? redo : undo).click();
    });
  }
  async function act(action, anchor) {
    if (action.startsWith('writer:')) return editor?.menuFormat(action.slice(7));
    if (action.startsWith('ancestor-')) {
      const id = action.slice(9);
      if (id!==state.book && book(id)) await openBook(id);
      return;
    }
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
        return moveDialog('Move notebook',treeSummary(tree)+
          '<p>Move “'+escape(target.title)+'”. Notebooks without a space assignment inherit the new parent’s space.</p>',
          choices,target.parentId || '',async parent=>{
            if(parent && !choices.some(b=>b.id===parent)) throw Error('Select an available notebook.');
            await api.moveNotebook(target.id,parent,target.parentId||'');
            await refresh(); await openAppLink('notebook',target.id);
          },true);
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
      case 'offline-note':
      case 'offline-book': {
        const id=action==='offline-note'?n?.id:state.book;
        if(!id)return;
        const selected=new Set(prefs.offlineBooks||[]);
        const pin=!selected.has(id);
        if(pin)selected.add(id);else selected.delete(id);
        prefs.offlineBooks=[...selected];stored();await refresh();
        if(!pin)return notify('Offline pin removed. Other notebook pins still apply.');
        return fillOffline(id);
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
      case 'public-policy': return api.openExternal('https://walt11.github.io/LotsOfNotes/privacy/');
      case 'privacy-contact': return api.openExternal('https://github.com/walt11/LotsOfNotes/issues');
      case 'templates': return selectView('templates');
      case 'library-backups': return backupSettings('library');
      case 'backup-now':
        if (!prefs.backups?.library?.folder) return backupSettings('library');
        try { await runBackup('library',prefs.backups.library); }
        catch (error) {
          if (['BACKUP_MISSING','BACKUP_ACCESS'].includes(error.code)) return backupSettings('library');
          throw error;
        }
        if(!prefs.backups.library.warning)notify('Library backup saved.');
        return;
      case 'backup': return backupSettings(state.book);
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
      case 'stop-backup':
        stopBackup=true;showBackupStatus();return;
      case 'clean-cache':
        await window.LotsReliability.clean();
        return notify('Cache check finished. Only eligible downloads with verified server copies can be removed.');
      case 'library-health': {
        notify('Checking the database and downloaded files…');
        const h=await window.LotsReliability.health();
        if(window.LotsPrivacy.status().appLocked)return;
        return modal('Library health','<p>'+(h.healthy?'Database check passed':'Database needs attention. Preserve your profile before making changes.')+
          '</p><p>'+h.orphan+' notes without notebooks · '+h.available+' MB free · '+h.points+' recovery points</p>'+
          '<p>'+h.checked+' cached downloads checked · '+h.missing+' missing · '+h.changed+' changed</p>'+
          '<p>Open missing attachments to download them again. Compare changed files with a backup before replacing them.</p>','Done');
      }
      case 'local-recovery':
      case 'verify-backup':
      case 'import-portable': {
        const folder=action==='local-recovery'?await window.LotsReliability.directory():undefined;
        const plan = await window.LotsExport.choosePortable(()=>new Promise(resolve=>modal('Unlock backup',
          '<label>Password<input name="password" type="password" autocomplete="off" required></label>',
          'Unlock',values=>resolve(values.get('password')),{onClose:()=>resolve(null)})),folder);
        if (!plan) return;
        const warning=(plan.missing?'<p>Incomplete snapshot · '+Number(plan.missing)+' missing file or link target(s).</p>':'')+
          (plan.withoutFiles?'<p>Attachments were intentionally excluded.</p>':'');
        if(action==='verify-backup'){
          notify('Checking backup files…');
          try{await plan.verify();}finally{plan.dispose?.();}
          return modal('Backup verification',warning+'<p>Test restore and checksums passed for '+plan.count+' notes and '+plan.files+
            ' files in '+plan.books+' notebooks. No changes were made.</p><p>'+plan.external+' external link destinations will be disconnected on restore.</p>','Done');
        }
        return modal('Import Markdown with files and folders',warning+'<p>Import '+Number(plan.count)+' notes and '+Number(plan.files)+
          ' files as a new private notebook?</p><label>Restore<select id="ln-restore-item"><option value="">Entire backup</option>'+
          plan.choices.map(r=>'<option value="'+r.id+'">'+escape(r.label)+'</option>').join('')+
          '</select></label><p>Notebook selections include descendants. Links to excluded notes are disconnected. Files open in a new note.</p><p>Only import a trusted package. New notes will sync with your account.</p>'+
          (plan.external?'<p>'+Number(plan.external)+' link destinations outside the package will be disconnected.</p>':''),'Import',async () => {
            const selected=$('#ln-restore-item').value;
            const folderId = await plan.restore(selected);
            state.spaceId = prefs.spaceId = 'personal';
            stored();
            await refresh();
            selectView('book',folderId);
            notify(selected?'Selection restored as a new copy.':'Imported '+plan.count+' notes and '+plan.files+' files.');
          },{onClose:()=>plan.dispose?.()});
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
          escape(pretty(n.title)) + '">', 'Save template', async values => {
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
      case 'import-other':
        return modal('Import notes from another app','<p>Evernote · ENEX<br>Apple Notes or Bear · Markdown or HTML<br>Simplenote · JSON or text<br>Google Keep · JSON</p><p>Choose extracted files. This imports note text and basic formatting. Attachments, tags, dates, trash and folder structure are not transferred. Keep your original export.</p>','Choose files…',()=>{setTimeout(()=>act('import-text-export').catch(report),0);});
      case 'import-text-export':
      case 'import-md': {
        const selected = state.view === 'book' ? book(state.book) : null;
        const documents = await api.chooseMarkdownFiles(action==='import-text-export');
        if (!documents.length) return;
        const choices = state.notebooks.filter(b => !b.readOnly && !b.privacyLocked && !state.templateFolders.has(b.id));
        const target = choices.find(b=>b.id===selected?.id);
        const options = choices.map(b=>'<option value="'+escape(b.id)+'"'+(target===b?' selected':'')+'>'+
          escape(notebookPath(b.id,true) || b.title)+(b.shared?' (shared)':'')+'</option>').join('');
        let destination='', share='', stop=false;
        modal('Import Markdown',
          '<p>Create a new note for each entry. To resume a stopped or interrupted batch, choose the same files and notebook again.</p>'+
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

      case 'import-choices':
        return openMenu(anchor?.isConnected ? anchor : $('[data-action="compose-options"]'),[['import-upnote','books','Import from UpNote…'],['import-md','text','Markdown files…'],
          ['import-portable','books','Markdown with files and folders…'],['import-other','books','Other apps…']]);
      case 'import-upnote': {
        const plan = await window.LotsUpNote.chooseExport();
        if (plan) showUpNotePreview(plan);
        return;
      }
      case 'sync-activity':
        if(n && window.LotsPrivacy.canAccessNote(n.id,n.notebookId))return activityFor(n);
        return;
      case 'compare-server': {
        if(!n || !window.LotsPrivacy.canAccessNote(n.id,n.notebookId))return;
        const id=n.id;
        await drafts.flush(id);
        const other=await api.compareRemote(id), current=shownNote();
        if(current?.id!==id || !window.LotsPrivacy.canAccessNote(id,current.notebookId))return;
        modal('Compare versions','<div id="ln-server-comparison"></div>','Done');
        $('#ln-server-comparison').append(window.LotsConflict.changesView(other,current,'Server'));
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
          ['sidebar-organizer','books','Organize sidebar'],['batch-tags','tags','Manage tags'],
          window.LotsClipper.failedCount?.() && ['retry-clip','new-note','Retry failed clip ('+window.LotsClipper.failedCount()+')'],
          ['attachments','attach','With attachments'],['pending','sync','Pending sync'],['conflicts','copy','Conflict copies'],
          ['shared','shared','Shared Notebooks'],['templates','copy','Templates'],['from-template','new-note','New from template…'],
          ['import-other','books','Import from another app…'], ['import-md','text','Import Markdown files…'], ['import-portable','books','Import Markdown with files and folders…'], ['import-upnote','books','Import from UpNote…'],['app-lock','lock',window.LotsPrivacy.status().appEnabled ? 'Lock app now' : 'Set up app lock…'],
          window.LotsPrivacy.status().appEnabled && ['disable-app-lock','lock','Remove app lock…'],
          ['reset-layout','sidebar','Reset pane widths'], ['sync-settings','cloud','Sync settings…']]);
      case 'book-path': {
        const rows = [], seen = new Set();
        for (let p = book(state.book); p && !p.privacyLocked && !seen.has(p.id); p = book(p.parentId)) {
          seen.add(p.id);
          rows.unshift(['ancestor-'+p.id, p.id===state.book?'check':'book', pretty(p.title)]);
        }
        return openMenu(anchor,rows);
      }
      case 'parent-book': {
        const parent = parentNotebook();
        if (!parent || state.busy) return;
        const child = state.book;
        const prior = navigation[historyIndex-1];
        if (prior?.view === 'book' && prior.book === parent.id && !prior.query) visitHistory(-1);
        else await openBook(parent.id);
        const row = $('.ln-subbook[data-book-id="'+CSS.escape(child)+'"]');
        row?.focus({preventScroll:true});
        row?.scrollIntoView({block:'nearest'});
        return;
      }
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
      case 'compose-options': {
        const destination = state.view==='book' ? book(state.book) : null;
        const label = destination ? pretty(destination.title) : 'Inbox';
        return openMenu(anchor,[
          state.view!=='templates' && !destination?.readOnly && !destination?.privacyLocked &&
            ['new-checklist','tasks','Checklist in '+label],
          ['from-template','copy','New from template…'],
          ['import-choices','books','Import notes…']
        ]);
      }
      case 'new-checklist': return newNote(true);
      case 'new-note':
        return state.view === 'templates' ? act('from-template') : newNote();
      case 'sidebar-organizer': return sidebarOrganizer();
      case 'batch-tags': return batchTags();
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
        const symbols = {'is:task':'tasks','has:attachment':'attach','is:pinned':'pinned','is:starred':'starred','is:conflict':'copy','is:pending':'sync',
          'is:uncategorized':'envelope','is:today':'clock','is:untagged':'tags','is:published':'globe'};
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
      case 'new-smart': return searchDialog(false,true);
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
      case 'rank-up':
      case 'rank-down': {
        if (!n || n.privacyLocked || state.view!=='book' || state.query || book(state.book)?.readOnly) return;
        const ids = visibleNotes().filter(x=>!x.privacyLocked && !x.protected).map(x=>x.id);
        const here = ids.indexOf(n.id), there = here + (action==='rank-up' ? -1 : 1);
        if (here<0 || !ids[there] || pinned.has(n.id)!==pinned.has(ids[there])) {
          notify('Already at the edge of this group.');
          return;
        }
        [ids[here],ids[there]]=[ids[there],ids[here]];
        const id = state.book;
        await api.organization.arrange(id,ids,organization.entries.get('order.'+id)?.t);
        await refresh(n.id);
        return;
      }
      case 'sort': {
        const savedOrder = state.view==='book' && organization.entries.get('order.'+state.book);
        const manual = savedOrder && !savedOrder.d && !searches.hasSort(prefs,state);
        const sort = window.LotsSearches.sort(prefs, state);
        const field = (id, symbol, label) => ['sort-' + id, !manual && sort.field === id ? 'check' : symbol, label, !manual && sort.field === id];
        const order = (id, label) => ['order-' + id, sort.direction === id ? 'check' : 'sort', label, sort.direction === id];
        return openMenu(anchor, [
          field('updated','clock','Last updated'), field('created','new-note','Date created'), field('title','text','Title'),
          !manual && order('asc', sort.field === 'title' ? 'A to Z' : 'Oldest first'),
          !manual && order('desc', sort.field === 'title' ? 'Z to A' : 'Newest first'),
          savedOrder && !savedOrder.d ? ['sort-inherit',manual?'check':'restore',manual?'Manual order':'Use manual order',!!manual] :
            searches.hasSort(prefs,state) && ['sort-inherit', 'restore', 'Use default sort'],
          ['list-density', 'list', prefs.compactList ? 'Show note previews' : 'Show compact list']
        ]);
      }
      case 'toggle-density':
      case 'list-density':
        prefs.compactList = !prefs.compactList;
        stored();
        return renderList();
      case 'sort-inherit':
        return changeSorting();
      case 'order-asc':
      case 'order-desc':
      case 'sort-updated':
      case 'sort-created':
      case 'sort-title': {
        const current = window.LotsSearches.sort(prefs, state);
        const field = action.startsWith('order-') ? current.field : action.slice(5);
        const direction = action.startsWith('order-') ? action.slice(6) :
          field === current.field ? current.direction : undefined;
        return changeSorting(field,direction);
      }
      case 'toggle-subnotebooks': {
        const key = 'subnotebooks.'+state.book;
        if (!state.closed.delete(key)) state.closed.add(key);
        prefs.closed = [...state.closed];
        stored();
        renderList();
        $('.ln-results').scrollTop = 0;
        renderEditor();
        return;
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
        paneIPC.send('lots:writing-pane',{id:row.id,title:row.title,body:row.body,markupLanguage:row.markupLanguage,markup,fontFamilies:window.LotsFonts.list(),writing:prefs.writing});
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
        const close=modal('Combine notes','<p>Choose notes in reading order. Originals will be kept.</p><input name="title" required value="Merged note"><select name="output"><option value="note">Create merged note</option><option value="file">Export one Markdown document</option></select><div class="ln-merge-rows" style="max-height:30vh;overflow:auto"></div><details><summary>Combined text preview</summary><pre style="white-space:pre-wrap;max-height:25vh;overflow:auto"></pre></details>','Continue',async values=>{
          const ids=values.getAll('notes');
          if(ids.length<2)throw Error('Select at least two notes.');
          await Promise.all(ids.map(id=>drafts.flush(id)));
          if (values.get('output')==='file') return window.LotsExport.combined(ids.map(id=>items.find(row=>row.id===id)));
          const snapshot=window.LotsPrivacy.filterSnapshot(await api.snapshot());
          const parts=[];
          for(const id of ids){
            const row=snapshot.notes.find(x=>x.id===id);
            if(!safe(row))throw Error('A note changed access. Reopen the list.');
            parts.push('<h2>'+escape(pretty(row.title))+'</h2>'+(row.markupLanguage===1?await api.renderMarkdown(row.body):row.body));
          }
          if(!safe(n) || !items.filter(x=>ids.includes(x.id)).every(x=>window.LotsPrivacy.canAccessNote(x.id,x.notebookId))) throw Error('Access changed.');
          const id=await api.createNote(n.notebookId,values.get('title'),parts.join('<hr>'),2);
          await refresh(id,true);
        });
        const rows = root.querySelector('.ln-merge-rows');
        function previewMerge() {
          rows.nextElementSibling.querySelector('pre').textContent = [...rows.querySelectorAll('input:checked')].map(box=>{
            const row=items.find(item=>item.id===box.value);
            return pretty(row.title)+'\n'+(row.markupLanguage===1?row.body:window.LotsMarkdown.fromHTML(row.body));
          }).join('\n\n');
        }
        for (const item of items) {
          const row=document.createElement('div');
          row.innerHTML='<button type="button" aria-label="Move earlier">↑</button><button type="button" aria-label="Move later">↓</button><label><input type="checkbox" name="notes" value="'+escape(item.id)+'" '+(item.id===n.id?'checked':'')+'>'+escape(pretty(item.title))+'</label>';
          row.firstChild.onclick=()=>{ row.previousElementSibling?.before(row); previewMerge(); };
          row.children[1].onclick=()=>{ row.nextElementSibling?.after(row); previewMerge(); };
          rows.append(row);
        }
        rows.onchange=previewMerge;previewMerge();return close;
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
        if (!n || n.readOnly)
          return;
        return moveDialog('Move note','<p>Currently in '+escape(notebookPath(n.notebookId,true))+'</p>',
            state.notebooks.filter(b => !b.readOnly && !b.privacyLocked),n.notebookId,async target => {
              const location = {...currentLocation(), ...capturePosition()}, space = state.spaceId;
              await moveWithReview(n.id, target, async (live, sameAccess) => {
                selectView('book', target);
                await refresh(n.id, true);
                if (sameAccess) offerFilingUndo(live,location,space,false);
              });
            });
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
        if (n) {
          await drafts.flush(n.id);
          const location = {...currentLocation(), ...capturePosition()}, space = state.spaceId;
          await api.trashNote(n.id);
          await refresh();
          offerFilingUndo(n,location,space,true);
        }
        return;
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
      case 'review-deletion': {
        const request=window.LotsAccount.reviewDeletion();
        const scope=request.direction==='incoming'?'on this Mac from the server':
          request.direction==='trash'?'to the server Trash':'permanently on the server';
        return modal('Review bulk deletion','<p>Sync will apply '+request.count+' note or notebook deletions '+scope+
          '. These changes can affect other devices. If unexpected, cancel and verify your backups first.</p>'+
          '<label><input type="checkbox" required> I expected these deletions</label>', 'Allow and sync',async()=>{
            await flushDrafts();
            request.approve();
            await act('sync');
          },{destructive:true});
      }
      case 'stop-sync':
        window.LotsAccount.cancelSync();
        notify('Stop requested. Waiting for the current operation to finish.');
        return;
      case 'sync-log': {
        const events=window.LotsHealthSync().events.reverse();
        return modal('Recent sync activity','<p>Only timing, status and item counts are stored on this Mac.</p>'+
          events.map(e=>'<p>'+escape(new Date(e.time).toLocaleString())+' · '+escape(e.status)+
          '<br>'+e.read+' checked · '+e.sent+' uploaded</p>').join(''),'Done');
      }
      case 'check-versions': {
        const candidates=state.notes.filter(row=>!row.privacyLocked && !row.protected && !row.conflict && !row.trashed &&
          !drafts.pending(row.id) && window.LotsPrivacy.canAccessNote(row.id,row.notebookId));
        let stopped=false;
        const close=modal('Check server copies','<p role="status" data-verify></p>','Stop',null,{onClose:()=>{stopped=true;}});
        const status=$('[data-verify]');
        const differences=[];
        let unavailable=0, checked=0, consecutive=0;
        for (const note of candidates) {
          if (stopped || state.sync.running || consecutive>=3) break;
          status.textContent='Checking '+(checked+unavailable+1)+' of '+candidates.length+' accessible notes…';
          try {
            const same=await api.compareRemote(note.id,true);
            if (!same) differences.push(note);
            checked++;
            consecutive=0;
          } catch { unavailable++; consecutive++; }
        }
        if (stopped) return;
        close();
        const names=differences.filter(row=>window.LotsPrivacy.canAccessNote(row.id,row.notebookId))
          .slice(0,15).map(row=>'<li>'+escape(pretty(row.title))+'</li>').join('');
        return modal('Server comparison','<p>'+checked+' checked · '+differences.length+' different · '+
          (candidates.length-checked)+' unchecked</p><p>Compared titles, text, format and notebook placement. Pending edits may differ. No notes changed.</p>'+
          (names?'<ul>'+names+'</ul><p>Open a note and choose Compare versions to inspect it.</p>':''),'Done');
      }
      case 'sync-status': {
        const actions = ['review-deletion','stop-sync','check-versions','sync-log','recover','conflicts','pending','sync','sync-settings'];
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
      case 'find-next': return finder.next();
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
      if (target.classList.contains('disclose')) {
        // Only explicit disclosures open branches. Closing a parent also folds
        // its descendants, without changing the separate notes-list section.
        if (state.expandedBooks.has(id)) {
          for (const child of notebookTree(id)) state.expandedBooks.delete(child);
        } else state.expandedBooks.add(id);
      } else if (!state.closed.delete(id)) {
        state.closed.add(id);
      }
      saveTreeState();
      renderSidebar();
      root.querySelector('.ln-sidebar [data-section="' + CSS.escape(id) + '"]')?.focus({preventScroll:true});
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
      state.selected=target.dataset.taskNote;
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
      state.selected = target.dataset.noteId;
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
      state.selected = target.dataset.noteId;
      render();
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
  let draggingNote = '', dropTarget;
  const clearDrop = () => { dropTarget?.classList.remove('ln-drop-target'); dropTarget = null; };
  root.addEventListener('dragstart', event => {
    const row = event.target.closest('.ln-row[draggable="true"]');
    if (!row || !event.dataTransfer) return;
    draggingNote = row.dataset.noteId;
    event.dataTransfer.setData('application/x-lotsofnotes-note', draggingNote);
    event.dataTransfer.effectAllowed = 'copyMove';
  });
  function notebookDrop(event) {
    const row=event.target.closest('.ln-results .ln-row[data-note-id]');
    if (row && draggingNote && !event.altKey && state.view==='book' && !state.query &&
        !book(state.book)?.readOnly && row.dataset.noteId!==draggingNote &&
        event.dataTransfer?.types.includes('application/x-lotsofnotes-note') &&
        pinned.has(draggingNote)===pinned.has(row.dataset.noteId)) {
      return {target:row,reorder:true};
    }
    const target = event.target.closest('.ln-bookrow [data-book-id], .ln-book-card[data-book-id], .ln-subbook[data-book-id]');
    if (!draggingNote || !target || !event.dataTransfer?.types.includes('application/x-lotsofnotes-note')) return null;
    const note = state.notes.find(item => item.id === draggingNote), dest = book(target.dataset.bookId);
    if (!note || note.privacyLocked || note.readOnly || note.trashed || !dest || dest.privacyLocked || dest.readOnly ||
        dest.id === note.notebookId || state.templateFolders.has(dest.id)) return null;
    if (event.altKey && !organization.eligible(note, dest.id)) return null;
    return {target, note, dest};
  }
  root.addEventListener('dragover', event => {
    const drop = notebookDrop(event);
    if (dropTarget !== drop?.target) clearDrop();
    if (!drop) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = event.altKey ? 'copy' : 'move';
    dropTarget = drop.target;
    dropTarget.classList.add('ln-drop-target');
  });
  root.addEventListener('dragleave', event => {
    if (dropTarget && !dropTarget.contains(event.relatedTarget)) clearDrop();
  });
  root.addEventListener('dragend', () => { clearDrop(); draggingNote = ''; });
  root.addEventListener('drop', async event => {
    const drop = notebookDrop(event);
    clearDrop();
    if (!drop || event.dataTransfer.getData('application/x-lotsofnotes-note') !== draggingNote) return;
    event.preventDefault(); event.stopPropagation();
    if (drop.reorder) {
      const ids=visibleNotes().filter(n=>!n.privacyLocked && !n.protected).map(n=>n.id);
      const from=ids.indexOf(draggingNote), to=ids.indexOf(drop.target.dataset.noteId);
      const folder=state.book;
      draggingNote='';
      if (from<0 || to<0) return;
      ids.splice(to,0,ids.splice(from,1)[0]);
      try {
        await api.organization.arrange(folder,ids,organization.entries.get('order.'+folder)?.t);
        await refresh();
      } catch(error) { report(error); }
      return;
    }
    const {note, dest} = drop, additional = event.altKey;
    const location = {...currentLocation(), ...capturePosition()}, space = state.spaceId;
    draggingNote = '';
    try {
      if (!additional) {
        await moveWithReview(note.id, dest.id, async (live, sameAccess) => {
          await refresh();
          if (space!==state.spaceId) return;
          notify('Moved to ' + dest.title + '.');
          if (sameAccess) offerFilingUndo(live,location,space,false);
        });
        return;
      }
      await drafts.flush(note.id);
      await api.organization.setMembership(note.id, dest.id, true);
      await refresh();
      if (space===state.spaceId) notify('Added to ' + dest.title + '.');
    } catch (error) { report(error); }
  });
  function paneRange(which) {
    const sidebar = which === 'sidebar';
    const min = sidebar ? 180 : 205;
    const reserved = sidebar ? 205 : narrow.matches ? 0 : $('.ln-sidebar').getBoundingClientRect().width;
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
    handle.ondblclick = () => {
      delete prefs[which+'Width'];
      root.style.removeProperty('--'+which+'-width');
      stored(); updatePaneLimits();
    };
    handle.onkeydown = event => {
      const amount = event.shiftKey ? 25 : 10;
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
      handle.onpointermove = e => resizePane(which,width + e.clientX - start);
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
    const sameScope = !target && !isShelf() && state.view!=='unavailable';
    const previousShortcut = activeSearch()?.id;
    if (target) Object.assign(state,target);
    else if (isShelf() || state.view === 'unavailable') state.view='all';
    state.query = value;
    editedSelection = '';
    resetPages();
    const visible = visibleNotes();
    if (!visible.some(n => n.id === state.selected))
      state.selected = visible[0]?.id || '';
    render(false,visible,sameScope && activeSearch()?.id===previousShortcut);
    $('.ln-results').scrollTop=0;
    revealSelection();
  }
  $('[data-action="search"]').oninput = () => searchChanged();
  $('[data-action="search"]').addEventListener('focus', () => {
    if (state.focus) focusMode();
  });
  const focusRow = (index) => {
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
    state.selected = row.dataset.noteId;
    render();
    const selected = root.querySelector('[data-note-id="' + CSS.escape(state.selected) + '"]');
    selected?.focus();
    selected?.scrollIntoView({block: 'nearest'});
  };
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
      state.selected = destination.id;
      render();
      $('.ln-row.selected')?.focus({preventScroll:true});
      revealSelection();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const index = [...$('.ln-results').querySelectorAll('[data-note-id]')].indexOf(target);
      focusRow(index + (event.key === 'ArrowDown' ? 1 : -1));
    }
  });
  // Keep zoom outside the saved document and the Electron window.
  if (paneIPC) {
    let noteZoom = 1;
    const indicator = document.createElement('button');
    indicator.type='button';
    indicator.className='ln-zoom-reset';
    indicator.title='Reset note zoom (⌘0)';
    $('.ln-title-spacer').after(indicator);
    function updateZoom() {
      const percent=Math.round(noteZoom*100);
      indicator.hidden=percent===100;
      indicator.textContent=percent+'% · Reset';
      indicator.setAttribute('aria-label','Zoom '+percent+' percent. Reset zoom');
    }
    function zoom(factor) {
      noteZoom = Math.min(2, Math.max(0.6, factor));
      root.style.setProperty('--note-zoom', String(noteZoom));
      updateZoom();
    }
    indicator.onclick=()=>zoom(1);
    updateZoom();
    window.addEventListener('keydown', e => {
      if (root.hidden || e.isComposing || e.altKey || e.ctrlKey || !(e.shiftKey || e.metaKey)) return;
      // Preserve + and _ in text fields. Keypad and Command shortcuts work while typing.
      if (!e.metaKey && !e.code.startsWith('Numpad') &&
          (e.target.isContentEditable || e.target.matches?.('input,textarea'))) return;
      const reset = e.metaKey && e.key === '0';
      const step = ['+', '='].includes(e.key) ? 1 : ['-', '_'].includes(e.key) ? -1 : 0;
      if (!reset && !step) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      zoom(reset ? 1 : (Math.round(noteZoom * 10) + step) / 10);
    }, true);
    window.addEventListener('wheel', e => {
      // Chromium delivers trackpad pinches as Ctrl-wheel. Shift may remap the wheel to X.
      if (root.hidden || e.altKey || e.metaKey || !(e.shiftKey || e.ctrlKey)) return;
      if (e.shiftKey && !e.ctrlKey && prefs.writing?.horizontalScroll) return;
      const units = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 100 : 1;
      const delta = (e.deltaY || (e.shiftKey && e.deltaX)) * units;
      if (!delta) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      zoom(noteZoom * Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.001)));
    }, { capture: true, passive: false });
  }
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
      else if (!$('.ln-find').hidden)
        finder.close();
      else if (state.focus)
        focusMode();
      else if (state.drawer)
        closeDrawer(true);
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
    if (!e.metaKey || e.altKey || e.ctrlKey)
      return;
    const action =
        (e.shiftKey ? {a:'format-toolbar', i:'info', n: 'new-book', f: 'focus', s: 'star', p: 'pin', '|': 'sidebar', '\\': 'sidebar'} :
                      {j:'spaces', l:'app-lock', n: 'new-note', g: 'global-search', f: 'find', r:'replace', ',': 'settings', s: 'save'})[key];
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
        logActivity(id,'Saved locally',time);stored();
        if (paneNote?.id===id) {
          Object.assign(paneNote,{title:sent.title,body:sent.body,markupLanguage:sent.markupLanguage,updatedAt:time,editedAt:sent.editedAt || time});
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
          updatedAt: time, editedAt: sent.editedAt || time,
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
      playVideo:url=>paneIPC?.send('lots:video',url),
      localLink:()=>paneIPC?.invoke('lots:pick-local'),
      copyHeading:link=>require('electron').clipboard.writeText(link),
      linkDestination:note=>notebookPath(note.notebookId,true),
      async newLinkedNote(title,id) {
        const source=shownNote();
        if (source?.id!==id || source.shareId || book(source.notebookId)?.shared || source.readOnly || source.privacyLocked) throw Error('Choose a private note.');
        const target=await api.createNote(source.notebookId,title,'',2,'');
        await refresh(); return target;
      },
      async addTag(title,id) {
        await api.changeTag(id,{title},true);
        await refresh();
      },
      onChange(changes) {
        const row = state.notes.find(n => n.id === changes.id);
        if (!row || row.readOnly)
          return;
        if (row.id === state.selected) editedSelection = row.id;
        drafts.edit({...changes,origin:{book:row.notebookId,shared:!!row.shareId,shareId:row.shareId || ''}}, row.updatedAt,row);
        inspector?.refresh();
        clearTimeout(updateListTimer);
        updateListTimer = setTimeout(renderList, 180);
      },
      async onAttach(kind) {
        const n = shownNote();
        if (!n || n.readOnly)
          return;
        try {
          const attachment = await api.pickRichAttachment(n.id,kind==='image');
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
        if (url.startsWith('lotsofnotes://local/')) return paneIPC?.invoke('lots:show-local',url).catch(report);
        const link = /^lotsofnotes:\/\/(note|notebook)\/([a-f0-9]{32})\/?$/i.exec(url);
        if (link) return openAppLink(link[1].toLowerCase(),link[2].toLowerCase()).catch(report);
        return api.openExternal(url).catch(report);
      },
      onOpenResource: (id, noteId = state.selected) => api.openResource(id, noteId).catch(report)
    });
  }
  window.addEventListener('lots-privacy-change', () => {
    if (!drafts) return;
    refreshSerial++; wantedNote = null;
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
    for (const toast of root.querySelectorAll('.ln-toast')) {
      clearTimeout(toast.hideTimer);
      toast.hidden = true;
      toast.replaceChildren();
    }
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
      prefs = JSON.parse(localStorage.getItem(prefsKey) || '{}') || {};
      for (const id of prefs.stars || [])
        starred.add(id);
      for (const id of prefs.pins || [])
        pinned.add(id);
      // Older versions stored closed notebook IDs alongside section names.
      // Keep section preferences. Previously unseen branches start folded.
      state.closed = new Set((prefs.closed || []).filter(key => !/^[a-f0-9]{32}$/i.test(key)));
      state.expandedBooks = new Set(prefs.expandedBooks || []);
      prefs.compactList ??= false;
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
    await covers.ready.catch(report);
    setUpEditor();
    finder = window.LotsFindReplace.mount($('.ln-find'), {
      getNote: shownNote, getBody: () => $('.ln-write:not([hidden]) .lon-rich')
    });
    writingSettings = window.LotsWritingSettings.mount(root, {
      get: () => prefs.writing, save: value => {
        const changeTutorials = !!value.showTutorials !== !!prefs.writing?.showTutorials;
        const changeTree = value.tree !== (prefs.writing?.tree || 'classic');
        prefs.writing = value; stored();
        if (changeTree && !root.hidden) renderSidebar();
        if (paneNote) paneIPC.send('lots:writing-pane', {action:'writing-settings', writing:value});
        if (changeTutorials) refresh().catch(report);
      },
      updates: paneIPC && ((action,value) => paneIPC.invoke('lots:updates',action,value)),
      showBackupStatus,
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
    if (!window.lotsBackupTimer) {
      const checkBackups = () => scheduledBackups().catch(report);
      window.lotsBackupTimer = setInterval(checkBackups,60000);
      window.addEventListener('focus', checkBackups);
      window.addEventListener('lots-privacy-change', checkBackups);
      checkBackups();
    }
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
    window.addEventListener('lots-sync-health', () => {
      if ($('.ln-sync-info')) updateSyncPanel(syncSummary());
    });
    let pollTimer;
    async function pollVisibleLibrary() {
      clearTimeout(pollTimer);
      if (document.hidden) return;
      try {
        if (root.hidden || state.busy || loadingView || state.sync.running) return;
        const token = await api.changeToken?.();
        if (token == null || token !== snapshotToken) scheduleRefresh();
      } catch (error) { report(error); }
      finally { armPoll(); }
    }
    function armPoll() {
      clearTimeout(pollTimer);
      if (!document.hidden) pollTimer = setTimeout(pollVisibleLibrary, 30000);
    }
    document.addEventListener('visibilitychange', () => { armPoll(); scheduleRefresh(); });
    armPoll();
    window.addEventListener('lots-sync-state', event => {
      state.sync.running = event.detail;
      // Starting a retry does not prove that the preceding failure has cleared.
      renderSyncButton();
      if (!event.detail) {
        if (loadingView) loadingView.then(scheduleRefresh);
        else scheduleRefresh();
      }
    });
    const sweep = () => api.sweepAttachmentCache().catch(() => {});
    scheduleOffline();
    setInterval(scheduleOffline, 15*60000);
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
