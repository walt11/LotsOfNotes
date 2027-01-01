// No device, account or network needed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mergePreview, Library, make, edit, decode, encode, synchronize, hash } = require('../web/model');
class Memory extends Library {
    async save(...items) {
        for (const item of items)
            if (item.id !== 'settings') {
                if (item.remove) this.rows.delete(item.id);
                else this.rows.set(item.id, item);
            }
        this.index();
    }
}
function mock() {
    const items = new Map(),
        changes = [];
    async function call(action, { id, body, cursor } = {}) {
        switch (action) {
            case 'info':
                return { status: 200, body: JSON.stringify({ version: 3, e2ee: { value: false } }) };
            case 'read':
                return items.has(id) ? { status: 200, body: items.get(id) } : { status: 404 };
            case 'delta':
                return {
                    status: 200,
                    body: JSON.stringify({ cursor: String(changes.length), items: changes.slice(+cursor) }),
                };
            case 'write':
                items.set(id, body);
                changes.push({ item_name: id + '.md', type: 2 });
                return { status: 200 };
            default:
                throw Error('Unexpected action ' + action);
        }
    }
    return { items, call, changes };
}
const run = (lib, call) => synchronize(lib, call, () => {});
test('Joplin wire preserves Unicode, dates, metadata and blank lines', () => {
    for (const type of [1, 2, 4, 5, 6]) {
        const r = make(
            type,
            type === 6 ? '' : 'Café 🌙',
            { user_data: 'a\nb\\n', description: 'x\r' },
            type === 1 ? '\nA\n\nB\n' : '',
        );
        const parsed = decode(encode(r), r.id);
        assert.equal(encode(parsed), encode(r));
        assert.throws(() => decode(encode(r), '0'.repeat(32)));
    }
});
test('nested placement, theme-independent covers, tag relationships and star travel between clients', async () => {
    const a = new Memory(),
        b = new Memory(),
        { call } = mock();
    a.prefs.upload = true;
    const root = await a.notebook('Research'),
        child = await a.notebook('Trips', root.id);
    const note = await a.note(child.id, 'Plans', '<p>hello</p>');
    await a.tag(note.id, 'ideas');
    await a.save(a.organization('star.' + note.id, '1'));
    await a.save(a.organization('cover.' + child.id, 'folder-mint'));
    await run(a, call);
    await run(b, call);
    assert.equal(b.ancestors(b.get(note.id)).length, 3);
    assert.equal(b.tags(note.id)[0].title, 'ideas');
    assert.equal(b.org['star.' + note.id], '1');
    assert.equal(b.org['cover.' + child.id], 'folder-mint');
    assert.equal(
        [...a.rows.values()].some((r) => r.dirty),
        false,
    );
});
test('remote and unsent versions both survive a conflict', async () => {
    const a = new Memory(),
        b = new Memory(),
        { call } = mock();
    a.prefs.upload = true;
    b.prefs.upload = true;
    const folder = await a.notebook('F'),
        note = await a.note(folder.id, 'Base');
    await run(a, call);
    await run(b, call);
    await a.change(note.id, 'A', 'alpha', 2);
    await b.change(note.id, 'B', 'beta', 2);
    await run(a, call);
    await run(b, call);
    assert.equal(b.get(note.id).body, 'alpha');
    assert.equal(b.all(1).find((n) => n.conflict).body, 'beta');
});
test('a rejected item stays queued while independent uploads succeed', async () => {
    const a = new Memory(),
        { call, items } = mock();
    a.prefs.upload = true;
    const folder = await a.notebook('F'),
        bad = await a.note(folder.id, 'Rejected'),
        good = await a.note(folder.id, 'Accepted');
    await assert.rejects(
        run(a, (action, data) =>
            action === 'write' && data.id === bad.id
                ? { status: 422, reason: 'Quota exceeded' }
                : call(action, data),
        ),
        /Quota exceeded/,
    );
    assert.ok(a.get(bad.id).dirty);
    assert.ok(items.has(good.id));
    await run(a, call);
    assert.ok(!a.get(bad.id).dirty);
    assert.deepEqual(a.prefs.issues, []);
});
test('an edit racing an upload remains pending', async () => {
    const a = new Memory(),
        { call } = mock();
    a.prefs.upload = true;
    const folder = await a.notebook('F'),
        note = await a.note(folder.id, 'Before');
    await run(a, async (action, data) => {
        if (action === 'write' && data.id === note.id) await a.change(note.id, 'During', 'Later', 2);
        return call(action, data);
    });
    assert.equal(a.get(note.id).title, 'During');
    assert.equal(a.prefs.lastFullSync, undefined);
    assert.equal(a.get(note.id).dirty, true);
    await run(a, call);
    assert.equal(a.get(note.id).dirty, false);
});
test('download-only mode does not transmit a local note', async () => {
    const a = new Memory(),
        { call, items } = mock();
    await a.note((await a.notebook('Private')).id, 'Mine');
    await run(a, call);
    assert.equal(items.size, 0);
    assert.ok(a.prefs.lastDownloadCheck);
    assert.equal(a.prefs.lastFullSync, undefined);
});
test('editing a downloaded note, opting in and resuming a paused edit reaches another device', async () => {
    const origin = new Memory(),
        phone = new Memory(),
        peer = mock();
    origin.prefs.upload = true;
    const folder = await origin.notebook('Test'),
        note = await origin.note(folder.id, 'Original', 'one');
    await run(origin, peer.call);
    await run(phone, peer.call);
    await phone.change(note.id, 'Changed', 'two', 2);
    await run(phone, peer.call);
    assert.equal(decode(peer.items.get(note.id), note.id).body, 'one');
    assert.deepEqual(phone.syncQueue(), { waiting: 1, paused: 0, conflicts: 0 });
    assert.equal(phone.prefs.lastFullSync, undefined);
    await phone.configure({ upload: true });
    await run(phone, peer.call);
    assert.ok(phone.prefs.lastFullSync);
    assert.equal(phone.syncQueue().waiting, 0);
    await run(origin, peer.call);
    assert.equal(origin.get(note.id).body, 'two');
    await phone.change(note.id, 'Changed again', 'three', 2);
    await phone.save({ ...phone.get(note.id), paused: true });
    phone.prefs.lastFullSync = 1;
    await run(phone, peer.call);
    assert.equal(phone.prefs.lastFullSync, 1);
    assert.equal(phone.syncQueue().paused, 1);
    await phone.save({ ...phone.get(note.id), paused: false });
    await run(phone, peer.call);
    await run(origin, peer.call);
    assert.equal(origin.get(note.id).body, 'three');
});
test('a successful HTTP write without a matching server copy stays pending', async () => {
    const a = new Memory(),
        peer = mock();
    a.prefs.upload = true;
    const folder = await a.notebook('Test');
    await run(a, peer.call);
    await a.note(folder.id, 'Unconfirmed');
    a.prefs.lastFullSync = 1;
    await assert.rejects(
        run(a, (action, data) => (action === 'write' ? { status: 200 } : peer.call(action, data))),
    );
    assert.equal(a.syncQueue().waiting, 1);
    assert.equal(a.prefs.lastFullSync, 1);
});
test('locked parents, share permissions and deleted branches restrict editing', async () => {
    const a = new Memory(),
        folder = await a.notebook('F'),
        note = await a.note(folder.id);
    a.prefs.locked = [folder.id];
    assert.ok(!a.visible(note));
    a.prefs.locked = [];
    await a.save(edit(folder, {}, { deleted_time: String(Date.now()) }));
    assert.ok(!a.writable(note));
    await a.save(edit(folder, {}, { share_id: 'shared' }));
    assert.ok(!a.writable(note));
});
test('rejected attachment holds dependent note until the file is confirmed', async () => {
    const lib = new Memory(),
        { call, items } = mock();
    lib.prefs.upload = true;
    const f = make(4, 'A.pdf', { mime: 'application/pdf', size: '20' });
    await lib.save(f);
    const b = await lib.notebook('F');
    const n = await lib.note(b.id, 'A', '<a href=":/' + f.id + '">PDF</a>');
    await assert.rejects(
        run(lib, (a, d) => (a === 'attach' ? { status: 403 } : call(a, d))),
        /403/,
    );
    assert.ok(!items.has(n.id));
    assert.ok(lib.get(n.id).dirty);
    await run(lib, (a, d) => (a === 'attach' ? { status: 200 } : call(a, d)));
    assert.ok(items.has(n.id));
});
test('a damaged item is isolated, retained for retry, and processed after repair', async () => {
    const lib = new Memory(),
        { call, items } = mock(),
        bad = make(2, 'Repaired'),
        good = make(2, 'Good');
    await call('write', { id: bad.id, body: 'invalid' });
    await call('write', { id: good.id, body: encode(good) });
    await assert.rejects(run(lib, call), /paused/);
    assert.equal(lib.get(good.id).title, 'Good');
    items.set(bad.id, encode(bad));
    await run(lib, call);
    assert.equal(lib.get(bad.id).title, 'Repaired');
    assert.deepEqual(lib.prefs.unreadable, []);
});
test('shared notebooks require refreshed permission before sending queued edits', async () => {
    const lib = new Memory(),
        { call, items } = mock();
    lib.prefs.upload = true;
    const book = make(2, 'Team', { share_id: 'team' });
    await call('write', { id: book.id, body: encode(book) });
    call.grants = async () => new Set(['team']);
    await run(lib, call);
    const n = await lib.note(book.id, 'Test');
    assert.equal(n.f.share_id, 'team');
    call.grants = async () => new Set();
    await assert.rejects(run(lib, call), /read-only/);
    assert.ok(!items.has(n.id));
    assert.ok(!lib.writable(lib.get(n.id)));
});
test('a failed permission check holds shared edits without making the notebook read-only', async () => {
    const lib = new Memory(), { call, items } = mock();
    lib.prefs.upload = true;
    const book = make(2, 'Team', { share_id: 'team' }), old = make(1, 'Old', { parent_id: book.id, share_id: 'team' });
    for (const r of [book, old]) await call('write', { id: r.id, body: encode(r) });
    call.grants = async () => new Set(['team']);
    await run(lib, call);
    const n = await lib.note(book.id, 'Draft');
    call.grants = async () => null;
    await call('write', { id: old.id, body: encode({ ...old, title: 'Renamed' }) });
    await assert.rejects(run(lib, call), /could not be verified/);
    assert.ok(!items.has(n.id));
    assert.equal(lib.get(old.id).title, 'Renamed');
    for (const id of [n.id, old.id, book.id]) assert.ok(lib.writable(lib.get(id)));
    call.grants = async () => new Set(['team']);
    await run(lib, call);
    assert.ok(items.has(n.id));
});
test('encryption cannot silently fall back to plaintext', async () => {
    const lib = new Memory();
    lib.prefs.upload = true;
    await lib.notebook('Sensitive');
    const calls = [];
    await assert.rejects(
        run(lib, async (op) => {
            calls.push(op);
            return { status: 200, body: JSON.stringify({ version: 3, e2ee: { value: true } }) };
        }),
        /Unlock/,
    );
    assert.deepEqual(calls, ['info']);
});
test('empty Trash requires an unchanged, unprotected selection and preserves other branches', async () => {
    const lib = new Memory(),
        a = await lib.notebook('A'),
        b = await lib.notebook('B');
    const note = await lib.note(a.id, 'Nested');
    await lib.save(edit(a, {}, { deleted_time: '5' }));
    const review = lib.trashSelection();
    lib.prefs.locked = [note.id];
    await assert.rejects(lib.eraseTrash(review), /protected/);
    lib.prefs.locked = [];
    await lib.save(edit(note, { title: 'Changed' }));
    await assert.rejects(lib.eraseTrash(review), /changed/);
    await lib.eraseTrash(lib.trashSelection());
    assert.ok(!lib.get(note.id) && !lib.get(a.id) && lib.get(b.id));
});
test('rejected upload preserves edits and requires an unchanged private baseline', async () => {
    for (const draft of [true, false]) {
        const db = new Memory(),
            book = await db.notebook('Test'),
            n = await db.note(book.id, 'Title', 'original', 1),
            wire = encode(n);
        const pending = edit({ ...n, base: await hash(wire) }, { body: 'edits' });
        await db.save(pending);
        await assert.rejects(db.recoverUpload(pending, encode(edit(n, { body: 'changed' })), draft));
        assert.equal(db.get(n.id), pending);
        const copy = await db.recoverUpload(pending, wire, draft);
        assert.equal(db.get(n.id).body, 'original');
        assert.equal(copy.body, 'edits');
        assert.equal(copy.dirty, !draft);
        assert.equal(!!copy.conflict, draft);
        await assert.rejects(db.recoverUpload(pending, wire, draft));
    }
});
test('unsharing clones files and requires remote verification before removing access, even on retry', async () => {
    const fs = require('node:fs');
    const load = (name) => fs.readFileSync(require.resolve('../web/' + name + '.js'), 'utf8');
    const detach = new Function(
        'server',
        load('model') + '\n' + load('portable') + '\n' + load('sharing') + '\nreturn detachShare',
    )({});
    const db = new Memory(),
        share = 'owned',
        meta = { share_id: share, is_shared: '1' };
    const folder = make(2, 'Folder', meta),
        file = make(4, 'Picture', { ...meta, mime: 'image/png', size: '123' }),
        note = make(1, 'Test', { ...meta, parent_id: folder.id }, '![](:/' + file.id + ')');
    for (const r of [folder, file, note]) await db.save({ ...r, writableShare: true });
    const wires = new Map();
    let removed = false,
        copies = 0,
        fault = true;
    const newID = make(4).id;
    const peer = {
        sync: async () => {
            for (const r of db.rows.values()) {
                if (!r.dirty) continue;
                const wire = encode(r);
                wires.set(r.id, wire);
                await db.save({ ...r, base: await hash(wire), dirty: false });
            }
        },
        owned: async () => (removed ? [] : [{ folder_id: folder.id, id: share, type: 3, owner: true }]),
        copy: async () => {
            copies++;
            return newID;
        },
        read: async (id) => (fault && id === newID ? 'changed' : wires.get(id)),
        remove: async () => {
            removed = true;
            throw Error('Lost response');
        },
    };
    const attempt = () => detach(folder.id, share, db, peer);
    await assert.rejects(attempt(), /server item changed/);
    assert.equal(removed, false);
    assert.equal(db.get(file.id).f.share_id, share);
    assert.ok(db.get(note.id).body.includes(newID));
    fault = false;
    await assert.rejects(attempt(), /Lost response/);
    assert.equal(removed, true);
    await attempt();
    assert.equal(db.prefs['detaching.' + folder.id], null);
    assert.equal(copies, 1);
});
test('Markdown draft detects changed text even at the same timestamp, supports both, and checkpoints edits', async () => {
    const db = new Memory(),
        book = await db.notebook('Notes'),
        r = await db.note(book.id, 'Title', 'original', 1);
    const draft = { time: r.f.updated_time, share: '', digest: await hash(r.body), body: 'draft' };
    await db.configure({ ['draft.' + r.id]: draft });
    const changed = { ...r, body: 'different' };
    await db.save(changed);
    await assert.rejects(db.commitDraft(changed, draft, false), /source changed/);
    const other = await db.commitDraft(changed, draft, true);
    assert.equal(other.body, 'draft');
    assert.equal(db.get(r.id).body, 'different');
    assert.equal(db.draft(changed), null);
    await db.save(r);
    await db.configure({ ['draft.' + r.id]: draft });
    const applied = await db.commitDraft(r, draft, false);
    assert.equal(applied.history[0].body, 'original');
    assert.equal(applied.body, 'draft');
    assert.equal(db.draft(applied), null);
});
test('cleanup requires a matching remote revision and downloadable file and respects offline protection', async () => {
    const db = new Memory(),
        book = await db.notebook('Example'),
        file = make(4, 'photo', {}),
        note = await db.note(book.id, 'Use', ':/' + file.id, 1);
    const wire = encode(file);
    await db.save({ ...file, base: await hash(wire), dirty: false }, { ...note, dirty: false });
    const prefs = db.prefs;
    prefs.connected = true;
    let online = false,
        match = false;
    const source = require('node:fs').readFileSync(require.resolve('../web/background.js'), 'utf8');
    const run = new Function(
        'location',
        'lib',
        'prefs',
        'current',
        'native',
        'links',
        'verifyTarget',
        'server',
        'requestServer',
        'hash',
        'const busy = false;\n' + source + '\nreturn maintain',
    )(
        { hash: '' },
        db,
        prefs,
        {},
        async (method, data) =>
            method === 'cacheStats' ? { files: data.ids.map((id) => [id, 1]) } : data.ids.length,
        () => [file.id],
        async () => {},
        async () => ({ status: 200, body: match ? wire : 'changed' }),
        async () => ({ status: online ? 200 : 404 }),
        hash,
    );
    assert.equal(await run(), 0);
    match = true;
    assert.equal(await run(), 0);
    online = true;
    prefs.offline = [book.id];
    assert.equal(await run(), 0);
    const other = await db.notebook('Secondary');
    db.org['member.' + note.id + '.' + other.id] = '';
    prefs.offline = [other.id];
    assert.equal(await run(),0);
    prefs.offline = [];
    assert.equal(await run(), 1);
    await db.save({...db.get(note.id),history:[{body:':/'+file.id}]});
    assert.equal(await run(),0);
});
test('conflict merge retains draft until note and files are confirmed unchanged', async () => {
    for (const changed of [true, false]) {
        const lib = new Memory(),
            book = await lib.notebook('Documents'),
            original = await lib.note(book.id, 'Title', 'remote', 1),
            draft = {
                ...make(1, 'Local', { parent_id: book.id }, 'edits'),
                dirty: false,
                conflict: original.id,
            },
            file = make(4, 'File');
        await lib.save(draft, file);
        const merged = await lib.mergeNotes([original, draft], 'Merge', '<p>Both</p>', [file], true);
        await lib.finishMerges();
        assert.ok(lib.get(draft.id).merge);
        await lib.save({ ...merged, dirty: false, base: await hash(encode(merged)) });
        await lib.finishMerges();
        assert.ok(lib.get(draft.id).merge);
        await lib.save({
            ...file,
            title: changed ? 'different' : 'File',
            dirty: false,
            base: await hash(encode(file)),
        });
        await lib.finishMerges();
        assert.equal(lib.trash(lib.get(draft.id)), !changed);
        assert.equal(!!lib.get(draft.id).conflict, changed);
        assert.equal(lib.get(draft.id).dirty, false);
        assert.equal(lib.get(original.id), original);
    }
});
test('first sync reads six at a time, commits by page and skips binary events', async () => {
    const db = new Library(),
        batches = [],
        peer = mock(),
        items = Array.from({ length: 13 }, (_, i) => make(2, 'Folder ' + i));
    db.db = {
        commit(payload) {
            batches.push(JSON.parse(payload));
            return true;
        },
    };
    let active = 0,
        peak = 0;
    const readOrder = [],
        visible = [];
    for (const row of items) await peer.call('write', { id: row.id, body: encode(row) });
    peer.changes.push({ item_name: '.resource/' + items[0].id, type: 1 });
    const call = async (action, data) => {
        if (action === 'delta') {
            const start = Number(data.cursor),
                end = Math.min(start + 8, peer.changes.length);
            return {
                status: 200,
                body: JSON.stringify({
                    items: peer.changes.slice(start, end),
                    cursor: String(end),
                    has_more: end < peer.changes.length,
                }),
            };
        }
        if (action === 'read') {
            readOrder.push(data.id);
            peak = Math.max(peak, ++active);
            await new Promise((resolve) => setTimeout(resolve, data.id === items[0].id ? 15 : 1));
            active--;
        }
        return peer.call(action, data);
    };
    const phases = [];
    await synchronize(
        db,
        call,
        () => visible.push([db.rows.size, db.prefs.cursor]),
        (...args) => phases.push(args),
    );
    assert.deepEqual(phases, [
        ['Loading batch 1'],
        ['Batch 1', 0, 8],
        ['Batch 1', 6, 8],
        ['Batch 1', 8, 8],
        ['Loading batch 2'],
        ['Batch 2', 0, 5],
        ['Batch 2', 5, 5],
        ['Finishing sync'],
    ]);
    assert.equal(peak, 6);
    assert.deepEqual(visible, [
        [8, '8'],
        [13, '14'],
    ]);
    assert.deepEqual(
        [...db.rows.keys()],
        items.map((r) => r.id),
    );
    assert.deepEqual(
        batches.filter((b) => b.some(([id]) => id !== 'settings')).map((b) => b.length),
        [9, 6],
    );
    assert.equal(batches[0].at(-1)[0], 'settings');
    assert.equal(JSON.parse(batches[0].at(-1)[1]).cursor, '8');
    await run(db, call);
    assert.equal(readOrder.length, 13);
});
test('page interruption drains requests, retains the prior cursor and safely resumes', async () => {
    const db = new Memory(),
        peer = mock();
    const first = make(2, 'First'),
        second = make(2, 'Second'),
        third = make(2, 'Third');
    for (const row of [first, second, third]) await peer.call('write', { id: row.id, body: encode(row) });
    let fail = true,
        finished = false;
    async function call(op, data) {
        if (op === 'delta') {
            const start = +data.cursor,
                end = start === 0 ? 1 : 3;
            return {
                status: 200,
                body: JSON.stringify({
                    cursor: String(end),
                    has_more: end < 3,
                    items: peer.changes.slice(start, end),
                }),
            };
        }
        if (op === 'read' && fail) {
            if (data.id === second.id) throw Error('interrupted');
            if (data.id === third.id) {
                await new Promise((r) => setTimeout(r, 10));
                finished = true;
            }
        }
        return peer.call(op, data);
    }
    await assert.rejects(run(db, call), /interrupted/);
    assert.ok(finished);
    assert.equal(db.prefs.cursor, '1');
    assert.deepEqual([...db.rows.keys()], [first.id]);
    fail = false;
    await run(db, call);
    assert.equal(db.prefs.cursor, '3');
    assert.equal(db.rows.size, 3);
});
test('a failed transaction cannot advance the cursor, change locks or publish a partial library', async () => {
    const db = new Library(),
        peer = mock(),
        a = make(2, 'Private'),
        b = make(2, 'Public');
    const n = make(1, 'Local', { parent_id: a.id }, 'Body');
    db.db = { commit: () => true };
    db.prefs.locked = [a.id];
    db.prefs.cursor = '0';
    await db.save(a, b, { ...n, dirty: false });
    const moved = edit(n, {}, { parent_id: b.id });
    await peer.call('write', { id: n.id, body: encode(moved) });
    db.db = { commit: () => false };
    await assert.rejects(run(db, peer.call), /Local save failed/);
    assert.equal(db.prefs.cursor, '0');
    assert.deepEqual(db.prefs.locked, [a.id]);
    assert.equal(db.get(n.id).f.parent_id, a.id);
});
test('a local edit during a page download survives as a conflict alongside the remote edit', async () => {
    const db = new Memory(),
        peer = mock(),
        folder = await db.notebook('Book'),
        note = await db.note(folder.id, 'Title', 'base', 1);
    await db.save({ ...note, dirty: false, base: await hash(encode(note)) });
    await peer.call('write', { id: note.id, body: encode(edit(note, { body: 'server' })) });
    await run(db, async (op, data) => {
        if (op === 'read') await db.change(note.id, note.title, 'typed during sync', 1);
        return peer.call(op, data);
    });
    assert.equal(db.get(note.id).body, 'server');
    assert.equal(db.all(1).find((r) => r.conflict === note.id).body, 'typed during sync');
});

