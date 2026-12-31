// Real clients against a disposable Joplin Server. See tests/server/README.md.
// node tests/server/scenarios.cjs [filter] [--random=runs] [--seed=n]
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const c = require('./clients.cjs');
const pairs = [['ios', 'mac'], ['ios', 'android'], ['mac', 'android'], ['ios', 'ios'], ['mac', 'mac'], ['android', 'android']];
const trio = ['ios', 'mac', 'android'];

const attempt = (client) => client.call('sync').then(() => null, (e) => e.message);
const zero = (v) => !v || !Number(v);
async function view(client) {
    const d = await client.call('dump'), known = new Set(d.items.map((r) => r.id)), exists = (id) => known.has(id);
    const rows = d.items.filter((r) => [1, 2, 5, 6].includes(r.type) && zero(r.fields.is_conflict))
        .filter((r) => !(r.type === 2 && r.title.startsWith('LotsOfNotes Organization')) && !(r.fields.user_data || '').includes('"catalog"'))
        // The iPhone keeps an empty notebook for recovered drafts to itself.
        .filter((r) => !(r.type === 2 && r.title === 'Recovered drafts' && !d.items.some((x) => x.fields.parent_id === r.id && zero(x.fields.is_conflict))))
        .map((r) => [r.type, r.id, r.title, r.body.replace(/\n+$/, ''), r.fields.parent_id || '', zero(r.fields.deleted_time) ? '' : 'trash',
            r.fields.share_id || '', r.fields.note_id || '', r.fields.tag_id || ''].join('|')).sort();
    return { rows, waiting: d.waiting, conflicts: d.conflicts, dump: d, copies: d.items.filter((r) => r.type === 1 && !zero(r.fields.is_conflict)),
        // A pin outlives a deleted note in the shared settings. Compare the ones people can see.
        marks: JSON.stringify([d.pinned.filter(exists).sort(), d.starred.filter(exists).sort(), Object.entries(d.covers).filter(([id]) => exists(id)).sort()]) };
}
// Sync in turns until every client shows the same library with nothing waiting.
async function converge(clients, limit = 8) {
    let views, errors;
    for (let round = 1; round <= limit; round++) {
        errors = [];
        for (const client of clients) {
            let error = await attempt(client);
            // The Mac asks before it applies or sends many removals. A person confirms them.
            if (/Bulk deletion/.test(error)) { await client.call('approve'); error = await attempt(client); }
            errors.push(error);
        }
        views = [];
        for (const client of clients) views.push(await view(client));
        if (round > 1 && errors.every((e) => !e) && views.every((v) => !v.waiting && v.marks === views[0].marks &&
            v.rows.join('\n') === views[0].rows.join('\n'))) {
            for (const [i, v] of views.entries()) {
                const known = new Set(v.dump.items.map((r) => r.id));
                const lost = v.dump.items.filter((r) => r.type < 3 && r.fields.parent_id && !known.has(r.fields.parent_id));
                assert.equal(lost.length, 0, clients[i].kind + ' has items without a notebook: ' + lost.map((r) => r.title + ' ' + r.body));
            }
            return { views, round };
        }
    }
    const difference = views.map((v, i) => clients[i].kind + ' waiting ' + v.waiting + ' error ' + errors[i] + ' marks ' + v.marks + '\n  ' +
        v.rows.filter((r) => !views.every((o) => o.rows.includes(r))).join('\n  ')).join('\n');
    throw Error('Did not converge after ' + limit + ' rounds\n' + difference);
}
const get = async (client, id) => (await client.call('dump')).items.find((r) => r.id === id);
// Everything a person wrote must still be readable somewhere.
async function kept(clients, ...texts) {
    const all = [];
    for (const client of clients) for (const r of (await client.call('dump')).items) all.push(r.title + '\n' + r.body);
    for (const text of texts) assert.ok(all.some((t) => t.includes(text)), 'Lost: ' + text);
}
async function start(kinds) {
    const login = await c.account('person'), clients = [];
    clients.push(await c[kinds[0]](login));
    const a = clients[0], home = await a.call('book', { text: 'Home' }), away = await a.call('book', { text: 'Away' });
    const note = await a.call('note', { parent: home, title: 'Note', text: '<p>one</p><p>two</p><p>three</p>' });
    await a.call('sync');
    for (const kind of kinds.slice(1)) clients.push(await c[kind](login));
    await converge(clients);
    return { login, clients, a, b: clients[1], home, away, note };
}
const noCopies = ({ views }) => assert.deepEqual(views.map((v) => v.conflicts), views.map(() => 0), 'needless conflict copy');

