// The catalog is an ordinary Joplin notebook with a synchronized user_data key.
// Renaming it, or creating another notebook named Templates, does not change identity.
(() => {
  'use strict';
  const application = 'net.lotsofnotes.mac-desktop';
  const catalogKey = 'templateCatalog';
  let models;
  function connect() {
    if (!window.lotsRuntime) return;
    const { Note, Folder, Resource, Setting, store, itemIsReadOnly, source } = window.lotsRuntime;
    models = { Note, Folder, Resource, Setting, store, itemIsReadOnly, source };
  }
  connect();
  window.addEventListener('lots-runtime-ready', connect, { once: true });

  const unusable = item => !item || item.deleted_time || item.encryption_applied || item.is_locked;
  function readOnly(model, item) {
    return models.itemIsReadOnly(model.modelType(), models.source, item,
      models.Setting.value('sync.userId'), models.store.getState().shareService);
  }
  function marker(folder) {
    try {
      const entry = JSON.parse(folder.user_data || '{}')[application]?.[catalogKey];
      return entry?.v === 1 && !entry.d;
    } catch { return false; }
  }
  function ownership(folder, byId) {
    let current = folder;
    const seen = new Set();
    const result = { private: true, writable: true, shareId: '' };
    while (current) {
      if (unusable(current) || seen.has(current.id)) return null;
      seen.add(current.id);
      result.writable &&= !readOnly(models.Folder, current);
      if (current.share_id || current.is_shared) {
        result.private = false;
        if (current.share_id && !result.shareId) result.shareId = current.share_id;
      }
      if (!current.parent_id) return result;
      current = byId.get(current.parent_id);
    }
    return null;
  }
  async function catalog() {
    await window.notesAPI.ready;
    const folders = await models.Folder.all({ includeDeleted: false });
    const byId = new Map(folders.map(folder => [folder.id, folder]));
    const parents = new Map(folders.map(folder => [folder.id, folder.parent_id || '']));
    const access = new Map(folders.map(folder => [folder.id, ownership(folder, byId)]));
    const marked = folders.filter(folder => access.get(folder.id)?.private && marker(folder))
      .sort((a,b) => a.id.localeCompare(b.id));
    return { folders, access, marked, parents };
  }
  async function folderIds() { return (await catalog()).marked.map(folder => folder.id); }

  // Two fast clicks in one window must not create two catalogs. Offline devices
  // can independently create marked folders; after sync we read their union.
  let creating;
  async function ensureCatalog() {
    if (!creating) creating = (async () => {
      const { folders, marked, access, parents } = await catalog();
      const writable = marked.find(folder => access.get(folder.id).writable && canUseFolder(folder.id, parents));
      if (writable) return writable.id;
      if (marked.length) throw new Error('Unlock your templates notebook before saving a template.');
      const taken = new Set(folders.filter(f => !f.parent_id).map(f => f.title.toLocaleLowerCase()));
      let name = 'Templates';
      if (taken.has(name.toLocaleLowerCase())) {
        name = 'Lots of Notes Templates';
        for (let i = 2; taken.has(name.toLocaleLowerCase()); i++) name = 'Lots of Notes Templates ' + i;
      }
      const userData = { [application]: { [catalogKey]: { v: 1, t: Date.now() } } };
      const folder = await models.Folder.save({ title: name, parent_id: '', user_data: JSON.stringify(userData) },
        { userSideValidation: true });
      return folder.id;
    })().finally(() => { creating = null; });
    return creating;
  }
  function usableNote(note) {
    return !unusable(note) && !note.is_conflict && [1,2].includes(note.markup_language);
  }
  const canUseFolder = (id, parents) => !window.LotsPrivacy || window.LotsPrivacy.canAccessFolder(id, parents);
  const canUseNote = (note, parents) => !window.LotsPrivacy || window.LotsPrivacy.canAccessNote(note.id, note.parent_id, parents);
  async function list() {
    const {marked, parents} = await catalog();
    const ids = new Set(marked.filter(f => canUseFolder(f.id, parents)).map(f => f.id));
    if (!ids.size) return [];
    const fields = ['id','title','parent_id','body','updated_time','markup_language',
      'encryption_applied','is_conflict','is_locked','deleted_time'];
    const groups = await Promise.all([...ids].map(id => models.Note.previews(id, {fields})));
    return groups.flat().filter(n => usableNote(n) && canUseNote(n, parents)).map(n => ({
      id: n.id, title: n.title || '', notebookId: n.parent_id, body: n.body || '',
      markupLanguage: n.markup_language, updatedAt: n.updated_time
    })).sort((a,b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  }
  const referencePattern = /:\/([0-9a-f]{32})(?![0-9a-f])/gi;
  async function copyBody(body, sourceAccess, destinationAccess, sourceNote) {
    if (sourceAccess.private && destinationAccess.private) return body;
    if (sourceAccess.shareId && sourceAccess.shareId === destinationAccess.shareId) return body;
    const ids = new Set(window.notesAPI.referenceIds(sourceNote));
    const attachments = [];
    // Check all local bytes first. Cross-share attachments must have their own
    // resource records; an outstanding download must not create a broken copy.
    for (const id of ids) {
      const resource = await models.Resource.load(id);
      if (!resource) {
        if (await models.Note.load(id)) continue; // Note links use the same :/id spelling.
        throw new Error('Sync this Mac before copying a note with unavailable links or attachments across notebook shares.');
      }
      if ((resource.share_id||"") !== sourceAccess.shareId || unusable(resource) || !(await models.Resource.isReady(resource))
        || !(await models.Resource.fsDriver().exists(models.Resource.fullPath(resource)))) {
        throw new Error('Download the attachments on this Mac before copying this note across notebook shares.');
      }
      attachments.push(id);
    }
    const copied = new Map();
    for (const id of attachments) {
      const row = await models.Resource.duplicateResource(id, { share_id: destinationAccess.shareId });
      copied.set(id, row.id);
    }
    return body.replace(referencePattern, (match, id) => copied.has(id.toLowerCase()) ? ':/' + copied.get(id.toLowerCase()) : match);
  }
  async function copy(id, targetId, name, templateSource) {
    const { access, marked, parents } = await catalog();
    const note = await models.Note.load(id);
    const source = note && access.get(note.parent_id);
    const target = access.get(targetId);
    if (!usableNote(note) || !source?.writable || !canUseNote(note, parents) || readOnly(models.Note, note)) {
      throw new Error('This note is unavailable for copying.');
    }
    if (!target?.writable || !canUseFolder(targetId, parents)) throw new Error('Choose a writable destination notebook.');
    const catalogs = new Set(marked.map(folder => folder.id));
    if (templateSource && (!catalogs.has(note.parent_id) || catalogs.has(targetId))) {
      throw new Error('Choose a saved template and a destination outside Templates.');
    }
    if (!templateSource && !catalogs.has(targetId)) throw new Error('The template notebook is unavailable.');
    const title = name === undefined ? note.title || 'Untitled' : String(name).trim();
    if (!title) throw new Error('Enter a name.');
    let ancestor = note.parent_id;
    const seen = new Set();
    if (window.LotsPrivacy?.isNoteProtected?.(id)) throw Error("Protected notes cannot be copied into unprotected templates.");
    while (ancestor && !seen.has(ancestor)) {
      if (window.LotsPrivacy?.isProtected?.(ancestor)) throw Error("This notebook protects its contents. Copying to an unlocked template is blocked.");
      seen.add(ancestor); ancestor=parents.get(ancestor);
    }
    const body = await copyBody(note.body || '', source, target,note);
    // Only copy title, body and language. In particular, do not copy ID, lock,
    // note history, application metadata, invitees, or ownership to the new note.
    if (!canUseNote(note, parents) || !canUseFolder(targetId, parents)) throw new Error('Unlock this item to continue.');
    const now = new Date();
    const expand = text => templateSource ? String(text).replace(/\{\{(date|time|datetime)\}\}/gi, (_, token) => {
      const key = token.toLowerCase();
      return key === 'date' ? now.toLocaleDateString() : key === 'time' ? now.toLocaleTimeString() : now.toLocaleString();
    }) : text;
    return window.notesAPI.createNote(targetId, expand(title), expand(body), note.markup_language);
  }
  async function saveFromNote(id, name) {
    await window.notesAPI.ready;
    const note = await models.Note.load(id);
    const { access, parents } = await catalog();
    if (!usableNote(note) || !access.get(note.parent_id)?.writable || !canUseNote(note, parents) || readOnly(models.Note, note)) {
      throw new Error('This note is unavailable for copying.');
    }
    if (name !== undefined && !String(name).trim()) throw new Error('Enter a name.');
    return copy(id, await ensureCatalog(), name, false);
  }
  const createNote = (id, target, title) => copy(id, target, title, true);

  function make(tag, content) {
    const el = document.createElement(tag);
    if (content !== undefined) el.textContent = content;
    return el;
  }
  function field(dialog, label, control) {
    const name = make('label', label);
    name.append(control);
    dialog.append(name);
  }
  async function choose(preferredDestination) {
    const [templates, inventory] = await Promise.all([list(), catalog()]);
    const app = document.getElementById('lots-app');
    if (!app || window.LotsPrivacy?.status().appLocked || app.querySelector('.ln-dialog-wrap')) return null;
    const previous = document.activeElement;
    const layer = make('div'); layer.className = 'ln-dialog-wrap';
    const dialog = make('form'); dialog.className = 'ln-dialog';
    dialog.setAttribute('role','dialog'); dialog.setAttribute('aria-modal','true');
    dialog.setAttribute('aria-label','New note from template');
    dialog.append(make('h2','New note from template'));
    const select = make('select'), name = make('input'), where = make('select');
    const selected = new Map(templates.map(t => [t.id,t]));
    const catalogs = new Set(inventory.marked.map(f => f.id));
    const folders = inventory.folders.filter(f => !catalogs.has(f.id) && inventory.access.get(f.id)?.writable
      && canUseFolder(f.id, inventory.parents) && (!window.lotsCanUseNotebook || window.lotsCanUseNotebook(f.id)));
    const allById = new Map(inventory.folders.map(f => [f.id, f]));
    function path(folder) {
      const parts = [];
      while (folder) { parts.unshift(folder.title || 'Untitled notebook'); folder = allById.get(folder.parent_id); }
      return parts.join(' / ');
    }
    for (const t of templates) select.add(new Option(t.title || 'Untitled',t.id));
    for (const f of folders.sort((a,b) => path(a).localeCompare(path(b)))) where.add(new Option(path(f),f.id));
    if (!folders.length) where.add(new Option('My Notebook',''));
    if (folders.some(f => f.id === preferredDestination)) where.value = preferredDestination;
    const setTitle = () => { name.value = selected.get(select.value)?.title || 'Untitled'; };
    select.onchange = setTitle;
    const footer = make('footer'), cancel = make('button',templates.length?'Cancel':'Done');
    cancel.type = 'button'; cancel.className = 'ln-button'; footer.append(cancel);
    let submit;
    if (templates.length) {
      setTitle(); name.required = true; name.maxLength = 255;
      field(dialog,'Template',select); field(dialog,'Note title',name); field(dialog,'Notebook',where);
      submit = make('button','Create note'); submit.type = 'submit'; submit.className = 'ln-button emphasis'; footer.append(submit);
    } else {
      dialog.append(make('p','Choose “Save as template” from a note’s menu to reuse its formatting and contents.'));
    }
    const status = make('p'); status.setAttribute('role','alert');
    dialog.append(status,footer); layer.append(dialog); app.append(layer);
    return new Promise(resolve => {
      const onLock = () => close(null);
      const close = id => {
        window.removeEventListener('lots-privacy-change', onLock);
        layer.remove(); if (previous?.isConnected) previous.focus(); resolve(id);
      };
      window.addEventListener('lots-privacy-change', onLock, {once:true});
      cancel.onclick = () => close(null);
      layer.addEventListener('keydown',event => {
        if (event.key === 'Escape' && !cancel.disabled) {event.preventDefault();event.stopPropagation();close(null);}
        if (event.key === 'Tab') {
          const inputs = Array.from(dialog.querySelectorAll('input,select,button')).filter(el => !el.disabled);
          if (!inputs.length) return;
          if (event.shiftKey && document.activeElement === inputs[0]) {event.preventDefault();inputs.at(-1).focus();}
          else if (!event.shiftKey && document.activeElement === inputs.at(-1)) {event.preventDefault();inputs[0].focus();}
        }
      });
      dialog.onsubmit = async event => {
        event.preventDefault(); if (!submit || submit.disabled) return;
        submit.disabled = true; cancel.disabled = true; status.textContent = '';
        try {
          const target = where.value || (window.lotsDefaultNotebook
            ? await window.lotsDefaultNotebook() : await window.notesAPI.createNotebook('My Notebook'));
          if (window.lotsCanUseNotebook && where.value && !window.lotsCanUseNotebook(target)) {
            throw new Error('Choose a writable notebook in this space.');
          }
          close(await createNote(select.value, target, name.value));
        } catch (err) {
          status.textContent = err.message || 'The note could not be created.';
          submit.disabled = false; cancel.disabled = false;
        }
      };
      (templates.length ? select : cancel).focus();
    });
  }
  window.LotsTemplates = Object.freeze({ list, folderIds, saveFromNote, createNote, choose });
})();