test('server field order, CRLF, extra metadata and an interrupted acknowledgement survive repeated edits', async () => {
    const db = new Memory(),
        peer = mock(),
        reader = new Memory();
    db.prefs.upload = true;
    const folder = await db.notebook('A'),
        note = await db.note(folder.id, 'Title', 'first', 2);
    await run(db, peer.call);
    let interrupt = false;
    const server = async (op, data) => {
        if (op !== 'write' || data.id !== note.id) return peer.call(op, data);
        const wire = data.body
            .replace(/^id: (.*)\ncreated_time: (.*)$/m, 'created_time: $2\nid: $1')
            .replaceAll('\n', '\r\n');
        const reply = await peer.call(op, {
            ...data,
            body: wire.includes('server_extra:')
                ? wire
                : wire.replace('type_: 1', 'server_extra: value\r\ntype_: 1'),
        });
        if (interrupt) throw Error('Reply lost');
        return reply;
    };
    await db.change(note.id, 'Title', 'second\nline', 2);
    await run(db, server);
    assert.equal(db.get(note.id).base, await hash(peer.items.get(note.id)));
    assert.equal(db.get(note.id).f.server_extra, 'value');
    await db.change(note.id, 'Title', 'third', 2);
    peer.items.set(note.id, encode(decode(peer.items.get(note.id), note.id)));
    await run(db, server);
    assert.equal(decode(peer.items.get(note.id), note.id).body, 'third');
    await db.change(note.id, 'Title', 'fourth', 2);
    interrupt = true;
    await assert.rejects(run(db, server), /Reply lost/);
    assert.ok(db.get(note.id).dirty);
    await run(db, server);
    assert.deepEqual(db.syncQueue(), { waiting: 0, paused: 0, conflicts: 0 });
    await run(reader, peer.call);
    assert.equal(reader.get(note.id).body, 'fourth');
});
test('same-clock edits remain conflicts, recovery keeps the ID, history and a recoverable copy', async () => {
    const db = new Memory(),
        peer = mock();
    db.prefs.upload = true;
    const folder = await db.notebook('A'),
        note = await db.note(folder.id, 'Title', 'old', 2);
    await run(db, peer.call);
    await db.change(note.id, 'Mine', 'local', 2);
    const competing = { ...note, body: 'other device' };
    await peer.call('write', { id: note.id, body: encode(competing) });
    await run(db, peer.call);
    const original = db.get(note.id),
        copy = db.all(1).find((r) => r.conflict);
    assert.equal(original.body, 'other device');
    assert.equal(copy.body, 'local');
    await assert.rejects(db.resolveConflict(note, copy, 'local'));
    await db.resolveConflict(original, copy, 'local');
    assert.equal(db.get(note.id).history[0].body, 'other device');
    assert.ok(db.get(copy.id).localTrash);
    await run(db, peer.call);
    assert.equal(decode(peer.items.get(note.id), note.id).body, 'local');
    assert.equal(db.syncQueue().conflicts, 0);
    assert.equal(peer.items.size, 2);
});
test('archiving a matching conflict does not queue an upload or change the original', async () => {
    const db = new Memory(),
        peer = mock();
    db.prefs.upload = true;
    const folder = await db.notebook('A'),
        note = await db.note(folder.id, 'T', 'abc', 2);
    await run(db, peer.call);
    const original = db.get(note.id),
        copy = { ...original, id: make(1).id, conflict: original.id, base: null };
    await db.save(copy);
    await db.resolveConflict(original, copy, 'local');
    assert.equal(db.get(note.id), original);
    assert.ok(db.trash(db.get(copy.id)));
    assert.equal(db.syncQueue().waiting, 0);
});