const scenarios = {
    async 'edits in turn'({ clients, note }) {
        for (let i = 0; i < 6; i++) {
            const client = clients[i % clients.length];
            await client.call('edit', { id: note, text: '<p>edit ' + i + '</p>' });
            assert.equal(await attempt(client), null);
            for (const other of clients) assert.equal(await attempt(other), null);
        }
        noCopies(await converge(clients));
        assert.match((await get(clients[0], note)).body, /edit 5/);
    },
    async 'fast edits on one device while the other reads'({ clients, a, note }) {
        for (let i = 0; i < 8; i++) {
            await a.call('edit', { id: note, text: '<p>typing ' + i + '</p>' });
            const running = attempt(a);
            await a.call('edit', { id: note, text: '<p>typing ' + i + ' more</p>' }).catch(() => {});
            await running;
            await attempt(clients[1]);
        }
        noCopies(await converge(clients));
        assert.match((await get(clients[1], note)).body, /typing 7 more/);
    },
    async 'offline edits to the same note keep both texts'({ clients, a, b, note }) {
        await a.call('edit', { id: note, text: '<p>written by first</p>' });
        await b.call('edit', { id: note, text: '<p>written by second</p>' });
        await converge(clients);
        await kept(clients, 'written by first', 'written by second');
        // Repeated passes never add copies of copies.
        const before = (await view(a)).conflicts + (await view(b)).conflicts;
        assert.ok(before <= 1, 'copies: ' + before);
        for (let i = 0; i < 3; i++) await converge(clients);
        assert.equal((await view(a)).conflicts + (await view(b)).conflicts, before);
    },
    async 'title on one device, text on the other'({ clients, a, b, note }) {
        await a.call('edit', { id: note, title: 'Renamed' });
        await b.call('edit', { id: note, text: '<p>body changed</p>' });
        await converge(clients);
        await kept(clients, 'Renamed', 'body changed');
    },
    async 'move on one device, edit on the other'({ clients, a, b, note, away }) {
        await a.call('move', { id: note, parent: away });
        await b.call('edit', { id: note, text: '<p>edited meanwhile</p>' });
        await converge(clients);
        await kept(clients, 'edited meanwhile');
    },
    async 'Trash on one device, edit on the other'({ clients, a, b, note }) {
        await a.call('trash', { id: note });
        await b.call('edit', { id: note, text: '<p>edited while trashed</p>' });
        await converge(clients);
        await kept(clients, 'edited while trashed');
    },
    async 'deleting a recovered copy stays deleted'({ clients, a, b, note }) {
        await a.call('edit', { id: note, text: '<p>left</p>' });
        await b.call('edit', { id: note, text: '<p>right</p>' });
        await converge(clients);
        for (const client of clients) {
            for (const copy of (await view(client)).copies) {
                await client.call('trash', { id: copy.id });
                assert.equal(await attempt(client), null);
            }
        }
        noCopies(await converge(clients));
        for (const client of clients) await client.call('empty').catch((e) => { if (!/empty|nothing|unavailable/i.test(e.message)) throw e; });
        noCopies(await converge(clients));
        for (const client of clients) assert.equal((await view(client)).copies.length, 0);
    },
    async 'Trash, restore and permanent deletion travel'({ clients, a, b, note }) {
        await a.call('trash', { id: note }); await converge(clients);
        assert.ok(!zero((await get(b, note)).fields.deleted_time));
        await b.call('restore', { id: note }); await converge(clients);
        assert.ok(zero((await get(a, note)).fields.deleted_time));
        await a.call('trash', { id: note }); await converge(clients);
        await b.call('empty'); noCopies(await converge(clients));
        for (const client of clients) assert.equal(await get(client, note), undefined);
    },
    async 'notebooks: rename, nest and crossed moves'({ clients, a, b, home, away, note }) {
        await a.call('renameBook', { id: home, text: 'Renamed home' });
        await b.call('moveBook', { id: home, parent: away });
        await converge(clients);
        await b.call('moveBook', { id: home, parent: '' }); await converge(clients);
        await a.call('moveBook', { id: home, parent: away });
        await b.call('moveBook', { id: away, parent: home });
        await converge(clients);
        for (const client of clients) {
            const seen = new Set();
            for (let id = (await get(client, note)).fields.parent_id; id; id = (await get(client, id))?.fields.parent_id || '') {
                assert.ok(!seen.has(id), client.kind + ' has a notebook loop'); seen.add(id);
            }
        }
    },
    async 'tags, pins, stars and covers combine'({ clients, a, b, home, away, note }) {
        await a.call('tag', { id: note, tags: ['alpha'] });
        await b.call('pin', { id: note });
        noCopies(await converge(clients));
        await a.call('star', { id: note }); await b.call('cover', { id: home, text: 'ocean' });
        await a.call('cover', { id: away, text: 'forest' });
        const { views } = await converge(clients);
        for (const v of views) {
            assert.deepEqual(v.dump.pinned, [note]); assert.deepEqual(v.dump.starred, [note]);
            assert.equal(v.dump.covers[home], 'ocean'); assert.equal(v.dump.covers[away], 'forest');
            assert.equal(v.rows.filter((r) => r.startsWith('6|')).length, 1);
        }
        await b.call('pin', { id: note, on: false });
        for (const v of (await converge(clients)).views) assert.deepEqual(v.dump.pinned, []);
    },
    async 'the same tag added on both devices'({ clients, a, b, note }) {
        await a.call('tag', { id: note, tags: ['same'] }); await b.call('tag', { id: note, tags: ['same'] });
        await converge(clients); await converge(clients);
    },
    async 'three photos, then crops, arrive with their original bytes'({ clients, a, b, note }) {
        const files = [];
        for (let i = 0; i < 3; i++) {
            const file = path.join(c.work, 'photo-' + note.slice(0, 6) + i + '.txt');
            fs.writeFileSync(file, 'photo ' + i + ' ' + 'x'.repeat(1000 * (i + 1)));
            files.push([await a.call('attach', { id: note, text: file }), fs.readFileSync(file)]);
        }
        const body = (crop) => '<p>photos</p>' + files.map(([id], i) =>
            '<p><img src=":/' + id + '"' + (crop > i ? ' data-lon-framing="1,' + (i + 1) + ',2,3,4"' : '') + '></p>').join('');
        await a.call('edit', { id: note, text: body(0) });
        const running = attempt(a);
        for (let i = 1; i <= 3; i++) await a.call('edit', { id: note, text: body(i) }).catch(() => a.call('edit', { id: note, text: body(i) }));
        await running;
        for (let i = 0; i < 2; i++) { await attempt(a); await attempt(b); }
        noCopies(await converge(clients));
        assert.equal((await get(b, note)).body, body(3));
        for (const [id, bytes] of files) for (const client of clients)
            assert.deepEqual(Buffer.from(await client.call('fetch', { id }), 'base64'), bytes, client.kind);
    },
    async 'a process killed during sync loses nothing'({ clients, a, note, home }) {
        await a.call('edit', { id: note, text: '<p>before the crash</p>' });
        for (let i = 0; i < 6; i++) await a.call('note', { parent: home, title: 'Extra ' + i, text: '<p>extra ' + i + '</p>' });
        const running = attempt(a);
        await new Promise((done) => setTimeout(done, 25));
        await a.crash(); await running;
        await a.call('edit', { id: note, text: '<p>after the crash</p>' });
        noCopies(await converge(clients));
        await kept(clients.slice(1), 'after the crash', ...Array.from({ length: 6 }, (_, i) => 'extra ' + i));
    },
};
// Joplin Server ends one session. The app must keep edits and explain itself.
const singles = {
    async 'expired session keeps edits'(kind) {
        const { login, clients, a, note } = await start([kind, 'android']);
        await a.call('edit', { id: note, text: '<p>while signed out</p>' });
        await c.expire(login);
        assert.ok(await attempt(a), 'an expired session was reported as success');
        assert.equal((await view(a)).waiting, 1);
        for (const client of clients)
            await (client.kind === 'android' ? client.connect(login) : client.call('connect', { url: c.url, ...login }));
        noCopies(await converge(clients));
        await kept(clients.slice(1), 'while signed out');
        for (const client of clients) client.close();
    },
};

