'use strict';
const validToken = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
const bit = (value) => value === true || value === 1 || value === '1';
async function sharing(op, key = '', data = {}) {
    const response = checked(await requestServer('sharing', { op, key, ...data }));
    const info = JSON.parse(response.body || '{}');
    return { ...info, accountId: response.user };
}
async function pages(op, key) {
    const rows = [],
        seen = new Set();
    let cursor = '';
    do {
        const page = await sharing(op, key, { cursor });
        if (!Array.isArray(page.items)) throw Error('Unexpected sharing response.');
        rows.push(
            ...page.items.map((row) => ({ ...row, owner: (row.user?.id || row.user_id) === page.accountId })),
        );
        if (!bit(page.has_more)) return rows;
        cursor = page.cursor;
        if (!cursor || seen.has(cursor)) throw Error('Invalid sharing cursor.');
        seen.add(cursor);
    } while (cursor);
}
const encryptedShare = (r) => !!(r.share?.master_key_id || (r.master_key && r.master_key !== 'null'));
server.grants = async () => {
    const grants = new Set();
    if (prefs.encrypted) return grants;
    try {
        for (const s of await pages('owned'))
            if (s.owner && +s.type === 3 && validToken(s.id) && !s.master_key_id) grants.add(s.id);
        for (const r of await pages('invites')) {
            if (!validToken(r.share?.id)) continue;
            if (
                !encryptedShare(r) &&
                +r.status === 1 &&
                bit(r.can_write) &&
                (r.can_read == null || bit(r.can_read))
            )
                grants.add(r.share.id);
        }
    } catch {
        // Unknown, not revoked. Shared notes stay editable and wait to upload.
        return null;
    }
    return grants;
};
async function invitations() {
    const items = (await pages('invites')).filter((r) => +r.status === 0 && r.share && validToken(r.id));
    modal(
        'Invitations',
        !items.length && text('No pending invitations.'),
        ...items.map((r) => {
            const title = r.share.folder?.title || r.share.folder_title || 'Shared notebook';
            const sender = r.share.user?.email || r.share.user?.full_name || 'Sender unavailable';
            async function respond(accept) {
                const latest = (await pages('invites')).find((i) => i.id === r.id);
                if (
                    !latest ||
                    +latest.status !== 0 ||
                    latest.share?.id !== r.share.id ||
                    latest.can_write !== r.can_write ||
                    encryptedShare(latest)
                )
                    throw Error('Access changed. Check the invitation again.');
                await sharing('respond', r.id, { accept });
                close();
                await sync();
            }
            return card(
                text(title + ' · ' + sender + ' · ' + (bit(r.can_write) ? 'Can edit' : 'Can view')),
                encryptedShare(r)
                    ? text('Open this encrypted invitation in Joplin.')
                    : button('Accept', () => respond(true)),
                !encryptedShare(r) && button('Decline', () => respond(false), 'danger'),
            );
        }),
    );
}
async function manageShare(r) {
    const id = r.f.share_id;
    if (
        prefs.encrypted ||
        !validToken(id) ||
        !(await pages('owned')).some((s) => s.id === id && s.owner && +s.type === 3 && !s.master_key_id)
    )
        throw Error('Only the owner can manage this unencrypted share.');
    const members = await pages('members', id),
        roles = bit((await sharing('account')).can_use_share_permissions);
    const email = field('Email', '', 'email'),
        permission = field('Allow edits', '', 'checkbox');
    async function change(m, op) {
        if (!(await pages('members', id)).some((row) => row.id === m.id && row.user?.id === m.user?.id))
            throw Error('Member list changed.');
        await sharing(op, m.id, { write: !bit(m.can_write) });
        await manageShare(r);
    }
    modal(
        'Manage sharing',
        text('Changes apply to the entire shared notebook and its descendants.'),
        !r.f.parent_id && card(button('Stop sharing notebook', () => stopSharing(r, id), 'danger')),
        card(
            email,
            roles && el('label', 'setting', 'Allow edits', permission),
            button('Review invitation', () => {
                const address = email.value.trim(),
                    write = permission.checked;
                if (!email.validity.valid || !address) throw Error('Enter an email address.');
                confirmAction(
                    'Send invitation?',
                    address +
                        ' will receive access to this entire shared notebook.' +
                        (roles ? (write ? ' Can edit.' : ' Can view.') : ' Server default access.'),
                    'Send invitation',
                    async () => {
                        await verifyTarget();
                        if (
                            locked ||
                            prefs.encrypted ||
                            [...lib.rows.values()].some(
                                (row) => row.f.share_id === id && (row.dirty || row.conflict),
                            )
                        )
                            throw Error('Finish syncing this notebook before sending an invitation.');
                        await sharing('invite', id, { email: address, ...(roles ? { write } : {}) });
                        await manageShare(r);
                    },
                );
            }),
        ),
        ...members
            .filter((m) => validToken(m.id))
            .map((m) =>
                card(
                    text(m.user?.email || 'Member'),
                    roles &&
                        button(bit(m.can_write) ? 'Make read-only' : 'Allow edits', () => change(m, 'role')),
                    button(
                        'Remove member',
                        () =>
                            confirmAction('Remove access?', m.user?.email, 'Remove', () =>
                                change(m, 'remove'),
                            ),
                        'danger',
                    ),
                ),
            ),
    );
}
async function publishing(r) {
    await verifyTarget();
    if (prefs.encrypted || shared(r) || lib.protected(r) || !lib.writable(r) || r.dirty)
        throw Error('Sync a private, unlocked note before publishing.');
    const list = (await pages('published', r.id)).filter(
        (s) => s.note_id === r.id && +s.type === 1 && validToken(s.id),
    );
    if (!list.length) {
        return confirmAction(
            'Publish to web?',
            'Anyone with the link can read this note and its attachments.',
            'Publish',
            async () => {
                const remote = checked(await server('read', { id: r.id }));
                if (!r.base || (await hash(remote.body)) !== r.base || lib.get(r.id) !== r)
                    throw Error('Sync changes before publishing.');
                await sharing('publish', r.id);
                await setOrg('published.' + r.id, '1');
                await publishing(r);
            },
        );
    }
    const url = prefs.base.replace(/\/+$/, '') + '/shares/' + list[0].id;
    modal(
        'Published note',
        text(url),
        card(
            button('Copy public link', () => native('copy', { text: url })),
            button(
                'Stop publishing',
                () =>
                    confirmAction('Revoke public links?', nameOf(r), 'Stop publishing', async () => {
                        for (const item of list) await sharing('unpublish', item.id);
                        await setOrg('published.' + r.id, null);
                    }),
                'danger',
            ),
        ),
    );
}