test('Keep both followed by trashing either version converges after server changes', async () => {
    for (const target of ['original', 'recovered'])
        for (const mode of ['unchanged', 'clock', 'preflight', 'trashed', 'removed', 'readback']) {
            const db = new Memory(),
                peer = mock(),
                reader = new Memory();
            db.prefs.upload = true;
            const folder = await db.notebook('Test'),
                original = await db.note(folder.id, 'Original', 'base', 2);
            await run(db, peer.call);
            await db.change(original.id, 'Draft', 'my changes', 2);
            await peer.call('write', {
                id: original.id,
                body: encode(edit(original, { body: 'other changes' })),
            });
            await run(db, peer.call);
            const conflict = db.all(1).find((r) => r.conflict === original.id);
            const recovered = make(
                1,
                conflict.title + ' (recovered)',
                { parent_id: folder.id, markup_language: '2' },
                conflict.body,
            );
            await db.save(recovered, { id: conflict.id, remove: true });
            await run(db, peer.call);
            await run(db, peer.call);
            const id = target === 'original' ? original.id : recovered.id;
            const kept = id === original.id ? recovered.id : original.id,
                untouched = peer.items.get(kept);
            const row = db.get(id);
            await db.save(edit(row, {}, { deleted_time: String(Date.now()) }));
            const wire = encode(edit(row, {}, { deleted_time: mode === 'trashed' ? '12345' : '0' }));
            if (mode === 'clock' || mode === 'trashed') await peer.call('write', { id, body: wire });
            if (mode === 'preflight') peer.items.set(id, wire);
            if (mode === 'removed') {
                peer.items.delete(id);
                peer.changes.push({ item_name: id + '.md', type: 3 });
            }
            let writes = 0;
            const server = async (op, data) => {
                if (op === 'write') {
                    writes++;
                    if (mode === 'readback')
                        data = {
                            ...data,
                            body: encode(edit(decode(data.body, id), {}, { deleted_time: '12345' })),
                        };
                }
                return peer.call(op, data);
            };
            await run(db, server);
            await run(db, server);
            assert.equal(writes, ['removed', 'trashed'].includes(mode) ? 0 : 1, mode);
            assert.equal(peer.items.get(kept), untouched);
            assert.deepEqual(db.syncQueue(), { waiting: 0, paused: 0, conflicts: 0 }, mode);
            assert.ok(db.trash(db.get(id)));
            await run(reader, peer.call);
            assert.deepEqual(
                reader
                    .all(1)
                    .filter((n) => !reader.trash(n))
                    .map((n) => n.id),
                [kept],
            );
        }
});
test('a concurrent text edit requires review before retrying Trash or archiving locally', async () => {
    for (const retry of [false, true]) {
        const db = new Memory(),
            peer = mock();
        db.prefs.upload = true;
        const folder = await db.notebook('Test'),
            note = await db.note(folder.id, 'Draft', 'local', 2);
        await run(db, peer.call);
        const row = db.get(note.id);
        await db.save(edit(row, {}, { deleted_time: '888' }));
        await peer.call('write', { id: note.id, body: encode(edit(row, { body: 'changed elsewhere' })) });
        await run(db, peer.call);
        const copy = db.all(1).find((n) => n.conflict),
            original = db.get(note.id);
        assert.equal(original.body, 'changed elsewhere');
        assert.ok(db.conflictChoices(original, copy).includes('delete'));
        await assert.rejects(db.resolveConflict(row, copy, 'delete'));
        await db.resolveConflict(original, copy, retry ? 'delete' : 'server');
        await run(db, peer.call);
        const remote = decode(peer.items.get(note.id), note.id);
        assert.equal(remote.body, 'changed elsewhere');
        assert.equal(!!+remote.f.deleted_time, retry);
        assert.equal(db.syncQueue().conflicts, 0);
        assert.equal(db.get(copy.id).body, 'local');
        assert.ok(db.get(copy.id).localTrash);
    }
});
test('an unsent edit followed by Trash survives remote removal', async () => {
    const db = new Memory(),
        peer = mock();
    db.prefs.upload = true;
    const folder = await db.notebook('Test'),
        note = await db.note(folder.id, 'Original', 'old', 2);
    await run(db, peer.call);
    await db.change(note.id, 'Original', 'unsent', 2);
    await db.save(edit(db.get(note.id), {}, { deleted_time: '888' }));
    peer.items.delete(note.id);
    peer.changes.push({ item_name: note.id + '.md', type: 3 });
    await run(db, peer.call);
    const copy = db.all(1).find((n) => n.conflict);
    assert.equal(copy.body, 'unsent');
    await db.resolveConflict(undefined, copy, 'server');
    assert.ok(db.trash(db.get(copy.id)));
    assert.equal(db.syncQueue().conflicts, 0);
});
const orgKey = 'net.lotsofnotes.organization.v1';
test('private organization merges an already-paused upload during delta or preflight, including deletions', async () => {
    for (const duringDelta of [true, false]) {
        const db = new Memory(),
            peer = mock(),
            reader = new Memory();
        db.prefs.upload = true;
        const row = db.organization('star.a', 1);
        await db.save(row);
        await run(db, peer.call);
        await run(db, peer.call);
        await db.save(db.organization('pin.b', 1));
        const data = JSON.parse(row.f.user_data);
        data.other = { preserved: true };
        data[orgKey]['star.a'] = { d: 1, v: 0, t: data[orgKey]['star.a'].t + 1 };
        data[orgKey]['order.c'] = { v: 'remote', t: Date.now() };
        const wire = encode(edit(row, {}, { user_data: JSON.stringify(data) }));
        if (duringDelta) await peer.call('write', { id: row.id, body: wire });
        else peer.items.set(row.id, wire);
        await db.configure({
            error: 'Concurrent changes',
            issues: [{ id: row.id, message: 'Concurrent changes' }],
            unreadable: duringDelta ? [row.id] : [],
        });
        await run(db, peer.call);
        assert.equal(db.syncQueue().waiting, 0);
        assert.deepEqual(db.prefs.issues, []);
        assert.equal(db.prefs.error, '');
        assert.equal(db.org['star.a'], undefined);
        assert.equal(db.org['pin.b'], '1');
        assert.equal(db.org['order.c'], 'remote');
        assert.deepEqual(JSON.parse(db.organization('pin.d', 1).f.user_data).other, data.other);
        await run(reader, peer.call);
        assert.deepEqual(reader.org, db.org);
        assert.equal(peer.items.size, 1);
    }
});
test('organization readback accepts reordered JSON and preserves changes typed while uploading', async () => {
    const db = new Memory(),
        peer = mock();
    db.prefs.upload = true;
    const row = db.organization('cover.abc', 'new');
    await db.save(row);
    await run(db, async (op, data) => {
        if (op === 'write') {
            const incoming = decode(data.body, row.id);
            const payload = JSON.parse(incoming.f.user_data);
            payload[orgKey] = Object.fromEntries(Object.entries(payload[orgKey]).reverse());
            incoming.f.user_data = JSON.stringify(payload);
            await db.save(db.organization('cover.abc', 'later'));
            return peer.call(op, { ...data, body: encode(incoming) });
        }
        return peer.call(op, data);
    });
    assert.ok(db.get(row.id).dirty);
    await run(db, peer.call);
    assert.equal(db.get(row.id).dirty, false);
    assert.equal(db.org['cover.abc'], 'later');
});
test('explicit organization repair checks ownership, permissions, latest row and missing records', async () => {
    const db = new Memory(),
        peer = mock();
    db.prefs.upload = true;
    const row = db.organization('pin.a', 1);
    await db.save(row);
    await run(db, peer.call);
    const pending = db.organization('pin.b', 1);
    await db.save(pending);
    for (const f of [
        { is_read_only: '1' },
        { share_id: 'share' },
        { deleted_time: '3' },
        { user_data: '{}' },
        { user_data: row.f.user_data.replace(db.prefs.client, 'other') },
    ]) {
        // The client encoder strips server-only permission fields.
        const wire = f.is_read_only
            ? encode(row).replace('type_: 2', 'is_read_only: 1\ntype_: 2')
            : encode(edit(row, {}, f));
        await assert.rejects(db.repairOrganization(pending, { status: 200, body: wire }));
        assert.equal(db.get(row.id), pending);
    }
    await assert.rejects(db.repairOrganization(pending, { status: 403 }));
    await assert.rejects(db.repairOrganization(row, { status: 404 }));
    await db.repairOrganization(pending, { status: 404 });
    assert.equal(db.get(row.id), undefined);
    assert.equal(db.all(2).length, 1);
    assert.equal(db.org['pin.b'], '1');
    assert.ok(db.all(2)[0].dirty);
});