singles['offline work and an offline start recover'] = async (kind) => {
    const login = await c.account('person'), line = await c.link();
    const a = await c[kind]({ ...login, url: line.url }), b = await c.android(login);
    const home = await a.call('book', { text: 'Home' }), note = await a.call('note', { parent: home, title: 'Note', text: '<p>one</p>' });
    await converge([a, b]);
    line.cut();
    await a.call('edit', { id: note, text: '<p>offline one</p>' });
    assert.ok(await attempt(a), 'an offline pass was reported as success');
    await a.crash();
    assert.ok(await attempt(a)); assert.ok(await attempt(a));
    await a.call('edit', { id: note, text: '<p>offline two</p>' });
    line.restore();
    noCopies(await converge([a, b]));
    await kept([b], 'offline two');
    // Dropping the connection at random points never duplicates or loses anything.
    for (let i = 0; i < 5; i++) {
        await a.call('edit', { id: note, text: '<p>cut ' + i + '</p>' });
        await a.call('note', { parent: home, title: 'During cut ' + i, text: '<p>during cut ' + i + '</p>' });
        const running = attempt(a);
        await new Promise((done) => setTimeout(done, 5 + i * 12));
        line.cut(); await running; line.restore();
    }
    const { views } = await converge([a, b]);
    noCopies({ views });
    assert.equal(views[0].rows.filter((r) => r.startsWith('1|')).length, 6);
    await kept([b], 'cut 4', ...Array.from({ length: 5 }, (_, i) => 'during cut ' + i));
    a.close(); line.close();
};

