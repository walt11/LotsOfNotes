// Joplin maintains a single primary notebook and its permissions. Personal spaces
// and secondary references live in the owner's private, synchronized catalog.
(() => {
  'use strict';
  const namespace = 'net.lotsofnotes.organization.v1';
  const personal = 'personal';
  const itemId = /^[0-9a-f]{32}$/;
  const spaceKey = /^space\.([0-9a-f]{32})$/;
  const placeKey = /^place\.([0-9a-f]{32})$/;
  const memberKey = /^member\.([0-9a-f]{32})\.([0-9a-f]{32})$/;
  const titleOf = value => typeof value === 'string' ? value.trim() : '';
  const byTitle = (a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  const notebookTitles = new Intl.Collator(undefined, {numeric:true});
  const byNotebookName = (a,b) => notebookTitles.compare(a.title,b.title) || a.id.localeCompare(b.id);
  function fields(item) {
    if (!item?.user_data) return null;
    try {
      const data = JSON.parse(item.user_data)?.[namespace];
      return data?.catalog?.v === 1 && !data.catalog.d ? data : null;
    } catch {
      return null;
    }
  }
  function bookRecord(f) {
    return {
      id: f.id,
      title: f.title,
      parentId: f.parent_id || '',
      shareId: f.share_id || '',
      shared: Boolean(f.is_shared),
      organization: fields(f)
    };
  }
  function combine(catalogs) {
    const entries = new Map();
    for (const book of catalogs.slice().sort((a, b) => a.id.localeCompare(b.id))) {
      for (const [key, entry] of Object.entries(book.organization)) {
        if (!entry || !Number.isSafeInteger(entry.t) || entry.t < 0) continue;
        if (!entries.has(key) || entries.get(key).t < entry.t) entries.set(key, entry);
      }
    }
    return entries;
  }
  function isCatalog(book) {
    return book.organization?.catalog?.v === 1 && !book.parentId && !book.shareId && !book.shared;
  }
  const treeKey = (space, parent) => 'tree.' + space + '.' + (parent || 'root');
  function treeOrder(entries, space, parent) {
    const entry = entries.get(treeKey(space,parent));
    if (entry?.d || typeof entry?.v !== 'string') return [];
    return [...new Set(entry.v.split(',').filter(Boolean))];
  }
  function index({notebooks: all = [], notes = []} = {}) {
    const catalogs = all.filter(isCatalog);
    const entries = combine(catalogs);
    const occupied = new Set([...notes.map(n => n.notebookId), ...all.map(b => b.parentId)]);
    // A stock desktop may put real content in our private metadata folder.
    // Keep the containing notebook accessible in that case.
    const notebooks = all.filter(b => !isCatalog(b) || occupied.has(b.id));
    const byId = new Map(notebooks.map(b => [b.id, b]));
    const names = new Map(), places = new Map(), members = new Map();
    for (const [key, entry] of entries) {
      if (entry.d) continue;
      const space = spaceKey.exec(key), place = placeKey.exec(key), member = memberKey.exec(key);
      if (space && titleOf(entry.v)) names.set(space[1], titleOf(entry.v));
      if (place && typeof entry.v === 'string') places.set(place[1], entry.v);
      if (member && typeof entry.v === 'string') {
        const list = members.get(member[1]) || [];
        list.push({notebookId: member[2], shareId: entry.v});
        members.set(member[1], list);
      }
    }
    const spaces = [
      {id: personal, title: 'Personal'}, ...[...names].map(([id, title]) => ({id, title})).sort(byTitle)
    ];
    const scopes = new Map(), assignments = new Map();
    function lineage(id, cache, inspect, fallback, invalid) {
      if (cache.has(id)) return cache.get(id);
      const seen = new Set();
      let result = fallback;
      while (id) {
        if (cache.has(id)) {
          result = cache.get(id);
          break;
        }
        const b = byId.get(id);
        if (!b || seen.has(id)) {
          result = invalid;
          break;
        }
        seen.add(id);
        const value = inspect(b);
        if (value !== undefined) {
          result = value;
          break;
        }
        id = b.parentId;
      }
      for (const visited of seen) cache.set(visited, result);
      return result;
    }
    function scope(id) {
      const chain = [], seen = new Set();
      let result = '';
      while (id) {
        if (scopes.has(id)) {
          result = scopes.get(id);
          break;
        }
        const book = byId.get(id);
        if (!book || seen.has(id)) {
          result = null;
          break;
        }
        chain.push(book);
        seen.add(id);
        id = book.parentId;
      }
      for (const book of chain.reverse()) {
        if (result !== null) {
          if ((book.shared && !book.shareId) || (result && book.shareId && result !== book.shareId))
            result = null;
          else
            result = book.shareId || result;
        }
        scopes.set(book.id, result);
      }
      return result;
    }
    function spaceId(id) {
      return lineage(id, assignments, b => {
        const assigned = places.get(b.id);
        return assigned === personal || names.has(assigned) ? assigned : undefined;
      }, personal, personal);
    }
    function noteScope(note) {
      const primary = scope(note.notebookId);
      return primary !== null && (note.shareId || '') === primary ? primary : null;
    }
    function eligible(note, notebookId) {
      if (note.privacyLocked || !byId.has(notebookId) || !byId.has(note.notebookId) ||
          byId.get(notebookId).privacyLocked || byId.get(note.notebookId).privacyLocked)
        return false;
      const from = noteScope(note);
      return from !== null && from === scope(notebookId);
    }
    function notebookIds(note) {
      const ids = new Set(note.notebookId ? [note.notebookId] : []);
      const shareId = noteScope(note);
      for (const candidate of members.get(note.id) || []) {
        if (candidate.shareId === shareId && eligible(note, candidate.notebookId))
          ids.add(candidate.notebookId);
      }
      return [...ids];
    }
    return {
      entries,
      spaces,
      notebooks,
      spaceId,
      eligible,
      notebookIds,
      noteScope,
      scope,
      treeSiblings(space, parent, items, manual = true) {
        if (!manual) return items.slice().sort(byNotebookName);
        const rank = new Map(treeOrder(entries,space,parent).map((id,i) => [id,i]));
        return items.slice().sort((a,b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || byNotebookName(a,b));
      },
      directSpace: id => places.get(id) || null,
      notebooksIn: id => notebooks.filter(b => spaceId(b.id) === id),
      noteInSpace: (n, id) => notebookIds(n).some(book => spaceId(book) === id)
    };
  }

  function backend({ready, getCore, readOnly, canEdit, canAccessFolder}) {
    let pending = Promise.resolve(), privacyVersion = 0;
    window.addEventListener('lots-privacy-change', () => { privacyVersion++; });
    function write(operation) {
      const version = privacyVersion;
      function checkAccess() {
        if (window.LotsPrivacy?.status?.().appLocked)
          throw new Error('Unlock your library to make this change.');
        if (version !== privacyVersion)
          throw new Error('Privacy settings changed. Reopen this action to continue.');
      }
      const result = pending.then(async () => {
        await ready;
        checkAccess();
        const core = getCore();
        const raw = (await core.Folder.all({
                      includeDeleted: false
                    })).filter(f => !f.deleted_time && !f.encryption_applied);
        const records = raw.map(bookRecord);
        const parents = new Map(records.map(f => [f.id, f.parentId]));
        const access = id =>
            (canAccessFolder || window.LotsPrivacy?.canAccessFolder)?.(id, parents) !== false;
        const visible = records.filter(b => access(b.id));
        const rawById = new Map(raw.map(f => [f.id, f]));
        const catalogs = visible.filter(isCatalog);
        const entries = combine(catalogs);
        const listing = index({notebooks: visible});
        // Each Joplin client writes its own catalog. Two offline devices may
        // edit the same relation without ever replacing one another's item.
        const client = core.Setting.value('clientId');
        if (!itemId.test(client)) throw new Error('The local sync identity is unavailable.');
        const owned = catalogs.filter(b => b.organization.client?.v === client);
        const writableCatalog = owned.filter(b => !readOnly(core.Folder, rawById.get(b.id)))
                                    .sort((a, b) => a.id.localeCompare(b.id))[0];
        async function set(key, value) {
          checkAccess();
          const previous = entries.get(key);
          if (value === undefined ? !previous || previous.d :
                                    previous && !previous.d && previous.v === value)
            return;
          if ((!writableCatalog || key.startsWith('tree.')) && records.some(b => isCatalog(b) && !access(b.id))) {
            throw new Error('Unlock the organization notebook before making changes.');
          }
          if (owned.length && !writableCatalog) throw new Error('The organization notebook is read-only.');
          const now = Date.now();
          const entry = {v: value === undefined ? 0 : value, t: Math.max(now, (previous?.t || 0) + 1)};
          if (value === undefined) entry.d = 1;
          if (!writableCatalog) {
            const marker = {catalog: {v: 1, t: now}, client: {v: client, t: now}, [key]: entry};
            await core.Folder.save(
                {
                  title: 'Lots of Notes Organization · ' + client.slice(0, 8),
                  parent_id: '',
                  user_data: JSON.stringify({[namespace]: marker})
                },
                {userSideValidation: true});
            return;
          }
          // Read the latest version immediately before writing. All keys follow
          // Joplin's timestamped user_data format, including removal tombstones.
          const current = await core.Folder.load(writableCatalog.id);
          checkAccess();
          if (!current || current.deleted_time || current.encryption_applied ||
              !isCatalog(bookRecord(current)) || !access(current.id) || readOnly(core.Folder, current)) {
            throw new Error('The organization notebook changed. Reopen this window and try again.');
          }
          const data = JSON.parse(current.user_data);
          const live = data[namespace][key];
          if (live && (!previous || live.t > previous.t)) {
            throw new Error('This setting changed on another device. Reopen it to use the latest version.');
          }
          data[namespace][key] = entry;
          await core.Folder.save(
              {
                id: current.id,
                user_data: JSON.stringify(data),
                updated_time: Math.max(now, current.updated_time + 1)
              },
              {autoTimestamp: false, userSideValidation: true});
        }
        function getBook(id) {
          if (!itemId.test(id) || !access(id) || !listing.notebooks.some(b => b.id === id)) {
            throw new Error('This notebook is unavailable.');
          }
          return rawById.get(id);
        }
        return operation({core, parents, listing, getBook, set});
      });
      pending = result.catch(() => {});
      return result;
    }
    function validateName(text, listing, except) {
      const name = titleOf(text).normalize('NFC');
      if (!name || name.length > 128) throw new Error('Enter a space name of 1 to 128 characters.');
      if (listing.spaces.some(
              s => s.id !== except &&
                  s.title.localeCompare(name, undefined, {sensitivity: 'accent'}) === 0)) {
        throw new Error('A space already has this name.');
      }
      return name;
    }
    function requireSpace(listing, id) {
      if (!listing.spaces.some(s => s.id === id)) throw new Error('This space is unavailable.');
    }
    return Object.freeze({
      preference(key,value) {
        if (!/^(?:pin|star|search|order)\.[a-z0-9-]{1,64}$/i.test(key)) throw Error('Invalid preference');
        return write(({set})=>set(key,value));
      },
      createSpace(text) {
        return write(async ({core, listing, set}) => {
          const name = validateName(text, listing);
          const id = core.crypto.randomUUID().replace(/-/g, '');
          await set('space.' + id, name);
          return id;
        });
      },
      renameSpace(id, text) {
        return write(async ({listing, set}) => {
          requireSpace(listing, id);
          if (id === personal) throw new Error('Personal is the default space.');
          await set('space.' + id, validateName(text, listing, id));
        });
      },
      assignNotebook(id, space) {
        return write(async ({listing, getBook, set}) => {
          getBook(id);
          if (space !== null) requireSpace(listing, space);
          await set('place.' + id, space ?? undefined);
        });
      },
      reorderNotebooks(space, parent, previous, ordered) {
        previous = previous.slice();
        ordered = ordered.slice();
        return write(async ({listing, getBook, set}) => {
          requireSpace(listing,space);
          if (parent !== '') getBook(parent);
          const templates = new Set(await window.LotsTemplates?.folderIds?.());
          const books = listing.notebooksIn(space).filter(b => !templates.has(b.id));
          const ids = new Set(books.map(b => b.id));
          // A subnotebook assigned to a different space than its parent is
          // displayed at the root of its own space.
          const siblings = books.filter(b => (ids.has(b.parentId) ? b.parentId : '') === parent);
          const current = listing.treeSiblings(space,parent,siblings).map(b => b.id);
          const visible = new Set(current);
          if ((parent && !ids.has(parent)) || current.length !== previous.length ||
              current.some((id,i) => id !== previous[i] || listing.scope(id) === null) ||
              ordered.length !== current.length || new Set(ordered).size !== current.length ||
              ordered.some(id => !visible.has(id))) {
            throw Error('The notebook list changed. Review the latest order and try again.');
          }
          if (current.every((id,i) => ordered[i] === id)) return;
          // Replace only visible positions. A locked, hidden or temporarily
          // unavailable sibling keeps its slot until it reappears.
          const saved = treeOrder(listing.entries,space,parent).filter(id => itemId.test(id));
          const slots = new Set([...saved,...current]);
          let index = 0;
          const merged = [...slots].map(id => visible.has(id) ? ordered[index++] : id);
          await set(treeKey(space,parent),merged.join(','));
        });
      },
      setMembership(noteId, notebookId, enabled) {
        return write(async ({core, parents, listing, getBook, set}) => {
          if (!itemId.test(noteId) || typeof enabled !== 'boolean')
            throw new Error('Invalid notebook membership.');
          const destination = getBook(notebookId);
          const note = await core.Note.load(noteId);
          if (!note || !canEdit(note, parents)) throw new Error('This note is unavailable for editing.');
          const source = getBook(note.parent_id);
          if (readOnly(core.Folder, destination) || readOnly(core.Folder, source))
            throw new Error('This notebook is read-only.');
          if (source.id === destination.id) {
            if (enabled) return;
            throw new Error('Use Move to change the primary notebook.');
          }
          const n = {id: note.id, notebookId: note.parent_id, shareId: note.share_id || ''};
          if (enabled && !listing.eligible(n, notebookId)) {
            throw new Error('Choose a notebook with the same sharing permissions as the primary notebook.');
          }
          await set('member.' + noteId + '.' + notebookId, enabled ? listing.noteScope(n) : undefined);
        });
      },
    });
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(text, handler, className = 'org-choice') {
    const b = el('button', className, text);
    b.type = 'button';
    b.onclick = handler;
    return b;
  }
  function dialog(title, initial) {
    const root = document.querySelector('#lots-app');
    if (!root || root.querySelector('.ln-dialog-wrap')) return null;
    const previous = document.activeElement;
    const overlay = el('div', 'ln-dialog-wrap');
    const box = el('section', 'ln-dialog org-dialog');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', title);
    const heading = el('h2', '', title);
    const hint = el('p', 'org-hint');
    const content = el('div', 'org-content');
    const footer = el('footer', '');
    const status = el('p', 'org-status');
    status.setAttribute('role', 'status');
    let resolve, busy = false, settled = false, value = initial;
    const promise = new Promise(done => {
      resolve = done;
    });
    const onPrivacyChange = () => dismiss(initial, false);
    function dismiss(result, returnFocus) {
      if (settled) return;
      settled = true;
      window.removeEventListener('lots-privacy-change', onPrivacyChange);
      overlay.remove();
      if (returnFocus && previous?.isConnected) previous.focus?.({preventScroll: true});
      resolve(result);
    }
    function close() {
      if (!busy) dismiss(value, true);
    }
    async function run(action) {
      if (busy || settled) return;
      const active = document.activeElement;
      busy = true;
      content.inert = footer.inert = true;
      status.textContent = '';
      try {
        await action();
      } catch (error) {
        status.textContent = error.message || 'The change could not be saved.';
      } finally {
        busy = false;
        content.inert = footer.inert = false;
        if (!settled && box.contains(active)) active.focus({preventScroll:true});
      }
    }
    function finish(result) {
      dismiss(result, true);
    }
    const done = button('Done', close, 'org-done');
    footer.append(done);
    box.append(heading, hint, content, status, footer);
    overlay.append(box);
    root.append(overlay);
    window.addEventListener('lots-privacy-change', onPrivacyChange, {once:true});
    overlay.addEventListener('click', e => {
      e.stopPropagation();
      if (e.target === overlay) close();
    });
    overlay.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
      if (e.key === 'Tab') {
        const controls = [...box.querySelectorAll('button:not(:disabled),input:not(:disabled)')].filter(
            b => !b.closest('[inert]'));
        if (e.shiftKey && e.target === controls[0]) {
          e.preventDefault();
          controls.at(-1)?.focus();
        } else if (!e.shiftKey && e.target === controls.at(-1)) {
          e.preventDefault();
          controls[0]?.focus();
        }
      }
    });
    queueMicrotask(() => { if (!settled) box.querySelector('input,button:not(:disabled)')?.focus(); });
    return {
      heading,
      hint,
      content,
      footer,
      done,
      status,
      promise,
      finish,
      run,
      changed() {
        value = true;
      }
    };
  }
  function chooseSpace(listing, active) {
    const ui = dialog('Spaces', null);
    if (!ui) return Promise.resolve(null);
    const api = window.notesAPI.organization;
    const choices = [];
    function form(space) {
      ui.heading.textContent = space ? 'Rename space' : 'New space';
      ui.content.replaceChildren();
      ui.status.textContent = '';
      const input = el('input', 'org-name');
      input.type = 'text';
      input.value = space?.title || '';
      input.maxLength = 128;
      input.placeholder = 'Space name';
      input.setAttribute('aria-label', 'Space name');
      ui.content.append(input);
      const save = () => ui.run(async () => {
        if (space) {
          await api.renameSpace(space.id, input.value);
          ui.finish(space.id);
        } else {
          ui.finish(await api.createSpace(input.value));
        }
      });
      ui.footer.replaceChildren(
          button('Back', list, 'org-done'), button(space ? 'Save' : 'Create', save, 'org-primary'));
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          save();
        }
      });
      input.focus();
      input.select();
    }
    function list() {
      ui.heading.textContent = 'Spaces';
      ui.content.replaceChildren(...choices);
      ui.status.textContent = '';
      ui.footer.replaceChildren(button('New space…', () => form(null), 'org-done'), ui.done);
    }
    for (const space of listing.spaces) {
      const row = el('div', 'org-row');
      const select = button(space.title, () => ui.finish(space.id));
      select.dataset.spaceId = space.id;
      select.setAttribute('aria-pressed', String(active === space.id));
      row.append(select);
      if (space.id !== personal) {
        const rename = button('Rename', () => form(space), 'org-inline');
        rename.setAttribute('aria-label', 'Rename ' + space.title);
        row.append(rename);
      }
      choices.push(row);
    }
    list();
    return ui.promise;
  }
  function chooseNotebookSpace(listing, book, summary = '') {
    const ui = dialog('Notebook space', false);
    if (!ui) return Promise.resolve(false);
    ui.hint.textContent = [book.title,summary].filter(Boolean).join(' · ');
    const selected = listing.directSpace(book.id);
    const options =
        (book.parentId ? [{id: null, title: 'Use parent notebook’s space'}] : []).concat(listing.spaces);
    for (const space of options) {
      const b = button(space.title, () => ui.run(async () => {
        await window.notesAPI.organization.assignNotebook(book.id, space.id);
        ui.finish(true);
      }));
      b.dataset.assignSpace = space.id || 'inherit';
      b.setAttribute('aria-pressed', String(space.id === (selected || (!book.parentId ? personal : null))));
      ui.content.append(b);
    }
    return ui.promise;
  }
  function editMemberships(listing, note, pathForBook = ()=>'') {
    const ui = dialog('Notebooks', false);
    if (!ui) return Promise.resolve(false);
    ui.hint.textContent =
        'The primary notebook controls sharing. Additional notebooks show this same note in Lots of Notes.';
    const selected = new Set(listing.notebookIds(note));
    const search = el('input', 'org-search');
    search.type = 'search';
    search.placeholder = 'Search by notebook, parent or space';
    search.setAttribute('aria-label', search.placeholder);
    const rows = el('div', 'org-results');
    ui.content.append(search, rows);
    const fold = text => text.toLocaleLowerCase().normalize('NFD').replace(/\p{M}+/gu,'');
    const books = listing.notebooks.filter(b => listing.eligible(note,b.id)).map(book=>{
      const path = pathForBook(book.id) || book.title;
      return {book,path,searchText:fold(path)};
    }).sort((a,b)=>Number(b.book.id===note.notebookId)-Number(a.book.id===note.notebookId) ||
      Number(selected.has(b.book.id))-Number(selected.has(a.book.id)) || a.path.localeCompare(b.path));
    function render() {
      const words = fold(search.value.trim()).split(/\s+/);
      rows.replaceChildren();
      for (const {book,path,searchText} of books) {
        if (!words.every(word=>searchText.includes(word))) continue;
        const primary = book.id === note.notebookId;
        const b = button('', () => ui.run(async () => {
          const enable = !selected.has(book.id);
          await window.notesAPI.organization.setMembership(note.id, book.id, enable);
          if (enable)
            selected.add(book.id);
          else
            selected.delete(book.id);
          select();
          ui.changed();
        }));
        const label = el('span', 'org-mark');
        function select() {
          b.setAttribute('aria-pressed', String(selected.has(book.id)));
          label.textContent = primary ? 'Primary' : selected.has(book.id) ? '✓' : '';
        }
        select();
        b.disabled = Boolean(primary || book.readOnly || note.readOnly || note.trashed);
        b.dataset.membership = book.id;
        const name = el('span','org-name-path',book.title);
        if (path!==book.title) {
          const suffix = ' / '+book.title;
          name.append(el('small','',path.endsWith(suffix) ? path.slice(0,-suffix.length) : path));
        }
        b.title = path;
        b.append(name,label);
        rows.append(b);
      }
      if (!rows.childElementCount) rows.append(el('p', 'org-empty', 'No matching notebooks.'));
    }
    search.oninput = render;
    search.onkeydown = event => {
      if (event.key!=='ArrowDown' || event.isComposing) return;
      event.preventDefault();
      rows.querySelector('button:enabled')?.focus();
    };
    render();
    return ui.promise;
  }
  window.LotsOrganization =
      Object.freeze({fields, index, backend, chooseSpace, chooseNotebookSpace, editMemberships});
})();