async function syncedNote(body = 'original', format = 2) {
    const db = new Memory(),
        peer = mock();
    db.prefs.upload = true;
    const folder = await db.notebook('Book'),
        note = await db.note(folder.id, 'Title', body, format);
    await run(db, peer.call);
    await run(db, peer.call);
    return { db, peer, id: note.id, original: db.get(note.id) };
}
async function competingNotes(body = 'A\nB\nC', local = 'mine\nB\nC', other = 'A\nB\ntheirs', format = 1) {
    const context = await syncedNote(body, format);
    const { db, peer, id, original } = context;
    // Competing titles require review even when independent lines can merge.
    await db.change(id, 'Local title', local, format);
    await peer.call('write', { id, body: encode(edit(original, { title: 'Remote title', body: other })) });
    await run(db, peer.call);
    const copy = db.all(1).find((r) => r.conflict === id);
    assert.ok(copy);
    return { ...context, copy, remote: db.get(id) };
}
test('a clock-only refresh or independent remote metadata does not fight typed text', async () => {
    for (const delta of [true, false])
        for (const open of [true, false]) {
            const { db, peer, id, original } = await syncedNote();
            db.editing = () => open;
            await db.change(id, 'Title', 'mine', 2);
            const remote = encode(edit(original, {}, { sync_time: '5000', todo_due: '1234' }));
            if (delta) await peer.call('write', { id, body: remote });
            else peer.items.set(id, remote);
            await run(db, peer.call);
            assert.equal(decode(peer.items.get(id), id).body, 'mine');
            assert.equal(db.get(id).f.todo_due, '1234');
            assert.deepEqual(db.syncQueue(), { waiting: 0, paused: 0, conflicts: 0 });
        }
});
test('a lost PUT reply during typing survives restart without a false conflict or duplicate', async () => {
    const { db, peer, id } = await syncedNote();
    await db.change(id, 'First', 'first', 2);
    await assert.rejects(
        run(db, async (op, data) => {
            const result = await peer.call(op, data);
            if (op === 'write') {
                await db.change(id, 'Second', 'next', 2);
                throw Error('Disconnected');
            }
            return result;
        }),
        /Disconnected/,
    );
    const restarted = new Memory();
    restarted.prefs = JSON.parse(JSON.stringify(db.prefs));
    await restarted.save(...JSON.parse(JSON.stringify([...db.rows.values()])));
    await run(restarted, peer.call);
    assert.equal(decode(peer.items.get(id), id).body, 'next');
    assert.equal(restarted.syncQueue().conflicts, 0);
    assert.equal(restarted.get(id).attempted, undefined);
    assert.equal(restarted.get(id).ancestor, undefined);
    assert.equal(peer.items.size, 2);
});
test('deletion while editing retries the deletion after the editor closes', async () => {
    for (const dirty of [false, true]) {
        const { db, peer, id } = await syncedNote();
        if (dirty) await db.change(id, 'Mine', 'offline', 2);
        db.editing = () => true;
        peer.items.delete(id);
        peer.changes.push({ item_name: id + '.md', type: 2 }, { item_name: id + '.md', type: 3 });
        await assert.rejects(run(db, peer.call), /open note/);
        assert.deepEqual(db.prefs.deferredDeletes, [id]);
        db.editing = () => false;
        await run(db, peer.call);
        assert.equal(db.get(id), undefined);
        assert.deepEqual(db.prefs.unreadable, []);
        if (dirty) {
            const copy = db.all(1).find((r) => r.conflict === id);
            await db.resolveConflict(undefined, copy, 'local');
            await run(db, peer.call);
            assert.equal(decode(peer.items.get(id), id).body, 'offline');
        }
    }
});
test('all four resolutions preserve the original ID and recoverable local text', async () => {
    for (const choice of ['local', 'server', 'merge', 'delete']) {
        const { db, peer, id, remote, copy } = await competingNotes();
        assert.deepEqual(db.conflictChoices(remote, copy).sort(), ['delete', 'local', 'merge', 'server']);
        const preview = mergePreview(remote, copy);
        assert.equal(preview.body, 'mine\nB\ntheirs');
        await db.resolveConflict(remote, copy, choice, preview);
        await run(db, peer.call);
        await run(db, peer.call);
        const confirmed = decode(peer.items.get(id), id);
        assert.equal(
            confirmed.body,
            choice === 'merge' ? preview.body : choice === 'local' ? copy.body : remote.body,
        );
        assert.equal(!!+confirmed.f.deleted_time, choice === 'delete');
        assert.equal(db.get(copy.id).body, copy.body);
        assert.ok(db.trash(db.get(copy.id)));
        assert.equal(peer.items.size, 2);
        assert.deepEqual(db.syncQueue(), { waiting: 0, paused: 0, conflicts: 0 });
    }
});
test('rich text merge preserves attachment references, overlapping versions stay separate', async () => {
    const link = '<p><a href=":/' + make(4).id + '">Document</a></p>';
    const { remote, copy } = await competingNotes(
        '<p>A</p>' + link + '<p>B</p>',
        '<p>X</p>' + link + '<p>B</p>',
        '<p>A</p>' + link + '<p>Y</p>',
        2,
    );
    assert.equal(mergePreview(remote, copy).body, '<p>X</p>' + link + '<p>Y</p>');
    const overlap = mergePreview({ ...remote, body: '<p>Overlapping</p>' }, copy);
    assert.ok(overlap.overlap && overlap.body.includes(link) && overlap.body.includes('Overlapping'));
});
test('a stale, protected, or failed resolution cannot discard a version', async () => {
    const { db, remote, copy } = await competingNotes();
    db.prefs.locked = [remote.id];
    await assert.rejects(db.resolveConflict(remote, copy, 'delete'));
    db.prefs.locked = [];
    const disk = new Library();
    disk.rows = new Map(db.rows);
    disk.db = { commit: () => false };
    await assert.rejects(disk.resolveConflict(remote, copy, 'local'), /Local save failed/);
    assert.equal(disk.get(copy.id), copy);
    await db.save({ ...remote, title: 'Newer' });
    for (const choice of ['server', 'delete', 'merge', 'local'])
        await assert.rejects(db.resolveConflict(remote, copy, choice));
    assert.equal(db.get(copy.id), copy);
});
test('a transient 404 cannot remove a local note or manufacture a deletion conflict', async () => {
    const { db, id, peer } = await syncedNote();
    await db.change(id, 'Title', 'offline change', 2);
    await assert.rejects(
        run(db, (op, data) => (op === 'read' ? { status: 404 } : peer.call(op, data))),
        /Server copy unavailable/,
    );
    assert.ok(db.get(id).dirty);
    assert.equal(db.syncQueue().conflicts, 0);
    await run(db, peer.call);
    assert.equal(decode(peer.items.get(id), id).body, 'offline change');
});
test('a weak validator triggers a second read and catches a write in the gap', async () => {
    const { db, id, peer, original } = await syncedNote();
    await db.change(id, 'Title', 'local', 2);
    let reads = 0,
        writes = 0;
    await run(db, async (op, data) => {
        if (op === 'read' && ++reads === 2) peer.items.set(id, encode(edit(original, { body: 'server' })));
        if (op === 'write') writes++;
        return { ...(await peer.call(op, data)), etag: 'W/"weak"' };
    });
    assert.equal(writes, 0);
    await run(db, peer.call);
    assert.equal(db.get(id).body, 'server');
    assert.equal(db.all(1).find((r) => r.conflict === id).body, 'local');
});
test('a conditional 412 becomes one reviewable conflict without a second PUT', async () => {
    const { db, id, peer, original } = await syncedNote();
    await db.change(id, 'Title', 'local', 2);
    let writes = 0;
    await run(db, async (op, data) => {
        if (op === 'write') {
            assert.equal(data.etag, '"before"');
            writes++;
            await peer.call('write', { id, body: encode(edit(original, { body: 'server' })) });
            return { status: 412 };
        }
        return { ...(await peer.call(op, data)), etag: '"before"' };
    });
    await run(db, peer.call);
    assert.equal(writes, 1);
    assert.equal(db.syncQueue().conflicts, 1);
    assert.equal(db.get(id).body, 'server');
    assert.equal(db.all(1).find((r) => r.conflict === id).body, 'local');
});
test('attachment transfer cannot replace a change to the file metadata', async () => {
    const db = new Memory(),
        peer = mock();
    db.prefs.upload = true;
    const file = make(4, 'old', { size: '4' });
    await db.save(file);
    let sends = 0;
    const server = async (op, data) => {
        if (op === 'attach') {
            sends++;
            await db.save(edit(file, { title: 'new' }));
            return { status: 200 };
        }
        return peer.call(op, data);
    };
    await run(db, server);
    assert.equal(db.get(file.id).title, 'new');
    await run(db, server);
    assert.equal(sends, 1);
    assert.equal(decode(peer.items.get(file.id), file.id).title, 'new');
});
test('a notebook rename survives a server timestamp refresh without losing extra fields', async () => {
    const { db, peer, original } = await syncedNote();
    const folder = db.get(original.f.parent_id);
    await db.save(edit(folder, { title: 'renamed' }));
    await peer.call('write', { id: folder.id, body: encode(edit(folder, {}, { icon: '1234' })) });
    await run(db, peer.call);
    assert.equal(db.get(folder.id).f.icon, '1234');
    assert.equal(decode(peer.items.get(folder.id), folder.id).title, 'renamed');
});
test('an open unchanged note accepts clock updates while keeping the editor active', async () => {
    const { db, id, peer, original } = await syncedNote();
    db.editing = () => true;
    await peer.call('write', { id, body: encode(edit(original, {}, { sync_time: '5000' })) });
    await run(db, peer.call);
    assert.deepEqual(db.prefs.unreadable, []);
    assert.equal(db.get(id).f.sync_time, '5000');
});
test('restoring an archived copy does not shield future remote deletes', async () => {
    const { db, peer, copy, remote } = await competingNotes();
    await db.resolveConflict(remote, copy, 'server');
    await db.save(edit(db.get(copy.id), {}, { deleted_time: '0' }));
    await run(db, peer.call);
    peer.items.delete(copy.id);
    peer.changes.push({ item_name: copy.id + '.md', type: 3 });
    await run(db, peer.call);
    assert.equal(db.get(copy.id), undefined);
});
test('shared conflict choices require matching active write permission at decision time', async () => {
    const { db, remote, copy } = await competingNotes();
    const shared = (r) => ({ ...r, writableShare: true, f: { ...r.f, share_id: 'team', is_shared: '1' } });
    const dest = shared(remote),
        source = shared(copy),
        folder = shared(db.get(remote.f.parent_id));
    await db.save(dest, source, folder);
    db.grants = new Set(['team']);
    assert.ok(db.conflictChoices(dest, source).includes('local'));
    db.grants.clear();
    assert.deepEqual(db.conflictChoices(dest, source), ['server']);
    await assert.rejects(db.resolveConflict(dest, source, 'local'));
    assert.equal(db.get(source.id), source);
});
test('concurrent title, body and task changes converge across delta, upload checks and reloads', async () => {
    let checks = 0;
    for (const delta of [true, false])
        for (const restart of [true, false])
            for (let left = 0; left < 8; left++)
                for (let right = 0; right < 8; right++) {
                    const { db, peer, id, original } = await syncedNote();
                    const version = (mask, who) =>
                        edit(
                            original,
                            {
                                title: mask & 1 ? who + ' title' : original.title,
                                body: mask & 2 ? who + ' body' : original.body,
                            },
                            mask & 4 ? { todo_due: who === 'local' ? '12' : '34' } : {},
                        );
                    const local = version(left, 'local'),
                        remote = version(right, 'remote');
                    await db.save(local);
                    if (restart) await db.save(JSON.parse(JSON.stringify(db.get(id))));
                    if (delta) await peer.call('write', { id, body: encode(remote) });
                    else peer.items.set(id, encode(remote));
                    await run(db, peer.call);
                    await run(db, peer.call);
                    const conflict = !!(left & right),
                        server = decode(peer.items.get(id), id);
                    const expected = (bit) => (conflict ? remote : left & bit ? local : remote);
                    assert.equal(
                        db.syncQueue().conflicts,
                        Number(conflict),
                        'local mask ' + left + ', remote mask ' + right,
                    );
                    assert.equal(server.title, expected(1).title);
                    assert.equal(server.body, expected(2).body);
                    assert.equal(server.f.todo_due, expected(4).f.todo_due);
                    if (conflict) assert.equal(db.all(1).find((n) => n.conflict === id).body, local.body);
                    checks++;
                }
    assert.equal(checks, 256);
});
test('a success response without a body never acts as a deletion', async () => {
    for (const body of [null, undefined, '']) {
        const { db, peer, id, original } = await syncedNote();
        peer.changes.push({ item_name: id + '.md', type: 2 });
        await assert.rejects(
            run(db, (op, data) => (op === 'read' ? { status: 200, body } : peer.call(op, data))),
            /paused/,
        );
        assert.equal(db.get(id), original);
        assert.deepEqual(db.prefs.unreadable, [id]);
        await run(db, peer.call);
        assert.deepEqual(db.prefs.unreadable, []);
    }
});
test('shared notes only rebase with a verified matching grant', async () => {
    for (const grant of [true, false]) {
        const { db, peer, id, original } = await syncedNote();
        const shared = edit(original, {}, { share_id: 'team', is_shared: '1' });
        peer.call.grants = async () => new Set(['team']);
        await peer.call('write', { id, body: encode(shared) });
        await run(db, peer.call);
        await db.change(id, 'Title', 'written with permission', 2);
        peer.call.grants = async () => new Set(grant ? ['team'] : []);
        peer.items.set(id, encode({ ...shared, f: { ...shared.f, sync_time: '1000' } }));
        if (grant) await run(db, peer.call);
        else await assert.rejects(run(db, peer.call), /read-only/);
        assert.equal(decode(peer.items.get(id), id).body, grant ? 'written with permission' : 'original');
        assert.equal(db.syncQueue().conflicts, 0);
    }
});