singles['a real note in the recovery notebook reaches other devices'] = async (kind) => {
    if (kind !== 'ios') return;
    const { clients, a, b, home, note } = await start(['ios', 'android']);
    await a.call('edit', { id: note, text: '<p>unsent draft</p>' });
    await b.call('trash', { id: note }); await b.call('trashBook', { id: home }); await attempt(b); await b.call('empty'); await attempt(b);
    await attempt(a); await attempt(a);
    const folder = (await a.call('dump')).items.find((r) => r.title === 'Recovered drafts');
    assert.ok(folder); await kept([a], 'unsent draft');
    await a.call('note', { parent: folder.id, title: 'Mine', text: '<p>placed in recovery</p>' });
    await converge(clients);
    assert.ok(await get(b, folder.id));
    for (const client of clients) client.close();
};

singles['a slow file finishes and a dead connection stops'] = async (kind) => {
    if (kind !== 'ios') return;
    const login = await c.account('person'), line = await c.link();
    // Five seconds without any data counts as stalled. The transfer takes longer.
    const slow = { ...login, url: line.url };
    Object.defineProperty(slow, 'env', { value: { LOTS_STALL: '5' } });
    const a = await c.ios(slow), b = await c.android(login);
    const home = await a.call('book', { text: 'Home' }), note = await a.call('note', { parent: home, title: 'Note', text: '<p>one</p>' });
    const file = path.join(c.work, 'large-' + note.slice(0, 6) + '.txt');
    fs.writeFileSync(file, Buffer.alloc(12e6, 'slow file '));
    const id = await a.call('attach', { id: note, text: file });
    await a.call('edit', { id: note, text: '<p><a href=":/' + id + '">file</a></p>' });
    line.rate = 1.2e6;
    const began = Date.now();
    assert.equal(await attempt(a), null);
    assert.ok(Date.now() - began > 8000, 'the transfer was not slow enough to test');
    line.rate = 0;
    noCopies(await converge([a, b]));
    assert.equal(Buffer.from(await b.call('fetch', { id }), 'base64').length, 12e6);
    await a.call('edit', { id: note, text: '<p>while frozen</p>' });
    line.frozen = true;
    const start = Date.now();
    assert.match(await attempt(a), /./);
    assert.ok(Date.now() - start < 12000, 'the stalled pass did not stop');
    line.frozen = false;
    noCopies(await converge([a, b]));
    await kept([b], 'while frozen');
    a.close(); line.close();
};