// Review every row before changing its sharing boundary. Never repurpose an
// existing private resource as a shared file. A new ID also keeps its other
// references, histories and unsynced local copies private.
function sharePlan(root) {
    if (
        current.note ||
        autoRunning ||
        prefs['detaching.' + root.id] ||
        busy ||
        !prefs.upload ||
        prefs.encrypted ||
        root.f.parent_id ||
        lib.get(root.id) !== root
    )
        throw Error('Sync a private top-level notebook with uploads enabled first.');
    const rows = [...lib.rows.values()].filter(
        (r) => [1, 2].includes(r.type) && lib.ancestors(r).includes(root),
    );
    const files = new Set();
    if (!rows.length) throw Error('Notebook unavailable.');
    for (const r of rows) {
        if (
            r.dirty ||
            lib.draft(r) ||
            !r.base ||
            !lib.writable(r) ||
            shared(r) ||
            lib.protected(r) ||
            r.removed ||
            r.conflict
        )
            throw Error('Resolve pending changes, locked items, conflicts or Trash in this notebook first.');
        if (r.type !== 1) continue;
        for (const id of links(r)) {
            const resource = lib.get(id);
            if (resource?.type === 1) continue;
            if (
                resource?.type !== 4 ||
                resource.dirty ||
                !resource.base ||
                shared(resource) ||
                readOnly(resource)
            )
                throw Error('A linked file is unavailable. Review the note before sharing.');
            files.add(resource);
        }
    }
    return { rows, files };
}
function prepareSharing(root) {
    const { rows, files } = sharePlan(root);
    const label =
        rows.filter((r) => r.type === 1).length +
        ' notes and ' +
        files.size +
        ' files, including nested notebooks. Future members will also receive new notes.';
    modal(
        'Share notebook',
        text(root.title),
        text(label),
        text([...files].map((f) => f.title).join('\n')),
        card(
            button('Prepare for sharing', async () => {
                close();
                const check = () => {
                    if (locked || [...rows, ...files].some((r) => lib.get(r.id) !== r || lib.protected(r)))
                        throw Error('The notebook changed. Review its contents again.');
                };
                check();
                if (autoRunning || busy) throw Error('Finish syncing before sharing.');
                busy = true;
                try {
                    await verifyTarget();
                    if (prefs.encrypted)
                        throw Error('Sharing is unavailable while personal encryption is enabled.');
                    for (const file of files) await ensureLocal(file);
                    for (const r of rows) {
                        const remote = checked(await server('read', { id: r.id }));
                        if ((await hash(remote.body)) !== r.base)
                            throw Error('Sync before sharing. The server version has changed.');
                    }
                    check();
                    const existing = (await pages('owned')).find(
                        (s) => +s.type === 3 && s.folder_id === root.id,
                    );
                    if (
                        existing &&
                        (!existing.owner ||
                            existing.master_key_id ||
                            (await pages('members', existing.id)).length)
                    )
                        throw Error('An existing share requires review in Joplin.');
                    const share = existing || (await sharing('startShare', root.id));
                    if (!validToken(share.id) || share.master_key_id)
                        throw Error('Unable to confirm the new share.');
                    const replacements = new Map(),
                        copies = [];
                    for (const f of files) {
                        const id = await native('copyResource', { id: f.id });
                        replacements.set(f.id, id);
                        const item = make(
                            4,
                            f.title,
                            {
                                mime: f.f.mime || 'application/octet-stream',
                                file_extension: f.f.file_extension || '',
                                size: f.f.size,
                                share_id: share.id,
                                is_shared: '1',
                                encryption_blob_encrypted: '0',
                            },
                            '',
                            id,
                        );
                        item.writableShare = true;
                        copies.push(item);
                    }
                    const updates = rows.map((r) => {
                        const body = r.body.replace(
                            /(:\/|data-resource-id=["'])([0-9a-f]{32})/gi,
                            (original, prefix, id) =>
                                replacements.has(id) ? prefix + replacements.get(id) : original,
                        );
                        return edit(r, { body, writableShare: true }, { share_id: share.id, is_shared: '1' });
                    });
                    check();
                    await lib.save(...copies, ...updates);
                    await snapshots();
                    await synchronize(lib, server, () => {});
                    if (
                        [...copies, ...updates].some(
                            (r) => lib.get(r.id)?.dirty || lib.get(r.id)?.f.share_id !== share.id,
                        )
                    )
                        throw Error('The share is still syncing. Retry before inviting anyone.');
                } finally {
                    busy = false;
                    refresh();
                }
                if (!locked) await manageShare(lib.get(root.id));
            }),
            button('Cancel', close),
        ),
    );
}

// A branch can take several sync passes to detach. Keep the owner, original
// member IDs and private file IDs until the server confirms removal.
async function detachShare(rootID, id, db, peer) {
    const key = 'detaching.' + rootID;
    let plan = db.prefs[key];
    if (!validToken(id) || !identifier.test(rootID) || (plan && plan.share !== id))
        throw Error('The share changed. Review the owner again.');
    async function owner() {
        const list = await peer.owned();
        const match = list.find((s) => s.id === id || s.folder_id === rootID);
        if (!match) return false;
        if (
            match.id !== id ||
            match.folder_id !== rootID ||
            !match.owner ||
            +match.type !== 3 ||
            match.master_key_id
        )
            throw Error('Ownership changed. Refresh sharing.');
        return true;
    }
    function branch(destination) {
        const root = db.get(rootID);
        if (root?.type !== 2 || root.f.parent_id) throw Error('The shared notebook moved.');
        const rows = [...db.rows.values()].filter(
            (r) => [1, 2].includes(r.type) && db.ancestors(r).includes(root),
        );
        const files = new Set();
        function check(row) {
            if (
                !row ||
                !row.base ||
                db.draft(row) ||
                row.dirty ||
                row.conflict ||
                db.protected(row) ||
                !db.writable(row) ||
                (row.f.share_id || '') !== destination ||
                (!destination && +row.f.is_shared)
            )
                throw Error('Resolve pending edits, locks, Trash and file issues before stopping sharing.');
        }
        for (const row of rows) {
            check(row);
            if (row.type !== 1) continue;
            for (const fid of links(row)) {
                const file = db.get(fid);
                if (file?.type === 1) continue;
                check(file);
                if (file.type !== 4) throw Error('Check the linked file.');
                files.add(file);
            }
        }
        if (
            plan &&
            (!plan.rows.every((item) => rows.some((r) => r.id === item)) ||
                !plan.files.every((item) => [...files].some((f) => f.id === item)))
        )
            throw Error('The notebook contents changed. Review before continuing.');
        return { rows, files };
    }
    async function verify(destination) {
        const tree = branch(destination),
            items = [...tree.rows, ...tree.files];
        for (const row of items) {
            const wire = await peer.read(row.id);
            if ((await hash(wire)) !== row.base || (decode(wire, row.id).f.share_id || '') !== destination)
                throw Error('A server item changed. Sync and try again.');
        }
        const now = branch(destination);
        if (items.some((r) => db.get(r.id) !== r) || now.rows.length !== tree.rows.length)
            throw Error('The notebook changed during verification.');
        return tree;
    }
    await peer.sync();
    if (!(await owner())) {
        if (!plan) throw Error('Share unavailable.');
        await verify('');
        return db.configure({ [key]: null });
    }
    if (!plan) {
        const { rows, files } = await verify(id);
        const copies = [],
            replacement = new Map();
        for (const f of files) {
            const fresh = await peer.copy(f);
            if (!identifier.test(fresh) || db.get(fresh)) throw Error('Unable to create a private file.');
            replacement.set(f.id, fresh);
            copies.push(
                make(
                    4,
                    f.title,
                    {
                        mime: f.f.mime,
                        file_extension: f.f.file_extension || '',
                        size: f.f.size,
                        encryption_blob_encrypted: '0',
                    },
                    '',
                    fresh,
                ),
            );
        }
        const updated = rows.map((r) => {
            const body = r.body.replace(
                /(:\/|data-resource-id=["'])([0-9a-f]{32})/gi,
                (match, prefix, fid) => (replacement.has(fid) ? prefix + replacement.get(fid) : match),
            );
            return edit(r, { body, writableShare: false }, { share_id: '', is_shared: '0' });
        });
        if (
            !(await owner()) ||
            [...rows, ...files].some((r) => db.get(r.id) !== r) ||
            branch(id).rows.length !== rows.length
        )
            throw Error('The share changed. Review before retrying.');
        plan = { share: id, rows: rows.map((r) => r.id), files: copies.map((f) => f.id) };
        await db.save(...copies, ...updated, { ...db.prefs, [key]: plan });
        db.prefs[key] = plan;
        await peer.sync();
    }
    await verify('');
    if (!(await owner())) throw Error('Share changed before removal. Retry to confirm.');
    await peer.remove(id);
    if (await owner()) throw Error('Server has not confirmed removal. Retry Stop sharing.');
    await db.configure({ [key]: null });
}
function stopSharing(root, id) {
    confirmAction(
        'Stop sharing with everyone?',
        'All members will lose access. Private copies of shared attachments will be created. If interrupted, retry from this notebook.',
        'Stop sharing',
        async () => {
            if (!prefs.connected || !prefs.upload || prefs.encrypted || busy || autoRunning || current.note)
                throw Error('Enable uploads and finish syncing first.');
            busy = true;
            try {
                await detachShare(root.id, id, lib, {
                    sync: async () => {
                        await synchronize(lib, server, () => {});
                        if (prefs.encrypted || locked) throw Error('Unlock and check sharing first.');
                    },
                    owned: () => pages('owned'),
                    copy: async (file) => {
                        await ensureLocal(file);
                        return native('copyResource', { id: file.id });
                    },
                    read: async (id) => checked(await server('read', { id })).body,
                    remove: async (key) => {
                        if (locked) throw Error('Unlock to finish.');
                        await verifyTarget();
                        return sharing('stopShare', key);
                    },
                });
                toast('Sharing stopped');
            } finally {
                busy = false;
                refresh();
            }
        },
    );
}