test('a new delta item missing on first read is retried without a second event', async () => {
    const db = new Memory(), peer = mock(), note = make(1, 'Delayed', {}, 'Still here');
    await peer.call('write', {id:note.id, body:encode(note)});
    await assert.rejects(run(db, (op, data) => op === 'read' ? {status:404} : peer.call(op,data)), /paused/);
    assert.deepEqual(db.prefs.unreadable, [note.id]);
    await run(db,peer.call);
    assert.equal(db.get(note.id).body,note.body);
    assert.deepEqual(db.prefs.unreadable, []);
});

test('expired cursor rescans from zero, including interrupted pages, without losing local notes', async () => {
    const db = new Memory(), peer = mock();
    const local = await db.notebook('Keep local');
    const one = make(2,'First'), two = make(2,'Second');
    for (const row of [one,two]) await peer.call('write',{id:row.id,body:encode(row)});
    db.prefs.cursor='expired';
    let interrupt=true;
    const call=async(op,data)=>{
        if(op!=='delta')return peer.call(op,data);
        if(data.cursor==='expired')return {status:400,code:'resyncRequired'};
        if(data.cursor==='next' && interrupt)throw Error('Offline');
        return {status:200,body:JSON.stringify(data.cursor==='next'
            ? {items:peer.changes.slice(1),cursor:'end'}
            : {items:peer.changes.slice(0,1),has_more:true,cursor:'next'})};
    };
    await assert.rejects(run(db,call),/Offline/);
    interrupt=false;
    await run(db,call);
    assert.equal(db.prefs.cursor,'end');
    for(const row of [local,one,two]) assert.equal(db.get(row.id).title,row.title);
});

test('rescan confirms absent items individually and preserves local edits on confirmed deletion', async () => {
    const {db, peer, id, original} = await syncedNote();
    await db.change(id, 'Title', 'unsent text', 2);
    peer.items.delete(id);
    const expired = db.prefs.cursor;
    const call = (op,data) => op !== 'delta' ? peer.call(op,data) :
        data.cursor === expired ? {status:400,code:'resyncRequired'} :
        {status:200,body:JSON.stringify({items:[],cursor:'done'})};
    await run(db,call);
    assert.ok(db.get(original.f.parent_id));
    assert.equal(db.all(1).find(r => r.conflict === id)?.body, 'unsent text');
    assert.equal(db.get(id), undefined);
});

test('a deferred deletion with a Markdown draft does not block other downloads', async () => {
    const {db, peer, id} = await syncedNote();
    const draft = {body:'still composing'};
    await db.configure({['draft.'+id]:draft});
    peer.items.delete(id);
    peer.changes.push({item_name:id+'.md',type:3});
    const folder = make(2,'Other notebook');
    await peer.call('write',{id:folder.id,body:encode(folder)});
    await assert.rejects(run(db,peer.call), /Markdown draft/);
    assert.equal(db.get(folder.id)?.title,folder.title);
    assert.deepEqual(db.prefs.deferredDeletes,[id]);
    assert.deepEqual(db.prefs['draft.'+id],draft);
    assert.ok(db.get(id));
    await db.configure({['draft.'+id]:null});
    await run(db,peer.call);
    assert.equal(db.get(id),undefined);
});

test('ordinary HTTP 400 and incomplete rescans cannot replace the saved cursor', async () => {
    const {db,peer} = await syncedNote();
    const saved = db.prefs.cursor;
    for (const code of ['other','resyncRequired']) {
        const call = (op,data) => op !== 'delta' ? peer.call(op,data) :
            data.cursor ? {status:400,code} : {status:200,body:'{"items":[]}'};
        await assert.rejects(run(db,call),code==='other'?/HTTP 400/:/cursor/);
        assert.equal(db.prefs.cursor,saved);
    }
});