singles['server errors never lose or repeat work'] = async (kind) => {
    const login = await c.account('person'), codes = [500, 502, 503, 429];
    let on = false, n = 0;
    // One request in four fails. Half of those were already carried out.
    const door = await c.gateway((request) => on && !request.url.includes('sessions') && ++n % 4 === 0
        ? { status: codes[(n / 4) % 4], after: n % 8 === 0 } : null);
    const a = await c[kind]({ ...login, url: door.url }), b = await c.android(login);
    const home = await a.call('book', { text: 'Home' }), note = await a.call('note', { parent: home, title: 'Note', text: '<p>one</p>' });
    await converge([a, b]);
    on = true;
    for (let i = 0; i < 6; i++) {
        await a.call('edit', { id: note, text: '<p>during errors ' + i + '</p>' });
        await a.call('note', { parent: home, title: 'New ' + i, text: '<p>new ' + i + '</p>' });
        const error = await attempt(a), waiting = (await view(a)).waiting;
        assert.ok(error || !waiting, 'a pass with ' + waiting + ' waiting changes was reported as success');
    }
    assert.ok(door.state.failed > 4, 'too few errors to test: ' + door.state.failed);
    on = false;
    await new Promise((done) => setTimeout(done, 1500));
    const { views } = await converge([a, b], 12);
    noCopies({ views });
    assert.equal(views[0].rows.filter((r) => r.startsWith('1|')).length, 7);
    await kept([b], 'during errors 5', ...Array.from({ length: 6 }, (_, i) => 'new ' + i));
    a.close(); door.close();
};

async function shared(kinds, line) {
    const [ownerLogin, guestLogin] = [await c.account('owner'), await c.account('guest')];
    const owner = await c[kinds[0]](ownerLogin);
    if (line) Object.defineProperty(guestLogin, 'url', { value: line.url, enumerable: true });
    const guest = await c[kinds[1]](guestLogin);
    const book = await owner.call('book', { text: 'Shared' }), note = await owner.call('note', { parent: book, title: 'Plan', text: '<p>plan</p>' });
    await owner.call('sync');
    await owner.call('invite', { id: book, text: guestLogin.email });
    await owner.call('sync');
    await guest.call('accept');
    // The server shares existing items in the background.
    for (let i = 0; i < 30 && !(await get(guest, note)); i++) { await new Promise((d) => setTimeout(d, 1000)); await attempt(owner); await attempt(guest); }
    assert.ok(await get(guest, note), 'the shared note never arrived');
    return { owner, guest, book, note, ownerLogin, guestLogin };
}
async function settle(clients, id, text) {
    for (let i = 0; i < 12; i++) {
        for (const client of clients) await attempt(client);
        const rows = await Promise.all(clients.map((x) => get(x, id)));
        if (rows.every((r) => r?.body.includes(text))) return rows;
        await new Promise((d) => setTimeout(d, 500));
    }
    throw Error('The shared edit did not arrive');
}
async function sharing(kinds) {
    const { owner, guest, note } = await shared(kinds);
    await guest.call('edit', { id: note, text: '<p>from the guest</p>' }); await settle([guest, owner], note, 'from the guest');
    await owner.call('edit', { id: note, text: '<p>from the owner</p>' }); await settle([owner, guest], note, 'from the owner');
    await owner.call('edit', { id: note, text: '<p>offline owner</p>' }); await guest.call('edit', { id: note, text: '<p>offline guest</p>' });
    for (let i = 0; i < 5; i++) { await attempt(owner); await attempt(guest); }
    await kept([owner, guest], 'offline owner', 'offline guest');
    const [x, y] = [await view(owner), await view(guest)];
    assert.equal(x.waiting + y.waiting, 0);
    assert.equal((await get(owner, note)).body, (await get(guest, note)).body);
    owner.close(); guest.close();
}

