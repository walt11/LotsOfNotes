/* Browse and reconstruct the same revision chains used by other Joplin clients. */
(() => {
  'use strict';
  let core;
  function connect() {
    if (!window.lotsHistoryRuntime) return;
    core = window.lotsHistoryRuntime;
    delete window.lotsHistoryRuntime;
  }
  connect();
  window.addEventListener('lots-runtime-ready', connect, { once: true });
  const allowed = id => window.LotsPrivacy?.canAccessFolder(id) !== false;

  async function currentNote(id) {
    await window.notesAPI.ready;
    if (!core) throw new Error('The version history service is unavailable.');
    const note = await core.note.load(id);
    if (!note || note.encryption_applied || note.is_locked || !allowed(note.parent_id) ||
        window.LotsPrivacy?.canAccessNote(note.id, note.parent_id) === false)
      throw new Error('Unlock this note to view its version history.');
    return note;
  }

  async function revisions(id) {
    await currentNote(id);
    return core.revisions.allByType(core.note.modelType(), id);
  }

  async function readVersion(id, revisionId) {
    const all = await revisions(id);
    const index = all.findIndex(entry => entry.id === revisionId);
    if (index < 0) throw new Error('This version is no longer available.');
    const historical = await core.service.revisionNote(all, index);
    if (typeof historical?.title !== 'string' || typeof historical.body !== 'string' ||
        ![1, 2].includes(historical.markup_language))
      throw new Error('This version could not be reconstructed.');
    await currentNote(id);
    return { title: historical.title, body: historical.body, markupLanguage: historical.markup_language };
  }

  // Called under the adapter's serialized, permission-checked write queue.
  async function checkpoint(note) {
    if (!core.settings.value('revisionService.enabled'))
      throw new Error('Version history is disabled in this Joplin profile.');
    const current = await currentNote(note.id);
    if (current.updated_time !== note.updated_time || current.body !== note.body ||
        current.title !== note.title || current.markup_language !== note.markup_language)
      throw new Error('This note changed while saving its version.');
    const created = await core.service.createNoteRevision_(current, null, true);
    // If the existing tip is identical, Joplin returns null instead of duplicating it.
    const entry = created || await core.revisions.latestRevision(core.note.modelType(), note.id);
    if (!entry) throw new Error('Could not save a recoverable version of this note.');
    const verified = await readVersion(note.id, entry.id);
    if (verified.title !== note.title || verified.body !== note.body || verified.markupLanguage !== note.markup_language)
      throw new Error('The saved version could not be verified. Reopen version history.');
    return entry.id;
  }

  // An unlocked ancestor still protects the source when this session ends.
  // Do not offer a copy that would escape it or cross a sharing boundary.
  function copyDestinations(source, notebooks) {
    const books = new Map(notebooks.map(book => [book.id, book]));
    const from = books.get(source.parent_id);
    const available = new Map();
    if (!from || window.LotsPrivacy?.isNoteProtected?.(source.id) ||
        window.LotsPrivacy?.canAccessNote(source.id, from.id, notebooks) === false ||
        (source.share_id || '') !== (from.shareId || '')) return available;
    function path(book) {
      const seen = new Set(), names = [], locks = [];
      // A share just created on an ancestor can precede propagation to the
      // child. Treat a path in transition as unavailable for history copies.
      const shareId = book.shareId || '';
      if (!allowed(book.id)) return null;
      while (book) {
        if (book.privacyLocked || seen.has(book.id) || (book.shared && !book.shareId) ||
            (book.shareId && book.shareId !== shareId)) return null;
        seen.add(book.id);
        if (window.LotsPrivacy?.isProtected?.(book.id)) locks.push(book.id);
        names.unshift(book.title || 'Untitled notebook');
        if (!book.parentId) return {name:names.join(' / '), locks:JSON.stringify(locks)};
        book = books.get(book.parentId);
      }
      return null;
    }
    const origin = path(from);
    if (!origin) return available;
    for (const book of books.values()) {
      if (book.readOnly || !!from.shared !== !!book.shared ||
          (from.shareId || '') !== (book.shareId || '')) continue;
      const destination = path(book);
      if (destination && destination.locks === origin.locks) available.set(book.id, destination.name);
    }
    return available;
  }

  async function copyVersion(id, revisionId, folderId, reviewed) {
    const version = await readVersion(id, revisionId);
    if (!folderId || !allowed(folderId)) throw new Error('Select an unlocked destination notebook.');
    const {notebooks} = await window.notesAPI.snapshot();
    const source = await currentNote(id);
    if (reviewed && (source.parent_id !== reviewed.parent_id || source.share_id !== reviewed.share_id))
      throw new Error('The source notebook changed. Reopen version history.');
    if (!copyDestinations(source, notebooks).has(folderId))
      throw new Error('Choose a destination with the same access as the original.');
    return window.notesAPI.createNote(folderId, version.title, version.body, version.markupLanguage, source.share_id || '');
  }

  const expectedNote = note => ({
    id: note.id, title: note.title, body: note.body, markupLanguage: note.markup_language,
    updatedAt: note.updated_time, notebookId: note.parent_id,
  });

  let activeSheet;
  window.addEventListener('lots-privacy-change', () => activeSheet?.close(true));

  async function open(id, { notebooks, onRestored } = {}) {
    if (activeSheet) return;
    const host = document.getElementById('lots-app');
    const previous = document.activeElement;
    const shade = document.createElement('div');
    shade.className = 'lh-shade';
    shade.innerHTML = '<section class="lh-sheet" role="dialog" aria-modal="true" aria-label="Version history">' +
      '<header><h2>Version history</h2><button type="button" class="lh-close" aria-label="Close version history"><span class="ln-i ln-i-close" aria-hidden="true"></span></button></header>' +
      '<div class="lh-content"><div class="lh-line"><label>Saved version<select class="lh-versions"></select></label>' +
      '<button type="button" class="ln-button lh-save-version">Save current version</button></div>' +
      '<div class="lh-preview" aria-label="Version preview" tabindex="0"><h3></h3><div class="lh-body"></div></div>' +
      '<div class="lh-status" role="status"></div><label class="lh-destination">Copy to notebook<select></select></label></div>' +
      '<footer><div class="lh-question" hidden>Restore this version over the current note? Your current version will be saved first.</div>' +
      '<button type="button" class="ln-button lh-cancel" hidden>Cancel</button><button type="button" class="ln-button emphasis lh-confirm" hidden>Confirm restore</button>' +
      '<button type="button" class="ln-button lh-restore">Restore this note</button>' +
      '<button type="button" class="ln-button emphasis lh-copy">Restore as copy</button></footer></section>';
    host.append(shade);
    const q = selector => shade.querySelector(selector);
    const versionSelect = q('.lh-versions'), destination = q('.lh-destination select');
    const status = q('.lh-status'), preview = q('.lh-preview');
    let closed = false, busy = false, loading = true, generation = 0, expected, editable = false, selected = null;
    let confirming = false, reviewed;
    const buttons = { save: q('.lh-save-version'), restore: q('.lh-restore'), copy: q('.lh-copy'),
      cancel: q('.lh-cancel'), confirm: q('.lh-confirm'), close: q('.lh-close') };

    function close(force = false) {
      if (closed || (busy && !force)) return;
      closed = true;
      generation++;
      shade.remove();
      activeSheet = null;
      if (!force && previous?.isConnected) previous.focus({ preventScroll: true });
    }
    activeSheet = { close };
    buttons.close.focus();

    function controls() {
      const waiting = busy || loading;
      buttons.close.disabled = busy;
      versionSelect.disabled = waiting || !versionSelect.options.length || confirming;
      destination.disabled = waiting || !destination.options.length || confirming;
      buttons.save.disabled = waiting || !editable || confirming;
      buttons.restore.disabled = waiting || !editable || !selected;
      buttons.copy.disabled = waiting || !selected || !destination.value;
      buttons.restore.hidden = buttons.copy.hidden = confirming;
      buttons.confirm.hidden = buttons.cancel.hidden = q('.lh-question').hidden = !confirming;
      buttons.confirm.disabled = buttons.cancel.disabled = waiting;
      q('.lh-destination').hidden = !selected || confirming || !destination.options.length;
      buttons.copy.hidden = confirming || !destination.options.length;
    }
    controls();
    function message(text) { if (!closed) status.textContent = text; }

    function renderPreview(version) {
      q('.lh-preview h3').textContent = version?.title || (version ? 'Untitled note' : '');
      const body = q('.lh-body');
      body.replaceChildren();
      if (version) {
        const html = version.markupLanguage === 2 ? version.body : window.notesAPI.renderMarkdown(version.body);
        const fragment = window.LotsEditor.previewFragment(html);
        for (const element of fragment.querySelectorAll('[tabindex]')) element.removeAttribute('tabindex');
        for (const control of fragment.querySelectorAll('input,button')) control.disabled = true;
        body.append(fragment);
        const compare=document.createElement('button');
        compare.type='button';compare.className='ln-button';compare.textContent='Compare with current note';
        compare.onclick=async()=>{
          try{
            const current=await currentNote(id);
            if(!closed && compare.isConnected)body.replaceChildren(window.LotsConflict.changesView(version,current,'Saved version'));
          }catch(error){message(error.message);}
        };
        body.prepend(compare);
      }
      preview.hidden = !version;
      preview.scrollTop = 0;
    }

    async function showSelection() {
      const ticket = ++generation;
      selected = null;
      renderPreview(null);
      if (!versionSelect.value) {
        loading = false;
        message('No saved versions yet. Joplin keeps versions as you edit.');
        controls();
        return;
      }
      loading = true;
      message('Loading version…');
      controls();
      try {
        const version = await readVersion(id, versionSelect.value);
        if (closed || ticket !== generation) return;
        renderPreview(version);
        selected = version;
        message(destination.options.length ? '' : 'No writable notebook has the same access as this note.');
      } catch (error) {
        if (ticket === generation) message(error.message);
      } finally {
        if (!closed && ticket === generation) { loading = false; controls(); }
      }
    }
    async function load(selectedId) {
      const current = await currentNote(id);
      const snapshot = await window.notesAPI.snapshot();
      const source = snapshot.notes.find(note => note.id === id);
      if (!source || source.privacyLocked || !allowed(current.parent_id) ||
          window.LotsPrivacy?.canAccessNote(id, current.parent_id) === false)
        throw new Error('Unlock this note to view its version history.');
      expected = expectedNote(current);
      editable = !source.readOnly && !source.trashed && Boolean(core.settings.value('revisionService.enabled'));
      const all = await revisions(id);
      if (closed) return;
      versionSelect.replaceChildren();
      for (const entry of [...all].reverse()) {
        const date = new Date(entry.item_updated_time);
        const label = date.toLocaleDateString(undefined, { year:'numeric', month:'short', day:'numeric' }) +
          ' · ' + date.toLocaleTimeString(undefined, { hour:'numeric', minute:'2-digit', second:'2-digit' });
        versionSelect.add(new Option(label, entry.id));
      }
      if (selectedId && all.some(entry => entry.id === selectedId)) versionSelect.value = selectedId;
      destination.replaceChildren();
      reviewed = {parent_id:current.parent_id, share_id:current.share_id};
      const available = copyDestinations(current, snapshot.notebooks);
      for (const book of notebooks || snapshot.notebooks) {
        if (available.has(book.id)) destination.add(new Option(available.get(book.id), book.id));
      }
      if (available.has(current.parent_id) && [...destination.options].some(opt => opt.value === current.parent_id))
        destination.value = current.parent_id;
      await showSelection();
      if (!all.length && !core.settings.value('revisionService.enabled')) message('Version history is disabled in this Joplin profile.');
    }

    async function run(work) {
      if (closed || busy || loading) return;
      busy = true;
      controls();
      try {
        await work();
      } catch (error) {
        message(error.message || 'Version history could not complete this action.');
      } finally {
        busy = false;
        if (!closed) controls();
      }
    }
    async function finishRestore(restored) {
      const wasOpen = !closed;
      close(true);
      if (wasOpen && onRestored) await onRestored(restored);
    }
    buttons.save.onclick = () => run(async () => {
      const saved = await window.notesAPI.checkpointNoteVersion(id, expected);
      await load(saved);
      message('Current version saved.');
    });
    buttons.copy.onclick = () => run(async () => {
      await finishRestore(await copyVersion(id, versionSelect.value, destination.value, reviewed));
    });
    buttons.restore.onclick = () => {
      confirming = true;
      controls();
      buttons.cancel.focus();
    };
    buttons.cancel.onclick = () => {
      confirming = false;
      controls();
      buttons.restore.focus();
    };
    buttons.confirm.onclick = () => run(async () => {
      await finishRestore(await window.notesAPI.restoreNoteVersion(id, versionSelect.value, expected));
    });
    buttons.close.onclick = () => close();
    versionSelect.onchange = showSelection;
    shade.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation();
        if (confirming && !busy) buttons.cancel.click(); else close();
      }
      if (event.key === 'Tab') {
        const controls = [...shade.querySelectorAll('button,select,[tabindex="0"]')].filter(el => !el.disabled && el.getClientRects().length);
        if (!controls.length) { event.preventDefault(); return; }
        if (event.shiftKey && document.activeElement === controls[0]) {
          event.preventDefault(); controls.at(-1).focus();
        } else if (!event.shiftKey && document.activeElement === controls.at(-1)) {
          event.preventDefault(); controls[0].focus();
        }
      }
    });
    try {
      await load();
      if (!closed && !versionSelect.disabled) versionSelect.focus();
    } catch (error) {
      loading = false;
      controls();
      message(error.message || 'Version history could not be loaded.');
    }
  }

  window.LotsHistory = Object.freeze({ open, checkpoint, revisions, readVersion, copyVersion });
})();