test('a later update cancels a deferred deletion even if the restored note is temporarily unavailable', async () => {
    const {db, peer, id, original} = await syncedNote();
    db.editing = key => key === id;
    peer.items.delete(id);
    peer.changes.push({item_name:id+'.md',type:3});
    await assert.rejects(run(db,peer.call),/open note/);
    peer.changes.push({item_name:id+'.md',type:2});
    await assert.rejects(run(db,peer.call),/unavailable/);
    assert.deepEqual(db.prefs.deferredDeletes,[]);
    db.editing = () => false;
    await assert.rejects(run(db,peer.call),/unavailable/);
    assert.equal(db.get(id).body,original.body);
    peer.items.set(id,encode(original));
    await run(db,peer.call);
    assert.deepEqual(db.prefs.unreadable,[]);
});

test('portable Android exports skip code examples and include the actual attachment exactly once', async () => {
    const fs = require('node:fs');
    require('../../app/portable-format.js');
    const db = new Memory();
    const folder = await db.notebook('Export test');
    const picture = make(4,'Image.png',{mime:'image/png',size:'3'});
    const example = make(4,'Example.png',{mime:'image/png',size:'3'});
    await db.save(picture,example);
    const body = '~~~md\n![](:/'+example.id+')\n~~~~\n![](:/'+picture.id.toUpperCase()+')\n![](:/'+picture.id+')';
    const note = await db.note(folder.id,'Export',body,1);
    const reads = [];
    let onRead, packed = 0;
    const native = async (method,data) => {
        if (method === 'exists') { reads.push(data.id); await onRead?.(); return true; }
        packed++;
        assert.equal(method,'pack');
        return data.pkg;
    };
    const pack = new Function('lib','native','books','shared','nameOf','hash','Library','make','uid',
        fs.readFileSync(require.resolve('../web/portable.js'),'utf8')+'\nreturn pack;')(
        db,native,()=>[],()=>false,r=>r.title,hash,Library,make,()=>make(1).id);
    const exported = await pack([note]);
    assert.deepEqual(reads,[picture.id]);
    assert.deepEqual(exported.files.map(f=>f.id),[picture.id]);
    assert.equal(exported.notes[0].source,body);
    onRead = () => db.change(note.id,'Edited',body,1);
    await assert.rejects(pack([note]), /changed/);
    onRead = undefined;
    await assert.rejects(pack([note]), /changed/);
    assert.equal(packed,1);
});

test('a copy of a protected note is protected too', async () => {
    const lib = new Memory(), book = await lib.notebook('Book'), n = await lib.note(book.id, 'Secret', 'text', 1);
    const open = await lib.duplicate(n.id);
    assert.ok(!lib.protected(open));
    lib.prefs.locked = [n.id];
    await assert.rejects(lib.duplicate(n.id), /cannot be copied/);
    lib.unlocked = true;
    const copy = await lib.duplicate(n.id);
    assert.deepEqual([copy.title, copy.body, copy.f.parent_id], ['Secret copy', 'text', book.id]);
    const older = await lib.duplicate(n.id, { title: 'Before', body: 'old', format: 2 });
    assert.deepEqual([older.title, older.body, older.f.markup_language], ['Before', 'old', '2']);
    lib.unlocked = false;
    assert.ok(!lib.visible(copy));
    assert.ok(!lib.visible(older));
});

test('restored tags join existing ones in any case, once per note', async () => {
    const fs = require('node:fs');
    require('../../app/portable-format.js');
    const db = new Memory(), tag = make(5, 'Work');
    db.db = { commit: () => true };
    await db.save(tag);
    const restoreRows = new Function('make', 'uid', 'namespace', 'release',
        fs.readFileSync(require.resolve('../web/portable.js'), 'utf8') + '\nreturn restoreRows;')(
        make, () => make(1).id, 'x', () => {});
    const book = make(2).id, id = make(1).id;
    await restoreRows({ books: [{ id: book, title: 'B', parent: '' }], files: [], notes: [
        { id, title: 'N', books: [book], tags: ['work', 'Work', 'Trips'], language: 1, source: '' }] }, db);
    const note = db.all(1).find((n) => n.title === 'N');
    assert.deepEqual(db.tags(note.id).map((t) => t.title).sort(), ['Work', 'trips']);
    assert.equal(db.all(5).length, 2);
    assert.equal(db.all(6).length, 2);
});

test('per-note receipts survive saves and stay out of the Joplin item', async () => {
    const db = new Library(), peer = mock();
    const disk = new Map();
    db.db = {commit(data){for(const [id,json] of JSON.parse(data))disk.set(id,json);return true;}};
    db.prefs.upload = true;
    const b = await db.notebook('Events');
    const note = await db.note(b.id,'Activity','body',1);
    await run(db,peer.call);
    const log = JSON.parse(disk.get(note.id)).activity;
    assert.deepEqual(log.map(e=>e.action),['Upload confirmed','Saved locally']);
    assert.ok(!peer.items.get(note.id).includes('Upload confirmed'));
    await run(db,peer.call);
    const changed = edit(db.get(note.id),{body:'external'});
    await peer.call('write',{id:note.id,body:encode(changed)});
    await run(db,peer.call);
    assert.equal(db.get(note.id).activity[0].action,'Received from server');
});

test('automatic sync coalesces rapid resumes without delaying edits, retries or clock changes', () => {
    const source = require('node:fs').readFileSync(require.resolve('../web/background.js'), 'utf8');
    const prefs = { connected: true, upload: true, lastDownloadCheck: 10000 };
    const queue = { waiting: 0, paused: 0 };
    const due = new Function('location', 'lib', 'prefs', source + '\nreturn checkDue')(
        { hash: '' }, { syncQueue: () => queue }, prefs,
    );
    assert.equal(due(10001), false);
    assert.equal(due(69999), false);
    assert.equal(due(70000), true);
    assert.equal(due(9000), true);
    queue.waiting++;
    assert.equal(due(10001), true);
    queue.paused++;
    assert.equal(due(10001), false);
    prefs.error = 'offline';
    assert.equal(due(10001), true);
    prefs.connected = false;
    assert.equal(due(90000), false);
});

test('malformed final pages cannot advance the checkpoint or send local edits', async () => {
    const { db, peer, id } = await syncedNote();
    await db.change(id, 'Title', 'pending', 2);
    const saved = db.prefs.cursor;
    const original = peer.items.get(id);
    for (const page of [
        { items: [] }, { items: [], cursor: true }, { items: [], cursor: '  ' },
        { items: [], cursor: 'bad', has_more: 'false' },
        { items: [{}], cursor: 'bad' },
        { items: [{ item_name: id+'.md', type: 3.5 }], cursor: 'bad' },
        { items: [{ item_name: id+'.md', type: 3 }], cursor: saved },
    ]) {
        const call = (op, data) => op === 'delta' ? {status:200,body:JSON.stringify(page)} : peer.call(op,data);
        await assert.rejects(run(db, call), /cursor|page|change/);
        assert.equal(db.prefs.cursor, saved);
        assert.equal(peer.items.get(id), original);
        assert.equal(db.get(id).body, 'pending');
    }
    await run(db, peer.call);
    assert.equal(decode(peer.items.get(id), id).body, 'pending');
});

test('gateway retries are bounded and honor Retry-After', async () => {
    const db = new Memory(), peer = mock();
    for (const [reply, expected] of [[{status:502},2],[{status:504,retryAfter:'120'},1],[{status:429},1]]) {
        let calls = 0;
        await assert.rejects(run(db, (op,data) => {
            if (op !== 'delta') return peer.call(op,data);
            calls++;
            return reply;
        }), /HTTP/);
        assert.equal(calls,expected);
    }
    let tries = 0;
    await run(db,(op,data) => op === 'delta' && !tries++ ? {status:504} : peer.call(op,data));
    assert.equal(tries,2);
});

test('leaving during upload drains one late edit without an endless background loop', async () => {
    const source = require('node:fs').readFileSync(require.resolve('../web/background.js'), 'utf8');
    let runs = 0;
    const harness = new Function('location','prefs','lib','document','onRun',`
        const busy=false,locked=false,sheet={open:false},server={},syncIndicator=()=>{},refreshSyncPage=()=>{};
        const setTimeout=()=>0, clearTimeout=()=>{};
        async function synchronize(){ document.hidden=true; onRun(); scheduleSync(); }
        ${source}
        return () => automatic(false);
    `);
    for (const enabled of [true,false]) {
        runs=0;
        await harness({hash:''},{connected:true,lastDownloadCheck:10,backgroundSync:enabled,upload:true},
            {syncQueue:()=>({waiting:1,paused:0})},{hidden:false},()=>runs++)();
        assert.equal(runs, enabled ? 2 : 1);
    }
});

test('gateway failures during upload verification retry only the read and respect Retry-After', async () => {
    for (const limited of [false, true]) {
        const { db, peer, id } = await syncedNote();
        await db.change(id, 'Title', 'edited', 2);
        let puts = 0, confirmations = 0;
        const sync = run(db, (action, data) => {
            if (data?.id === id) {
                if (action === 'write') puts++;
                if (puts && action === 'read' && ++confirmations === 1)
                    return limited ? { status: 504, retryAfter: 30 } : { status: 502 };
            }
            return peer.call(action, data);
        });
        if (limited) {
            await assert.rejects(sync, /504/);
            assert.equal(confirmations, 1);
            assert.ok(db.get(id).dirty);
            await run(db, peer.call);
        } else {
            await sync;
            assert.equal(confirmations, 2);
        }
        assert.equal(puts, 1);
        assert.ok(!db.get(id).dirty);
        assert.equal(decode(peer.items.get(id), id).body, 'edited');
    }
});

test('independent plain lines reconcile with an undo entry, overlaps and markup stay manual', async () => {
    for (const [before, left, right, expected] of [
        ['one\ntwo','A\ntwo','one\nB','A\nB'],
        ['one\ntwo','A\ntwo','B\ntwo',null],
        ['**one**\ntwo','**A**\ntwo','**one**\nB',null],
        ['one\ntwo','A\ntwo','one\ntwo\nnew',null],
    ]) {
        const { db, peer, id, original } = await syncedNote(before, 1);
        await db.change(id, 'Title', left, 1);
        await peer.call('write', { id, body: encode(edit(original, { body: right })) });
        await run(db, peer.call);
        if (expected) {
            assert.equal(decode(peer.items.get(id), id).body, expected);
            assert.equal(db.get(id).history[0].body, left);
            assert.equal(db.syncQueue().conflicts,0);
        } else assert.equal(db.syncQueue().conflicts,1);
    }
});

