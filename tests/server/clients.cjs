// Disposable clients for one local Joplin Server. Never point these at a real account.
'use strict';
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs'), net = require('node:net'), os = require('node:os'), path = require('node:path'), readline = require('node:readline');
const root = path.join(__dirname, '../..');
const url = process.env.JOPLIN_TEST_SERVER || 'http://127.0.0.1:22300';
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) throw Error('Use a disposable server on this computer.');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lots-server-'));
process.on('exit', () => fs.rmSync(work, { recursive: true, force: true }));

async function api(session, method, route, body, raw, base = url) {
    const response = await fetch(base + '/api/' + route, {
        method, redirect: 'manual',
        headers: { 'X-API-MIN-VERSION': '2.6.0', ...(session && { 'X-API-AUTH': session }),
            'content-type': raw ? 'application/octet-stream' : 'application/json' },
        body: body == null ? undefined : raw ? body : JSON.stringify(body),
    });
    return response;
}
// A connection that a test can cut, as when a device goes offline.
async function link() {
    const sockets = new Set(), target = new URL(url), state = { up: true };
    const server = net.createServer((near) => {
        if (!state.up) return near.destroy();
        const far = net.connect(+target.port, '127.0.0.1');
        for (const s of [near, far]) { sockets.add(s); s.on('error', () => {}); s.on('close', () => { sockets.delete(s); near.destroy(); far.destroy(); }); }
        // The server only answers to its own address.
        near.on('data', async (d) => {
            // Pass data on slowly, or not at all, while the connection stays open.
            near.pause();
            for (let i = 0; i < d.length && !far.destroyed; i += 32768) {
                while (state.frozen && !far.destroyed) await new Promise((done) => setTimeout(done, 50));
                if (state.rate) await new Promise((done) => setTimeout(done, 32768 / state.rate * 1000));
                forward(far, d.subarray(i, i + 32768));
            }
            near.resume();
        });
        const forward = (far, d) => far.write(Buffer.from(d.toString('latin1').replaceAll('127.0.0.1:' + server.address().port, target.host), 'latin1'));
        // Joplin Server has no view-only members. Report one as Joplin Cloud does.
        far.on('data', (d) => near.write(state.viewOnly ? Buffer.from(d.toString('latin1').replaceAll('"can_write":1', '"can_write":0'), 'latin1') : d));
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    return { url: 'http://127.0.0.1:' + server.address().port, close: () => { state.up = false; server.close(); for (const s of sockets) s.destroy(); },
        set rate(v) { state.rate = v; }, set frozen(v) { state.frozen = v; }, set viewOnly(v) { state.viewOnly = v; }, cut() { state.up = false; for (const s of sockets) s.destroy(); }, restore() { state.up = true; } };
}
let administrator, accounts = 0;
async function account(name) {
    // The defaults of a new, disposable server.
    administrator ||= api('', 'POST', 'sessions', { email: 'admin@localhost', password: 'admin' }).then((r) => r.json());
    const admin = await administrator;
    const login = { email: name + '-' + process.pid + '-' + Date.now() + '-' + ++accounts + '@example.test', password: 'synthetic-Pass9-' + name };
    const made = await api(admin.id, 'POST', 'users', { ...login, full_name: name });
    if (!made.ok) throw Error('Could not create a test account: ' + await made.text());
    // The server gives new accounts a random password. Set the synthetic one.
    const user = await made.json();
    const changed = await api(admin.id, 'PATCH', 'users/' + user.id, { password: login.password, must_set_password: 0, email_confirmed: 1 });
    if (!changed.ok) throw Error('Could not set a test password: ' + await changed.text());
    Object.defineProperty(login, 'id', { value: user.id });
    return login;
}
// A password change ends every session of the account.
async function expire(login) {
    login.password += '-changed';
    const reply = await api((await administrator).id, 'PATCH', 'users/' + login.id, { password: login.password });
    if (!reply.ok) throw Error('Could not change the test password: ' + await reply.text());
}
function binary() {
    const folder = path.join(root, '.build/server-tests'), out = path.join(folder, 'ios-client');
    const list = (dir) => fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.swift')).map((f) => path.join(root, dir, f));
    const files = [...list('ios/LotsOfNotes/Sync'), ...list('ios/LotsOfNotes/Model'),
        path.join(root, 'ios/LotsOfNotes/Encryption/JoplinE2EE.swift'), path.join(__dirname, 'ios-client.swift')];
    const built = fs.existsSync(out) ? fs.statSync(out).mtimeMs : 0;
    if (files.some((f) => fs.statSync(f).mtimeMs > built)) {
        fs.mkdirSync(folder, { recursive: true });
        execFileSync('xcrun', ['swiftc', '-swift-version', '5', '-parse-as-library', '-suppress-warnings', '-module-cache-path',
            path.join(folder, 'modules'), ...files, '-o', out], { stdio: ['ignore', 'inherit', 'inherit'] });
        fs.copyFileSync(path.join(root, 'ios/LotsOfNotes/Editor/Vendor/marked.min.js'), path.join(folder, 'marked.min.js'));
    }
    return out;
}
let serial = 0;
class Remote {
    constructor(kind, file, args = [], env = {}) { this.env = env; this.kind = kind; this.file = file; this.args = args; this.path = path.join(work, kind + ++serial); this.start(); }
    start() {
        this.process = spawn(this.file, this.args, { stdio: ['pipe', 'pipe', process.env.DEBUG ? 'inherit' : 'ignore'], env: { ...process.env, LOTS_TEST_WORK: work, ...this.env } });
        this.replies = [];
        readline.createInterface({ input: this.process.stdout }).on('line', (line) => {
            if (!line.startsWith('{')) { if (process.env.DEBUG) console.error(line); return; }
            const { resolve, reject } = this.replies.shift();
            const reply = JSON.parse(line);
            'error' in reply ? reject(Error(this.kind + ': ' + reply.error)) : resolve(reply.value);
        });
        this.process.on('exit', () => { for (const r of this.replies.splice(0)) r.reject(Error(this.kind + ' exited')); });
    }
    call(op, data = {}) {
        return new Promise((resolve, reject) => {
            this.replies.push({ resolve, reject });
            this.process.stdin.write(JSON.stringify({ op, ...data }) + '\n');
        });
    }
    async connect(login) {
        this.login = login;
        await this.call('open', { path: this.path });
        Object.assign(this, await this.call('connect', { url: login.url || url, ...login }));
        return this;
    }
    // Ends the process without warning, then reopens the same library.
    async crash() {
        const dead = new Promise((done) => this.process.once('exit', done));
        this.process.kill('SIGKILL');
        await dead;
        this.start();
        await this.call('open', { path: this.path, url: this.login.url || url, email: this.login.email, session: this.session, user: this.user });
    }
    close() { this.process.kill(); }
}
const ios = async (login) => new Remote('ios', binary(), [], login.env).connect(login);
const mac = async (login) => new Remote('mac', process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, 'mac-client.cjs')]).connect(login);

