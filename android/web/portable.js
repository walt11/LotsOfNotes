'use strict';
function links(r) {
    return [
        ...new Set(
            Array.from(r.body.matchAll(/(?:\:\/|data-resource-id=["'])([a-f0-9]{32})/gi), (m) => m[1]),
        ),
    ];
}
async function ensureLocal(r) {
    if (!(await native('exists', { id: r.id }))) {
        if (!prefs.connected) throw Error('Download attachments before exporting.');
        checked(await server('binary', { id: r.id, size: +r.f.size }));
    }
}
function verifySelection(rows) {
    for (const r of rows) {
        if (lib.get(r.id) !== r) throw Error('Selection changed. Reopen Export.');
        if (r.type !== 1 || lib.trash(r) || lib.protected(r) || shared(r) || !lib.visible(r) || r.conflict)
            throw Error('Only private, unprotected notes can be exported.');
    }
}
async function pack(rows, password = "") {
    verifySelection(rows);
    const sources = new Set();
    const verifySources = () => {
        verifySelection(rows);
        for (const item of sources) {
            if (lib.get(item.id) !== item || lib.protected(item) || shared(item) || !lib.visible(item))
                throw Error('A notebook or file changed. Reopen Export.');
        }
    };
    const pkg = { format: 'LotsOfNotes/1', books: [], notes: [], files: [], external: [] },
        external = new Set();
    const folders = new Set(),
        files = new Set();
    for (const r of rows) {
        if (lib.trash(r) || lib.protected(r) || shared(r) || !lib.visible(r) || r.conflict)
            throw Error('Only private, unprotected notes can be exported.');
        const parents = [
            r.f.parent_id,
            ...books()
                .filter((b) => members(r, b.id) && b.id !== r.f.parent_id)
                .map((b) => b.id),
        ];
        for (const parent of parents) {
            const book = lib.get(parent);
            if (!book || lib.protected(book) || shared(book) || !lib.visible(book))
                throw Error('Notebook unavailable.');
            for (const b of lib.ancestors(book).reverse()) {
                if (folders.has(b.id)) continue;
                sources.add(b);
                folders.add(b.id);
                pkg.books.push({ id: b.id, title: b.title, parent: b.f.parent_id || '' });
            }
        }
        // Collect only the resource destinations that restore can remap.
        // A literal ID in a code sample must not export an unrelated file.
        for (const id of LotsPortableFormat.references(r.body, +r.f.markup_language || 1)) {
            const f = lib.get(id);
            if (!f) throw Error('Missing attachment or note. Sync and try again.');
            if (f.type !== 4 || files.has(id)) continue;
            if (shared(f) || +f.f.is_locked) throw Error('A file is protected or shared.');
            sources.add(f);
            await ensureLocal(f);
            files.add(id);
            pkg.files.push({
                id,
                title: f.title.replace(/[\\/:\x00-\x1f\x7f]/g, '-').replace(/^\.+/, '') || 'File',
                hash: '0'.repeat(64),
                mime: f.f.mime,
            });
        }
        const n = {
            id: r.id,
            title: r.title,
            books: parents,
            tags: lib.tags(r.id).map(nameOf),
            language: +r.f.markup_language || 1,
            createdAt: +r.f.user_created_time || +r.f.created_time,
            editedAt: +r.f.user_updated_time || +r.f.updated_time,
            source: r.body,
        };
        if (+r.f.is_todo) n.task = { due: +r.f.todo_due || 0, completed: +r.f.todo_completed || 0 };
        pkg.notes.push(n);
    }
    LotsPortableFormat.organize(pkg, key => lib.org[key]);
    const paths = LotsPortableFormat.paths(pkg);
    for (const n of pkg.notes) {
        const rendered = LotsPortableFormat.render(
            n.language === 1 ? n.source : LotsMarkdown.fromHTML(n.source),
            n.path,
            paths,
        );
        rendered.external.forEach((id) => external.add(id));
        n.markdown = rendered.body;
        n.hash = await hash(n.markdown);
        n.sourceHash = await hash(n.source);
    }
    pkg.external = [...external];
    LotsPortableFormat.validate(pkg);
    // Exercise the real import mapping with fresh IDs, detached from the active
    // profile. Native code separately reopens and authenticates the finished ZIP.
    verifySources();
    const check = new Library();
    check.db = { commit: () => true };
    await restoreRows({ ...pkg, files: pkg.files.map(f => ({ ...f, key: uid(), size: +lib.get(f.id).f.size })) }, check);
    if (check.all(1).length !== pkg.notes.length || check.all(4).length !== pkg.files.length ||
        check.all(1).some(n => !check.get(n.f.parent_id))) throw Error('Backup restore validation failed.');
    verifySources();
    return native('pack', { pkg, password });
}
function exportCount(n, label) {
    return n + ' ' + label + (n === 1 ? '' : 's');
}
function exportSelection(rows, allowNested = false) {
    const folder = lib.get(current.scope);
    const nested = field('Include nested notebooks', '', 'checkbox');
    const portable = field('Markdown with files and folders', '', 'checkbox');
    portable.checked = true;
    const description = text('');
    function selection() {
        const selected =
            allowNested && nested.checked
                ? notes().filter((r) => lib.ancestors(r).includes(folder) || rows.includes(r))
                : rows;
        if (selected.some((r) => lib.get(r.id) !== r)) throw Error('Selection changed. Reopen Export.');
        return selected;
    }
    function update() {
        description.textContent =
            exportCount(selection().length, 'note') +
            ' · ' +
            (portable.checked
                ? 'Includes original files, tags and source.'
                : 'One Markdown file per note. Attachments remain links.');
    }
    portable.onchange = nested.onchange = safe(update);
    update();
    modal(
        'Export notes',
        description,
        card(
            el('label', 'setting', 'Markdown with files and folders', portable),
            allowNested && el('label', 'setting', 'Include nested notebooks', nested),
            button('Continue', () => portableExport(selection(), !portable.checked)),
        ),
    );
}
async function markdownArchive(rows) {
    const notes = rows.map((row, index) => {
        if (
            lib.get(row.id) !== row ||
            row.type !== 1 ||
            !lib.visible(row) ||
            shared(row) ||
            lib.protected(row) ||
            lib.trash(row) ||
            row.conflict
        )
            throw Error('Select private unprotected notes for export.');
        const title = Array.from(nameOf(row).replace(/[\\/:\x00-\x1f\x7f]/g, '-'))
            .slice(0, 50)
            .join('');
        return {
            path: index + 1 + ' - ' + title + '.md',
            markdown: +row.f.markup_language === 2 ? LotsMarkdown.fromHTML(row.body) : row.body,
        };
    });
    return native('pack', { markdownOnly: true, pkg: { notes, files: [] } });
}
function backupPassword(creating, run) {
    const pass = field('Backup password', '', 'password'), again = field('Repeat password', '', 'password');
    pass.autocomplete = again.autocomplete = 'off';
    modal(creating ? 'Encrypt backup' : 'Unlock backup',
        text(creating ? 'Choose at least 12 characters. Keep this password safe. Entry names are visible. Each file can be up to 16 MiB.' : 'Your password stays on this device.'),
        pass, creating && again, card(button(creating ? 'Continue' : 'Unlock', () => {
            if (!pass.value || (creating && (pass.value.length < 12 || pass.value !== again.value)))
                return toast('Check the password and try again.');
            const value = pass.value;
            pass.value = again.value = '';
            close();
            return run(value);
        }), button('Cancel', close)));
}

function portableExport(rows, markdownOnly = false, password) {
    if (!markdownOnly && password === undefined)
        return menu('Backup protection', [
            ['Encrypt with password', () => backupPassword(true, value => portableExport(rows, false, value))],
            ['Save without encryption', () => portableExport(rows, false, '')],
        ]);
    if (!rows.length) throw Error('Select notes first.');
    confirmAction(
        'Export notes?',
        exportCount(rows.length, 'note') +
            (markdownOnly
                ? ' will be saved as Markdown in an unencrypted ZIP.'
                : password ? ' with files will be encrypted. ZIP entry names remain visible.' : ' with files will be saved in an unencrypted ZIP. Keep this archive private.'),
        'Save ZIP',
        async () => {
            const handle = markdownOnly ? await markdownArchive(rows) : await pack(rows, password);
            try {
                verifySelection(rows);
                if (!locked)
                    await native('save', { title: 'LotsOfNotes.zip', mime: 'application/zip', handle });
            } finally {
                await native('discard', { handle });
            }
        },
    );
}
async function restorePackage(id, manifestHash, selection, password) {
    lib.snapshot?.("import");
    const request={id,password,restore:true,manifestHash};
    if(selection){
        const first=await native('unpack',{id,password});
        const manifest=manifestHash ? first.pkg : first;
        LotsPortableFormat.validate(manifest);
        const part=LotsPortableFormat.subset(manifest,selection);
        if(manifest.files.some(file=>file.id===selection)){
            request.noteIDs=[];
            request.fileIDs=[selection];
        }else{
            request.noteIDs=part.notes.map(n=>n.id);
            // Verify the selected sources before deciding which blobs to stage.
            const read=await native('unpack',{...request,fileIDs:[]});
            const pages=LotsPortableFormat.subset(read,selection).notes;
            request.fileIDs=[...new Set(pages.flatMap(n=>LotsPortableFormat.references(n.source,n.language)))];
        }
    }
    let pkg=await native('unpack',request);
    LotsPortableFormat.validate(pkg);
    if(selection)pkg=LotsPortableFormat.subset(pkg,selection,request.fileIDs);
    if(pkg.files.some(f=>!identifier.test(f.key)) || pkg.notes.some(n=>typeof n.source!=='string'))
        throw Error('Incomplete selection. Choose the backup again.');
    if (locked) throw Error('Unlock before restoring a backup.');
    return restoreRows(pkg, lib);
}
// Joplin stores tags in lowercase.
function tagName(title) {
    return title.trim().normalize('NFC').toLowerCase();
}
async function restoreRows(pkg, target) {
    const root = make(2, 'Imported notes', { parent_id: '' }),
        rows = [root],
        map = {},
        tags = new Map(),
        memberships = [];
    for (const r of [...pkg.books, ...pkg.notes]) map[r.id] = uid();
    for (const b of pkg.books)
        rows.push(make(2, b.title, { parent_id: map[b.parent] || root.id }, '', map[b.id]));
    for (const f of pkg.files) {
        map[f.id] = f.key;
        rows.push(
            make(
                4,
                f.title,
                {
                    mime: typeof f.mime === 'string' ? f.mime : 'application/octet-stream',
                    size: String(f.size),
                    file_extension: f.title.split('.').pop(),
                },
                '',
                f.key,
            ),
        );
    }
    for (const n of pkg.notes) {
        const fields = { parent_id: map[n.books[0]], markup_language: String(n.language) };
        if (n.createdAt) fields.user_created_time = String(n.createdAt);
        if (n.editedAt) fields.user_updated_time = String(n.editedAt);
        if (n.task)
            Object.assign(fields, {
                is_todo: '1',
                todo_due: String(n.task.due),
                todo_completed: String(n.task.completed),
            });
        rows.push(make(1, n.title, fields, LotsPortableFormat.restore(n.source, n.language, map), map[n.id]));
        for (const t of new Set(n.tags.map(tagName))) {
            if (!tags.has(t)) tags.set(t, target.all(5).find((tag) => tagName(tag.title) === t) || make(5, t));
            rows.push(make(6, '', { note_id: map[n.id], tag_id: tags.get(t).id }));
        }
        for (const b of n.books.slice(1)) memberships.push('member.' + map[n.id] + '.' + map[b]);
    }
    const stamp = Date.now(),
        entries = { catalog: { v: 1, t: stamp }, client: { v: uid(), t: stamp } };
    const put = (key, v) => { entries[key] = { v, t: stamp }; };
    for (const r of [...pkg.books, ...pkg.notes]) if (r.shortcut) put('star.' + map[r.id], '1');
    for (const n of pkg.notes) if (n.pinned) put('pin.' + map[n.id], '1');
    for (const b of pkg.books) {
        if (b.cover) put('cover.' + map[b.id], b.cover);
        if (b.sort) put('sort.book:' + map[b.id], b.sort);
        if (b.order?.length) put('order.' + map[b.id], b.order.map(id => map[id]).join(','));
    }
    for (const key of memberships) entries[key] = { v: '', t: stamp };
    if (target.prefs.space !== 'personal') entries['place.' + root.id] = { v: target.prefs.space, t: stamp };
    if (Object.keys(entries).length > 2)
        rows.push(
            make(2, 'LotsOfNotes Organization · Import', {
                user_data: JSON.stringify({ [namespace]: entries }),
            }),
        );
    for (const tag of tags.values()) if (!target.get(tag.id)) rows.push(tag);
    try {
        await target.saveBatch(rows);
    } catch (e) {
        release(pkg.files.map((f) => ({ id: f.key })));
        throw e;
    }
    return root;
}
async function importZip() {
    return importPortable(false);
}
async function importPortable(folder) {
    const id = folder ? await native('folder') : (await native('pick', { mime: 'application/zip' }))?.[0]?.id;
    if (!id) return;
    if (folder) return openBackup(folder, id);
    dropPicked();
    // Kept across launches, so an interrupted import cannot strand the copy.
    localStorage.setItem('lots.pickedBackup', id);
    try {
        await openBackup(folder, id);
    } catch (e) {
        dropPicked(id);
        throw e;
    }
}
function dropPicked(id = localStorage.getItem('lots.pickedBackup')) {
    if (!id || localStorage.getItem('lots.pickedBackup') !== id) return;
    localStorage.removeItem('lots.pickedBackup');
    release([{ id }]);
}
async function openBackup(folder, id, password) {
    let result;
    try {
        result = await native('unpack', { id, password });
    } catch (e) {
        if (e.message === 'Backup password required.' || e.message === 'Wrong backup password or damaged backup.') {
            if (password) toast(e.message);
            return backupPassword(false, value => openBackup(folder, id, value));
        }
        throw e;
    }
    const pkg = folder ? result.pkg : result;
    LotsPortableFormat.validate(pkg);
    const manifestHash = folder ? result.manifestHash : undefined;
    const warnings = [
        pkg.missingFiles && pkg.missingFiles + ' unavailable files or link targets.',
        pkg.attachmentsIncluded === false && 'Attachments were excluded.',
        pkg.external.length && pkg.external.length + ' external link destinations will be disconnected.',
    ].filter(Boolean).join(' ');
    const pick=document.createElement('select');
    pick.setAttribute('aria-label','Restore selection');
    pick.add(new Option('Entire backup',''));
    for(const [kind,rows] of [['Notebook',pkg.books],['Note',pkg.notes],['File',pkg.files]])
        for(const row of rows) pick.add(new Option(kind+' · '+(row.title||'Untitled')+' · '+row.id.slice(0,6),row.id));
    let checking = false;
    modal(
        folder ? 'Import portable folder?' : 'Import portable ZIP?',
        text(
        exportCount(pkg.notes.length, 'note') +
            ' and ' +
            exportCount(pkg.files.length, 'attachment') +
            ' will be restored as new private copies. ' + warnings),
        text('Choose what to restore. Notebooks include descendants. Files open in a new note. Links outside the selection are disconnected.'),
        pick,
        card(
            button('Verify backup', async (event) => {
                if (checking) return;
                checking = true;
                const control = event.target;
                control.disabled = true;
                control.textContent = 'Checking files…';
                try {
                    await native('unpack', { id, password, verify: true, manifestHash });
                    control.textContent = 'Verified · Nothing imported';
                } finally {
                    checking = false;
                    control.disabled = false;
                    if (control.textContent === 'Checking files…') control.textContent = 'Verify backup';
                }
            }),
            button('Import into a new notebook', async () => {
                if (checking) return toast('Wait for verification to finish.');
                checking = true;
                close();
                try {
                    await go((await restorePackage(id, manifestHash, pick.value, password)).id);
                } finally {
                    dropPicked(id);
                }
            }),
            button('Cancel', close),
        ),
    );
    const header = sheet.firstElementChild;
    sheet.addEventListener('close', function closed() {
        // The password dialog's close event can arrive after this one opens.
        if (sheet.open && sheet.firstElementChild === header) return;
        sheet.removeEventListener('close', closed);
        if (!checking) dropPicked(id);
    });
}