// The owner removes a member through the same server routes as the apps.
async function member(login) {
    const id = (await (await c.api('', 'POST', 'sessions', { email: login.email, password: login.password })).json()).id;
    const share = (await (await c.api(id, 'GET', 'shares')).json()).items.find((s) => s.type === 3);
    const row = (await (await c.api(id, 'GET', 'shares/' + share.id + '/users')).json()).items[0];
    const reply = await c.api(id, 'DELETE', 'share_users/' + row.id);
    assert.ok(reply.ok, await reply.text());
}
async function viewOnly(kinds) {
    const line = await c.link();
    line.viewOnly = true;
    const { owner, guest, note, guestLogin } = await shared(kinds, line);
    await attempt(guest);
    await assert.rejects(guest.call('edit', { id: note, text: '<p>not allowed</p>' }), 'a view-only guest could edit');
    await owner.call('edit', { id: note, text: '<p>owner update</p>' });
    await settle([owner, guest], note, 'owner update');
    // Access can end while an edit is still waiting to be sent.
    line.viewOnly = false;
    await attempt(guest); await attempt(guest);
    const home = await guest.call('book', { text: 'Private' });
    await guest.call('edit', { id: note, text: '<p>typed before access changed</p>' });
    line.viewOnly = true;
    const mine = await guest.call('note', { parent: home, title: 'Own', text: '<p>own note</p>' });
    for (let i = 0; i < 3; i++) { await attempt(guest); await attempt(owner); }
    await kept([guest], 'typed before access changed', 'own note');
    // This server accepts every edit, so only the client's own check stops it.
    // Joplin on the Mac leaves that to the server, which refuses it on Joplin Cloud.
    if (guest.kind !== 'mac') assert.match((await get(owner, note)).body, /owner update/);
    const session = await (await c.api('', 'POST', 'sessions', { email: guestLogin.email, password: guestLogin.password })).json();
    assert.match(await (await c.api(session.id, 'GET', 'items/root:/' + mine + '.md:/content')).text(), /own note/, 'private work was held back');
    owner.close(); guest.close(); line.close();
}
async function removed(kinds) {
    const { owner, guest, note, ownerLogin } = await shared(kinds);
    const home = await guest.call('book', { text: 'Private' });
    await guest.call('note', { parent: home, title: 'Own', text: '<p>own note</p>' });
    await attempt(guest);
    await guest.call('edit', { id: note, text: '<p>unsent when removed</p>' });
    await member(ownerLogin);
    for (let i = 0; i < 4; i++) { await attempt(guest); await attempt(owner); await new Promise((d) => setTimeout(d, 300)); }
    await kept([guest], 'unsent when removed', 'own note');
    assert.match((await get(owner, note)).body, /plan/, 'the owner lost the shared note');
    const v = await view(guest);
    assert.ok(v.conflicts <= 1, 'copies ' + v.conflicts);
    for (let i = 0; i < 3; i++) await attempt(guest);
    assert.equal((await view(guest)).conflicts, v.conflicts);
    owner.close(); guest.close();
}

