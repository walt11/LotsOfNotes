// Joplin sync-v3. Keep fields we do not understand, including other clients'
// metadata. Keep the raw server hash for file and share checks alongside a
// digest of decoded fields for comparing equivalent wire representations.
'use strict';
const identifier = /^[a-f0-9]{32}$/i;
const uid = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
const namespace = 'net.lotsofnotes.organization.v1';
const dates = new Set([
    'created_time',
    'updated_time',
    'user_created_time',
    'user_updated_time',
    'sync_time',
]);
const parseJSON = (s, fallback = {}) => {
    try {
        return JSON.parse(s) ?? fallback;
    } catch {
        return fallback;
    }
};
function decode(text, id, envelope = false) {
    const lines = text.replaceAll('\r\n', '\n').split('\n');
    while (lines.length && !lines.at(-1).trim()) lines.pop();
    const f = Object.create(null);
    while (lines.length) {
        const line = lines.pop();
        if (!line.trim()) break;
        const m = line.match(/^([a-z0-9_]+):\s*(.*)$/);
        if (!m || m[1] === '__proto__') throw Error('Malformed server item');
        const [, key, v] = m;
        f[key] = dates.has(key)
            ? String(v ? Date.parse(v) : 0)
            : v.replace(/(\\*)\\([rn])/g, (_, slashes, c) =>
                  slashes ? slashes + c : c === 'r' ? '\r' : '\n',
              );
    }
    if (f.id !== id || !identifier.test(id) || !Number(f.type_)) throw Error('Wrong item returned by server');
    const type = +f.type_;
    delete f.type_;
    delete f.id;
    if (!envelope && (+f.encryption_applied || f.encryption_cipher_text))
        throw Error('Encrypted items require a compatible encryption client. Sync paused.');
    return { id, type, title: lines[0] || '', body: type === 1 ? lines.slice(2).join('\n') : '', f };
}
function encode(r) {
    const props = ['id: ' + r.id];
    for (const key of Object.keys(r.f).sort()) {
        if (['is_read_only', 'title', 'body', 'type_', 'id'].includes(key)) continue;
        let value = String(r.f[key]);
        if (dates.has(key)) value = +value ? new Date(+value).toISOString() : '';
        props.push(
            key +
                ': ' +
                value
                    .replace(/\\([nr])/g, '\\\\$1')
                    .replaceAll('\n', '\\n')
                    .replaceAll('\r', '\\r'),
        );
    }
    props.push('type_: ' + r.type);
    return [
        ...(r.type === 6 || +r.f.encryption_applied ? [] : [r.title.replace(/[\r\n]/g, ' ')]),
        ...(r.type === 1 && r.body ? [r.body] : []),
        props.join('\n'),
    ].join('\n\n');
}
async function hash(text) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, '0')).join('');
}
function make(type, title = '', f = {}, body = '', id = uid()) {
    const now = String(Date.now());
    return {
        type,
        title,
        body,
        id,
        dirty: true,
        f: {
            created_time: now,
            user_created_time: now,
            updated_time: now,
            user_updated_time: now,
            encryption_applied: '0',
            ...f,
        },
    };
}
// Private local snapshots never enter the Joplin wire format. Retain a common
// ancestor through successive offline edits and a sent revision until verified.
function revision({ id, type, title, body, f }) {
    return { id, type, title, body, f: { ...f } };
}
function edit(row, props = {}, fields = {}) {
    if (readOnly(row)) throw Error('This item is read-only.');
    const now = String(Math.max(Date.now(), (+row.f.updated_time || 0) + 1));
    return {
        ...row,
        ancestor:
            [1, 2, 5].includes(row.type) && !catalog(row) && row.base && !row.dirty
                ? revision(row)
                : row.ancestor,
        paused: false,
        localTrash: row.localTrash && fields.deleted_time !== '0',
        // Only a standalone move of an acknowledged note may follow a metadata refresh.
        trashOnly:
            row.type === 1 &&
            !!row.base &&
            !row.dirty &&
            !+row.f.deleted_time &&
            +fields.deleted_time > 0 &&
            Object.keys(fields).length === 1 &&
            !Object.keys(props).length,
        ...props,
        dirty: true,
        f: { ...row.f, ...fields, updated_time: now, user_updated_time: now },
    };
}
function readOnly(r) {
    return !!(
        ((r.f.share_id || +r.f.is_shared) && !r.writableShare) ||
        +r.f.is_read_only ||
        +r.f.encryption_applied ||
        +r.f.is_locked ||
        r.conflict
    );
}
function catalog(r) {
    if (
        r?.type !== 2 ||
        r.removed ||
        r.f.parent_id ||
        r.f.share_id ||
        +r.f.is_shared ||
        readOnly(r) ||
        +r.f.deleted_time
    )
        return false;
    const marker = parseJSON(r.f.user_data)[namespace]?.catalog;
    return marker?.v === 1 && !marker.d;
}
// Each private organization record is a map of independently timestamped
// settings. A deletion is a value too, so an old star or pin cannot reappear.
function reconcileOrganization(local, { incoming, baseline, digest }, owner) {
    if (!local?.dirty || !catalog(local) || !catalog(incoming) || local.id !== incoming.id) return null;
    const localData = parseJSON(local.f.user_data),
        remoteData = parseJSON(incoming.f.user_data);
    const ours = localData[namespace],
        theirs = remoteData[namespace];
    const client = ours.client?.v;
    if (
        typeof client !== 'string' ||
        !owner ||
        (client !== owner && !client.startsWith(owner + '.cover.')) ||
        theirs.client?.v !== client ||
        ours.client.d ||
        theirs.client.d
    )
        return null;
    const valid = (entry) => entry && Number.isSafeInteger(entry.t) && entry.t >= 0;
    if (!Object.values(ours).every(valid) || !Object.values(theirs).every(valid)) return null;
    // Preserve the server notebook, its permissions and unrelated application metadata.
    const entries = Object.assign(Object.create(null), theirs);
    let changed = false;
    for (const [key, value] of Object.entries(ours)) {
        if (key === 'client' || key === 'catalog') continue;
        const old = theirs[key];
        if (!old || value.t > old.t || (value.t === old.t && value.d && !old.d)) {
            entries[key] = value;
            changed = true;
        }
    }
    const current = { ...incoming, base: baseline, baseDigest: digest };
    if (!changed) return current;
    const user_data = JSON.stringify({ ...localData, ...remoteData, [namespace]: entries });
    return { ...edit(current, {}, { user_data }), paused: !!local.paused };
}
function recoveredTitle(title) {
    return (title || 'Untitled').replace(/(?: \(recovered\))+$/i, '') + ' (recovered)';
}
function templates(r) {
    return r?.type === 2 && parseJSON(r.f.user_data)['net.lotsofnotes.mac-desktop']?.templateCatalog?.v === 1;
}
function noteEvent(previous, action, time=Date.now()) {
    const activity=[...(previous?.activity || [])];
    if(action==='Saved locally' && activity[0]?.action===action && time-activity[0].time<60000)
        activity.shift();
    return [{time,action},...activity.slice(0,39)];
}
const writingDefaults = Object.freeze({ font:'Arial', size:14, leading:1, paragraph:0.5, width:'Comfortable' });
class Library {
    rows = new Map();
    prefs = {
        id: 'settings',
        client: uid(),
        space: 'personal',
        opened: [],
        locked: [],
        skin: 'classic',
        tree: 'classic',
        ...writingDefaults,
        brightness: 'System',
        accent: '#1462ae',
        auto: true,
        retention: 7,
        backgroundSync: true,
    };
    org = Object.create(null);
    times = Object.create(null);
    async legacyRows() {
        const legacy = await new Promise((resolve, reject) => {
            const request = indexedDB.open('lots-library', 1);
            request.onupgradeneeded = () => request.result.createObjectStore('items', { keyPath: 'id' });
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        try {
            return await new Promise((resolve, reject) => {
                const request = legacy.transaction('items').objectStore('items').getAll();
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
        } finally {
            legacy.close();
        }
    }
    snapshot(reason) {
        if (this.db?.snapshot && this.rows.size && !this.db.snapshot(reason))
            throw Error('Recovery copy failed. Free space before continuing.');
    }
    async init() {
        if (StoragePort.integrity && !StoragePort.integrity())
            throw Error('Database check failed. Sync and changes have been stopped. Keep the app installed for recovery.');
        let after = '',
            hasSettings = false,
            migrating = false;
        while (true) {
            const raw = StoragePort.read(after);
            if (!raw) throw Error('Cannot read the local database. The library was left intact.');
            let rows = JSON.parse(raw);
            if (!rows.length) {
                if (after) break;
                if (jobArgs) throw Error('Open the app to finish migration.');
                migrating = true;
                rows = await this.legacyRows();
            }
            for (const row of rows) {
                if (!migrating && !(row.id > after))
                    throw Error('Invalid database entry. Recovery required.');
                if (row.id === 'settings') {
                    Object.assign(this.prefs, row);
                    hasSettings = true;
                } else if (identifier.test(row.id)) this.rows.set(row.id, row);
                else throw Error('Invalid library identifier.');
                after = row.id;
            }
            if (migrating) break;
        }
        if (this.rows.size && !hasSettings) throw Error('Library settings missing. Recovery required.');
        this.index();
        this.db = StoragePort;
        if (migrating) await this.save(this.prefs, ...this.rows.values());
        if (this.db.journals) {
            const raw = this.db.journals();
            if (!raw) throw Error('Could not read the edit journal. Changes stopped.');
            for (const entry of JSON.parse(raw)) {
                const row = this.get(entry.id);
                if (!row || row.type !== 1) continue;
                if ((row.body !== entry.body || row.title !== entry.title || +row.f.markup_language !== entry.format)
                    && !row.history?.some(h => h.time === entry.time && h.recovered)) {
                    await this.save({ ...row, history: [{ ...entry, recovered: true }, ...(row.history || [])] });
                }
                this.db.journal(entry.id, '');
            }
        }
        const build = this.db.build?.();
        if (build && build > (this.prefs.lastBuild || 0) && location.hash !== '#safe') {
            if (!migrating) this.snapshot('update');
            await this.configure({ lastBuild: build });
        }
    }
    index() {
        this.tagLinks = null;
        this.org = Object.create(null);
        this.times = Object.create(null);
        for (const r of this.rows.values()) {
            if (!catalog(r)) continue;
            for (const [key, entry] of Object.entries(parseJSON(r.f.user_data)[namespace])) {
                if (!entry || !(entry.t > (this.times[key] || 0))) continue;
                this.times[key] = entry.t;
                if (entry.d || typeof entry.v !== 'string') delete this.org[key];
                else this.org[key] = entry.v;
            }
        }
    }
    // A commit is synchronous on the bridge thread. Never present an edit
    // to the editor, sync or widget as saved until SQLite commits the batch.
    save(...items) {
        return this.saveBatch(items);
    }
    // Large restored libraries must not exceed WebView's function argument limit.
    saveBatch(items) {
        if (items.some(r => {
            const previous = this.get(r.id);
            return previous && !previous.removed && ((r.remove && !previous.base && previous.type === 1) ||
                (r.dirty && (r.removed || (+r.f?.deleted_time && !+previous.f.deleted_time))));
        })) this.snapshot('trash');
        const logs=new Map();
        const batch = items.map(item=>{
            if(item.remove) return [item.id,null];
            if(item.type!==1 || item.conflict) return [item.id,JSON.stringify(item)];
            const prior=this.get(item.id);
            let activity=prior?.activity || item.activity;
            const changed=!prior || prior.title!==item.title || prior.body!==item.body || prior.f.updated_time!==item.f.updated_time;
            if(item.dirty && changed) activity=noteEvent(prior,'Saved locally');
            else if(prior?.dirty && !item.dirty && (matchesSent(prior,item) || prior.attempted && matchesSent(prior.attempted,item)))
                activity=noteEvent(prior,'Upload confirmed');
            else if(!item.dirty && changed) activity=noteEvent(prior,'Received from server');
            else if(item.dirty && prior?.attempted && !item.attempted && prior.base!==item.base)
                activity=noteEvent(prior,'Previous revision confirmed');
            if(activity) logs.set(item,activity);
            return [item.id,JSON.stringify({...item,activity})];
        });
        if (!this.db.commit(JSON.stringify(batch)))
            throw Error('Local save failed. Check available storage and retry.');
        for(const [item,activity] of logs) item.activity=activity;
        let changed = false;
        for (const item of items) {
            if (item.id === 'settings') continue;
            const old = this.get(item.id);
            if (item.remove) this.rows.delete(item.id);
            else this.rows.set(item.id, item);
            if (item.type === 6 || old?.type === 6) this.tagLinks = null;
            changed ||= item.type === 2 || old?.type === 2;
        }
        if (changed) this.index();
        this.onSave?.(items);
        return Promise.resolve();
    }
    all(type) {
        return [...this.rows.values()].filter((r) => r.type === type && !r.removed);
    }
    get(id) {
        return this.rows.get(id);
    }
    syncQueue() {
        let waiting = 0,
            paused = 0,
            conflicts = 0;
        for (const row of this.rows.values()) {
            if (row.conflict && !row.removed) conflicts++;
            else if (row.dirty) {
                waiting++;
                if (row.paused) paused++;
            }
        }
        return { waiting, paused, conflicts };
    }
    configure(values) {
        const next = { ...this.prefs, ...values };
        const saved = this.save(next);
        Object.assign(this.prefs, values);
        return saved;
    }
    organization(key, value) {
        const client = this.prefs.client + (key.startsWith('cover.') ? '.' + key : '');
        const existing = this.all(2).find(
            (r) => catalog(r) && parseJSON(r.f.user_data)[namespace].client?.v === client,
        );
        const row =
            existing || make(2, 'LotsOfNotes Organization · ' + client.slice(0, 8), { parent_id: '' });
        const now = Math.max(Date.now(), (this.times[key] || 0) + 1);
        const metadata = parseJSON(row.f.user_data);
        const entries = metadata[namespace] || {
            client: { v: client, t: now },
            catalog: { v: 1, t: now },
        };
        entries[key] = value == null ? { d: 1, v: 0, t: now } : { v: String(value), t: now };
        return edit(row, {}, { user_data: JSON.stringify({ ...metadata, [namespace]: entries }) });
    }
    ancestors(r) {
        const path = [],
            seen = new Set();
        while (r && !seen.has(r.id)) {
            path.push(r);
            seen.add(r.id);
            r = this.get(r.f.parent_id);
        }
        return path;
    }
    space(r) {
        return this.org['place.' + this.ancestors(r).at(-1)?.id] || 'personal';
    }
    // Two devices can each nest a notebook inside the other one.
    loops(row) {
        const seen = new Set([row.id]);
        for (let id = row.f.parent_id; id; id = this.get(id)?.f.parent_id) {
            if (seen.has(id)) return true;
            seen.add(id);
        }
        return false;
    }
    // Two devices, one of them Joplin itself, can upload crossed moves. Nothing
    // in the loop is reachable then. Every client moves the same notebook to
    // the top level, so repairs on several devices agree.
    async repairLoops() {
        const settled = new Set(), changes = [];
        for (const book of this.rows.values()) {
            if (book.type !== 2 || book.removed) continue;
            const path = [];
            let id = book.id;
            for (; this.get(id)?.type === 2 && !settled.has(id) && !path.includes(id); id = this.get(id).f.parent_id) path.push(id);
            const start = path.indexOf(id);
            path.forEach((v) => settled.add(v));
            if (start < 0) continue;
            const loop = path.slice(start).map((v) => this.get(v));
            // Moving out of a shared notebook would end its sharing.
            if (loop.some((r) => r.f.share_id || +r.f.is_shared || +r.f.encryption_applied)) continue;
            changes.push(edit(loop.reduce((a, b) => (a.id < b.id ? a : b)), {}, { parent_id: '' }));
        }
        if (changes.length) await this.save(...changes);
    }
    protected(r) {
        return this.ancestors(r).some((i) => this.prefs.locked.includes(i.id));
    }
    trash(r) {
        return this.ancestors(r).some((i) => +i.f.deleted_time > 0);
    }
    visible(r) {
        return (
            !!r &&
            !r.removed &&
            (!r.f.parent_id || !!this.get(r.f.parent_id)) &&
            !this.ancestors(r).some((x) => +x.f.is_locked) &&
            (this.unlocked || !this.protected(r)) &&
            !catalog(r) &&
            !templates(r)
        );
    }
    writable(r) {
        return this.visible(r) && !this.trash(r) && this.ancestors(r).every((i) => !readOnly(i));
    }
    moveScope(row) {
        const path = this.ancestors(row);
        const shares = new Set(path.map(item => item.f.share_id).filter(Boolean));
        const scope = [...shares][0] || '';
        if (!this.writable(row) || this.get(row.id) !== row || path.at(-1)?.f.parent_id ||
            shares.size > 1 || path.some(item => item.removed || (+item.f.is_shared && !item.f.share_id)) ||
            (row.type === 1 && (!row.f.parent_id || (row.f.share_id || '') !== scope)))
            throw Error('Sync and choose writable notebooks before moving.');
        return scope;
    }
    // Capture the exact rows and access shown in the confirmation. Recheck both
    // after asynchronous downloads and commit new files and notes together.
    reviewMove(rows, book) {
        const to = this.moveScope(book);
        if (book.type !== 2 || !rows.length || rows.some(r => r.type !== 1)) throw Error('Select notes first.');
        const from = rows.map(r => this.moveScope(r));
        const crossing = from.some(s => s !== to);
        const validate = () => {
            if (this.moveScope(book) !== to || rows.some((r,i) => this.moveScope(r) !== from[i]))
                throw Error('Notebook access changed. Review the move again.');
            if (rows.some((r,i) => from[i] !== to && (this.protected(r) || this.prefs['draft.'+r.id])))
                throw Error('Finish Markdown drafts and remove locks before changing notebook access.');
        };
        validate();
        const commit = async (grants, copyFile) => {
            const verify = async () => {
                if (crossing) {
                    const allowed = await grants();
                    if ([...from,to].some(s => s && !allowed?.has(s)))
                        throw Error('Could not verify edit access to both notebooks. Sync and try again.');
                }
                validate();
            };
            await verify();
            const files = new Map(), copies = new Map(), items = [];
            for (const [i,r] of rows.entries()) {
                if (from[i] === to) continue;
                for (const id of globalThis.LotsPortableFormat.references(r.body, +r.f.markup_language || 1)) {
                    const file = this.get(id);
                    if (file?.type === 1) continue;
                    if (file?.type !== 4 || file.removed || this.trash(file) || this.protected(file) ||
                        +file.f.encryption_blob_encrypted || +file.f.encryption_applied || +file.f.is_locked ||
                        (file.f.share_id || '') !== from[i])
                        throw Error('Sync to resolve missing or unavailable attachments before moving.');
                    files.set(id,file);
                }
            }
            const fields = { share_id:to, is_shared:to ? '1' : '0' };
            for (const file of files.values()) {
                const id = await copyFile(file);
                if (!/^[a-f0-9]{32}$/.test(id) || this.get(id) || items.some(x => x.id === id))
                    throw Error('Attachment copy failed.');
                const item = make(4,file.title,{...fields, mime:file.f.mime || 'application/octet-stream',
                    size:file.f.size, file_extension:file.f.file_extension || '', encryption_blob_encrypted:'0'},'',id);
                item.writableShare = !!to;
                copies.set(file.id,id);
                items.push(item);
            }
            if (files.size) await verify();
            if ([...files.values()].some(file => this.get(file.id) !== file))
                throw Error('An attachment changed. Review the move again.');
            const locks = new Set(this.prefs.locked);
            rows.forEach((r,i) => {
                if (r.f.parent_id === book.id) return;
                const next = from[i] === to ? edit(r,{}, {parent_id:book.id}) :
                    edit(r,{body:globalThis.LotsPortableFormat.remapResources(r.body,+r.f.markup_language || 1,copies),
                        writableShare:!!to},{parent_id:book.id,...fields});
                if (this.protected(r) && !this.protected(next)) locks.add(r.id);
                items.push(next);
            });
            const locked = [...locks];
            await this.save({...this.prefs,locked}, ...items);
            this.prefs.locked = locked;
        };
        return { crossing, losing:from.some(s => s && s !== to), to, commit };
    }
    async notebook(title, parent = '') {
        if (!title.trim() || (parent && !this.writable(this.get(parent))))
            throw Error('Choose a writable notebook.');
        const r = make(2, title.trim(), { parent_id: parent, share_id: this.get(parent)?.f.share_id || '' });
        if (r.f.share_id) r.writableShare = true;
        await this.save(
            r,
            ...(!parent && this.prefs.space !== 'personal'
                ? [this.organization('place.' + r.id, this.prefs.space)]
                : []),
        );
        return r;
    }
    async note(parent, title = '', body = '', format = 2) {
        if (!this.writable(this.get(parent)) && !templates(this.get(parent)))
            throw Error('Choose a writable notebook.');
        const r = make(
            1,
            title,
            {
                parent_id: parent,
                markup_language: String(format),
                share_id: this.get(parent)?.f.share_id || '',
            },
            body,
        );
        if (r.f.share_id) r.writableShare = true;
        await this.save(r);
        return r;
    }
    // A copy of a protected note is protected from its first save. A saved version can be copied instead.
    async duplicate(id, version) {
        const source = this.get(id);
        if (!this.visible(source) || !this.writable(source)) throw Error('This note cannot be copied.');
        const copy = make(1, version ? version.title : source.title + ' copy', {
            parent_id: source.f.parent_id,
            markup_language: String(version?.format || source.f.markup_language || 1),
            share_id: this.get(source.f.parent_id)?.f.share_id || '',
        }, version ? version.body : source.body);
        if (copy.f.share_id) copy.writableShare = true;
        const changes = this.protected(source) ? { locked: [...this.prefs.locked, copy.id] } : {};
        await this.save(copy, { ...this.prefs, ...changes });
        Object.assign(this.prefs, changes);
        return copy;
    }
    async change(id, title, body, format, checkpoint = false) {
        const r = this.get(id);
        if (!this.writable(r)) throw Error('This note cannot be edited.');
        if (title === r.title && body === r.body && Number(r.f.markup_language || 1) === format) return;
        const history = [...(r.history || [])];
        if ((r.body || r.title) && (checkpoint || !history.length || Date.now() - history[0].time > 120000)) {
            history.unshift({
                time: Date.now(),
                title: r.title,
                body: r.body,
                format: +r.f.markup_language || 1,
            });
        }
        if (this.db?.journal && !this.db.journal(id, JSON.stringify({ id, title, body, format, time: Date.now() })))
            throw Error('Edit journal could not be saved. Keep this note open and free storage.');
        await this.save(
            edit(r, { title, body, history: history.slice(0, 25) }, { markup_language: String(format) }),
        );
        this.db?.journal?.(id, '');
    }
    tags(id) {
        // Searches and the sidebar read many notes in one frame. Build once
        // per link revision and resolve the current tag on each lookup.
        if (!this.tagLinks) {
            const links = new Map();
            for (const {f} of this.all(6)) {
                if (!links.has(f.note_id)) links.set(f.note_id,new Set());
                links.get(f.note_id).add(f.tag_id);
            }
            this.tagLinks = links;
        }
        return Array.from(this.tagLinks.get(id) || [], key=>this.get(key))
            .filter(tag=>tag?.type === 5 && !tag.removed);
    }
    async tag(id, name) {
        name = name.trim().toLowerCase().replace(/^#/, '');
        if (!name || !this.writable(this.get(id)) || this.tags(id).some((t) => t.title === name)) return;
        const tag = this.all(5).find((t) => t.title === name) || make(5, name);
        await this.save(tag, make(6, '', { note_id: id, tag_id: tag.id }));
    }
    trashSelection() {
        const items = [...this.rows.values()].filter(
            (row) =>
                [1, 2].includes(row.type) &&
                !row.removed &&
                this.space(row) === this.prefs.space &&
                this.trash(row),
        );
        if (
            items.some(
                (r) =>
                    !this.visible(r) ||
                    this.protected(r) ||
                    r.conflict ||
                    this.ancestors(r).some((i) => readOnly(i) || i.f.share_id || +i.f.is_shared),
            )
        )
            throw Error('Restore or resolve shared, protected and conflicting items before emptying Trash.');
        return items;
    }
    async eraseTrash(confirmed) {
        const selected = this.trashSelection();
        if (confirmed.length !== selected.length || selected.some((r, i) => r !== confirmed[i]))
            throw Error('Trash changed. Review it again.');
        if (selected.some((r) => this.prefs['draft.' + r.id]))
            throw Error('Restore notes with pending Markdown drafts before emptying Trash.');
        const ids = new Set(selected.map((r) => r.id));
        const joins = this.all(6).filter((j) => ids.has(j.f.note_id));
        if (joins.some(readOnly)) throw Error('Read-only tags must be resolved first.');
        await this.save(
            ...[...selected, ...joins].map((r) =>
                r.base ? { ...r, removed: true, dirty: true } : { id: r.id, remove: true },
            ),
        );
    }
    draft(row) {
        const saved = this.prefs['draft.' + row?.id];
        return saved && this.visible(row) && saved.share === (row.f.share_id || '') ? saved : null;
    }
    async commitDraft(row, draft, separate) {
        const digest = await hash(row.body);
        if (this.get(row.id) !== row || this.draft(row) !== draft || !this.writable(row))
            throw Error('Draft changed. Review it again.');
        const changes = { ['draft.' + row.id]: null };
        let result;
        if (separate) {
            result = make(
                1,
                row.title + ' (draft)',
                { markup_language: '1', parent_id: row.f.parent_id, share_id: row.f.share_id || '' },
                draft.body,
            );
            if (result.f.share_id) result.writableShare = true;
            if (this.protected(row)) changes.locked = [...this.prefs.locked, result.id];
        } else {
            if (draft.digest !== digest || draft.time !== row.f.updated_time || +row.f.markup_language === 2)
                throw Error('The source changed. Open the draft again to keep both versions.');
            const history = [
                { time: Date.now(), title: row.title, body: row.body, format: 1 },
                ...(row.history || []),
            ].slice(0, 25);
            result = edit(row, { body: draft.body, history });
        }
        await this.save(result, { ...this.prefs, ...changes });
        Object.assign(this.prefs, changes);
        return result;
    }
    async mergeNotes(rows, title, body, files = [], recovery = false) {
        const [first, draft] = rows;
        if (
            rows.length < 2 ||
            new Set(rows).size !== rows.length ||
            (recovery && (rows.length !== 2 || draft.conflict !== first.id || draft.merge))
        )
            throw Error('Review the selection before merging.');
        const merged = make(
            1,
            title || 'Merged note',
            { parent_id: first.f.parent_id, markup_language: '2' },
            body,
        );
        const snapshots = [...rows, merged, ...files];
        const fingerprints = recovery ? await Promise.all(snapshots.map((row) => hash(encode(row)))) : [];
        if (
            rows.some(
                (r) =>
                    r.type !== 1 ||
                    this.get(r.id) !== r ||
                    this.space(r) !== this.space(first) ||
                    this.draft(r) ||
                    this.protected(r) ||
                    this.trash(r) ||
                    this.ancestors(r).some((i) => i.f.share_id || +i.f.is_shared) ||
                    !(recovery && r === draft ? this.visible(r) : this.writable(r)),
            ) ||
            files.some(
                (r) => this.get(r.id) !== r || r.type !== 4 || r.f.share_id || +r.f.is_shared || r.removed,
            )
        )
            throw Error('Review the notes and linked files. Only accessible private notes can be merged.');
        const tags = new Set(rows.flatMap((r) => this.tags(r.id).map((t) => t.id)));
        const updates = [merged, ...[...tags].map((tag_id) => make(6, '', { tag_id, note_id: merged.id }))];
        if (recovery)
            updates.push({
                ...draft,
                merge: { id: merged.id, items: snapshots.map((r, i) => [r.id, fingerprints[i]]) },
            });
        await this.save(...updates);
        return merged;
    }
    async finishMerges() {
        for (const draft of this.all(1).filter((r) => r.conflict && r.merge)) {
            const rows = draft.merge.items.map(([id]) => this.get(id));
            const digests = await Promise.all(
                rows.map((row) => (row && !row.removed ? hash(encode(row)) : null)),
            );
            if (rows.some((row, i) => this.get(draft.merge.items[i][0]) !== row)) continue;
            if (digests.some((digest, i) => digest !== draft.merge.items[i][1])) {
                await this.save({ ...draft, merge: null });
                continue;
            }
            if (rows.slice(2).some((row) => row.dirty || !row.base) || this.protected(draft)) continue;
            await this.save({
                ...draft,
                merge: null,
                localTrash: true,
                conflict: null,
                dirty: false,
                f: { ...draft.f, deleted_time: String(Date.now()) },
            });
        }
    }
    async recoverUpload(row, wire, draft) {
        const baseline = await hash(wire),
            original = decode(wire, row.id);
        if (this.draft(row)) throw Error('Review the Markdown draft first.');
        if (this.get(row.id) !== row || this.editing?.(row.id) || !row.dirty || row.base !== baseline)
            throw Error('A version changed. Sync and compare both versions first.');
        if (
            [row, original].some(
                (r) =>
                    r.type !== 1 || r.f.share_id || +r.f.is_shared || !this.writable(r) || this.protected(r),
            ) ||
            original.f.parent_id !== row.f.parent_id
        )
            throw Error('Recovery requires a private note in its original writable notebook.');
        const copy = { ...edit(row), id: uid(), base: null, baseDigest: null, history: [], dirty: !draft };
        if (draft) copy.conflict = row.id;
        else {
            copy.title = recoveredTitle(row.title).replaceAll('\0', '');
            copy.body = row.body.replaceAll('\0', '');
            copy.f.created_time = copy.f.user_created_time = String(Date.now());
        }
        const links = draft
            ? []
            : this.tags(row.id).map((tag) => make(6, '', { note_id: copy.id, tag_id: tag.id }));
        await this.save({ ...original, base: baseline, history: row.history }, copy, ...links);
        return copy;
    }
    async repairOrganization(row, reply) {
        const change = reply.status === 404 ? null : await prepareChange(row.id, checked(reply).body);
        if (this.get(row.id) !== row || !row.dirty || !catalog(row) || this.protected(row))
            throw Error('Settings changed or are locked. Open Sync and recovery again.');
        const client = parseJSON(row.f.user_data)[namespace].client?.v;
        if (
            typeof client !== 'string' ||
            (client !== this.prefs.client && !client.startsWith(this.prefs.client + '.cover.'))
        )
            throw Error('This record belongs to another device. No changes made.');
        if (reply.status === 404) {
            if (!row.base) return this.save({ ...row, paused: false });
            if ([...this.rows.values()].some((r) => r.f.parent_id === row.id))
                throw Error('This record contains other items. No changes made.');
            // Re-key only this device's private settings after an explicit repair.
            // Never send a DELETE or overwrite the missing server ID.
            const replacement = make(2, row.title, { parent_id: '', user_data: row.f.user_data });
            return this.save({ id: row.id, remove: true }, replacement);
        }
        const result = reconcileOrganization(row, change, this.prefs.client);
        if (!result) throw Error('Could not verify the server settings record. Both copies were kept.');
        return this.save({ ...result, paused: false });
    }
    conflictChoices(original, copy) {
        if (
            !copy?.conflict ||
            copy.type !== 1 ||
            copy.merge ||
            this.get(copy.id) !== copy ||
            this.get(copy.conflict) !== original ||
            this.editing?.(copy.id) ||
            this.editing?.(copy.conflict) ||
            !this.visible(copy) ||
            this.draft(copy) ||
            original?.dirty ||
            original?.conflict ||
            (original && (!this.visible(original) || original.type !== 1))
        )
            return [];
        const choices = ['server'];
        const parent = this.get(copy.f.parent_id);
        if (
            !this.writable(parent) ||
            this.protected(copy) ||
            this.ancestors(copy).some(
                (r) =>
                    (r.f.share_id || +r.f.is_shared) &&
                    (!original?.f.share_id ||
                        original.f.share_id !== r.f.share_id ||
                        !this.grants?.has(r.f.share_id)),
            )
        )
            return choices;
        if (!original) return +copy.f.deleted_time ? choices : [...choices, 'local'];
        if (
            !original.base ||
            original.f.parent_id !== copy.f.parent_id ||
            this.protected(original) ||
            this.draft(original) ||
            readOnly(original) ||
            (copy.f.share_id || '') !== (original.f.share_id || '') ||
            (original.f.share_id && !this.grants?.has(original.f.share_id))
        )
            return choices;
        if (+original.f.deleted_time) return +copy.f.deleted_time ? choices : [...choices, 'local'];
        if (+copy.f.deleted_time) return [...choices, 'delete'];
        return [...choices, 'local', 'merge', 'delete'];
    }
    async resolveConflict(original, copy, choice, preview) {
        if (!this.conflictChoices(original, copy).includes(choice))
            throw Error('The versions changed or are unavailable. Review them again.');
        // The losing local version remains recoverable, never a new upload.
        const archive = {
            ...copy,
            base: null,
            baseDigest: null,
            localTrash: true,
            conflict: null,
            attempted: undefined,
            ancestor: undefined,
            trashOnly: false,
            dirty: false,
            f: { ...copy.f, deleted_time: String(Date.now()) },
        };
        if (choice === 'server') return this.save(archive);
        if (choice === 'delete')
            return this.save(edit(original, {}, { deleted_time: String(Date.now()) }), archive);
        if (!original) {
            // A confirmed server deletion. A conditional create cannot replace a
            // note that reappears while the user is reviewing the conflict.
            const restored = edit({ ...revision(copy), id: copy.conflict, history: copy.history });
            return this.save(restored, archive);
        }
        const selected = choice === 'merge' ? preview : copy;
        if (!selected || typeof selected.body !== 'string' || typeof selected.title !== 'string')
            throw Error('Preview the merge first.');
        const fields = { markup_language: selected.f.markup_language || '1' };
        if (+original.f.deleted_time) fields.deleted_time = '0';
        for (const key of ['is_todo', 'todo_due', 'todo_completed']) {
            if (
                copy.f[key] !== undefined &&
                (choice === 'local' || (copy.ancestor && copy.ancestor.f[key] === original.f[key]))
            )
                fields[key] = copy.f[key];
        }
        if (
            sameNoteText(original, selected) &&
            Object.keys(fields).every((k) => sameField(k, fields[k], original.f[k]))
        )
            return this.save(archive);
        const previous = {
            time: Date.now(),
            title: original.title,
            body: original.body,
            format: +original.f.markup_language || 1,
        };
        const result = edit(
            original,
            {
                title: selected.title,
                body: selected.body,
                history: [previous, ...(original.history || [])].slice(0, 25),
            },
            fields,
        );
        await this.save(result, archive);
    }

    // Fetch and hash before entering this synchronous staging pass. Read the
    // latest local rows, including edits made while the server was responding.
    // Later events in this page must see earlier ones, even for the same ID.
    async applyPage(changes, unreadable, cursor, checkpoint = {}) {
        const pending = new Map();
        const deferredDeletes = new Set(this.prefs.deferredDeletes || []);
        const view = Object.create(this);
        view.prefs = { ...this.prefs, locked: [...this.prefs.locked] };
        view.get = (id) =>
            pending.has(id) ? (pending.get(id).remove ? undefined : pending.get(id)) : this.get(id);
        view.stage = (...items) => {
            for (const item of items) pending.set(item.id, item);
        };
        for (const change of changes) {
            const { id, error, missing } = change;
            if (missing || error) deferredDeletes.delete(id);
            if (missing) {
                // The cursor will pass this event even when we have never seen the item.
                unreadable.set(id, 'The server copy was unavailable. Sync again before editing.');
                continue;
            }
            if (error) {
                unreadable.set(id, error);
                continue;
            }
            try {
                view.stageChange(change);
                unreadable.delete(id);
                deferredDeletes.delete(id);
            } catch (e) {
                if (!e.message.startsWith('Concurrent changes')) throw e;
                if (!change.incoming) deferredDeletes.add(id);
                else deferredDeletes.delete(id);
                unreadable.set(id, e.message);
            }
        }
        // Another device can nest a notebook inside one that was moved here.
        // Neither would be reachable. Undo the move that has not been sent.
        for (const { id } of [...view.rows.values()].filter((r) => r.type === 2 && r.dirty)) {
            const row = view.get(id);
            if (!row?.dirty || row.removed || !view.loops(row)) continue;
            const home = row.ancestor?.f.parent_id || '';
            const undone = (parent_id) => ({ ...row, f: { ...row.f, parent_id } });
            view.stage(view.loops(undone(home)) ? undone('') : undone(home));
        }
        const settings = { ...checkpoint };
        if (view.prefs.locked.length !== this.prefs.locked.length) settings.locked = view.prefs.locked;
        if (cursor !== undefined) {
            if (cursor) settings.cursor = cursor;
            settings.unreadable = [...unreadable.keys()];
            settings.deferredDeletes = [...deferredDeletes].filter((id) => unreadable.has(id));
        }
        const batch = [...pending.values()];
        if (Object.keys(settings).length) batch.push({ ...this.prefs, ...settings });
        if (batch.length) {
            await this.save(...batch);
            Object.assign(this.prefs, settings);
        }
    }
    stageChange({ id, incoming, baseline, digest }) {
        const local = this.get(id);
        if (incoming && local && incoming.type !== local.type)
            throw Error('Concurrent changes to the item type. Local data was kept.');
        if (incoming && ![1, 2, 4, 5, 6].includes(incoming.type)) return;
        if (incoming?.f.share_id)
            incoming.writableShare = this.grants ? this.grants.has(incoming.f.share_id) : !!local?.writableShare;
        if (!incoming && (!local || local.localTrash)) return;
        if (incoming && sameBase(local, baseline, digest)) {
            if (local.base !== baseline || !local.baseDigest)
                this.stage({ ...local, base: baseline, baseDigest: digest });
            return;
        }
        const organization = reconcileOrganization(local, { incoming, baseline, digest }, this.prefs.client);
        if (organization) return this.stage(organization);
        const trash = reconcileTrash(local, incoming, baseline, digest);
        if (trash && !this.editing?.(id)) return this.stage(trash);
        const rebased = reconcileNote(local, { incoming, baseline, digest }, this.editing?.(id));
        if (rebased && !(rebased.type === 2 && this.loops(rebased))) {
            if (local.type === 1 && this.protected(local) && !this.protected(rebased)) this.prefs.locked.push(id);
            return this.stage(rebased);
        }
        // A previous PUT may have succeeded even if the reply was lost.
        const echo = incoming && local && !local.removed && matchesSent(decode(encode(local), id), incoming);
        // A clock refresh does not disturb an open editor. Never replace
        // different text while it may still have a live selection or draft.
        const unchangedEditor =
            local &&
            incoming &&
            !local.dirty &&
            local.type === 1 &&
            sameNoteText(local, incoming) &&
            sameBoundary(local, incoming);
        if (this.editing?.(id) && !echo && !unchangedEditor)
            throw Error('Concurrent changes to the open note. Close the note to compare versions.');
        if (
            local &&
            this.prefs['draft.' + id] &&
            (!incoming || (incoming.f.share_id || '') !== (local.f.share_id || ''))
        )
            throw Error('Concurrent changes. Resolve the local Markdown draft before changing sharing or accepting deletion.');
        if (local?.removed && incoming)
            throw Error('Concurrent changes to a removed item. Review the server version.');
        if (local?.dirty && !echo) {
            if (!incoming && local.removed) return this.stage({ id, remove: true });
            if (!incoming && !local.base) return;
            // Both sides discarded this shared note and nothing here was unsent.
            if (!incoming && local.trashOnly && +local.f.deleted_time) return this.stage({ id, remove: true });
            if (catalog(local))
                throw Error(
                    'Concurrent changes to organization settings. The server record could not be safely merged. Your local settings are saved.',
                );
            if (local.type !== 1)
                throw Error(
                    'Concurrent changes to ' +
                        (local.title || 'a library item') +
                        '. Sync paused to preserve both versions.',
                );
            const conflict = {
                ...local,
                id: uid(),
                dirty: false,
                base: null,
                baseDigest: null,
                attempted: undefined,
                conflict: id,
                trashOnly: false,
            };
            if (this.protected(local)) {
                this.prefs.locked.push(conflict.id);
                if (incoming && !this.protected(incoming)) this.prefs.locked.push(id);
            }
            return this.stage(
                conflict,
                incoming
                    ? { ...incoming, base: baseline, baseDigest: digest, history: local.history }
                    : { id, remove: true },
            );
        }
        if (!incoming) return this.stage({ id, remove: true });
        if (local && this.protected(local) && !this.protected(incoming)) {
            this.prefs.locked.push(id);
        }
        this.stage({ ...incoming, base: baseline, baseDigest: digest, history: local?.history });
    }
}
// A matching deletion is already satisfied. For timestamp-only changes, carry
// just the Trash operation onto the fresh server row, preserving its metadata.
// Never infer intent from deleted_time alone: a pending body edit may coexist.
function reconcileTrash(local, incoming, baseline, digest) {
    if (
        !local?.trashOnly ||
        !local.dirty ||
        !local.base ||
        local.removed ||
        local.type !== 1 ||
        !(+local.f.deleted_time > 0) ||
        local.f.share_id ||
        +local.f.is_shared ||
        readOnly(local)
    )
        return null;
    if (!incoming)
        return { ...local, base: null, baseDigest: null, dirty: false, trashOnly: false, localTrash: true };
    if (
        incoming.type !== 1 ||
        incoming.id !== local.id ||
        incoming.f.share_id ||
        +incoming.f.is_shared ||
        readOnly(incoming) ||
        !sameNoteText(local, incoming)
    )
        return null;
    const clocks = new Set(['updated_time', 'user_updated_time', 'sync_time', 'deleted_time']);
    for (const key of new Set([...Object.keys(local.f), ...Object.keys(incoming.f)])) {
        if (!clocks.has(key) && (local.f[key] ?? '') !== (incoming.f[key] ?? '')) return null;
    }
    const current = { ...incoming, base: baseline, baseDigest: digest, history: local.history };
    if (+incoming.f.deleted_time > 0) return current;
    if (+incoming.f.updated_time < +local.f.created_time || !Number.isFinite(+incoming.f.updated_time))
        return null;
    return { ...edit(current, {}, { deleted_time: local.f.deleted_time }), paused: local.paused };
}
// Conservative three-way merge. Never splice inside an HTML element. When
// both sides edit the same block, show both versions before committing.
function mergePreview(original, copy) {
    const base = copy.ancestor;
    const format = copy.f.markup_language || '1';
    const title = base && copy.title === base.title ? original.title : copy.title;
    const result = (body, overlap = false) => ({ title, body, overlap, f: { markup_language: format } });
    if (format !== (original.f.markup_language || '1')) return null;
    if (original.body === copy.body) return result(copy.body);
    if (base && (base.f.markup_language || '1') === format) {
        if (base.body === original.body) return result(copy.body);
        if (base.body === copy.body) return result(original.body);
        const tokens = (body) => {
            if (format !== '2') return body.split('\n');
            const blocks = body.match(/<p(?:\s[^>]*)?>(?:(?!<\/?p[\s>])[\s\S])*?<\/p>/gi) || [];
            return blocks.join('') === body ? blocks : null;
        };
        const start = tokens(base.body),
            left = tokens(copy.body),
            right = tokens(original.body);
        if (start && left && right) {
            function change(lines) {
                let from = 0,
                    end = start.length,
                    to = lines.length;
                while (from < end && from < to && start[from] === lines[from]) from++;
                while (end > from && to > from && start[end - 1] === lines[to - 1]) {
                    end--;
                    to--;
                }
                return { from, end, lines: lines.slice(from, to) };
            }
            const [a, b] = [change(left), change(right)].sort((x, y) => x.from - y.from);
            if (a.from !== b.from && a.end <= b.from) {
                return result(
                    [
                        ...start.slice(0, a.from),
                        ...a.lines,
                        ...start.slice(a.end, b.from),
                        ...b.lines,
                        ...start.slice(b.end),
                    ].join(format === '2' ? '' : '\n'),
                );
            }
        }
    }
    return result(
        format === '2'
            ? '<h2>Local</h2>' + copy.body + '<hr><h2>Server</h2>' + original.body
            : '## Local\n\n' + copy.body + '\n\n---\n\n## Server\n\n' + original.body,
        true,
    );
}
function sameNoteText(a, b) {
    return a.title === b.title && sameBody(a, b);
}
function sameBody(a, b) {
    return (
        a.body.replaceAll('\r\n', '\n') === b.body.replaceAll('\r\n', '\n') &&
        (a.f.markup_language || '1') === (b.f.markup_language || '1')
    );
}
const clocks = new Set(['updated_time', 'user_updated_time', 'sync_time']);
// Joplin Server rewrites number fields when it saves an edit: a blank becomes 0
// or 0.00000000. Compare the numbers, or our own upload looks like a conflict.
const numbers = new Set([
    ...dates,
    'deleted_time',
    'is_conflict',
    'is_shared',
    'is_read_only',
    'is_locked',
    'is_todo',
    'todo_due',
    'todo_completed',
    'order',
    'latitude',
    'longitude',
    'altitude',
    'size',
    'encryption_applied',
    'encryption_blob_encrypted',
    'blob_updated_time',
    'ocr_status',
    'ocr_driver_id',
]);
function sameField(key, a, b) {
    if (key === 'markup_language') return (a || '1') === (b || '1');
    if ((a ?? '') === (b ?? '')) return true;
    return numbers.has(key) && Number(a || 0) === Number(b || 0);
}
function sameAccess(a, b) {
    return ['share_id', 'is_shared', 'is_read_only', 'is_locked', 'is_conflict', 'encryption_applied'].every(
        (k) => sameField(k, a.f[k], b.f[k]),
    );
}
// Two devices never pick the same instant. Only being in Trash matters.
const samePlace = (a, b) =>
    sameField('parent_id', a.f.parent_id, b.f.parent_id) && !!+a.f.deleted_time === !!+b.f.deleted_time;
function sameBoundary(a, b) {
    return sameAccess(a, b) && samePlace(a, b);
}
// Only rebase changes provably independent of text. Never guess a common
// ancestor from a timestamp, a history entry or a matching title.
function reconcileNote(local, { incoming, baseline, digest }, editing) {
    // A notebook/tag change also survives a clock-only revision and changes to
    // other fields. Never reconcile across a share transition or a catalog.
    if (
        local?.dirty &&
        [2, 5].includes(local.type) &&
        local.ancestor?.id === local.id &&
        incoming &&
        !local.removed &&
        incoming.type === local.type &&
        !catalog(local) &&
        !catalog(incoming) &&
        !readOnly(local) &&
        !readOnly(incoming) &&
        sameAccess(local.ancestor, local) &&
        sameAccess(local, incoming)
    ) {
        const base = local.ancestor;
        const current = { ...incoming, base: baseline, baseDigest: digest };
        const props = {}, fields = {};
        if (local.title !== base.title && local.title !== incoming.title) {
            if (incoming.title !== base.title) return null;
            props.title = local.title;
        }
        for (const key of new Set([...Object.keys(base.f), ...Object.keys(local.f)])) {
            if (clocks.has(key)) continue;
            const trash = key === 'deleted_time';
            const same = (a, b) => (trash ? !!+a.f[key] === !!+b.f[key] : sameField(key, a.f[key], b.f[key]));
            if (same(local, base) || same(local, incoming)) continue;
            if (!same(incoming, base) || local.f[key] === undefined) return null;
            fields[key] = local.f[key];
        }
        if (!Object.keys(props).length && !Object.keys(fields).length) return current;
        return { ...edit(current, props, fields), paused: local.paused };
    }
    if (
        !local?.dirty ||
        local.type !== 1 ||
        local.removed ||
        local.conflict ||
        !incoming ||
        incoming.type !== 1 ||
        readOnly(local) ||
        readOnly(incoming) ||
        !sameAccess(local, incoming) ||
        (+local.f.is_shared && !local.f.share_id)
    )
        return null;
    const attempted = local.attempted && matchesSent(local.attempted, incoming);
    const base = attempted ? local.attempted : local.ancestor;
    if (!base || base.id !== local.id || !sameAccess(base, incoming)) return null;
    if (attempted ? !samePlace(base, incoming) : local.attempted && !samePlace(local.attempted, local)) return null;
    // Never hide writing in Trash that the other device could not see.
    const [was, mine, theirs] = [base, local, incoming].map((r) => !!+r.f.deleted_time);
    if (mine && !was && !theirs && !sameNoteText(incoming, base)) return null;
    if (theirs && !was && !mine && !sameNoteText(local, base)) return null;
    if (editing && !samePlace(base, incoming)) return null;
    // A renamed note and a changed paragraph are independent. Body and
    // markup language stay together. Defer visible remote edits until close.
    if (
        editing &&
        ((incoming.title !== base.title && incoming.title !== local.title) ||
            (!sameBody(incoming, base) && !sameBody(incoming, local)))
    )
        return null;
    const useTitle = local.title !== base.title && local.title !== incoming.title;
    const useBody = !sameBody(local, base) && !sameBody(local, incoming);
    if (useTitle && incoming.title !== base.title) return null;
    let mergedBody = local.body;
    if (useBody && !sameBody(incoming, base)) {
        // Only merge independent substitutions on unambiguous plain text lines.
        // Rich text, moved lines, duplicate lines and markup require a review.
        if ([base, local, incoming].some(r => +(r.f.markup_language || 1) !== 1 ||
            r.body.length > 512000 || /[<>`|~*_[\\]|^ {4}|^\s*[-+#>]/m.test(r.body))) return null;
        const [before, mine, theirs] = [base, local, incoming].map(r => r.body.split('\n'));
        if (mine.length !== before.length || theirs.length !== before.length) return null;
        const original = new Set(before);
        if (original.size !== before.length) return null;
        for (let i = 0; i < before.length; i++) {
            if ((mine[i] !== before[i] && original.has(mine[i])) ||
                (theirs[i] !== before[i] && original.has(theirs[i]))) return null;
            if (mine[i] === before[i]) mine[i] = theirs[i];
            else if (theirs[i] !== before[i] && theirs[i] !== mine[i]) return null;
        }
        mergedBody = mine.join('\n');
    }
    const fields = {};
    for (const key of new Set([...Object.keys(local.f), ...Object.keys(base.f)])) {
        if (
            clocks.has(key) ||
            key === 'extracted_resource_ids' ||
            key === 'markup_language' ||
            (key === 'deleted_time' && (mine === was || mine === theirs)) ||
            sameField(key, local.f[key], base.f[key]) ||
            sameField(key, local.f[key], incoming.f[key])
        )
            continue;
        // Two different destinations. Nothing written is lost by leaving the
        // note where the server has it.
        if (key === 'parent_id' && !sameField(key, incoming.f[key], base.f[key])) continue;
        if (key === 'deleted_time') {
            fields[key] = local.f[key] || '0';
            continue;
        }
        if (!sameField(key, incoming.f[key], base.f[key]) || local.f[key] === undefined) return null;
        fields[key] = local.f[key];
    }
    const current = { ...incoming, base: baseline, baseDigest: digest, history: local.history };
    if (!useTitle && !useBody && !Object.keys(fields).length) return current;
    if (useBody) fields.markup_language = local.f.markup_language || '1';
    if (useBody && mergedBody !== local.body) {
        current.history = [{ title: local.title, body: local.body, format: 1, time: Date.now() },
            ...(local.history || [])].slice(0,25);
    }
    const next = edit(
        current,
        { title: useTitle ? local.title : incoming.title, body: useBody ? mergedBody : incoming.body },
        fields,
    );
    return { ...next, paused: local.paused };
}
function cleanMerge(lib, merged) {
    return merged?.type === 2 && lib.loops(merged) ? null : merged;
}
function sameBase(row, baseline, digest) {
    return !!row?.base && (row.base === baseline || (!!digest && row.baseDigest === digest));
}
// Like iOS, compare all sent fields after decoding. The server may add fields.
// Never adopt an unexpected permission, deletion or parent as an upload echo.
function matchesSent(sent, remote) {
    if (
        sent.id !== remote.id ||
        sent.type !== remote.type ||
        sent.title !== remote.title ||
        sent.body !== remote.body
    )
        return false;
    for (const key of ['parent_id', 'share_id']) {
        if ((sent.f[key] || '') !== (remote.f[key] || '')) return false;
    }
    for (const key of ['is_shared', 'is_read_only', 'is_locked', 'deleted_time', 'is_conflict']) {
        if (+(sent.f[key] || 0) !== +(remote.f[key] || 0)) return false;
    }
    return Object.entries(sent.f).every(
        // The server can rebuild the attachment index for the identical body.
        ([key, value]) =>
            (sent.type === 1 && (clocks.has(key) || key === 'extracted_resource_ids')) ||
            sameField(key, value, remote.f[key]),
    );
}
function deletion(id) {
    return { id, incoming: null, baseline: null, digest: null };
}
async function prepareChange(id, wire) {
    if (typeof wire !== 'string') throw Error('Malformed server item response');
    const incoming = decode(wire, id);
    if ([...dates].some((key) => incoming.f[key] === 'NaN')) throw Error('Malformed server item date');
    const fields = Object.keys(incoming.f)
        .sort()
        .map((key) => [key, incoming.f[key]]);
    const [baseline, digest] = await Promise.all([
        hash(wire),
        hash(JSON.stringify([id, incoming.type, incoming.title, incoming.body, fields])),
    ]);
    return { id, incoming, baseline, digest };
}
// A transient gateway failure can be retried on the same read. Never
// replay a mutation or ignore a server-specified delay.
async function fetchSyncRead(call, action, request) {
    if (action !== 'delta' && action !== 'read') throw Error('Expected a sync read.');
    const response = await call(action, request);
    if (![502, 504].includes(response.status) || response.retryAfter != null) return response;
    await new Promise(resolve => setTimeout(resolve, 350 + Math.random() * 400));
    return call(action, request);
}
async function fetchPage(call, work, report) {
    if (work.length) report?.(0, work.length);
    const changes = [];
    for (let i = 0; i < work.length; i += 6) {
        // Drain the entire group before surfacing a failure so a retry cannot
        // overlap unresolved requests from the previous attempt.
        const group = await Promise.allSettled(
            work.slice(i, i + 6).map(async ({ id, deleted }) => {
                let result;
                try {
                    result = await fetchSyncRead(call, 'read', { id });
                } catch (e) {
                    // One unsupported or damaged envelope cannot stop the library.
                    if (!e.item) throw e;
                    return { id, error: e.message };
                }
                if (result.status === 404) return deleted ? deletion(id) : { id, missing: true };
                checked(result);
                try {
                    return await prepareChange(id, result.body);
                } catch (e) {
                    if (!/^(Malformed server item|Wrong item returned)/.test(e.message)) throw e;
                    return { id, error: e.message };
                }
            }),
        );
        for (const item of group) {
            if (item.status === 'rejected') throw item.reason;
            changes.push(item.value);
        }
        report?.(changes.length, work.length);
    }
    return changes;
}
function checked(result) {
    if (!(result.status >= 200 && result.status < 300))
        throw Object.assign(Error(
            'Server returned HTTP ' +
                result.status +
                '. ' +
                (result.reason ||
                    ([401, 403].includes(result.status)
                        ? 'Check your session and notebook permissions.'
                        : 'Please retry.')),
        ), { status: result.status, retryAfter: result.retryAfter });
    return result;
}
// Weak ETags cannot guard If-Match. Compare again just before mutation
// on servers that only provide a coarse timestamp or no validator.
async function checkRevision(call, id, before) {
    if (before.status === 404 || /^"[^"\r\n]+"$/.test(before.etag || '')) return;
    const current = checked(await fetchSyncRead(call, 'read', { id }));
    if (current.body !== before.body) {
        const [prior, next] = await Promise.all([
            prepareChange(id, before.body),
            prepareChange(id, current.body),
        ]);
        if (prior.digest !== next.digest) return next;
    }
    before.etag = undefined;
    before.modified = current.modified;
}
// Transport failures carry no HTTP status. Mark them so an item is not blamed.
function tracked(call) {
    return Object.assign(async (...request) => {
        try {
            return await call(...request);
        } catch (e) {
            // A missing file or a wait for Wi-Fi only concerns that attachment.
            if (!e.item && !e.status && request[0] !== 'attach') e.offline = true;
            throw e;
        }
    }, call);
}
// A new account has no sync information until its first client writes it.
async function initialize(lib, call) {
    const listing = JSON.parse(checked(await call('children')).body);
    // A missing file on a used server is damage, not an invitation to replace it.
    if (lib.prefs.cursor || lib.prefs.encrypted || !Array.isArray(listing.items) || listing.items.length || +listing.has_more)
        throw Error('Set up or repair this sync server with Joplin Desktop before connecting.');
    checked(await call('initialize', { body: JSON.stringify({
        version: 3,
        e2ee: { value: false, updatedTime: 0 },
        activeMasterKeyId: { value: '', updatedTime: 0 },
        masterKeys: [],
        ppk: { value: null, updatedTime: 0 },
        appMinVersion: '3.0.0',
    }) }));
    return call('info');
}
async function synchronize(lib, request, progress, status) {
    const call = tracked(request);
    if (lib.db?.room && !lib.db.room(0)) throw Error('Low storage. Free space to resume sync.');
    if (call.identity) {
        const identity = await call.identity();
        if (!identity || (lib.prefs.identity && lib.prefs.identity !== identity))
            throw Error('Server account changed. Reconnect the original account.');
        if (!lib.prefs.identity) await lib.configure({ identity });
    }
    let target = await call('info');
    if (target.status === 404) target = await initialize(lib, call);
    const info = JSON.parse(checked(target).body);
    if (
        info.version !== 3 ||
        typeof info.e2ee?.value !== 'boolean' ||
        (info.e2ee.value && !call.unlocked?.())
    )
        throw Error('Sync paused. Unlock your Joplin encryption keys.');
    if (call.grants) {
        lib.grants = await call.grants();
        const updates = !lib.grants ? [] : [...lib.rows.values()].filter(
            (r) => r.f.share_id && !!r.writableShare !== lib.grants.has(r.f.share_id),
        );
        if (updates.length)
            await lib.save(...updates.map((r) => ({ ...r, writableShare: lib.grants.has(r.f.share_id) })));
    }
    const checkpoint = lib.prefs.rescan;
    const seen = new Set([checkpoint?.cursor || lib.prefs.cursor || '']),
        unreadable = new Map();
    const deletions = new Set(lib.prefs.deferredDeletes || []);
    // An update on a later page can supersede a deferred deletion. Keep
    // pending reads durable, but wait for current deltas before retrying.
    const retry = new Set(lib.prefs.unreadable || []);
    for (const id of retry) unreadable.set(id, 'Waiting to retry this item.');
    // Hold destructive changes across page boundaries and interrupted passes.
    // IDs, cursor and remaining rescan work commit in one SQLite transaction.
    const held = new Set(lib.prefs.held || []), ready = new Map();
    const hard = new Set(lib.prefs.hardRemovals || []);
    const stage = async (changes, cursor, rescan) => {
        const regular = [];
        for (const change of changes) {
            const local = lib.get(change.id);
            if (local?.base && !local.removed && !+local.f.deleted_time &&
                (change.incoming === null || +change.incoming?.f.deleted_time > 0)) {
                held.add(change.id);
                if (change.incoming === null) hard.add(change.id);
                else hard.delete(change.id);
                ready.set(change.id, change);
            } else {
                held.delete(change.id);
                hard.delete(change.id);
                ready.delete(change.id);
                regular.push(change);
            }
        }
        await lib.applyPage(regular, unreadable, cursor, { held: [...held], hardRemovals: [...hard], rescan });
    };
    let retryCheckpoint = !!checkpoint;
    let batch = 0, cursor = checkpoint?.cursor || lib.prefs.cursor || '',
        rescan = checkpoint ? new Set(checkpoint.remaining) : undefined;
    for (;;) {
        const label = 'Batch ' + ++batch;
        status?.('Loading batch ' + batch);
        const reply = await fetchSyncRead(call, 'delta', { cursor });
        if ((!rescan || retryCheckpoint) && cursor && reply.status === 400 && reply.code === 'resyncRequired') {
            // Keep the expired cursor on disk until reconciliation finishes.
            // Interrupted rescans must not lose the set of unmatched server IDs.
            retryCheckpoint = false;
            rescan = new Set([...lib.rows.values()].filter(r => r.base).map(r => r.id));
            seen.clear();
            cursor = '';
            continue;
        }
        retryCheckpoint = false;
        const page = JSON.parse(checked(reply).body);
        if (!Array.isArray(page?.items) || ![undefined, false, true, 0, 1].includes(page.has_more))
            throw Error('Invalid delta page.');
        const raw = page.cursor;
        const empty = raw == null || raw === '';
        const valid = typeof raw === 'string' ? raw.trim().length > 0 : Number.isSafeInteger(raw) && raw >= 0;
        if (!valid && !(empty && !cursor && !rescan && !page.has_more && !page.items.length))
            throw Error('Missing or invalid sync cursor. Retry sync.');
        const next = String(raw ?? '');
        if (seen.has(next) && (page.has_more || page.items.length || next !== cursor))
            throw Error('The server cursor did not advance.');
        seen.add(next);
        const work = [];
        for (const event of page.items) {
            if (typeof event?.item_name !== 'string' || !event.item_name)
                throw Error('Incomplete server change. Retry sync.');
            if (!/^[a-f0-9]{32}\.md$/i.test(event.item_name)) continue;
            if (![1, 2, 3, '1', '2', '3'].includes(event.type))
                throw Error('Unrecognized server change. Retry sync.');
            work.push({ id: event.item_name.slice(0, -3), deleted: +event.type === 3 });
        }
        // Each read returns the current revision. Replaying older events for
        // the same ID can otherwise replace a later delete with a missing read.
        const unique = new Map(work.map((item) => [item.id, item]));
        const changes = await fetchPage(call, [...unique.values()], (done, total) =>
            status?.(label, done, total),
        );
        if (rescan) {
            for (const id of unique.keys()) rescan.delete(id);
            if (!page.has_more) {
                // Both a full scan and an individual read must confirm absence.
                const unmatched = [...rescan].map(id => ({id,deleted:true}));
                const checkedRows = await fetchPage(call,unmatched,(done,total)=>status?.('Reconciling',done,total));
                for (const change of checkedRows) changes.push(change);
            }
        }
        for (const change of changes) retry.delete(change.id);
        await stage(changes, rescan && page.has_more ? lib.prefs.cursor : next,
            rescan && page.has_more ? { cursor: next, remaining: [...rescan] } : null);
        cursor = next;
        if (work.length) progress();
        if (!page.has_more) break;
    }
    if (retry.size) {
        const work = [...retry].map(id => ({ id, deleted: deletions.has(id) }));
        const retryChanges = await fetchPage(call, work, (done, total) => status?.('Retrying', done, total));
        await stage(retryChanges, lib.prefs.cursor || '', null);
        progress();
    }
    if (held.size || lib.prefs.removalReview) {
        const pending = [...held].filter(id => !ready.has(id)).map(id => ({ id, deleted: hard.has(id) }));
        for (const change of await fetchPage(call, pending, (n,total) => status?.('Reviewing removals', n,total)))
            ready.set(change.id, change);
        const removals = [...ready.values()].filter(c => c.incoming === null || +c.incoming?.f.deleted_time > 0);
        const affectedNotes = removals.filter(c => lib.get(c.id)?.type === 1).length;
        if (removals.length && (lib.prefs.removalReview || removals.length >= 50 ||
            (removals.length >= 5 && removals.length * 5 >= lib.rows.size) ||
            (affectedNotes >= 5 && affectedNotes * 5 >= lib.all(1).length))) {
            const rows = removals.map(c => [c.id, c.digest, lib.get(c.id)?.base]).sort();
            const digest = await hash(JSON.stringify([lib.prefs.identity, rows]));
            if (lib.prefs.removalApproval !== digest) {
                await lib.configure({ removalReview: { digest, count: removals.length }, removalApproval: null });
                throw Error('Review ' + removals.length + ' server removals before continuing.');
            }
            lib.snapshot('removals');
        }
        await lib.applyPage([...ready.values()], unreadable, lib.prefs.cursor || '',
            { held: [], hardRemovals: [], removalReview: null, removalApproval: null });
        progress();
    }
    const issues = [...unreadable].map(([id, message]) => ({ id, message }));
    await lib.repairLoops();
    if (lib.prefs.upload) {
        const pending = [...lib.rows.values()].filter((r) => r.dirty && !r.conflict);
        const priority = (r) =>
            r.removed ? (r.type === 6 ? 10 : r.type === 1 ? 11 : 12) : [2, 4, 5, 1, 6].indexOf(r.type);
        pending.sort(
            (a, b) =>
                priority(a) - priority(b) ||
                (a.removed ? -1 : 1) * (lib.ancestors(a).length - lib.ancestors(b).length),
        );
        if (pending.length) status?.('Checking uploads');
        let uploadIndex = 0, failures = 0;
        for (let row of pending) {
            status?.('Uploading', uploadIndex++, pending.length);
            if (lib.get(row.id) !== row || unreadable.has(row.id) || row.paused) continue;
            const dependencies = [row.f.parent_id, row.f.note_id, row.f.tag_id].filter(Boolean);
            if (row.type === 1)
                for (const match of row.body.matchAll(/(?::\/|data-resource-id=["'])([0-9a-f]{32})/gi)) {
                    if (lib.get(match[1])?.type === 4) dependencies.push(match[1]);
                }
            if (!row.removed && dependencies.some((id) => lib.get(id)?.dirty && !lib.get(id)?.base)) {
                issues.push({
                    id: row.id,
                    message: 'Waiting for a related notebook, note, tag or file to upload.',
                });
                continue;
            }
            if (lib.ancestors(row).some(readOnly) || (row.f.share_id && !lib.grants?.has(row.f.share_id))) {
                issues.push({
                    id: row.id,
                    message: 'Notebook is read-only or share permissions could not be verified.',
                });
                continue;
            }
            const id = row.id;
            try {
                const before = await fetchSyncRead(call, 'read', { id });
                if (before.status !== 404) {
                    checked(before);
                    if (typeof before.body !== 'string') throw Error('Missing server response. Retry sync.');
                } else if (row.base && !row.removed)
                    throw Error(
                        'Server copy unavailable. Your change is saved. Retry sync to check for a confirmed deletion.',
                    );
                let confirmed = before.status === 404 ? deletion(id) : await prepareChange(id, before.body);
                if (confirmed.incoming?.f.share_id)
                    confirmed.incoming.writableShare = !!lib.grants?.has(confirmed.incoming.f.share_id);
                if (row.type === 1 && confirmed.incoming?.f.share_id && !confirmed.incoming.writableShare)
                    throw Error('Verify edit access to the original shared notebook before uploading.');
                if (row.removed) {
                    if (row.type === 2 && [...lib.rows.values()].some((child) => child.f.parent_id === id))
                        throw Error('Waiting for all nested items to be removed.');
                    if (before.status !== 404) {
                        if (!sameBase(row, confirmed.baseline, confirmed.digest))
                            throw Error('The server version changed. Review this item.');
                        if (await checkRevision(call, id, before))
                            throw Error('The server version changed before removal. Review this item.');
                        if (lib.get(id) !== row) continue;
                        checked(await call('delete', { id, etag: before.etag, modified: before.modified }));
                        if ((await fetchSyncRead(call, 'read', { id })).status !== 404)
                            throw Error('The server did not confirm removal.');
                    }
                    if (lib.get(id) === row) await lib.save({ id, remove: true });
                    continue;
                }
                if (lib.get(id) !== row) continue;
                if (confirmed.incoming && confirmed.incoming.type !== row.type)
                    throw Error('The server returned a different item type. Local changes were kept.');
                if (!sameBase(row, confirmed.baseline, confirmed.digest)) {
                    const merged =
                        reconcileOrganization(row, confirmed, lib.prefs.client) ??
                        cleanMerge(lib, reconcileNote(row, confirmed, lib.editing?.(id))) ??
                        (!lib.editing?.(id) &&
                            reconcileTrash(row, confirmed.incoming, confirmed.baseline, confirmed.digest));
                    if (merged) {
                        await lib.save(merged);
                        if (!merged.dirty || lib.get(id) !== merged) continue;
                        row = merged;
                    }
                }
                const body = encode(
                    info.e2ee.value && row.type === 4
                        ? { ...row, f: { ...row.f, encryption_blob_encrypted: '1' } }
                        : row,
                );
                const sent = decode(body, id);
                if (!confirmed.incoming || !matchesSent(sent, confirmed.incoming)) {
                    if (
                        before.status === 404
                            ? !!row.base
                            : !sameBase(row, confirmed.baseline, confirmed.digest)
                    ) {
                        await lib.applyPage([confirmed], unreadable, lib.prefs.cursor || '');
                        if (unreadable.has(id)) throw Error(unreadable.get(id));
                        continue;
                    }
                    if (row.type === 4) {
                        if (row.base) throw Error('Cannot replace a synced file.');
                        if (!row.sent || row.sentEncrypted !== !!info.e2ee.value) {
                            checked(await call('attach', { id, create: true, share: row.f.share_id || '' }));
                            const latest = lib.get(id);
                            if (
                                !latest ||
                                latest.removed ||
                                latest.type !== 4 ||
                                latest.base ||
                                latest.f.share_id !== row.f.share_id ||
                                latest.f.size !== row.f.size
                            )
                                continue;
                            const sentFile = { ...latest, sent: true, sentEncrypted: !!info.e2ee.value };
                            await lib.save(sentFile);
                            if (latest !== row) continue;
                            row = sentFile;
                        }
                    }
                    const changed = await checkRevision(call, id, before);
                    if (changed) {
                        await lib.applyPage([changed], unreadable, lib.prefs.cursor || '');
                        if (unreadable.has(id)) throw Error(unreadable.get(id));
                        continue;
                    }
                    if (lib.get(id) !== row) continue;
                    if (row.type === 1) {
                        // Commit before PUT so an interrupted response (even after
                        // process death) can be distinguished from another writer.
                        row = { ...row, attempted: sent };
                        lib.recordingAttempt = true;
                        try {
                            await lib.save(row);
                        } finally {
                            lib.recordingAttempt = false;
                        }
                        if (lib.get(id) !== row) continue;
                    }
                    const result = await call('write', {
                        id,
                        body,
                        create: !row.base,
                        etag: before.etag,
                        modified: before.modified,
                    });
                    if ([409, 412].includes(result.status) && row.type === 1) {
                        const newest = checked(await fetchSyncRead(call, 'read', { id }));
                        if (newest.body !== before.body) {
                            await lib.applyPage(
                                [await prepareChange(id, newest.body)],
                                unreadable,
                                lib.prefs.cursor || '',
                            );
                            if (unreadable.has(id)) throw Error(unreadable.get(id));
                            continue;
                        }
                    }
                    checked(result);
                    const after = checked(await fetchSyncRead(call, 'read', { id }));
                    confirmed = await prepareChange(id, after.body);
                    if (!confirmed.incoming || !matchesSent(sent, confirmed.incoming)) {
                        // A JSON reserialization or a newer remote setting can change
                        // the bytes. A missing local update must still fail verification.
                        const organization = reconcileOrganization(row, confirmed, lib.prefs.client);
                        if (organization && !organization.dirty) {
                            const latest = lib.get(id);
                            const result =
                                latest === row
                                    ? organization
                                    : reconcileOrganization(latest, confirmed, lib.prefs.client);
                            if (result) await lib.save(result);
                            continue;
                        }
                        const trash =
                            confirmed.incoming &&
                            reconcileTrash(row, confirmed.incoming, confirmed.baseline, confirmed.digest);
                        if (!trash || trash.dirty) throw Error('The server copy changed during upload.');
                        if (lib.get(id) === row) {
                            await lib.save(trash);
                            continue;
                        }
                    }
                }
                const latest = lib.get(id);
                // Keep newer typing queued and retain server-added metadata on the next write.
                if (!latest) continue;
                const fields = { ...confirmed.incoming.f };
                if (latest !== row) {
                    const pending = { ...latest.f };
                    if (latest.type === 1) delete pending.extracted_resource_ids;
                    Object.assign(fields, pending);
                }
                await lib.save({
                    ...latest,
                    f: fields,
                    ancestor:
                        latest !== row && [1, 2, 5].includes(row.type) && !catalog(row)
                            ? revision(confirmed.incoming)
                            : undefined,
                    attempted: undefined,
                    base: confirmed.baseline,
                    baseDigest: confirmed.digest,
                    dirty: latest !== row,
                    trashOnly: latest !== row && !!latest.trashOnly,
                });
                failures = 0;
            } catch (e) {
                // Expired sessions, rate limits and a lost connection affect every
                // item. Stop here instead of waiting for each one to time out.
                // Any other failure may belong to this item, so try the next one.
                const outage = e.offline || [408, 500, 502, 504].includes(e.status);
                failures = outage ? failures + 1 : 0;
                if ([401, 429, 503].includes(e.status) || failures > 2) {
                    await lib.configure({ issues, unreadable: [...unreadable.keys()] });
                    throw e;
                }
                issues.push({ id, message: e.message, time: Date.now() });
            }
        }
    }
    status?.('Finishing sync');
    await lib.finishMerges();
    await lib.configure({ issues, unreadable: [...unreadable.keys()] });
    if (issues.length) throw Error(issues.length + ' item(s) paused. ' + issues[0].message);
    // Earlier builds also set lastSync on download-only passes. Only trust
    // a new checkpoint after checking the live queue, including racing edits.
    const { waiting, conflicts } = lib.syncQueue();
    const now = Date.now();
    await lib.configure({
        lastDownloadCheck: now,
        ...(lib.prefs.upload && !waiting && !conflicts ? { lastFullSync: now } : {}),
        error: '',
    });
}
function personalInbox(row) {
    return row.type === 2 && row.title === 'Inbox' && !row.f.parent_id &&
        !row.f.share_id && !+row.f.is_shared;
}
function inboxFirst(a,b) {
    return Number(personalInbox(b)) - Number(personalInbox(a));
}
if (typeof module !== 'undefined')
    module.exports = { personalInbox, inboxFirst, mergePreview, Library, make, edit, decode, encode, synchronize, hash };