// The shipped Android model with a Node transport in place of Server.java.
const model = require('../../android/web/model.js'), JED = require('../../android/web/encryption.js');
const mobile = fs.readFileSync(path.join(root, 'android/web/mobile.js'), 'utf8');
const between = (from, to) => { const a = mobile.indexOf(from), b = mobile.indexOf(to); if (a < 0 || b < a) throw Error('mobile.js changed'); return mobile.slice(a, b); };
// The layer in mobile.js that encrypts items and files before they reach Server.java.
const transport = new Function('lib', 'prefs', 'native', 'requestServer', 'JED', 'decode', 'encode', 'checked',
    between('let keyring = null;', 'async function finishTask(') + '\nreturn { server, unlock: async (password) => {' +
    ' keyring = await JED.unlock(JSON.parse(checked(await requestServer("info")).body), password); }, lock: () => { keyring = null; } };');
const accept = (r) => { if (r.status < 200 || r.status > 299) throw Object.assign(Error(r.reason || 'HTTP ' + r.status), { status: r.status, retryAfter: r.retryAfter }); return r; };
class Android extends model.Library {
    kind = 'android';
    save(...items) {
        for (const item of items) {
            if (item.id === 'settings') { this.saved = structuredClone(item); continue; }
            if (item.remove) this.rows.delete(item.id);
            else this.rows.set(item.id, item);
        }
        this.index();
        this.tagLinks = null;
        return Promise.resolve();
    }
    async connect(login) {
        this.base = login.url || url;
        login = { email: login.email, password: login.password };
        const reply = await (await this.ask('', 'POST', 'sessions', login)).json();
        this.login = login; this.session = reply.id; this.user = reply.user_id; this.files = new Map();
        this.prefs.upload = this.prefs.connected = true;
        this.temporary = new Map();
        this.layer = transport(this, this.prefs, (...a) => this.native(...a), (...a) => this.http(...a), JED, model.decode, model.encode, accept);
        this.request = Object.assign((...a) => this.layer.server(...a), { grants: () => this.access(), unlocked: () => this.layer.server.unlocked() });
        await this.sync();
        return this;
    }
    ask(session, method, route, body, raw) { return api(session, method, route, body, raw, this.base); }
    async native(action, d) {
        const file = this.temporary.get(d?.handle);
        switch (action) {
            case 'temporary': { const id = 'part' + ++serial; this.temporary.set(id, Buffer.alloc(0)); return id; }
            case 'range': return (file || this.files.get(d.id)).subarray(d.offset, d.offset + d.length).toString('base64');
            case 'append': this.temporary.set(d.handle, Buffer.concat([file, Buffer.from(d.chunk, 'base64')])); return;
            case 'commit':
                if (d.size && file.length !== +d.size) throw Error('Attachment size mismatch');
                this.files.set(d.id, file); return;
            case 'discard': this.temporary.delete(d.handle); return;
        }
        throw Error('Unexpected native call ' + action);
    }
    async access() {
        const grants = new Set();
        for (const s of (await (await this.ask(this.session, 'GET', 'shares')).json()).items) if (s.type === 3 && s.user?.id === this.user) grants.add(s.id);
        for (const s of (await (await this.ask(this.session, 'GET', 'share_users')).json()).items)
            if (s.status === 1 && s.can_write) grants.add(s.share.id);
        return grants;
    }
    async http(action, data = {}) {
        this.calls = (this.calls || 0) + 1;
        if (this.fault) { const reply = await this.fault(action, data); if (reply) return reply; }
        const item = 'items/root:/' + data.id + '.md:', file = 'items/root:/.resource/' + data.id + ':/content';
        const [method, route, body] = {
            info: ['GET', 'items/root:/info.json:/content'],
            children: ['GET', 'items/root:/:/children'],
            initialize: ['PUT', 'items/root:/info.json:/content', data.body],
            delta: ['GET', 'items/root:/:/delta' + (data.cursor ? '?cursor=' + encodeURIComponent(data.cursor) : '')],
            read: ['GET', item + '/content'], delete: ['DELETE', item],
            write: ['PUT', item + '/content', data.body],
            attach: ['PUT', file + (data.share ? '?share_id=' + data.share : ''), data.handle ? this.temporary.get(data.handle) : this.files.get(data.id)],
            binary: ['GET', file],
            available: ['HEAD', file],
        }[action];
        const response = await this.ask(this.session, method, route, body, true);
        const reply = { status: response.status, etag: response.headers.get('etag') || undefined,
            modified: response.headers.get('last-modified') || undefined, retryAfter: response.headers.get('retry-after') || undefined };
        if (action === 'binary' && response.ok) {
            const bytes = Buffer.from(await response.arrayBuffer());
            if (data.handle) this.temporary.set(data.handle, bytes); else this.files.set(data.id, bytes);
            return { ...reply, size: bytes.length };
        }
        const text = await response.text();
        if (response.ok) return { ...reply, body: text };
        const problem = model_json(text);
        return { ...reply, code: problem.code, reason: problem.error };
    }
    sync() { return model.synchronize(this, this.request, () => {}); }
    async call(op, c = {}) {
        const change = (props, fields) => this.save(model.edit(this.get(c.id), props, fields));
        switch (op) {
            case 'sync': return this.sync();
            case 'book': return (await this.notebook(c.text, c.parent || '')).id;
            case 'note': return (await this.note(c.parent, c.title || '', c.text || '', 2)).id;
            case 'edit': { const r = this.get(c.id); return this.change(c.id, c.title ?? r.title, c.text ?? r.body, +r.f.markup_language); }
            case 'move': case 'moveBook': return change({}, { parent_id: c.parent || '' });
            case 'trash': {
                const copy = this.get(c.id);
                if (copy.conflict) return this.resolveConflict(this.get(copy.conflict), copy, 'server');
            }
            // falls through
            case 'trashBook': return change({}, { deleted_time: String(Date.now()) });
            case 'restore': return change({}, { deleted_time: '0' });
            case 'empty': return this.eraseTrash(this.trashSelection());
            case 'renameBook': return change({ title: c.text });
            case 'tag': return this.tag(c.id, c.tags[0]);
            case 'pin': return this.save(this.organization('pin.' + c.id, c.on === false ? null : '1'));
            case 'star': return this.save(this.organization('star.' + c.id, c.on === false ? null : '1'));
            case 'cover': return this.save(this.organization('cover.' + c.id, c.text));
            case 'attach': {
                const bytes = fs.readFileSync(c.text), id = require('node:crypto').randomBytes(16).toString('hex');
                this.files.set(id, bytes);
                await this.save(model.make(4, path.basename(c.text), { mime: 'text/plain', size: String(bytes.length),
                    file_extension: 'txt', blob_updated_time: String(Date.now()) }, '', id));
                return id;
            }
            case 'fetch': accept(await this.request('binary', { id: c.id, size: +this.get(c.id).f.size })); return this.files.get(c.id).toString('base64');
            case 'unlock': return this.layer.unlock(c.text);
            case 'invite': {
                const share = await (await this.ask(this.session, 'POST', 'shares', { folder_id: c.id, master_key_id: '' })).json();
                const reply = await this.ask(this.session, 'POST', 'shares/' + share.id + '/users', { email: c.text, master_key: 'null', can_read: 1, can_write: c.write === false ? 0 : 1 });
                if (!reply.ok) throw Error(await reply.text());
                // As in android/web/sharing.js, the notebook and its contents join together.
                const rows = [...this.rows.values()].filter((r) => r.id === c.id || (r.type < 3 && this.ancestors(r).some((x) => x.id === c.id)));
                return this.save(...rows.map((r) => ({ ...model.edit(r, {}, { share_id: share.id, is_shared: '1' }), writableShare: true })));
            }
            case 'accept':
                for (const s of (await (await this.ask(this.session, 'GET', 'share_users')).json()).items)
                    if (s.status === 0) await this.ask(this.session, 'PATCH', 'share_users/' + s.id, { status: 1 });
                return true;
            case 'dump': {
                const marks = (prefix) => Object.keys(this.org).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
                return { items: [...this.rows.values()].filter((r) => !r.removed).map((r) => ({ id: r.id, type: r.type, title: r.title, body: r.body,
                    fields: { ...r.f, is_conflict: r.conflict || r.localTrash ? '1' : '0' } })), ...this.syncQueue(), pinned: marks('pin.'), starred: marks('star.'),
                    covers: Object.fromEntries(marks('cover.').map((id) => [id, this.org['cover.' + id]])) };
            }
        }
        throw Error('android: unsupported ' + op);
    }
    async crash() {
        const copy = JSON.parse(JSON.stringify({ prefs: this.saved || this.prefs, rows: [...this.rows.values()] }));
        this.rows = new Map(copy.rows.map((r) => [r.id, r]));
        this.prefs = copy.prefs;
        this.index();
        // The keys are only ever in memory.
        this.layer = transport(this, this.prefs, (...a) => this.native(...a), (...a) => this.http(...a), JED, model.decode, model.encode, accept);
    }
    close() {}
}
const model_json = (text) => { try { return JSON.parse(text); } catch { return {}; } };
const android = (login) => new Android().connect(login);
// A gateway in front of the server. The plan can answer a request with an error,
// before the server sees it or after the server has already carried it out.
async function gateway(plan) {
    const http = require('node:http'), target = new URL(url), state = { failed: 0 };
    const server = http.createServer(async (request, response) => {
        const parts = [];
        for await (const part of request) parts.push(part);
        const fault = plan(request), fail = () => {
            state.failed++;
            response.writeHead(fault.status, { 'content-type': 'text/html', ...(fault.status === 429 || fault.status === 503 ? { 'retry-after': '1' } : {}) });
            response.end('<html>' + fault.status + '</html>');
        };
        if (fault && !fault.after) return fail();
        const onward = http.request({ host: target.hostname, port: target.port, method: request.method, path: request.url,
            headers: { ...request.headers, host: target.host } }, (reply) => {
            if (fault) { reply.resume(); return reply.on('end', fail); }
            response.writeHead(reply.statusCode, reply.headers); reply.pipe(response);
        });
        onward.on('error', () => response.destroy());
        onward.end(Buffer.concat(parts));
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    return { url: 'http://127.0.0.1:' + server.address().port, state, close() { server.close(); server.closeAllConnections(); } };
}
// Turns on encryption for an account, as another Joplin app would.
async function encrypt(login, password) {
    const maker = new Remote('mac', process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, 'mac-client.cjs')]);
    try {
        await maker.call('open', { path: maker.path });
        const key = await maker.call('key', { text: password }), now = Date.now();
        const { id } = await (await api('', 'POST', 'sessions', { email: login.email, password: login.password })).json();
        const reply = await api(id, 'PUT', 'items/root:/info.json:/content', JSON.stringify({ version: 3, e2ee: { value: true, updatedTime: now },
            activeMasterKeyId: { value: key.id, updatedTime: now }, masterKeys: [key], ppk: { value: null, updatedTime: 0 }, appMinVersion: '3.0.0' }), true);
        if (!reply.ok) throw Error(await reply.text());
        return id;
    } finally { maker.close(); }
}
module.exports = { account, encrypt, expire, link, gateway, ios, mac, android, api, work, url, binary, edit: model.edit };