// Another app turns on encryption. Every client then reads and writes encrypted items.
async function encrypted(kinds) {
    const { login, clients, a, home, note } = await start(kinds), password = 'Fixture 🔑 e\u0301', phone = clients.filter((x) => x.kind !== 'mac');
    const file = path.join(c.work, 'secret-' + process.pid + '-' + Date.now() + '.txt'), bytes = Buffer.from('secret file '.repeat(9000));
    fs.writeFileSync(file, bytes);
    const session = await c.encrypt(login, password);
    const stored = async () => {
        const items = new Map();
        let cursor = '', page;
        do {
            page = await (await c.api(session, 'GET', 'items/root:/:/children' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''))).json();
            for (const { name } of page.items) if (/^[0-9a-f]{32}\.md$|^\.resource\//.test(name))
                items.set(name, Buffer.from(await (await c.api(session, 'GET', 'items/root:/' + name + ':/content')).arrayBuffer()).toString('latin1'));
            cursor = page.cursor;
        } while (page.has_more);
        return items;
    };
    try {
        // Locked phones keep edits and send nothing readable.
        for (const client of phone) {
            const id = await client.call('note', { parent: home, title: 'secret before unlocking', text: '<p>secret waiting</p>' });
            assert.match(await attempt(client), /unlock|password|encrypt/i);
            assert.ok(!(await stored()).has(id + '.md'));
        }
        for (const client of clients) {
            if (client.kind === 'mac') await attempt(client);
            else if (client.kind === 'ios') await assert.rejects(client.call('unlock', { text: 'wrong' }));
            await client.call('unlock', { text: password });
        }
        noCopies(await converge(clients));
        for (const [i, client] of clients.entries()) {
            const id = await client.call('note', { parent: home, title: 'secret ' + i, text: '<p>secret text ' + i + ' é 🌙</p>' });
            const attached = await client.call('attach', { id, text: file });
            if (client.kind !== 'mac') await client.call('edit', { id, text: '<p>secret text ' + i + ' é 🌙</p><p><a href=":/' + attached + '">f</a></p>' });
            await client.call('tag', { id, tags: ['secret tag'] });
            await client.call('pin', { id });
            noCopies(await converge(clients));
            for (const other of clients) {
                assert.match((await get(other, id)).body, /é 🌙/);
                assert.ok(await other.call('fetch', { id: attached }) === bytes.toString('base64'), other.kind + ' read a different file');
            }
            await clients[(i + 1) % clients.length].call('edit', { id, title: 'secret renamed ' + i });
            noCopies(await converge(clients));
        }
        await a.call('edit', { id: note, text: '<p>secret left</p>' });
        await clients[1].call('edit', { id: note, text: '<p>secret right</p>' });
        await converge(clients);
        await kept(clients, 'secret left', 'secret right');
        // The keys are not saved. A restarted phone waits for the password.
        for (const client of phone) {
            await client.crash();
            await client.call('edit', { id: note, text: '<p>secret after restart ' + client.kind + '</p>' });
            assert.match(await attempt(client), /unlock|password|encrypt/i);
            await client.call('unlock', { text: password });
            await converge(clients);
        }
        const items = await stored();
        for (const [name, text] of items) assert.ok(!text.includes('secret'), 'Readable on the server: ' + name + ' ' + text.slice(0, 60));
        // Joplin encrypts the older notes again. The phones encrypt what they change.
        if (kinds.includes('mac')) for (const [name, text] of items) if (/^type_: 1$/m.test(text)) assert.match(text, /encryption_applied: 1/, name);
    } finally { for (const client of clients) client.close(); }
}