test('removal review survives an interrupted page and invalidates approval on changed IDs', async () => {
    const db = new Memory(), peer = mock();
    const rows = Array.from({ length: 8 }, (_, i) => make(2,'Book '+i));
    for (const row of rows) await peer.call('write', { id: row.id, body: encode(row) });
    await run(db,peer.call);
    for (const row of rows.slice(0,6)) {
        peer.items.delete(row.id);
        peer.changes.push({ item_name: row.id+'.md',type:3 });
    }
    const interrupt = async (op,data) => {
        if (op !== 'delta') return peer.call(op,data);
        if (data.cursor === '11') throw Error('Simulated disconnect');
        return { status:200, body:JSON.stringify({items:peer.changes.slice(8,11),cursor:'11',has_more:true}) };
    };
    await assert.rejects(run(db,interrupt), /disconnect/);
    assert.equal(db.rows.size,8);
    assert.equal(db.prefs.held.length,3);
    await assert.rejects(run(db,peer.call),/Review 6/);
    assert.equal(db.rows.size,8);
    db.prefs.removalApproval = db.prefs.removalReview.digest;
    await peer.call('write',{id:rows[0].id,body:encode(rows[0])});
    await assert.rejects(run(db,peer.call),/Review 5/);
    assert.equal(db.rows.size,8);
    db.prefs.removalApproval = db.prefs.removalReview.digest;
    db.db = { snapshot: () => false };
    await assert.rejects(run(db,peer.call),/Recovery copy/);
    assert.equal(db.rows.size,8);
    db.db = { snapshot: () => true };
    await run(db,peer.call);
    assert.equal(db.rows.size,3);
    assert.equal(db.prefs.removalApproval,null);
});

test('storage and identity guards stop before the first sync request', async () => {
    const db = new Memory();
    const blocked = async () => { throw Error('Unexpected network call'); };
    db.db = { room: () => false };
    await assert.rejects(run(db,blocked),/Low storage/);
    db.db = { room: () => true };
    db.prefs.identity = 'original';
    blocked.identity = async () => 'different';
    await assert.rejects(run(db,blocked), /account changed/);
});

test('a failed SQLite commit preserves the edit journal for startup history', async () => {
    const { db, id } = await syncedNote();
    let pending;
    db.db = { journal: (key,value) => { pending = value; return true; } };
    db.save = () => { throw Error('Simulated disk failure'); };
    await assert.rejects(db.change(id,'new','typed text',2),/disk failure/);
    assert.equal(JSON.parse(pending).body,'typed text');
    assert.equal(db.get(id).body,'original');
    const records = [...db.rows.values(),db.prefs];
    global.StoragePort = {
        integrity: () => true,
        read: after => JSON.stringify(after ? [] : records.sort((a,b)=>a.id.localeCompare(b.id))),
        journals: () => '['+pending+']',
        journal: db.db.journal,
    };
    try {
        const restarted = new Memory();
        await restarted.init();
        assert.equal(restarted.get(id).history[0].body,'typed text');
        assert.equal(restarted.get(id).body,'original');
        assert.equal(pending,'');
        global.StoragePort.integrity = () => false;
        await assert.rejects(new Memory().init(),/Database check/);
    } finally { delete global.StoragePort; }
});

test('retries respect server limits and offline recovery suppresses automatic work', () => {
    const source = require('node:fs').readFileSync(require.resolve('../web/background.js'), 'utf8');
    const api = new Function('location','prefs',source+'\nreturn {checkDue, retryDelay};');
    const prefs = { connected:true, retryAt:3000 };
    const normal = api({hash:''},prefs);
    assert.equal(normal.checkDue(2500),false);
    assert.equal(normal.checkDue(4000),true);
    assert.equal(normal.retryDelay(1,'120'),120000);
    assert.ok(normal.retryDelay(4,null)>=120000);
    assert.equal(api({hash:'#safe'},prefs).checkDue(4000),false);
    prefs.removalReview = {count:9};
    assert.equal(normal.checkDue(4000),false);
});

test('three photo crops survive attachment index refreshes and a lost upload receipt', async () => {
    const photos = ['a','b','c'].map(c=>c.repeat(32));
    const markup = n => photos.map((key,i) =>
        '<img src=":/' + key + '"' + (i<n ? ' data-lon-framing="1,10000,0,1000000,1000000"' : '') + '>').join('');
    const {db,peer,id} = await syncedNote(markup(0));
    db.editing = () => true;
    const refresh = async index => {
        const remote = decode(peer.items.get(id),id);
        await peer.call('write',{id,body:encode(edit(remote,{},{
            extracted_resource_ids:photos.slice(index).concat(photos.slice(0,index)).join(','),
        }))});
    };
    await db.change(id,'Title',markup(1),2);
    await refresh(0);
    await run(db,peer.call);
    assert.equal(decode(peer.items.get(id),id).body,markup(1));
    await db.change(id,'Title',markup(2),2);
    await assert.rejects(run(db,async(op,data)=>{
        const result = await peer.call(op,data);
        if(op==='write' && data.id===id){
            await db.change(id,'Title',markup(3),2);
            await refresh(1);
            throw Error('Lost photo receipt');
        }
        return result;
    }), /Lost photo receipt/);
    await run(db,peer.call);
    assert.deepEqual(db.syncQueue(),{waiting:0,paused:0,conflicts:0});
    assert.equal(decode(peer.items.get(id),id).body,markup(3));
    assert.equal(db.get(id).f.extracted_resource_ids,[photos[1],photos[2],photos[0]].join(','));
});

test('different crops on two devices still preserve both photos', async () => {
    const image = angle => '<img src=":/' + 'a'.repeat(32) +
        '" data-lon-framing="' + angle + ',10000,0,1000000,1000000">';
    const { db, peer, id, original } = await syncedNote(image(0));
    await db.change(id, 'Title', image(1), 2);
    await peer.call('write', { id, body: encode(edit(original, { body: image(2) })) });
    await run(db,peer.call);
    await run(db,peer.call);
    assert.equal(db.syncQueue().conflicts,1);
    assert.equal(db.get(id).body,image(2));
    assert.equal(db.all(1).find(r=>r.conflict===id).body,image(1));
});

test('a crop made during a successful upload retains the refreshed attachment index', async () => {
    const key = 'a'.repeat(32);
    const photo = angle => '<img src=":/' + key +
        '" data-lon-framing="' + angle + ',10000,0,1000000,1000000">';
    const { db, peer, id, original } = await syncedNote(photo(0));
    await peer.call('write',{id,body:encode(edit(original,{},{extracted_resource_ids:''}))});
    await run(db,peer.call);
    await db.change(id,'Title',photo(1),2);
    let changed = false;
    await run(db,async(op,data)=>{
        const response = await peer.call(op,data);
        if(op==='write' && data.id===id && !changed){
            changed = true;
            const remote = decode(peer.items.get(id),id);
            await peer.call('write',{id,body:encode(edit(remote,{},{extracted_resource_ids:key}))});
            await db.change(id,'Title',photo(2),2);
        }
        return response;
    });
    await run(db,peer.call);
    assert.equal(decode(peer.items.get(id),id).body,photo(2));
    assert.equal(db.get(id).f.extracted_resource_ids,key);
});

test('personal Inbox precedes manual order without moving nested, shared or tag namesakes', () => {
    const {inboxFirst} = require('../web/model');
    const rows = [make(2,'Z'),make(2,'Inbox',{parent_id:'nested'}),make(2,'Inbox',{share_id:'shared'}),
        make(5,'Inbox'),make(2,'A'),make(2,'Inbox')];
    assert.deepEqual([...rows].sort(inboxFirst),[rows.at(-1),...rows.slice(0,-1)]);
});

test('tag lookup refreshes on committed links and never shows removed or duplicate tags', async () => {
    const db = new Library();
    let success = true;
    db.db = { commit: () => success };
    const tag = make(5,'project');
    const link = make(6,'',{note_id:'n',tag_id:tag.id});
    const copy = make(6,'',{...link.f});
    assert.deepEqual(db.tags('n'),[]);
    await db.save(tag,link,copy);
    assert.deepEqual(db.tags('n'),[tag]);
    await db.save({...tag,removed:true});
    assert.deepEqual(db.tags('n'),[]);
    await db.save(tag,{...link,removed:true});
    assert.deepEqual(db.tags('n'),[tag]);
    success = false;
    assert.throws(()=>db.save({id:copy.id,remove:true}),/Local save failed/);
    assert.deepEqual(db.tags('n'),[tag]);
    success = true;
    await db.save({id:copy.id,remove:true});
    assert.deepEqual(db.tags('n'),[]);
});

