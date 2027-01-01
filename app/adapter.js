// Data access for the trusted main window. All writes go through Joplin's models
// so its item change log, permission checks, revisions and synchronization run.
(() => {
    'use strict';
    let core, attachmentCache;
    let markReady;
    const ready = new Promise(resolve => { markReady = resolve; });
    function connect() {
        if (core || !window.lotsRuntime) return;
        core = window.lotsRuntime;
        core.renderImportMarkdown = body => markdownEngine().render(body);
        attachmentCache = core.createAttachmentCache(core, resourceFile, id => downloads.has(id));
        if(core.reliability)window.LotsReliability=core.reliability.connect(core,attachmentCache,
            config=>window.LotsExport.checkpoint(config));
        delete window.lotsRuntime;
        let syncing = Boolean(core.store.getState().syncStarted);
        core.store.subscribe(() => {
            const active = Boolean(core.store.getState().syncStarted);
            if (active === syncing) return;
            syncing = active;
            if (!active) repairNotebooks().catch(() => {});
            window.dispatchEvent(new CustomEvent('lots-sync-state', {detail: active}));
        });
        const start = () => {
            // The desktop reports "ready" before its first-run notebook is created.
            // Setting the flag dispatches a Redux update after that write completes.
            if (core.store.getState().appState !== 'ready' || !core.Setting.value('welcome.wasBuilt')) return false;
            const profile = core.Setting.value('profileDir');
            if (typeof profile === 'string' && profile) window.lotsDraftNamespace = profile;
            markReady();
            repairNotebooks().catch(() => {});
            return true;
        };
        if (!start()) {
            const unsubscribe = core.store.subscribe(() => { if (start()) unsubscribe(); });
        }
    }
    window.addEventListener('lots-runtime-ready', connect, { once: true });

    function readOnly(model, item, ignoreDeleted = false) {
        const state = core.store.getState();
        return core.itemIsReadOnly(model.modelType(), core.source, item,
            core.Setting.value('sync.userId'), state.shareService, ignoreDeleted);
    }

    function protectedBody(note) {
        return Boolean(note.is_locked || note.encryption_applied);
    }

    const canAccessFolder = (id, folders) => window.LotsPrivacy?.canAccessFolder(id, folders) !== false;
    const canAccessNote = (note, folders) => canAccessFolder(note.parent_id, folders) &&
        window.LotsPrivacy?.canAccessNote(note.id,note.parent_id,folders) !== false;

    function canEdit(note, folders) {
        return canAccessNote(note, folders) && !note.deleted_time && !protectedBody(note) && !note.is_conflict &&
            [1, 2].includes(note.markup_language) && !readOnly(core.Note, note);
    }

    // A Joplin conflict is a local, read-only copy. Keep its conflict marker
    // while in Trash so neither moving nor restoring it uploads a new note.
    function canManageConflict(note, folders) {
        return Boolean(note.is_conflict && !protectedBody(note) && canAccessNote(note, folders) &&
            !readOnly(core.Note, note, true));
    }

    async function editableFolder(id) {
        const folder = await core.Folder.load(id);
        if (!folder || !canAccessFolder(id) || folder.encryption_applied || folder.deleted_time || readOnly(core.Folder, folder)) {
            throw new Error('This notebook is unavailable for editing.');
        }
        return folder;
    }

    // A cheap change detector for foreground reconciliation. data_version
    // covers other database connections and total_changes covers this writer.
    async function changeToken() {
        await ready;
        try {
            const db = core.Note.db();
            const version = await db.selectOne('PRAGMA data_version');
            const writes = await db.selectOne('SELECT total_changes() AS writes');
            if (version?.data_version != null && writes?.writes != null)
                return version.data_version + '/' + writes.writes;
        } catch { /* Missing support should cause a normal refresh. */ }
        return null;
    }
    async function snapshot() {
        await ready;
        const { Folder, Note, Tag, NoteTag, Setting, store } = core;
        const [folders, notes, tags, links] = await Promise.all([
            Folder.all({ includeDeleted: true }),
            Note.all({ fields: ['id','title','body','parent_id','updated_time','created_time',
                'markup_language','is_todo','todo_completed','share_id','user_data','deleted_time','encryption_applied','is_conflict','conflict_original_id','is_locked'] }),
            Tag.all({ fields: ['id', 'title', 'encryption_applied'] }),
            NoteTag.all({ fields: ['note_id','tag_id'] }),
        ]);
        const tagTitles = new Map(tags.filter(tag => !tag.encryption_applied).map(tag => [tag.id, tag.title]));
        const noteTags = new Map();
        for (const link of links) {
            const title = tagTitles.get(link.tag_id);
            if (!title) continue;
            if (!noteTags.has(link.note_id)) noteTags.set(link.note_id, []);
            noteTags.get(link.note_id).push(title);
        }
        const state = store.getState();
        const syncTarget = Number(Setting.value('sync.target'));
        const folderParents = new Map(folders.map(folder => [folder.id,folder.parent_id || '']));
        const books = folders.filter(f => !f.encryption_applied).map(folder => ({
            id: folder.id, title: folder.title, parentId: folder.parent_id || '',
            shared: Boolean(folder.share_id) || Number(folder.is_shared) === 1, shareId: folder.share_id || '', readOnly: readOnly(Folder, folder, true),
            trashed: Boolean(folder.deleted_time), deletedAt: folder.deleted_time, updatedAt: folder.updated_time, organization: window.LotsOrganization.fields(folder),
        }));
        return {
            tagTitles: [...tagTitles],
            notebooks: books.filter(f => !f.trashed),
            trashedNotebooks: books.filter(f => f.trashed),
            notes: notes.map(note => ({
                id: note.id, title: note.encryption_applied ? 'Encrypted note' : note.title,
                body: protectedBody(note) ? '' : note.body || '', notebookId: note.parent_id,
                updatedAt: note.updated_time, editedAt: +note.user_updated_time || note.updated_time, createdAt: note.created_time, tags: noteTags.get(note.id) || [],
                shareId: note.share_id || '', organization: window.LotsOrganization.fields(note),
                conflict: !!note.is_conflict, conflictOriginalId: note.conflict_original_id || '', canManageConflict: canManageConflict(note, folderParents),
                protected: protectedBody(note), joplinLocked: !!note.is_locked, deletedAt: note.deleted_time,
                nativeTask: !!note.is_todo && !note.todo_completed, markupLanguage: note.markup_language, readOnly: !canEdit(note, folderParents), trashed: Boolean(note.deleted_time),
            })),
            sync: { configured: syncTarget > 0, server: [9,10,11].includes(syncTarget), running: Boolean(state.syncStarted),
                failed: Boolean(state.mustAuthenticate || state.syncReport?.errors?.length || state.syncReport?.cancelling),
                error: window.LotsAccount?.syncFailure?.(state) || '',
                lastComplete: !state.syncStarted && !state.mustAuthenticate && !state.syncReport?.cancelling && !state.syncReport?.errors?.length ?
                    Number(state.syncReport?.completedTime) || 0 : 0,
                pendingInvitations: state.shareService.shareInvitations.filter(invite => invite.status === 0).length },
        };
    }

    async function createNotebook(title, parentId = '') {
        await ready;
        if (!parentId && window.LotsPrivacy?.status?.().appLocked) throw new Error('Unlock the app to create a notebook.');
        const name = String(title || '').trim();
        if (!name) throw new Error('Enter a notebook name.');
        if (parentId) await editableFolder(parentId);
        const result = await core.Folder.save({ title: name, parent_id: parentId || '' }, { userSideValidation: true });
        return result.id;
    }

    // Joplin accepts crossed moves from two devices. Nothing in that loop is
    // reachable afterwards. Every client moves the same notebook to the top
    // level, so repairs on several devices agree.
    async function repairNotebooks() {
        await ready;
        const books = new Map((await core.Folder.all({includeDeleted:true})).map(f => [f.id,f]));
        const settled = new Set();
        for (const start of books.keys()) {
            const path = [];
            let id = start;
            for (; books.has(id) && !settled.has(id) && !path.includes(id); id = books.get(id).parent_id) path.push(id);
            const index = path.indexOf(id);
            for (const visited of path) settled.add(visited);
            if (index < 0) continue;
            const loop = path.slice(index).map(key => books.get(key));
            // Moving out of a shared notebook would end its sharing.
            if (loop.some(f => f.share_id || f.is_shared || f.encryption_applied)) continue;
            const first = loop.map(f => f.id).sort()[0];
            const current = await core.Folder.load(first);
            if (current?.parent_id === books.get(first).parent_id) await core.Folder.save({id:first,parent_id:''});
        }
    }

    async function moveNotebook(id, parentId, expectedParent) {
        await ready;
        const all = await core.Folder.all({includeDeleted:false});
        const byId = new Map(all.map(f => [f.id,f]));
        const protectedIds = new Set(window.LotsPrivacy?.status?.().folders || []);
        function privatePath(start) {
            const seen = new Set([id]);
            for (let current=start;current;current=byId.get(current).parent_id) {
                const item = byId.get(current);
                if (seen.has(current) || !item || protectedIds.has(current) || item.share_id || item.encryption_applied ||
                    readOnly(core.Folder,item) || !canAccessFolder(current,all)) return false;
                seen.add(current);
            }
            return true;
        }
        if (!privatePath(parentId) || !privatePath(expectedParent)) throw Error('Choose a writable private location outside this notebook.');
        const source = await editableFolder(id);
        if (source.share_id || protectedIds.has(id) || (source.parent_id || '') !== expectedParent)
            throw Error('The notebook moved or its access changed. Review it again.');
        await core.Folder.save({id,parent_id:parentId},{userSideValidation:true});
    }
    async function conflictBase(id, originalId) {
        await ready;
        const note=await core.Note.load(id);
        if (!note?.is_conflict || note.conflict_original_id!==originalId || protectedBody(note) || note.share_id ||
            !window.LotsPrivacy.canAccessNote(id,note.parent_id)) return null;
        const row=await core.Note.db().selectOne('SELECT base_title,base_body FROM conflict_note_states WHERE note_id=?',[id]);
        return row?.base_body && window.LotsPrivacy.canAccessNote(id,note.parent_id) ?
            {title:row.base_title,body:row.base_body} : null;
    }
    async function compareRemote(id, checkOnly=false) {
        await ready;
        const target=Number(core.Setting.value('sync.target'));
        const note=await core.Note.load(id);
        if(!target || !note || note.is_conflict || protectedBody(note) ||
            !window.LotsPrivacy.canAccessNote(id,note.parent_id)) throw Error('Connect and unlock this note first.');
        try {
            const api=await core.ResourceFetcher.instance().fileApi();
            const raw=await api.get(id+'.md');
            if(typeof raw!=='string')throw Error();
            let item=await core.Note.unserialize(raw);
            if(item.encryption_applied){
                const plain=await core.Note.encryptionService().decryptString(item.encryption_cipher_text);
                item=await core.Note.unserialize(plain);
            }
            const current=await core.Note.load(id);
            if(!current || current.updated_time!==note.updated_time || protectedBody(current) ||
              target!==Number(core.Setting.value('sync.target')) || !window.LotsPrivacy.canAccessNote(id,current.parent_id) ||
              item.id!==id || item.type_!==core.Note.modelType() || item.encryption_applied || item.is_locked ||
              (item.share_id||'')!==(current.share_id||''))throw Error();
            if (checkOnly) return current.title===item.title && current.body===item.body &&
                current.parent_id===item.parent_id && current.markup_language===item.markup_language &&
                !!current.deleted_time===!!item.deleted_time;
            return {title:item.title,body:item.body};
        } catch {throw Error('Server copy unavailable. Check the connection and note permissions.');}
    }
    async function pendingNoteIds() {
        await ready;
        const target = Number(core.Setting.value('sync.target'));
        if (!target) return [];
        const rows = await core.Note.db().selectAll('SELECT n.id,s.sync_time,s.force_sync,n.updated_time FROM notes n LEFT JOIN sync_items s ON s.item_id=n.id AND s.sync_target=? AND s.item_type=? WHERE n.is_conflict=0',[target,core.Note.modelType()]);
        const pending=rows.filter(r=>!r.sync_time || r.updated_time>r.sync_time || r.force_sync).map(r=>r.id);
        Object.defineProperty(pending,'receipts',{value:new Map(rows.map(r=>[r.id,r.sync_time]))});
        return pending;
    }
    async function renameNotebook(id, title) {
        await ready;
        await editableFolder(id);
        const name = String(title || '').trim();
        if (!name) throw new Error('Enter a notebook name.');
        await core.Folder.save({ id, title: name }, { userSideValidation: true });
    }

    // One deletion time identifies the group on both clients. A note that was
    // already in Trash must not come back when its parent notebook is restored.
    async function notebookTrashPlan(id, restoring) {
        await ready;
        const {Folder, Note} = core;
        const [folders, notes] = await Promise.all([
            Folder.all({includeDeleted:true}),
            Note.all({fields:['id','parent_id','share_id','deleted_time','encryption_applied','is_locked','is_conflict']})
        ]);
        const parents = new Map(folders.map(f => [f.id, f.parent_id || '']));
        const root = folders.find(f => f.id === id);
        if (!root || Boolean(root.deleted_time) !== restoring) throw Error('This notebook is no longer available.');
        if (restoring && root.parent_id) await editableFolder(root.parent_id);
        const children = new Map();
        let stamp = Date.now();
        for (const folder of folders) {
            if (!children.has(folder.parent_id)) children.set(folder.parent_id, []);
            children.get(folder.parent_id).push(folder);
            stamp = Math.max(stamp, (folder.deleted_time || 0) + 1);
        }
        const sameGroup = row => restoring ? row.deleted_time === root.deleted_time : !row.deleted_time;
        const books = [root], ids = new Set([id]);
        for (const book of books) {
            for (const child of children.get(book.id) || []) {
                if (ids.has(child.id) || !sameGroup(child)) continue;
                ids.add(child.id);
                books.push(child);
            }
        }
        // Only physical parents count. Additional notebook memberships are references.
        const members = notes.filter(note => {
            stamp = Math.max(stamp, (note.deleted_time || 0) + 1);
            return ids.has(note.parent_id) && sameGroup(note);
        });
        return {books, members, ids, root, parents, stamp, sameGroup};
    }
    // Explain only the items visible at this level of the privacy tree.
    // An inaccessible folder hides the names and count of all its children.
    async function notebookTrashIssues(id) {
        const {books,members,parents} = await notebookTrashPlan(id,false);
        const {Folder,Note} = core;
        const issues = [];
        function collect(model,row) {
            const folder = model === Folder;
            if (row.parent_id && !canAccessFolder(row.parent_id, parents)) return;
            const kind = trashRestriction(model,row,parents);
            if (!kind && !row.is_conflict) return;
            issues.push({id:row.id, folder, kind:kind || 'conflict'});
        }
        for (const row of books) collect(Folder,row);
        for (const row of members) collect(Note,row);
        return issues;
    }
    async function setNotebookTrash(id, restoring, beforeMove) {
        const {books,members,ids,parents,stamp,sameGroup} = await notebookTrashPlan(id,restoring);
        const {Folder,Note} = core;
        const mark = restoring ? 0 : stamp;
        function check(model, row) {
            if (!row || !sameGroup(row)) throw Error('The notebook changed. Refresh and try again.');
            checkTrashAccess(model, row, parents);
        }
        const foldersToSave = books.map(row => [Folder, row]);
        const notesToSave = members.map(row => [Note, row]);
        const plan = restoring ? foldersToSave.concat(notesToSave) : notesToSave.concat(foldersToSave.reverse());
        for (const [model,row] of plan) check(model, row);
        if (beforeMove) await beforeMove(members.map(n => n.id));
        // Planning and flushing drafts yield to both sync and other windows.
        // Verify the full membership, including arrivals outside the original
        // plan, before changing anything and after the final model write.
        const affected = new Set(plan.map(([, row]) => row.id));
        async function verifyGroup(committed) {
            const [currentBooks, currentNotes] = await Promise.all([
                Folder.all({includeDeleted:true}),
                Note.all({fields:['id','parent_id','share_id','deleted_time','encryption_applied','is_locked','is_conflict']})
            ]);
            const currentParents = new Map(currentBooks.map(f => [f.id, f.parent_id || '']));
            const indexed = new Map([...currentBooks,...currentNotes].map(row => [row.id,row]));
            const stale = () => { throw Error('The notebook changed. Review its contents and try again.'); };
            for (const [model, expected] of plan) {
                const row = indexed.get(expected.id);
                if (!row || row.parent_id !== expected.parent_id || row.share_id !== expected.share_id ||
                    row.deleted_time !== (committed ? mark : expected.deleted_time)) stale();
                checkTrashAccess(model,row,currentParents);
            }
            for (const item of indexed.values()) {
                if (!ids.has(item.parent_id) || affected.has(item.id)) continue;
                if (sameGroup(item) || (!restoring && item.deleted_time === stamp)) stale();
            }
        }
        await verifyGroup(false);
        const changed = [];
        try {
            for (const [model,row] of plan) {
                const current = await model.load(row.id);
                check(model, current);
                if (current.parent_id !== row.parent_id || current.share_id !== row.share_id)
                    throw Error('The notebook changed. Refresh and try again.');
                const result = await model.save({id:row.id, deleted_time:mark});
                changed.push({model,row,updated:result.updated_time});
            }
            await verifyGroup(true);
        } catch (error) {
            // Revert our own marks only. Leave any concurrent edits intact.
            let incomplete = false;
            for (const {model,row,updated} of changed.reverse()) {
                try {
                    const current = await model.load(row.id);
                    if (current?.deleted_time !== mark || current.updated_time !== updated) incomplete = true;
                    else await model.save({id:row.id, deleted_time:row.deleted_time || 0});
                } catch { incomplete = true; }
            }
            if (incomplete) throw Error('The move was interrupted. Check Trash for partially moved items.');
            throw error;
        }
        if (!restoring) for (const note of members) clearPickedResources(note.id);
    }

    async function chooseMarkdownFiles(migration = false) {
        await ready;
        const unlocked = () => {
            if (window.LotsPrivacy?.status?.().appLocked) throw Error('Unlock the app to import notes.');
        };
        unlocked();
        const paths = await core.bridge.showOpenDialog({
            title:migration?'Choose exported notes':'Import Markdown', properties:['openFile','multiSelections'],
            filters:migration?[{name:'Note exports',extensions:['enex','json','html','htm','txt','md','markdown']}]:[{name:'Markdown files',extensions:['md','markdown']}]
        });
        const documents = [];
        let total = 0;
        for (const file of paths || []) {
            unlocked();
            const name = core.path.basename(file);
            if (!migration && !/\.(?:md|markdown)$/i.test(name)) throw Error('Choose .md or .markdown files.');
            const handle = await core.fs.open(file, core.fs.constants.O_RDONLY | core.fs.constants.O_NOFOLLOW | core.fs.constants.O_NONBLOCK);
            try {
                const stat = await handle.stat();
                if (!stat.isFile() || stat.size > 16 * 1024 * 1024)
                    throw Error(name+' must be a regular Markdown file of 16 MB or less.');
                total += stat.size;
                if (total > 64 * 1024 * 1024) throw Error('Choose up to 64 MB of Markdown at a time.');
                const bytes = await handle.readFile();
                if (bytes.length !== stat.size) throw Error(name+' changed during import. Choose it again.');
                let body;
                try { body = new TextDecoder('utf-8',{fatal:true}).decode(bytes); } catch {}
                if (typeof body !== 'string' || body.includes('\0')) throw Error(name+' must be UTF-8 text.');
                const title = name.replace(/\.(?:md|markdown)$/i,'').replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g,' ').trim();
                if (migration) {
                    for (const entry of window.LotsMarkdown.migration(name,body)) {
                        if (documents.length>=5000) throw Error('Choose up to 5,000 notes per batch.');
                        documents.push(entry);
                    }
                } else documents.push({title:title || 'Untitled',body});
            } finally { await handle.close(); }
        }
        unlocked();
        return documents;
    }

    async function createNote(notebookId, title = '', body = '', markupLanguage = 2, expectedShare, newID) {
        await ready;
        const destination = await editableFolder(notebookId);
        if (expectedShare !== undefined && (destination.share_id || '') !== expectedShare)
            throw Error('Notebook sharing changed. Check the destination before importing.');
        if (![1, 2].includes(markupLanguage)) throw new Error('Unknown note format.');
        const row = {parent_id:notebookId, title, body, markup_language:markupLanguage};
        const options = {userSideValidation:true};
        if (newID !== undefined) {
            if (typeof newID !== 'string' || !itemId.test(newID) || await core.Note.load(newID))
                throw Error('The note identifier is invalid or already exists. Review the import before retrying.');
            row.id = newID;
            options.isNew = true;
        }
        const result = await core.Note.save(row, options);
        return result.id;
    }

    // Undo may restore the exact source of a conversion made in this session.
    // Remember only its digest and the latest revision in that local edit chain.
    const markdownConversions = new Map();
    // Hash JS code units so unpaired surrogates cannot alias replacement characters.
    const markdownDigest = body => core.crypto.createHash('sha256').update(body, 'utf16le').digest('hex');

    // Body changes, including destructive history restores, must advance the
    // journal's revision token even after clock skew or a same-millisecond edit.
    function saveContent(note, patch) {
        const options = {userSideValidation:true};
        if (note.updated_time >= Date.now()) {
            patch.updated_time = note.updated_time + 1;
            patch.user_updated_time = patch.updated_time;
            options.autoTimestamp = false;
        }
        return core.Note.save(patch, options);
    }

    // Serialize local edits. An editor that kept an older note open must reload or
    // explicitly preserve its draft before writing over a version received by sync.
    // Two offline clients can edit at the same millisecond. Protect draft replay
    // with the original content as well as Joplin's timestamp.
    const draftDigest = note => markdownDigest(JSON.stringify([note.title,note.body,note.markupLanguage ?? note.markup_language ?? 1]));
    let writeQueue = Promise.resolve();
    async function folderScope(id, checkProtection = false) {
        const seen = new Set();
        let share = '';
        while (id) {
            const folder = await editableFolder(id);
            if (checkProtection && window.LotsPrivacy?.isProtected?.(id))
                throw Error('Remove the notebook lock before changing who can access this note.');
            if (seen.has(id) || (Number(folder.is_shared) && !folder.share_id) ||
                (share && folder.share_id && share !== folder.share_id))
                throw Error('Sync before moving. Notebook sharing details are incomplete.');
            seen.add(id);
            share = folder.share_id || share;
            id = folder.parent_id;
        }
        return share;
    }

    async function prepareMove(note, patch, changes, revision, epoch) {
        const from = note.share_id || '', to = await folderScope(patch.parent_id);
        if (from !== await folderScope(note.parent_id) ||
            (changes.moveShare !== undefined && changes.moveShare !== to))
            throw Error('Sharing changed. Review the destination again.');
        if (from === to) return;
        if (changes.moveShare !== to || changes.expectedShare !== from || changes.expectedBook !== note.parent_id ||
            revision !== note.updated_time || Object.keys(patch).length !== 2)
            throw Error('Confirm the change in notebook access first.');
        const verifyAccount = await window.LotsAccount?.checkMoveAccess(from, to);
        async function check() {
            verifyAccount?.();
            const current = await core.Note.load(note.id);
            if (!current || !canEdit(current) || current.updated_time !== revision ||
                current.parent_id !== note.parent_id || (current.share_id || '') !== from ||
                draftDigest(current) !== draftDigest(note) || window.LotsPrivacy?.isNoteProtected?.(note.id) ||
                await folderScope(note.parent_id, true) !== from || await folderScope(patch.parent_id) !== to ||
                epoch !== previewEpoch)
                throw Error('The note, lock or notebook access changed. Review the move again.');
        }
        await check();
        const ids = [];
        for (const id of referencesIn(note)) {
            if (await core.Note.load(id)) continue;
            await downloadAttachment(id, note.id);
            ids.push(id);
        }
        if (ids.length) await window.LotsAccount?.checkMoveAccess(from,to);
        const copies = new Map();
        for (const id of ids) {
            await check();
            const file = await permittedResource(id, note.id);
            if (!file || (file.share_id || '') !== from || file.encryption_blob_encrypted ||
                await cacheFileStatus(resourceFile(file)) !== 'present') throw unavailableAttachment();
            const copy = await core.Resource.duplicateResource(id, {share_id:to, is_shared:to ? 1 : 0});
            if (await cacheFileStatus(resourceFile(copy)) !== 'present') throw unavailableAttachment();
            copies.set(id,copy.id);
        }
        patch.body = globalThis.LotsPortableFormat.remapResources(note.body, note.markup_language, copies);
        const mapped = referencesIn({...note, body:patch.body});
        for (const [old,copy] of copies) if (mapped.has(old) || !mapped.has(copy)) throw unavailableAttachment();
        patch.share_id = to;
        patch.is_shared = to ? 1 : 0;
        await check();
    }

    function saveNote(id, changes, expectedUpdatedAt) {
        // The verified source must stay unchanged while awaiting the checkpoint.
        changes = { ...changes };
        const epoch = previewEpoch;
        const write = writeQueue.then(async () => {
            await ready;
            const destination = changes.notebookId !== undefined && await editableFolder(changes.notebookId);
            const note = await core.Note.load(id);
            if (changes.privateMove && (!destination || destination.share_id || note?.share_id ||
                window.LotsPrivacy?.isProtected?.(destination.id) || window.LotsPrivacy?.isNoteProtected?.(id)))
                throw Error('Sharing or protection changed. Review the destination again.');
            if (!note || !canEdit(note)) throw new Error('This note is unavailable for editing.');
            if (changes.expectedShare !== undefined && (note.share_id || '') !== changes.expectedShare) {
                const error = new Error('Note sharing changed. Review the destination before saving this draft.');
                error.code = 'NOTE_CHANGED';
                throw error;
            }
            const refreshed = expectedUpdatedAt < note.updated_time && changes.expectedDigest &&
                changes.expectedBook === note.parent_id && changes.expectedShare === (note.share_id || '') &&
                !destination && changes.markupLanguage === note.markup_language;
            if ((changes.expectedDigest && changes.expectedDigest!==draftDigest(note)) ||
                (changes.expectedBook && changes.expectedBook!==note.parent_id) ||
                (expectedUpdatedAt !== undefined && expectedUpdatedAt !== note.updated_time && !refreshed)) {
                const error = new Error('A newer version of this note was saved. Keep your draft or reload the newer version.');
                error.code = 'NOTE_CHANGED';
                throw error;
            }
            const conversion = markdownConversions.get(id);
            const sameRevision = conversion && conversion.updatedAt === note.updated_time &&
                expectedUpdatedAt === note.updated_time && note.markup_language === 2;
            const patch = { id };
            let sourceDigest;
            if (changes.markupLanguage !== undefined && changes.markupLanguage !== note.markup_language) {
                const converting = note.markup_language === 1 && changes.markupLanguage === 2;
                const restoring = sameRevision && changes.markupLanguage === 1 &&
                    (!destination || destination.id === note.parent_id) && typeof changes.body === 'string' &&
                    markdownDigest(changes.body) === conversion.digest;
                if ((!converting && !restoring) || typeof changes.body !== 'string' || !Number.isFinite(expectedUpdatedAt)) {
                    throw new Error('This note changed format. Reopen it before editing.');
                }
                // Use the same verified, reconstructable Joplin history as
                // explicit checkpoints. A failed checkpoint keeps the draft.
                if ((note.body || restoring) && window.LotsHistory) {
                    await window.LotsHistory.checkpoint(note);
                    const latest = await core.Note.load(id);
                    if (!latest || !canEdit(latest) || latest.updated_time !== note.updated_time ||
                        latest.parent_id !== note.parent_id || latest.share_id !== note.share_id ||
                        latest.body !== note.body || latest.title !== note.title || latest.markup_language !== note.markup_language ||
                        (restoring && markdownConversions.get(id) !== conversion)) {
                        const error = Error('The original changed during conversion. Your draft is kept on this Mac.');
                        error.code = 'NOTE_CHANGED';
                        throw error;
                    }
                }
                if (converting) sourceDigest = markdownDigest(note.body);
                patch.markup_language = changes.markupLanguage;
                patch.body = changes.body;
            }
            if (typeof changes.title === 'string' && changes.title !== note.title) patch.title = changes.title;
            if (typeof changes.body === 'string' && changes.body !== note.body) patch.body = changes.body;
            if (changes.notebookId && changes.notebookId !== note.parent_id) patch.parent_id = changes.notebookId;
            if (Object.keys(patch).length === 1) {
                if (typeof changes.body === 'string') await finishPickedResources(id,changes.body);
                return note.updated_time;
            }
            if (patch.parent_id) await prepareMove(note,patch,changes,expectedUpdatedAt,epoch);
            const moveOnly = Object.keys(patch).length === 2 && 'parent_id' in patch;
            const saved = moveOnly
                ? await core.Note.moveToFolder(id, patch.parent_id, {userSideValidation:true})
                : await saveContent(note, patch);
            if (sourceDigest && epoch === previewEpoch && !patch.parent_id) {
                markdownConversions.delete(id);
                markdownConversions.set(id, {digest: sourceDigest, updatedAt: saved.updated_time});
                if (markdownConversions.size > 64) markdownConversions.delete(markdownConversions.keys().next().value);
            } else if (sameRevision && !patch.markup_language && !patch.parent_id) {
                conversion.updatedAt = saved.updated_time;
            } else {
                markdownConversions.delete(id);
            }
            if (typeof changes.body === 'string') await finishPickedResources(id,changes.body);
            return saved.updated_time;
        });
        writeQueue = write.catch(() => {});
        return write;
    }

    async function noteTags(noteId) {
        await ready;
        const [note, all, linked] = await Promise.all([
            core.Note.load(noteId), core.Tag.all({ fields: ['id','title','encryption_applied'] }),
            core.Tag.tagsByNoteId(noteId, { fields: ['id','title','encryption_applied'] }),
        ]);
        if (!note || !canAccessNote(note) || note.deleted_time || protectedBody(note)) throw new Error('This note is unavailable.');
        const selected = new Set(linked.map(tag => tag.id));
        const visible = new Set(), hidden = new Set();
        const privacy = window.LotsPrivacy?.status?.();
        if (privacy?.folders?.length || privacy?.notes?.length) {
            const [notes, links] = await Promise.all([
                core.Note.all({fields:['id','parent_id']}),core.NoteTag.all({fields:['note_id','tag_id']})
            ]);
            const allowed = new Set(notes.filter(n => canAccessNote(n)).map(n => n.id));
            for (const link of links) (allowed.has(link.note_id) ? visible : hidden).add(link.tag_id);
        }
        return {
            title: note.title || 'Untitled', writable: canEdit(note),
            tags: all.filter(tag => tag.title && !tag.encryption_applied && (!hidden.has(tag.id) || visible.has(tag.id)))
                .map(tag => ({ id: tag.id, title: tag.title, applied: selected.has(tag.id) }))
                .sort((a,b) => a.title.localeCompare(b.title)),
        };
    }

    // Keep the tag ID on rename so notebook filters and sort settings stay valid.
    function manageTag(id, previous, replacement, expectedIDs) {
        const work=writeQueue.then(async()=>{
            await ready;
            const tag=await core.Tag.load(id);
            if (!tag || tag.title!==previous || tag.encryption_applied || readOnly(core.Tag,tag,true))
                throw Error('Tag unavailable. Refresh the list.');
            const joins=(await core.NoteTag.all()).filter(row=>row.tag_id===id);
            const expected=new Set(expectedIDs);
            if (!joins.length || joins.length!==expected.size || joins.some(row=>!expected.has(row.note_id) ||
                row.encryption_applied || readOnly(core.NoteTag,row,true))) throw Error('Tag membership changed or is protected. Refresh and try again.');
            const folders=await core.Folder.all({includeDeleted:false});
            const notes=await core.Note.byIds([...expected]);
            if (notes.length!==expected.size || notes.some(n=>!canEdit(n,folders))) throw Error('All affected notes must be unlocked and writable.');
            if (replacement!==null) {
                const title=replacement.trim().normalize('NFC');
                if (!title || /[\x00-\x1f]/.test(title) || await core.Tag.loadByTitle(title)) throw Error('Choose an unused tag name.');
                await core.Tag.save({id,title},{userSideValidation:true});
            } else {
                const options={sourceDescription:'Remove library tag',userSideValidation:true};
                await core.NoteTag.batchDelete(joins.map(row=>row.id),options);
                if ((await core.NoteTag.all()).some(row=>row.tag_id===id)) throw Error('Tag membership changed. Refresh and try again.');
                await core.Tag.delete(id,options);
            }
        });
        writeQueue=work.catch(()=>{});
        return work;
    }

    function changeTag(noteId, selection, apply) {
        // Apply a single membership change. A different client's edits to other
        // tags survive even if they arrived while this sheet was open.
        const work = writeQueue.then(async () => {
            await ready;
            const note = await core.Note.load(noteId);
            // A newly imported note may exist before the renderer sees its notebook.
            const privacy = window.LotsPrivacy?.status?.();
            const folders = privacy?.folders?.length ? await core.Folder.all({includeDeleted:false}) : undefined;
            if (!note || !canEdit(note, folders)) throw new Error('This note is unavailable for editing.');
            if (typeof apply !== 'boolean') throw new Error('Choose a tag action.');
            let tag;
            if (selection?.id) {
                tag = await core.Tag.load(selection.id);
                if (!tag || tag.encryption_applied) throw new Error('This tag is no longer available.');
            } else {
                const name = String(selection?.title || '').trim().normalize('NFC');
                if (!apply || !name || /[\r\n\u0000-\u001f]/.test(name)) throw new Error('Enter a tag name.');
                tag = await core.Tag.loadByTitle(name);
                if (!tag) tag = await core.Tag.save({ title: name }, { userSideValidation: true });
                if (tag.encryption_applied) throw new Error('This tag is unavailable.');
            }
            const current = await core.Note.load(noteId);
            if (!current || !canEdit(current, folders)) throw new Error('This note is unavailable for editing.');
            if (apply) await core.Tag.addNote(tag.id, noteId);
            else if (await core.Tag.hasNote(tag.id, noteId)) await core.Tag.removeNote(tag.id, noteId);
            return { id: tag.id, title: tag.title, applied: apply };
        });
        writeQueue = work.catch(() => {});
        return work;
    }

    async function linkChoices(excludeId,term=null) {
        await ready;
        const [items, notebooks] = await Promise.all([
            core.Note.all({ fields: ['id','title','parent_id','updated_time','deleted_time','is_locked','encryption_applied','is_conflict'] }),
            core.Folder.all({ includeDeleted: false }),
        ]);
        const folders = new Map(notebooks.filter(f => !f.encryption_applied).map(f => [f.id, f]));
        const paths = new Map();
        function notebookPath(id) {
            if (paths.has(id)) return paths.get(id);
            const parts = [], seen = new Set();
            let folder = folders.get(id);
            while (folder && !seen.has(folder.id)) {
                seen.add(folder.id);
                parts.unshift(folder.title);
                folder = folders.get(folder.parent_id);
            }
            const path = parts.join(' / ');
            paths.set(id, path);
            return path;
        }
        const choices = items.filter(n => n.id !== excludeId &&
            (!term || (n.title || 'Untitled').toLocaleLowerCase().includes(term)) && folders.has(n.parent_id) && canAccessNote(n, notebooks) &&
            window.lotsCanPickNote?.(n.id) !== false && !n.deleted_time &&
            !n.is_conflict && !protectedBody(n)).map(n => ({
                id: n.id, title: n.title || 'Untitled', notebook: window.lotsLinkPath?.(n.parent_id) || notebookPath(n.parent_id), updatedAt: n.updated_time,
            })).sort((a,b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title));
        if (term===null) return choices;
        const exact = n=>n.title.trim().toLocaleLowerCase()===term;
        return choices.sort((a,b)=>Number(exact(b))-Number(exact(a))).slice(0,8);
    }

    async function linkTarget(id) {
        await ready;
        const note = await core.Note.load(id);
        if (!note || !canAccessNote(note) || window.lotsCanPickNote?.(id) === false ||
            note.deleted_time || note.is_conflict || protectedBody(note)) {
            throw new Error('This note is no longer available.');
        }
        return {id: note.id, title: note.title || 'Untitled'};
    }

    function writeHistory(id, expected, revisionId) {
        const operation = writeQueue.then(async () => {
            await ready;
            async function checkedNote() {
                const note = await core.Note.load(id);
                if (!note || !canEdit(note) || window.LotsPrivacy?.canAccessFolder(note.parent_id) === false ||
                    window.LotsPrivacy?.canAccessNote(note.id, note.parent_id) === false) {
                    throw new Error('This note is unavailable for editing.');
                }
                if (!expected || expected.id !== id || expected.updatedAt !== note.updated_time ||
                    expected.title !== note.title || expected.body !== note.body ||
                    expected.markupLanguage !== note.markup_language || expected.notebookId !== note.parent_id) {
                    throw new Error('This note changed. Reopen version history before restoring or saving a version.');
                }
                return note;
            }
            let note = await checkedNote();
            if (!revisionId) return window.LotsHistory.checkpoint(note);
            const selected = await window.LotsHistory.readVersion(id, revisionId);
            note = await checkedNote();
            // Store the exact current contents before any destructive replacement.
            // The service verifies that the selected note can be reconstructed.
            await window.LotsHistory.checkpoint(note);
            await checkedNote();
            const restored = await saveContent(note, {
                id, title: selected.title, body: selected.body, markup_language: selected.markupLanguage,
            });
            markdownConversions.delete(id);
            return restored.id;
        });
        writeQueue = operation.catch(() => {});
        return operation;
    }

    function checkpointNoteVersion(id, expected) { return writeHistory(id, expected, ''); }
    function restoreNoteVersion(id, revisionId, expected) {
        if (!revisionId) return Promise.reject(new Error('Choose a saved version.'));
        return writeHistory(id, expected, revisionId);
    }

    function trashRestriction(model, row, parents) {
        const allowed = model === core.Folder ? canAccessFolder(row.id, parents) : canAccessNote(row, parents);
        if (!allowed) return 'local';
        if (row.is_locked) return 'joplin';
        if (row.encryption_applied) return 'encrypted';
        if (readOnly(model, row, true)) return 'permission';
        return '';
    }
    function checkTrashAccess(model, row, parents) {
        switch (trashRestriction(model, row, parents)) {
            case 'local': throw Error('Unlock the protected items on this Mac first.');
            case 'joplin': throw Error('This notebook contains a Joplin-locked note. Unlock it in Joplin and sync again.');
            case 'encrypted': throw Error('An item is encrypted. Finish decryption in Joplin and sync again.');
            case 'permission': throw Error('You need permission to edit all items in this notebook.');
        }
    }

    // Purge only the rows and versions the user confirmed. Never recursively
    // delete children that arrived by sync or belong to a different space.
    async function emptyTrash({notes, notebooks}) {
        await ready;
        await writeQueue;
        const {Note, Folder, NoteTag} = core;
        const [folders, rows] = await Promise.all([
            Folder.all({includeDeleted:true}),
            Note.all({fields:['id','parent_id','share_id','deleted_time','updated_time','encryption_applied','is_locked','is_conflict']})
        ]);
        const parents = new Map(folders.map(f => [f.id, f.parent_id || '']));
        const byId = new Map([...folders, ...rows].map(row => [row.id,row]));
        const targets = new Set(notebooks.map(b => b.id));
        const noteIds = new Set(notes.map(n => n.id));
        const changed = () => Error('Trash changed. Review its contents and try again.');
        function validate(model, item, row) {
            if (!row || !row.deleted_time || row.deleted_time !== item.deletedAt ||
                row.updated_time !== item.updatedAt || (model === Folder) !== parents.has(row.id) ||
                (row.parent_id || '') !== (item.parentId || item.notebookId || '')) throw changed();
            checkTrashAccess(model, row, parents);
        }
        for (const n of notes) validate(Note, n, byId.get(n.id));
        for (const f of notebooks) validate(Folder, f, byId.get(f.id));
        if (rows.some(n => targets.has(n.parent_id) && !noteIds.has(n.id)) ||
            folders.some(f => targets.has(f.parent_id) && !targets.has(f.id)))
            throw Error('A notebook contains items outside this Trash view. Restore it or unlock its contents first.');
        const order = [];
        const pending = new Set(targets);
        while (pending.size) {
            const ancestors = new Set([...pending].map(id => parents.get(id)));
            const leaves = [...pending].filter(id => !ancestors.has(id));
            if (!leaves.length) throw changed();
            for (const id of leaves) { pending.delete(id); order.push(id); }
        }
        const options = {toTrash:false, deleteChildren:false, sourceDescription:'Empty LotsOfNotes Trash'};
        const joins = (await NoteTag.all()).filter(row => noteIds.has(row.note_id));
        if (joins.some(row => row.encryption_applied || readOnly(NoteTag,row,true)))
            throw Error('A tag link is protected. Check your sharing permissions first.');
        // Recheck versions immediately before removal, including after long batches.
        for (let start = 0; start < notes.length; start += 50) {
            const batch = notes.slice(start,start+50);
            const ids = batch.map(n => n.id);
            const current = new Map((await Note.byIds(ids)).map(n => [n.id,n]));
            for (const n of batch) validate(Note,n,current.get(n.id));
            await Note.batchDelete(ids,options);
            for (const id of ids) clearPickedResources(id);
        }
        if (joins.length) await NoteTag.batchDelete(joins.map(row=>row.id),options);
        const confirmed = new Map(notebooks.map(f=>[f.id,f]));
        for (const id of order) {
            if ((await Folder.noteIds(id)).length || (await Folder.subFolderIds(id)).length) throw changed();
            validate(Folder,confirmed.get(id),await Folder.load(id));
            await Folder.delete(id,options);
        }
    }

    async function trashNote(id) {
        await ready;
        const note = await core.Note.load(id);
        if (!note || note.deleted_time || (!canEdit(note) && !canManageConflict(note)))
            throw new Error('This note cannot be moved to Trash.');
        if (note.is_conflict) {
            await editableFolder(note.parent_id);
            await core.Note.save({id, deleted_time:Date.now()});
        } else await core.commands.execute('deleteNote', [id]);
        clearPickedResources(id);
    }

    async function restoreNote(id, expected) {
        await ready;
        const note = await core.Note.load(id);
        if (!note || !canAccessNote(note) || !note.deleted_time) throw new Error('This note is unavailable.');
        if (expected && (note.deleted_time !== expected.deletedAt || note.updated_time !== expected.updatedAt ||
            note.parent_id !== expected.notebookId || note.share_id || note.is_conflict))
            throw Error('This item changed. Check the latest version in Trash before restoring it.');
        if ((await core.Folder.load(note.parent_id))?.deleted_time) throw Error('Restore the notebook first.');
        checkTrashAccess(core.Note, note);
        if (note.is_conflict) {
            if (!canManageConflict(note)) throw Error('This conflict copy is unavailable.');
            await editableFolder(note.parent_id);
            await core.Note.save({id, deleted_time:0});
        } else await core.commands.execute('restoreNote', [id]);
    }

    async function settings() {
        await ready;
        return window.LotsAccount.openSettings();
    }

    async function invitations() {
        await ready;
        return window.LotsAccount.openInvitations();
    }

    async function shareReview(id) {
        await ready;
        const [books, notes] = await Promise.all([
            core.Folder.all({includeDeleted:true}),
            core.Note.all({fields:['id','parent_id','share_id','deleted_time','updated_time','encryption_applied',
                'is_locked','is_conflict','title','body','markup_language']})
        ]);
        const folders = new Map(books.map(f => [f.id,f]));
        const parents = new Map(books.map(f => [f.id,f.parent_id || '']));
        const root = folders.get(id);
        if (!root || root.encryption_applied || root.deleted_time || !canAccessFolder(id,parents))
            throw Error('Unlock or restore this notebook before sharing.');
        const policy = window.LotsPrivacy?.status?.() || {};
        const protectedBooks = new Set(policy.folders);
        const protectedNotes = new Set(policy.notes);
        const visited = new Set();
        for (let p=id; p; p=parents.get(p)) {
            if (protectedBooks.has(p) || visited.has(p) || !folders.has(p))
                throw Error('Move this notebook out of its protected parent or remove its protection before sharing.');
            visited.add(p);
        }
        const tree = new Set([id]);
        const children = new Map();
        for (const f of books) {
            if (!children.has(f.parent_id)) children.set(f.parent_id,[]);
            children.get(f.parent_id).push(f.id);
        }
        for (const parent of tree) for (const child of children.get(parent) || []) tree.add(child);
        const members = notes.filter(n => tree.has(n.parent_id));
        const records = [...tree].map(k => folders.get(k)).concat(members);
        const reasons = new Map();
        for (const row of records) {
            const folder = tree.has(row.id);
            const reason = row.deleted_time ? 'in Trash' : row.is_conflict ? 'conflict copies' :
                row.is_locked || row.encryption_applied ? 'locked or encrypted in Joplin' :
                protectedBooks.has(row.id) || protectedNotes.has(row.id) ||
                !(folder ? canAccessFolder(row.id,parents) : canAccessNote(row,parents)) ? 'protected on this Mac' :
                row.share_id && row.share_id !== root.share_id ? 'in a different share' :
                readOnly(folder ? core.Folder : core.Note,row,true) ? 'read only' : '';
            if (reason) reasons.set(reason,(reasons.get(reason) || 0)+1);
        }
        if (reasons.size) throw Error('Before sharing, move or resolve these items. ' +
            [...reasons].map(([name,count])=>count+' '+name).join(' · '));
        const hash = core.crypto.createHash('sha256');
        for (const row of records.sort((a,b)=>a.id.localeCompare(b.id))) {
            hash.update(JSON.stringify([row.id,row.parent_id,row.updated_time,row.share_id,row.title,row.body,row.markup_language]));
        }
        const path = [...visited].reverse().map(k=>folders.get(k).title || 'Untitled').join(' › ');
        const paths = new Map([[id,path]]);
        for (const child of tree) {
            if (child===id) continue;
            paths.set(child, paths.get(parents.get(child))+' › '+(folders.get(child).title || 'Untitled'));
        }
        paths.delete(id);
        hash.update(JSON.stringify(path));
        return {folders:tree.size, notes:members.length, digest:hash.digest('hex'), path, children:[...paths.values()].sort()};
    }

    async function shareNotebook(id) {
        await ready;
        const folder = await editableFolder(id);
        const target = Number(core.Setting.value('sync.target'));
        if (![9, 10, 11].includes(target)) throw new Error('Connect to Joplin Server in Sync Settings before inviting someone.');
        if (folder.parent_id && folder.share_id) throw new Error('Manage access on the parent shared notebook.');
        return window.LotsAccount.openShare(id);
    }

    async function sync() {
        await ready;
        if (!Number(core.Setting.value('sync.target'))) return settings();
        const snapshot = writeQueue;
        await snapshot;
        return window.LotsAccount.synchronize(() => writeQueue !== snapshot ? writeQueue : null);
    }

    const pickedResources = new Map();
    async function pickRichAttachment(noteId, imagesOnly=false) {
        await ready;
        const epoch = previewEpoch;
        if (window.LotsPrivacy && (!noteId || !canEdit(await core.Note.load(noteId) || {}))) throw new Error('This note is unavailable.');
        const options = { properties:['openFile'] };
        if (imagesOnly) options.filters=[{name:'Images',extensions:['png','jpg','jpeg','gif','webp','heic','heif','tiff','bmp','avif']}];
        const paths = await core.bridge.showOpenDialog(options);
        if (!paths?.length) return null;
        return attachPath(noteId,paths[0],epoch);
    }

    async function pickDroppedAttachment(noteId,file) {
        await ready;
        const epoch = previewEpoch;
        if (!noteId || !canEdit(await core.Note.load(noteId) || {})) throw Error('This note is unavailable.');
        if (!file || !Number.isSafeInteger(file.size) || file.size <= 0 || typeof file.slice !== 'function')
            throw Error('Choose a non-empty file to attach.');
        const name = String(file.name || 'Attachment').normalize('NFC')
            .replace(/[/\\:\x00-\x1f\x7f]/g,'_').replace(/^\.+/,'').trim() || 'Attachment';
        const temporary = await core.fs.mkdtemp(core.path.join(core.Setting.value('tempDir'),'lots-insert-'));
        try {
            const path = core.path.join(temporary,name);
            const output = await core.fs.open(path,'wx',0o600);
            try {
                for (let offset=0; offset<file.size; offset+=1024*1024) {
                    if (epoch !== previewEpoch) throw Error('Unlock the note before attaching this file.');
                    const chunk = new Uint8Array(await file.slice(offset,offset+1024*1024).arrayBuffer());
                    await output.writeFile(chunk);
                }
            } finally { await output.close(); }
            return await attachPath(noteId,path,epoch);
        } finally { await core.fs.rm(temporary,{recursive:true,force:true}); }
    }

    async function attachPath(noteId,path,epoch) {
        if (epoch !== previewEpoch || (noteId && !canEdit(await core.Note.load(noteId) || {})))
            throw Error('This note is unavailable.');
        const item = await core.shim.createResourceFromPath(path, null, {
            resizeLargeImages: core.Setting.value('imageResizing'), userSideValidation: true,
        });
        if (!item) return null;
        const origin = noteId && await core.Note.load(noteId);
        if (noteId && (epoch !== previewEpoch || !origin || !canEdit(origin))) return null;
        if (origin) {
            for (const [id,grant] of pickedResources) if (grant.until <= Date.now()) pickedResources.delete(id);
            pickedResources.set(item.id,{noteId,shareId:origin.share_id || '',until:Date.now()+120000,updatedAt:origin.updated_time});
        }
        return {
            id: item.id, title: item.title || 'Attachment',
            isImage: /^image\/(png|jpeg|gif|webp|bmp|tiff|avif)$/i.test(item.mime),
        };
    }

    async function pickAttachment(noteId) {
        await ready;
        if (window.LotsPrivacy && (!noteId || !canEdit(await core.Note.load(noteId) || {}))) throw new Error('This note is unavailable.');
        const paths = await core.bridge.showOpenDialog({ properties: ['openFile'] });
        if (!paths?.length) return null;
        return core.shim.attachFileToNoteBody('', paths[0], 0, {
            resizeLargeImages: core.Setting.value('imageResizing'), markupLanguage: 1, userSideValidation: true,
        });
    }

    const itemId = /^[0-9a-f]{32}$/;
    const localTarget = /^:\/([0-9a-f]{32})(?:#[^\s]*)?$/i;
    const referenceCache = new Map();
    let previewEpoch = 0;
    window.addEventListener('lots-privacy-change', () => {
        previewEpoch++;
        markdownConversions.clear();
        pickedResources.clear();
        referenceCache.clear();
    });

    function clearPickedResources(noteId) {
        for (const [id, grant] of pickedResources) if (grant.noteId === noteId) pickedResources.delete(id);
    }

    async function finishPickedResources(noteId, savedBody) {
        const grants = [...pickedResources].filter(([, grant]) => grant.noteId === noteId);
        if (!grants.length) return;
        try {
            const note = await core.Note.load(noteId);
            if (!note?.share_id || note.body !== savedBody || !canEdit(note)) return;
            for (const [id, grant] of grants) {
                if (grant.shareId !== note.share_id || grant.until <= Date.now() || !referencesIn(note).has(id)) continue;
                const resource = await core.Resource.load(id);
                const current = await core.Note.load(noteId);
                if (!resource || resource.share_id || pickedResources.get(id) !== grant || !current ||
                    current.body !== savedBody || current.share_id !== note.share_id || !canEdit(current)) continue;
                // createResourceFromPath creates a private, new resource. Once the
                // saved note actually contains that pick, apply the fields stock
                // updateResourceShareIds would set on the next synchronization.
                await core.Resource.save({ id, share_id:note.share_id, is_shared:note.is_shared || 0,
                    blob_updated_time:Date.now() },{userSideValidation:true});
            }
        } catch {
            // The note commit already succeeded. A failed eager reconciliation
            // is retried by Joplin's regular sync before the resource upload.
            console.warn('Attachment sharing will be reconciled on the next synchronization.');
        } finally {
            for (const [id,grant] of grants) if (pickedResources.get(id) === grant) pickedResources.delete(id);
        }
    }

    // Recognize the same saved links and images the editor understands. A bare
    // resource ID in a paragraph, a comment, or a code example is not a link.
    function referencesIn(note) {
        const body = note.body || '';
        const hash = core.crypto.createHash('sha256').update(body).digest('hex');
        const cached = referenceCache.get(note.id);
        if (cached?.hash === hash && cached.language === note.markup_language) return cached.ids;
        const ids = new Set();
        function add(target) {
            const match = localTarget.exec(target || '');
            if (match) ids.add(match[1].toLowerCase());
        }
        function html(source) {
            const hidden = [];
            const parser = new core.HtmlParser({
                onopentag(name, attrs) {
                    // Match the editor's visible media and direct alternate
                    // sources. Fallback markup and hidden examples grant no files.
                    const parent = hidden.at(-1);
                    const media = !parent && (name === 'audio' || name === 'video');
                    if (media || (parent === 'media' && name === 'source')) add(attrs.src);
                    hidden.push(media ? 'media' : Boolean(parent || noContent.has(name) || name === 'code' || name === 'pre'));
                    if (hidden.at(-1)) return;
                    if (name === 'img' || ((name === 'span' || name === 'a') && attrs['data-lon-image'])) {
                        const resource = attrs['data-resource-id'] || '';
                        add(attrs['data-lon-image'] || (itemId.test(resource) ? ':/' + resource : attrs.src));
                    } else if (name === 'a') add(attrs['data-lon-href'] || attrs.href);
                },
                onclosetag() {hidden.pop();},
            }, {decodeEntities:true});
            parser.end(source);
        }
        if (note.markup_language === 2) html(body);
        if (note.markup_language === 1) html(markdownEngine().render(body));
        if (referenceCache.size >= 32) referenceCache.delete(referenceCache.keys().next().value);
        referenceCache.set(note.id, {hash, language:note.markup_language, ids});
        return ids;
    }

    async function permittedResource(id, noteId) {
        if (!itemId.test(id) || !itemId.test(noteId)) return null;
        const note = await core.Note.load(noteId);
        if (!note || protectedBody(note)) return null;
        const privacy = window.LotsPrivacy?.status?.();
        const folders = privacy?.folders?.length ?
            await core.Folder.all({includeDeleted:false, fields:['id','parent_id']}) : undefined;
        if (!canAccessNote(note, folders)) return null;
        const grant = pickedResources.get(id);
        const picked = grant && grant.noteId === noteId && grant.until > Date.now() && grant.updatedAt === note.updated_time;
        if (grant && grant.until <= Date.now()) pickedResources.delete(id);
        if (!picked && !referencesIn(note).has(id)) return null;
        const resource = await core.Resource.load(id);
        if (!resource || resource.deleted_time || resource.encryption_applied || resource.is_locked) return null;
        if (!picked && (resource.share_id || '') !== (note.share_id || '')) return null;
        return canAccessNote(note, folders) ? resource : null;
    }

    function resourceFile(resource, encrypted=false) {
        const directory = core.Setting.value('resourceDir');
        if (typeof directory !== 'string' || !core.path.isAbsolute(directory) || !itemId.test(resource.id)) return null;
        let file;
        try { file = core.path.resolve(core.Resource.fullPath(resource, encrypted)); }
        catch { return null; }
        const basename = core.path.basename(file);
        if (core.path.dirname(file) !== core.path.resolve(directory) || basename.slice(0,32) !== resource.id ||
            !/^(?:\.[\da-z_-]{1,32}){0,3}$/i.test(basename.slice(32))) return null;
        return {directory, basename};
    }

    const limits = {xps:64*1024*1024, pdf:24*1024*1024, image:16*1024*1024, text:256*1024};
    function attachmentKind(mime, resource) {
        if (['application/vnd.ms-xpsdocument','application/oxps','application/xps','application/vnd.openxps'].includes(mime) ||
            /\.o?xps$/i.test(resource.title || '') || /^o?xps$/i.test(resource.file_extension || '')) return 'xps';
        if (mime === 'application/pdf') return 'pdf';
        if (/^image\/(png|jpeg|gif|webp|bmp|tiff|avif|heic|heif)$/.test(mime)) return 'image';
        if (['text/plain','text/csv','text/tab-separated-values','text/markdown','application/json'].includes(mime)) return 'text';
        return 'file';
    }
    function disposition(info, state) {return {...info,state,canPreview:state === 'ready'};}
    const downloads = new Map();
    const unavailableAttachment = () => new Error('This attachment is unavailable.');

    async function cacheFileDetails(file) {
        if (!file) return {status:'unsafe'};
        try {
            const root = await core.fs.realpath(file.directory);
            const stat = await core.fs.lstat(core.path.join(root,file.basename),{bigint:true});
            return stat.isFile() && stat.nlink === 1n ? {status:'present',stat} : {status:'unsafe'};
        } catch (error) {
            return {status:error.code === 'ENOENT' ? 'missing' : 'unsafe'};
        }
    }
    async function cacheFileStatus(file) {return (await cacheFileDetails(file)).status;}

    async function localAttachment(id, noteId, includeBytes) {
        const epoch = previewEpoch;
        const resource = await permittedResource(id,noteId);
        if (!resource || epoch !== previewEpoch) return null;
        const mime = String(resource.mime || 'application/octet-stream').split(';')[0].trim().toLowerCase();
        const kind = attachmentKind(mime,resource);
        const size = Math.max(0,Number(resource.size) || 0);
        const info = {id,title:resource.title || 'Attachment',mime,size,kind,local:false,
            previewSupported:Number.isSafeInteger(size) && size > 0 && size <= limits[kind]};
        const file = resourceFile(resource);
        if (!file) return {info:disposition(info,'unsupported')};
        const {fetch_status} = await core.Resource.localState(resource);
        if (fetch_status !== core.Resource.FETCH_STATUS_DONE) {
            const state = fetch_status === core.Resource.FETCH_STATUS_ERROR ? 'download-error' :
                downloads.has(id) || fetch_status === core.Resource.FETCH_STATUS_STARTED ? 'downloading' : 'missing';
            return {info:disposition(info,state)};
        }
        if (resource.encryption_blob_encrypted) {
            const status = await cacheFileStatus(resourceFile(resource,true));
            return {info:disposition(info,status === 'present' ? 'encrypted' : status === 'unsafe' ? 'unsupported' : 'missing')};
        }
        let handle;
        try {
            const root = await core.fs.realpath(file.directory);
            // No path supplied by a note enters the filesystem. Open the recorded
            // resource by ID, reject symlinks and read from this one descriptor.
            handle = await core.fs.open(core.path.join(root,file.basename), core.fs.constants.O_RDONLY |
                core.fs.constants.O_NOFOLLOW | core.fs.constants.O_NONBLOCK);
            const stat = await handle.stat();
            if (!stat.isFile() || stat.nlink !== 1) return {info:disposition(info,'unsupported')};
            info.local = true;
            info.size = stat.size;
            info.previewSupported = stat.size > 0 && stat.size <= limits[kind];
            if (includeBytes?.media && window.LotsMedia?.type(info)) {
                const {start,length,size} = includeBytes;
                if (size !== stat.size || !Number.isSafeInteger(start) || !Number.isInteger(length) ||
                    start < 0 || length < 1 || length > 262144 || start > size-length) return null;
                const bytes = Buffer.alloc(length);
                if ((await handle.read(bytes,0,length,start)).bytesRead !== length) return null;
                return {bytes};
            }
            if (kind === 'file') return {info:disposition(info,'unsupported')};
            if (stat.size > limits[kind]) return {info:disposition(info,'too-large')};
            const readyInfo = disposition(info,'ready');
            if (!includeBytes) return {info:readyInfo};
            const bytes = Buffer.alloc(stat.size);
            let offset = 0;
            while (offset < bytes.length) {
                const {bytesRead} = await handle.read(bytes,offset,bytes.length-offset,offset);
                if (!bytesRead) return {info:disposition(info,'missing')};
                offset += bytesRead;
            }
            const after = await handle.stat();
            if (stat.size !== after.size || stat.mtimeMs !== after.mtimeMs) return {info:disposition(info,'missing')};
            return {info:readyInfo,bytes};
        } catch (error) {
            return {info:disposition(info, ['ENOENT','ENOTDIR'].includes(error.code) ? 'missing' : 'unsupported')};
        } finally {
            if (handle) await handle.close();
        }
    }

    async function mediaRange(id,noteId,size,start,length) {
        await ready;
        const epoch=previewEpoch;
        const item=await localAttachment(id,noteId,{media:true,size,start,length});
        if (!item?.bytes || epoch!==previewEpoch) throw unavailableAttachment();
        return item.bytes;
    }
    async function mediaPosition(id, seconds) {
        const key='lots.resume.'+id;
        if (seconds === undefined) return Number(localStorage.getItem(key)) || 0;
        if (seconds>0) localStorage.setItem(key,String(seconds)); else localStorage.removeItem(key);
    }
    async function attachmentInfo(id, noteId) {
        await ready;
        const epoch = previewEpoch;
        const item = await localAttachment(id,noteId,false);
        return item && await permittedResource(id,noteId) && epoch === previewEpoch ? item.info : null;
    }

    // Bound both simultaneous reads and simultaneous native decoders. Queued
    // requests hold only IDs. They recheck the note before accessing its file.
    let decoding = 0;
    const pendingPreviews = [];
    async function previewAttachment(id, noteId, page=1, maxSide=1400) {
        await ready;
        if (!itemId.test(id) || !itemId.test(noteId) || !Number.isInteger(page) || page < 1 || page > 100000 ||
            !Number.isInteger(maxSide) || maxSide < 128 || maxSide > 1600) return null;
        const epoch = previewEpoch;
        if (decoding >= 2) await new Promise(resolve => pendingPreviews.push(resolve));
        else decoding++;
        try {
            if (epoch !== previewEpoch) return null;
            const item = await localAttachment(id,noteId,true);
            if (!item || epoch !== previewEpoch) return null;
            let result = item.info;
            if (item.bytes && result.kind === 'text') {
                try {
                    const text = new TextDecoder('utf-8',{fatal:true}).decode(item.bytes);
                    if (/[\u0000-\u0008\u000b\u000e-\u001f]/.test(text)) throw new Error('Binary file');
                    result = {...result,text,page:1,pageCount:1};
                } catch {result = disposition(result,'unsupported');}
            } else if (item.bytes) {
                try {
                    const png = await core.runAttachmentPreview(result.kind,page,maxSide,item.bytes);
                    if (png.length < 30 || png.readUInt32BE(4) !== 0x89504e47) throw new Error('Invalid preview');
                    result = {...result,page,pageCount:png.readUInt32BE(0),dataUrl:'data:image/png;base64,' + png.subarray(4).toString('base64')};
                } catch {result = disposition(result,'unsupported');}
            }
            return await permittedResource(id,noteId) && epoch === previewEpoch ? result : null;
        } finally {
            const next = pendingPreviews.shift();
            if (next) next(); else decoding--;
        }
    }

    function downloadError(detail) {
        if (/401|unauthori[sz]ed|invalid.*(credential|token)|authentication/i.test(detail))
            return new Error('Sign in again in Sync settings, then retry the download.');
        if (/403|forbidden|access denied/i.test(detail))
            return new Error('Your sync account does not have access to this attachment.');
        if (/404|not found|ENOENT/i.test(detail))
            return new Error('The attachment is missing from the sync target. Sync the original device and try again.');
        return new Error('Could not download this attachment. Check your connection and Sync settings, then try again.');
    }

    async function checkedDownloadSource(id, noteId, epoch) {
        const resource = await permittedResource(id,noteId);
        if (!resource || epoch !== previewEpoch) throw unavailableAttachment();
        const plain = resourceFile(resource);
        if (await cacheFileStatus(plain) === 'unsafe') throw unavailableAttachment();
        // Older Joplin profiles can have an extensionless encrypted blob that
        // its decrypter moves before opening the current .crypted filename.
        if (resource.encryption_blob_encrypted &&
            (await cacheFileStatus(resourceFile(resource,true)) === 'unsafe' ||
             await cacheFileStatus({...plain,basename:id}) === 'unsafe')) throw unavailableAttachment();
        if (epoch !== previewEpoch) throw unavailableAttachment();
        return resource;
    }

    async function waitForDownload(resource, fetcher, checkSource) {
        let notify;
        const finished = new Promise(resolve => {notify = resolve;});
        const onComplete = event => { if (event.id === resource.id) notify(true); };
        const onPrivacyChange = () => notify(false);
        let timeout;
        fetcher.on('downloadComplete',onComplete);
        window.addEventListener('lots-privacy-change',onPrivacyChange);
        try {
            const current = await checkSource();
            let status = await core.Resource.localState(current);
            const file = resourceFile(current,!!current.encryption_blob_encrypted);
            let previous;
            if (status.fetch_status !== core.Resource.FETCH_STATUS_STARTED) {
                previous = await cacheFileDetails(file);
                if (previous.status === 'unsafe') throw unavailableAttachment();
                // markForDownload considers only rows with the idle status. This
                // also lets an explicit retry recover a failed or lost cache file.
                await core.Resource.setLocalState(current,{fetch_status:core.Resource.FETCH_STATUS_IDLE,fetch_error:''});
                await checkSource();
                await fetcher.markForDownload(current.id);
            }
            status = await core.Resource.localState(current);
            if (status.fetch_status !== core.Resource.FETCH_STATUS_DONE && status.fetch_status !== core.Resource.FETCH_STATUS_ERROR) {
                timeout = setTimeout(() => notify('timeout'), 5*60*1000);
                const result = await finished;
                if (result === 'timeout') throw new Error('The download is taking longer than expected. Check the connection and try again.');
                if (!result) throw unavailableAttachment();
                status = await core.Resource.localState(current);
            }
            const latest = await checkSource();
            if (status.fetch_status !== core.Resource.FETCH_STATUS_DONE) throw downloadError(status.fetch_error || '');
            const cached = await cacheFileDetails(resourceFile(latest,!!latest.encryption_blob_encrypted));
            // Some Joplin targets return null when the remote blob is absent;
            // ResourceFetcher checks only that its destination now exists. A
            // leftover partial must not pass as a completed fresh download.
            const old = previous?.stat, fresh = cached.stat;
            const unchanged = old && fresh && old.ino === fresh.ino && old.ctimeNs === fresh.ctimeNs &&
                old.mtimeNs === fresh.mtimeNs && latest.encryption_blob_encrypted === current.encryption_blob_encrypted;
            if (!fresh || unchanged || (!latest.encryption_blob_encrypted && latest.size > 0 && Number(fresh.size) !== latest.size)) {
                await core.Resource.setLocalState(latest,{fetch_status:core.Resource.FETCH_STATUS_ERROR,fetch_error:'Incomplete attachment'});
                throw new Error('The attachment download was incomplete. Sync the original device and try again.');
            }
        } finally {
            clearTimeout(timeout);
            window.removeEventListener('lots-privacy-change',onPrivacyChange);
            fetcher.off('downloadComplete',onComplete);
        }
    }

    let cacheView;
    function viewAttachments(note) {
        if (cacheView?.id === note?.id && cacheView?.body === note?.body && cacheView?.markup_language === note?.markup_language) return;
        cacheView = note && {id:note.id,body:note.body,markup_language:note.markup_language};
        return attachmentCache.setVisible(note ? referencesIn(note) : []).catch(() => {});
    }
    async function fetchAttachment(id, noteId, epoch) {
        const target = Number(core.Setting.value('sync.target'));
        const check = () => checkedDownloadSource(id,noteId,epoch);
        let resource = await check();
        const file = resourceFile(resource,!!resource.encryption_blob_encrypted);
        const status = await core.Resource.localState(resource);
        const incoming = status.fetch_status !== core.Resource.FETCH_STATUS_DONE || await cacheFileStatus(file) !== 'present';
        if (incoming) {
            await core.reliability?.space(core.Setting.value('resourceDir'),resource.size);
            if (!Number(core.Setting.value('sync.target'))) throw new Error('Choose your account in Sync settings to download this attachment.');
            const fetcher = core.ResourceFetcher.instance();
            try {
                if (!await fetcher.fileApi()) throw new Error('No sync target');
            } catch (error) {throw downloadError(error.message);}
            await waitForDownload(resource,fetcher,check);
        }
        resource = await check();
        const encrypted = !!resource.encryption_blob_encrypted;
        if (encrypted) {
            if (incoming) await attachmentCache.record(resource, target).catch(() => {});
            try { await core.DecryptionWorker.instance().start({masterKeyNotLoadedHandler:'dispatch',errorHandler:'log'}); }
            catch { /* The native worker reports encryption errors in Sync settings. */ }
            if ((await check()).encryption_blob_encrypted)
                throw new Error('Unlock end-to-end encryption in Sync settings and try again.');
        }
        if (incoming || encrypted) {
            // Cache accounting must never turn a successful transfer into a failed open.
            await attachmentCache.record(await check(), encrypted ? 0 : target).catch(() => {});
        }
    }

    async function downloadAttachment(id, noteId) {
        await ready;
        await attachmentCache.whenIdle(id);
        const epoch = previewEpoch;
        const before = await attachmentInfo(id,noteId);
        if (!before || epoch !== previewEpoch) throw unavailableAttachment();
        if (before.local) {
            await attachmentCache.touch([id]).catch(() => {});
            return before;
        }
        let transfer = downloads.get(id);
        if (!transfer) {
            transfer = fetchAttachment(id,noteId,epoch);
            downloads.set(id,transfer);
        }
        try { await transfer; }
        finally { if (downloads.get(id) === transfer) downloads.delete(id); }
        const after = await attachmentInfo(id,noteId);
        if (!after?.local || epoch !== previewEpoch) throw unavailableAttachment();
        return after;
    }

    // Export the original bytes only to a user-selected destination. Recheck
    // note access after the dialog and again before publishing the complete copy.
    async function saveAttachment(id,noteId,frame='') {
        await ready;
        const epoch = previewEpoch;
        const resource = await checkedDownloadSource(id,noteId,epoch);
        const name = core.path.basename(resource.title || 'Attachment')
            .replace(/[\\/:\x00-\x1f\x7f]/g,'_').replace(/^\.+/,'').trim() || 'Attachment';
        if (frame && !window.LotsAttachments.framing(frame)) throw unavailableAttachment();
        const destination = await core.bridge.showSaveDialog({defaultPath:frame ? 'Edited photo.png' : name});
        if (!destination) return false;
        const current = await checkedDownloadSource(id,noteId,epoch);
        const file = resourceFile(current);
        if (!file || current.encryption_blob_encrypted) throw unavailableAttachment();
        const root = await core.fs.realpath(file.directory);
        const folder = await core.fs.realpath(core.path.dirname(destination));
        if (folder === root || folder.startsWith(root+core.path.sep)) throw Error('Choose a folder outside attachment storage.');
        const temporary = core.path.join(folder,'.lots-attachment-'+core.crypto.randomUUID()+'.tmp');
        const input = await core.fs.open(core.path.join(root,file.basename),
            core.fs.constants.O_RDONLY | core.fs.constants.O_NOFOLLOW | core.fs.constants.O_NONBLOCK);
        try {
            const stat = await input.stat();
            if (!stat.isFile() || stat.nlink !== 1) throw unavailableAttachment();
            const output = await core.fs.open(temporary,'wx',0o600);
            try {
                try {
                    if (frame) {
                        if (stat.size > 24*1024*1024) throw Error('Edited copies are limited to source photos up to 24 MB.');
                        const bytes = await input.readFile();
                        const png = await core.runAttachmentPreview('image',1,1600,bytes,frame);
                        if (png.length < 30 || png.readUInt32BE(4) !== 0x89504e47) throw unavailableAttachment();
                        await output.writeFile(png.subarray(4));
                    } else {
                        const buffer = Buffer.alloc(256*1024);
                        for (let offset=0;offset<stat.size;) {
                            if (epoch !== previewEpoch) throw unavailableAttachment();
                            const {bytesRead} = await input.read(buffer,0,Math.min(buffer.length,stat.size-offset),offset);
                            if (!bytesRead) throw unavailableAttachment();
                            await output.writeFile(buffer.subarray(0,bytesRead));
                            offset += bytesRead;
                        }
                    }
                    await output.sync();
                } finally {await output.close();}
                const after = await input.stat();
                if (stat.size !== after.size || stat.mtimeMs !== after.mtimeMs) throw unavailableAttachment();
                await checkedDownloadSource(id,noteId,epoch);
                await core.fs.rename(temporary,destination);
                return true;
            } finally {
                await core.fs.unlink(temporary).catch(e => {if (e.code !== 'ENOENT') throw e;});
            }
        } finally {await input.close();}
    }

    async function openResource(id, noteId) {
        const epoch = previewEpoch;
        await downloadAttachment(id,noteId);
        const resource = await checkedDownloadSource(id,noteId,epoch);
        if (resource.encryption_blob_encrypted || await cacheFileStatus(resourceFile(resource)) !== 'present' ||
            epoch !== previewEpoch) throw unavailableAttachment();
        attachmentCache.openedExternally(id);
        return core.commands.execute('openItem', ':/' + id);
    }

    async function openExternal(value) {
        await ready;
        const url = new URL(value);
        if (!['http:', 'https:', 'mailto:'].includes(url.protocol)) throw new Error('Unsupported link.');
        await core.bridge.openExternal(url.href);
    }

    async function resourceURL(id, noteId, maxSide=1000) {
        const info = await attachmentInfo(id,noteId);
        if (info?.kind !== 'image' || !info.canPreview) return null;
        return (await previewAttachment(id,noteId,1,maxSide))?.dataUrl || null;
    }

    const documentTags = new Set([
        'p', 'div', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'em', 'i', 'b', 'strong',
        'u', 'ins', 's', 'strike', 'del', 'mark', 'sub', 'sup', 'code', 'pre', 'blockquote',
        'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'img', 'input', 'details', 'summary',
    ]);
    const noContent = new Set([
        'script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'head', 'template',
        'audio', 'video', 'noscript', 'textarea', 'select', 'button', 'canvas',
    ]);
    const voidTag = new Set(['img', 'input', 'br', 'hr']);
    const blocks = new Set(['p','div','br','hr','li','td','th','tr','blockquote','pre','h1','h2','h3','h4','h5','h6']);
    const encoded = value => String(value).replace(/[&<>"']/g, char =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
    const resourceId = /^:\/([a-f0-9]{32})$/i;

    // Pass remote image targets only as inert data. Rich editing must never
    // trigger network requests while preserving the URL for the next save.
    function remoteMedia(value) {
        if (!/^https?:\/\//i.test(value || '') || /[\u0000-\u0020\u007f]/.test(value)) return '';
        try { return new URL(value).href; } catch { return ''; }
    }

    // htmlparser2 tokenizes the document without a DOM, CSS parser, network loader, or scripts.
    // Rebuild a small semantic subset before any content can reach the privileged editor window.
    function readDocument(html, textOnly) {
        const output = [];
        const stack = [];
        const parser = new core.HtmlParser({
            onopentag(name, attrs) {
                const parent = stack.at(-1);
                const frame = {
                    name, hidden: Boolean(parent?.hidden || noContent.has(name)),
                    opened: false,
                };
                stack.push(frame);
                // Keep sound and video as ordinary links, including multiple
                // <source> choices. Do not render players or load remote media.
                if (!textOnly && !parent?.hidden && (name === 'audio' || name === 'video')) {
                    frame.medium = name;
                    frame.title = attrs.title;
                    frame.targets = new Set();
                }
                const medium = frame.medium ? frame : name === 'source' && parent?.medium ? parent : null;
                if (medium) {
                    const target = resourceId.test(attrs.src || '') ? attrs.src : remoteMedia(attrs.src);
                    if (target && !medium.targets.has(target)) {
                        if (medium.targets.size) output.push(' ');
                        medium.targets.add(target);
                        output.push('<a href="' + encoded(target) + '">' +
                            encoded(attrs.title || medium.title || (medium.medium === 'audio' ? 'Audio' : 'Video')) + '</a>');
                    }
                }
                if (frame.hidden) {
                    if (!textOnly && !parent?.hidden && ['iframe','object','embed','svg','canvas','math'].includes(name))
                        output.push('<span data-lon-unsupported="1">[Embedded content]</span>');
                    return;
                }
                const tex = attrs['data-lon-formula'];
                if ((name === 'span' || name === 'div') && typeof tex === 'string') {
                    frame.hidden = true;
                    if (textOnly || tex.length > window.LotsFormula.limit) output.push(' Formula ');
                    else output.push('<span data-lon-formula="' + encoded(tex) + '" data-lon-display="' +
                        (attrs['data-lon-display'] === 'block' ? 'block' : 'inline') + '"></span>');
                    return;
                }
                if (attrs['data-joplin-language'] === 'katex' && /(?:^|\s)joplin-source(?:\s|$)/.test(attrs.class || '')) {
                    frame.hidden = true;
                    if (textOnly) output.push(' Formula ');
                    return;
                }
                if (textOnly) {
                    if (blocks.has(name)) output.push(' ');
                    if (name === 'img' && attrs.alt) output.push(attrs.alt);
                    return;
                }
                if (!documentTags.has(name)) return;
                if (name === 'img') {
                    const id = resourceId.exec(attrs.src || '');
                    const remote = remoteMedia(attrs.src);
                    const alt = encoded(attrs.alt || '');
                    if (id) output.push('<img src=":/' + id[1] + '" alt="' + alt + '">');
                    else if (remote) output.push('<span data-lon-image="' + encoded(remote) +
                        '" data-lon-alt="' + alt + '">' + (alt || 'Image') + '</span>');
                    else output.push('<span data-lon-unsupported="1">' + (alt || 'Image') + '</span>');
                    return;
                }
                if (name === 'input') {
                    if (attrs.type?.toLowerCase() === 'checkbox') output.push('<input type="checkbox"' +
                        (Object.hasOwn(attrs, 'checked') ? ' checked' : '') + '>');
                    return;
                }
                let attributes = '';
                if (name === 'a') {
                    const href = attrs.href || '';
                    if (/^:\/[a-f0-9]{32}(?:#[\w.-]{1,130})?$/i.test(href) ||
                        /^lotsofnotes:\/\/(?:note|notebook)\/[0-9a-f]{32}$/i.test(href) ||
                        /^(https?:\/\/|mailto:|#[\w.-]+$)/i.test(href)) {
                        attributes = ' href="' + encoded(href) + '"';
                    } else if (href) attributes = ' data-lon-unsupported="1"';
                } else if (name === 'ul' && (attrs['data-is-checklist'] === '1' ||
                        /(?:^|\s)joplin-checklist(?:\s|$)/.test(attrs.class || ''))) {
                    attributes = ' class="joplin-checklist"';
                } else if (name === 'li' && /(?:^|\s)checked(?:\s|$)/.test(attrs.class || '')) {
                    attributes = ' class="checked"';
                } else if (name === 'ol' && /^\d{1,8}$/.test(attrs.start)) {
                    attributes = ' start="' + attrs.start + '"';
                } else if (name === 'th' || name === 'td') {
                    for (const attr of ['rowspan','colspan']) {
                        if (/^[1-9]\d{0,2}$/.test(attrs[attr])) attributes += ' ' + attr + '="' + attrs[attr] + '"';
                    }
                }
                if (name === 'li' || name === 'ul') {
                    if (/^(true|false)$/.test(attrs['data-checked'] || ''))
                        attributes += ' data-checked="' + attrs['data-checked'] + '"';
                    if (/^(checked|unchecked)$/.test(attrs['data-list'] || ''))
                        attributes += ' data-list="' + attrs['data-list'] + '"';
                }
                if (/^[\w.-]{1,130}$/.test(attrs.id || '')) attributes += ' id="' + attrs.id + '"';
                if (name === 'details' && Object.hasOwn(attrs,'open')) attributes += ' open';
                if (name === 'code' || name === 'pre') {
                    const hint = (attrs.class || '').split(/\s+/).find(c => /^language-[\w+#-]{1,30}$/i.test(c));
                    if (hint) attributes += ' class="' + hint + '"';
                }
                output.push('<' + name + attributes + '>');
                frame.opened = !voidTag.has(name);
            },
            ontext(text) {
                if (!stack.at(-1)?.hidden) output.push(textOnly ? text : encoded(text));
            },
            onclosetag() {
                const frame = stack.pop();
                if (frame?.medium && !frame.targets.size)
                    output.push('<span data-lon-unsupported="1">[Unavailable media]</span>');
                if (frame?.opened) output.push('</' + frame.name + '>');
                if (textOnly && frame && !frame.hidden && blocks.has(frame.name)) output.push(' ');
            },
        }, { decodeEntities: true });
        parser.end(String(html || ''));
        return textOnly ? output.join('').replace(/\s+/g, ' ').trim() : output.join('');
    }

    let markdown;
    function markdownEngine() {
        if (!markdown) {
            markdown = new core.MarkdownIt({ html: true, breaks: true, linkify: true })
                .use(core.MarkdownMark)
                .use(core.MarkdownMath, {context:{userData:{},pluginWasUsed:{}}});
            // Tasks belong to individual Markdown list items. A single checkbox can
            // sit alongside regular bullets, including inside a nested list.
            markdown.core.ruler.push('lots_task_items', state => {
                for (let i = 0; i + 2 < state.tokens.length; i++) {
                    if (state.tokens[i].type !== 'list_item_open' || state.tokens[i + 1].type !== 'paragraph_open') continue;
                    const line = state.tokens[i + 2];
                    const first = line.children?.[0];
                    if (line.type !== 'inline' || first?.type !== 'text' || !line.content.startsWith('[')) continue;
                    const mark = /^\[([ xX])\](?:[ \t]+|$)/.exec(first.content);
                    if (!mark) continue;
                    first.content = first.content.slice(mark[0].length);
                    const box = new state.Token('html_inline', '', 0);
                    box.content = '<input type="checkbox"' + (mark[1] === ' ' ? '' : ' checked') + '> ';
                    line.children.unshift(box);
                }
            });
            for (const [type, layout] of [['math_inline', 'inline'], ['math_block', 'block']]) {
                markdown.renderer.rules[type] = (tokens, index) => '<span data-lon-display="' + layout +
                    '" data-lon-formula="' + encoded(tokens[index].content) + '"></span>';
            }
        }
        return markdown;
    }

    function renderMarkdown(body) {
        return readDocument(markdownEngine().render(String(body || '')), false);
    }

    const textFromHtml = body => readDocument(body, true);

    const organization = window.LotsOrganization.backend({ready, getCore: () => core, canEdit, editableFolder, readOnly, canAccessFolder});
    window.notesAPI = Object.freeze({
        organization, permittedResource, pendingNoteIds, draftDigest, conflictBase, compareRemote, moveNotebook, changeToken, shareReview, pickDroppedAttachment,
        referenceIds: note => [...referencesIn(note)],
        notebookTrashIssues,
        trashNotebook: (id, beforeMove) => setNotebookTrash(id, false, beforeMove),
        restoreNotebook: id => setNotebookTrash(id, true),
        ready, snapshot, createNotebook, renameNotebook, repairNotebooks, createNote, chooseMarkdownFiles, saveNote, trashNote, restoreNote, emptyTrash,
        shareNotebook, invitations, settings, sync, pickAttachment, pickRichAttachment, resourceURL, openResource, openExternal,
        mediaRange, mediaPosition, voice:(action,id)=>window.LotsMedia.voice(action,id,pickDroppedAttachment),
        attachmentInfo, previewAttachment, downloadAttachment, saveAttachment, viewAttachments,
        configureCache:(ids,days)=>attachmentCache.configure(ids,days),
        sweepAttachmentCache: () => attachmentCache.sweep(),
        renderMarkdown, textFromHtml, noteTags, changeTag, manageTag, linkChoices, linkTarget,
        checkpointNoteVersion, restoreNoteVersion,
        formulaMarkup: (tex, block) => window.LotsFormula.markup(core.Katex, tex, block),
    });
    connect();
})();