// Random work with random syncing. Text carries a unique mark, so any loss shows.
async function random(kinds, seed, opts = {}) {
    let n = seed >>> 0;
    const next = (limit) => { n = (Math.imul(n ^ (n >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return n % limit; };
    const { clients, home, away, note } = await start(kinds);
    const log = [], notes = [note], books = [home, away];
    const act = async (client, op, data) => {
        try { const value = await client.call(op, data); log.push(client.path?.split('/').pop() + ' ' + op + ' ' + JSON.stringify(data)); return value; }
        catch (error) { log.push('refused ' + op + ' ' + error.message); }
    };
    try {
        for (let step = 0; step < 40; step++) {
            const client = clients[next(clients.length)], id = notes[next(notes.length)], book = books[next(books.length)];
            switch (next(opts.deletes ? 14 : 12)) {
                case 0: case 1: case 2: await act(client, 'edit', { id, text: '<p>mark ' + step + ' by ' + client.kind + '</p>' }); break;
                case 3: await act(client, 'edit', { id, title: 'title ' + step }); break;
                case 4: await act(client, 'move', { id, parent: book }); break;
                case 5: await act(client, 'trash', { id }); break;
                case 6: await act(client, 'restore', { id }); break;
                case 7: { const made = await act(client, 'note', { parent: book, title: 'new ' + step, text: '<p>new ' + step + '</p>' }); if (made) notes.push(made); break; }
                case 8: await act(client, next(2) ? 'pin' : 'star', { id, on: !!next(2) }); break;
                case 9: await act(client, 'moveBook', { id: books[next(2)], parent: next(2) ? books[next(2)] : '' }); break;
                case 12: if (!next(3)) { const extra = await act(client, 'book', { text: 'Extra ' + step }); if (extra) books.push(extra); }
                    else if (books.length > 2 && !next(2)) await act(client, 'trashBook', { id: books[2 + next(books.length - 2)] }); break;
                case 13: if (!next(3)) await act(client, 'empty', {}); break;
                default: log.push(client.kind + ' sync ' + await attempt(client));
            }
        }
        const { views } = await converge(clients, 12);
        // Later passes change nothing and create nothing.
        const copies = views.map((v) => v.conflicts), again = await converge(clients);
        assert.deepEqual(again.views.map((v) => v.conflicts), copies);
        assert.deepEqual(again.views[0].rows, views[0].rows);
        if (!opts.deletes) for (const id of notes) assert.ok(views[0].rows.some((r) => r.startsWith('1|' + id)), 'note vanished ' + id);
        return copies.reduce((x, y) => x + y, 0);
    } catch (error) { error.message += '\nseed ' + seed + '\n' + log.join('\n'); throw error; }
    finally { for (const client of clients) client.close(); }
}

async function main() {
    const args = process.argv.slice(2), option = (name, value) => Number((args.find((a) => a.startsWith('--' + name + '=')) || '=' + value).split('=')[1]);
    const filter = args.find((a) => !a.startsWith('--')) || '', jobs = [];
    const add = (name, work) => { if (name.includes(filter)) jobs.push([name, work]); };
    for (const kinds of [...pairs, trio]) {
        for (const [name, work] of Object.entries(scenarios)) add(kinds.join('+') + ': ' + name, async () => {
            const world = await start(kinds);
            try { await work(world); } finally { for (const client of world.clients) client.close(); }
        });
    }
    for (const kind of trio) for (const [name, work] of Object.entries(singles)) add(kind + ': ' + name, () => work(kind));
    for (const kinds of [...pairs, ['mac', 'ios'], ['android', 'ios'], ['android', 'mac']]) {
        add(kinds.join('+') + ': shared notebook', () => sharing(kinds));
        add(kinds.join('+') + ': shared view-only, then downgraded', () => viewOnly(kinds));
        add(kinds.join('+') + ': shared, then removed', () => removed(kinds));
    }
    for (const kinds of [...pairs, trio]) add(kinds.join('+') + ': encrypted', () => encrypted(kinds));
    const seed = option('seed', Date.now() % 1e6);
    for (let i = 0; i < option('random', 1); i++) for (const kinds of [...pairs, trio])
        add(kinds.join('+') + ': random with deletions ' + (seed + i), () => random(kinds, seed + i, { deletes: true }));
    for (let i = 0; i < option('random', 1); i++) for (const kinds of [...pairs, trio])
        add(kinds.join('+') + ': random ' + (seed + i), () => random(kinds, seed + i));
    let failed = 0, next = 0;
    c.binary();
    const worker = async () => {
        while (next < jobs.length) {
            const [name, work] = jobs[next++], began = Date.now();
            try { const note = await work(); console.log('PASS ' + name + ' (' + (Date.now() - began) + ' ms' + (note !== undefined ? ', copies ' + note : '') + ')'); }
            catch (error) { failed++; console.log('FAIL ' + name + '\n    ' + String(error.message).slice(0, 6000).replaceAll('\n', '\n    ')); }
        }
    };
    // --part=1/2 runs half, so two servers can share the work.
    const [part, parts] = ((args.find((a) => a.startsWith('--part=')) || '').slice(7) || '1/1').split('/').map(Number);
    for (let i = jobs.length - 1; i >= 0; i--) if (i % parts !== part - 1) jobs.splice(i, 1);
    // Each client is its own process. Four at once suits a small Mac.
    await Promise.all(Array.from({ length: option('jobs', 4) }, worker));
    console.log(jobs.length - failed + ' of ' + jobs.length + ' scenarios passed.');
    process.exit(failed ? 1 : 0);
}
main();