test('Trash, restore, move and edits only keep a copy when writing would be lost', async () => {
    const copies = new Set(['trash.text', 'move.removed', 'editMove.text', 'editMove.removed', 'editMove.trashed',
        'editTrash.text', 'editTrash.removed', 'restore.removed']);
    for (const shared of [false, true])
        for (const locked of [false, true])
            for (const local of ['trash', 'move', 'restore', 'editMove', 'editTrash'])
                for (const remote of ['clock', 'index', 'text', 'removed', 'trashed', 'moved'])
                    for (const delta of [true, false]) {
                        if (!delta && remote === 'removed') continue;
                        const name = local + '.' + remote,
                            detail = [name, shared, locked, delta].join(' ');
                        const db = new Memory(),
                            peer = mock();
                        db.prefs.upload = true;
                        const send = Object.assign((...a) => peer.call(...a), { grants: async () => new Set(['s1']) });
                        db.grants = new Set(['s1']);
                        const books = [];
                        for (const title of ['Home', 'Away', 'Other']) {
                            const book = await db.notebook(title);
                            if (shared) await db.save({ ...book, writableShare: true, f: { ...book.f, share_id: 's1' } });
                            books.push(db.get(book.id));
                        }
                        const [home, away, other] = books,
                            note = await db.note(home.id, 'Title', 'Base');
                        await run(db, send);
                        if (local === 'restore') {
                            await db.save(edit(db.get(note.id), {}, { deleted_time: '555' }));
                            await run(db, send);
                        }
                        if (locked) db.prefs.locked.push(home.id);
                        db.unlocked = true;
                        const synced = db.get(note.id);
                        if (local.startsWith('edit')) await db.change(note.id, 'Title', 'Unsent', 2);
                        const place = { trash: { deleted_time: '888' }, editTrash: { deleted_time: '888' },
                            move: { parent_id: away.id }, editMove: { parent_id: away.id }, restore: { deleted_time: '0' } };
                        await db.save(JSON.parse(JSON.stringify(edit(db.get(note.id), {}, place[local]))));
                        if (remote === 'removed') {
                            peer.items.delete(note.id);
                            peer.changes.push({ item_name: note.id + '.md', type: 3 });
                        } else {
                            const change = { clock: {}, text: {}, index: { extracted_resource_ids: home.id },
                                trashed: { deleted_time: '777' }, moved: { parent_id: other.id } };
                            const body = encode(edit(synced, remote === 'text' ? { body: 'Elsewhere' } : {}, change[remote]));
                            if (delta) await peer.call('write', { id: note.id, body });
                            else peer.items.set(note.id, body);
                        }
                        await run(db, send);
                        await run(db, send);
                        assert.equal(db.syncQueue().conflicts, copies.has(name) ? 1 : 0, detail);
                        assert.equal(db.syncQueue().waiting, 0, detail);
                        if (local.startsWith('edit')) assert.ok(db.all(1).some((r) => r.body === 'Unsent'), detail);
                        const row = db.get(note.id);
                        if (remote === 'text') assert.equal(row.body, 'Elsewhere', detail);
                        if (locked && row && !/move/i.test(local)) assert.ok(db.protected(row), detail);
                        if (copies.has(name) || !row) continue;
                        if (remote !== 'removed') {
                            const sent = decode(peer.items.get(note.id), note.id);
                            assert.equal(sent.f.parent_id, row.f.parent_id, detail);
                            assert.equal(sent.body, row.body, detail);
                        }
                        const trashed = local !== 'restore' && (/trash/i.test(local) || remote === 'trashed');
                        assert.equal(!!+row.f.deleted_time, trashed, detail);
                        assert.equal(row.f.parent_id, remote === 'moved' ? other.id : /move/i.test(local) ? away.id : home.id, detail);
                    }
});
test('notebook moves, names and Trash combine with other changes and never form a loop', async () => {
    const setup = async () => {
        const db = new Memory(), peer = mock();
        db.prefs.upload = true;
        const a = await db.notebook('A'), b = await db.notebook('B');
        await run(db, peer.call);
        return { db, peer, a: db.get(a.id), b: db.get(b.id) };
    };
    for (const fields of [{ parent_id: 'b' }, { deleted_time: '99' }]) {
        const { db, peer, a, b } = await setup();
        if (fields.parent_id) fields.parent_id = b.id;
        await db.save(edit(a, {}, fields));
        await peer.call('write', { id: a.id, body: encode(edit(a, { title: 'Renamed' })) });
        await run(db, peer.call);
        const sent = decode(peer.items.get(a.id), a.id);
        assert.equal(sent.title, 'Renamed');
        for (const key in fields) assert.equal(sent.f[key], fields[key]);
        assert.equal(db.syncQueue().waiting, 0);
    }
    const { db, peer, a, b } = await setup();
    await db.save(edit(a, {}, { parent_id: b.id }));
    await peer.call('write', { id: b.id, body: encode(edit(b, {}, { parent_id: a.id })) });
    await run(db, peer.call).catch(() => {});
    await run(db, peer.call).catch(() => {});
    const remote = new Map([a.id, b.id].map((id) => [id, decode(peer.items.get(id), id).f.parent_id]));
    assert.ok(!(remote.get(a.id) === b.id && remote.get(b.id) === a.id), 'server loop');
    assert.equal(db.get(a.id).f.parent_id, '');
    assert.equal(db.get(b.id).f.parent_id, a.id);
    assert.equal(db.syncQueue().waiting, 0);
});
test('an outage stops the upload pass early while one bad item does not', async () => {
    const setup = async () => {
        const db = new Memory(), peer = mock();
        db.prefs.upload = true;
        const folder = await db.notebook('F'), notes = [];
        await run(db, peer.call);
        await run(db, peer.call);
        for (let i = 0; i < 12; i++) notes.push(await db.note(folder.id, 'N' + i));
        return { db, peer, notes };
    };
    let { db, peer } = await setup(), reads = 0;
    await assert.rejects(run(db, async (action, data) => {
        if (action === 'read') { reads++; throw Error('Could not complete this action.'); }
        return peer.call(action, data);
    }), /Could not complete/);
    assert.equal(reads, 3);
    assert.equal(db.syncQueue().waiting, 12);
    for (const status of [401, 429, 503]) {
        let writes = 0;
        ({ db, peer } = await setup());
        const error = await run(db, async (action, data) => {
            if (action === 'write') { writes++; return { status, retryAfter: '90' }; }
            return peer.call(action, data);
        }).then(() => null, (e) => e);
        assert.equal(writes, 1, String(status));
        assert.equal(error.retryAfter, '90');
    }
    let notes;
    ({ db, peer, notes } = await setup());
    await assert.rejects(run(db, async (action, data) =>
        action === 'write' && data.id === notes[0].id ? { status: 500 } : peer.call(action, data)), /500/);
    assert.equal(db.syncQueue().waiting, 1);
});
test('an unreadable encrypted item does not stop other downloads', async () => {
    const db = new Memory(), other = new Memory(), peer = mock();
    other.prefs.upload = true;
    const folder = await other.notebook('F'), bad = await other.note(folder.id, 'Encrypted'), good = await other.note(folder.id, 'Plain');
    await run(other, peer.call);
    await assert.rejects(run(db, async (action, data) => {
        if (action === 'read' && data.id === bad.id)
            throw Object.assign(Error('Encrypted shared items require Joplin.'), { item: true });
        return peer.call(action, data);
    }), /1 item\(s\) paused/);
    assert.ok(db.get(good.id));
    assert.deepEqual(db.prefs.unreadable, [bad.id]);
    await run(db, peer.call);
    assert.ok(db.get(bad.id));
});
// Joplin Server 3.8 fills in blank numbers when it updates a stored item.
function normalized(wire) {
    return wire
        .replace(/^(is_conflict|is_todo|todo_due|todo_completed|order|is_shared):\s*$/gm, '$1: 0')
        .replace(/^(latitude|longitude):\s*$/gm, '$1: 0.00000000')
        .replace(/^altitude:\s*$/gm, 'altitude: 0.0000');
}
test('an upload the server returns with formatted numbers is confirmed', async () => {
    const db = new Memory(), peer = mock();
    db.prefs.upload = true;
    const server = (change = (v) => v) => async (action, data) => {
        const result = await peer.call(action, data);
        if (action === 'write') peer.items.set(data.id, change(normalized(data.body)));
        return result;
    };
    // The iPhone app leaves unused numbers blank when it creates a note.
    const folder = await db.notebook('F'), note = make(1, 'Note',
        { parent_id: folder.id, latitude: '', todo_due: '', order: '', is_conflict: '', is_shared: '' }, 'one');
    const wire = encode(note);
    assert.notEqual(wire, normalized(wire));
    await peer.call('write', { id: note.id, body: wire });
    await run(db, server());
    for (const body of ['two', 'three']) {
        await db.change(note.id, 'Note', body, 1);
        await run(db, server());
        assert.equal(db.syncQueue().waiting, 0);
        assert.equal(decode(peer.items.get(note.id), note.id).body, body);
        assert.equal(db.all().filter((r) => +r.f.is_conflict).length, 0);
    }
    // A number that really differs is still not accepted as our upload.
    await db.change(note.id, 'Note', 'four', 1);
    await assert.rejects(run(db, server((v) => v.replace('todo_due: 0', 'todo_due: 5'))), /paused/);
    assert.equal(db.syncQueue().waiting, 1);
});

require('../../app/portable-format.js');
test('reviewed moves copy only referenced files and preserve unrelated text across shares',async () => {
    const lib = new Memory(), home = await lib.notebook('Private');
    const shared = share => ({...make(2,share,{share_id:share,is_shared:'1'}),writableShare:true});
    const a = shared('a'), b = shared('b'), file = make(4,'Photo',{size:'3',mime:'image/png'});
    await lib.save(a,b,file);
    const note = await lib.note(home.id,'Move','<img src=":/'+file.id+'" data-resource-id="'+file.id+'"><code>:/'+file.id+'</code>');
    const grants = async () => new Set(['a','b']);
    const first = lib.reviewMove([note],a);
    assert.ok(first.crossing);
    await assert.rejects(first.commit(async()=>null), /access/);
    await assert.rejects(first.commit(grants,async()=>{throw Error('missing file')}), /missing/);
    let checks = 0;
    await assert.rejects(first.commit(async()=>++checks === 1 ? grants() : null,async()=>make(4).id),/access/);
    assert.equal(lib.get(note.id),note);
    assert.equal(lib.all(4).length,1);
    for (const dest of [a,b,home]) {
        const before = lib.get(note.id);
        const next = make(4).id;
        await lib.reviewMove([before],dest).commit(grants,async()=>next);
        const moved = lib.get(note.id);
        assert.equal(moved.f.parent_id,dest.id);
        assert.equal(moved.f.share_id,dest.f.share_id || '');
        assert.equal(moved.body,'<img src=":/'+next+'" data-resource-id="'+next+'"><code>:/'+file.id+'</code>');
        assert.equal(lib.get(next).f.share_id,moved.f.share_id);
        assert.equal(lib.get(file.id),file);
    }
    assert.throws(()=>lib.reviewMove([note],a),/writable/);
    const current = lib.get(note.id);
    const pending = lib.reviewMove([current],a);
    await lib.save(edit(current,{title:'New version'}));
    await assert.rejects(pending.commit(grants),/writable/);
    assert.equal(lib.get(note.id).f.parent_id,home.id);
});
test('a reviewed move syncs to a second Android library and back without a conflict',async()=>{
    const lib = new Memory(), other = new Memory(), peer = mock(), blobs = new Map();
    const call = async (op,data) => {
        if (op !== 'attach') return peer.call(op,data);
        blobs.set(data.id,data.share);
        return {status:200};
    };
    call.grants = async()=>new Set(['shared']);
    lib.prefs.upload = true;
    const home = await lib.notebook('Home');
    const shared = {...make(2,'Team',{share_id:'shared',is_shared:'1'}),writableShare:true};
    await lib.save(shared);
    const file = make(4,'Scan.png',{mime:'image/png',size:'3'});
    await lib.save(file);
    const note = await lib.note(home.id,'Move','<img src=":/'+file.id+'">');
    await run(lib,call);
    await run(other,call);
    for (const dest of [shared,home]) {
        const copy = make(4).id;
        await lib.reviewMove([lib.get(note.id)],lib.get(dest.id)).commit(call.grants,async()=>copy);
        await run(lib,call);
        await run(other,call);
        assert.equal(blobs.get(file.id),'');
        assert.equal(blobs.get(copy),dest.f.share_id || '');
        assert.equal(other.get(note.id).body,'<img src=":/'+copy+'">');
        assert.equal(other.get(note.id).f.parent_id,dest.id);
        assert.equal(other.get(note.id).f.share_id || '',dest.f.share_id || '');
        assert.equal(lib.get(note.id).dirty,false);
        assert.equal(other.all(1).length,1);
    }
});
