// The Mac app's data layer over the pinned Joplin core, as a command-line client.
// Reads one JSON command per line. Used only against a disposable server.
'use strict';
const { createHash, randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), readline = require('node:readline');
const { DatabaseSync } = require('node:sqlite');
const root = path.join(__dirname, '../..'), cache = path.join(root, '.build/server-tests');
const print = (value) => process.stdout.write(JSON.stringify(value) + '\n');
for (const name of ['log', 'info', 'warn', 'error', 'debug']) console[name] = (...a) => process.stderr.write(a.map(String).join(' ') + '\n');
global.window = new EventTarget();

function bundle() {
    const fd = fs.openSync('/Applications/Joplin.app/Contents/Resources/app.asar', 'r');
    let source;
    try {
        const prefix = Buffer.alloc(16);
        fs.readSync(fd, prefix, 0, 16, 0);
        const header = Buffer.alloc(prefix.readUInt32LE(12));
        fs.readSync(fd, header, 0, header.length, 16);
        const entry = JSON.parse(header).files['main-html.bundle.js'];
        source = Buffer.alloc(entry.size);
        fs.readSync(fd, source, 0, source.length, 8 + prefix.readUInt32LE(4) + Number(entry.offset));
    } finally { fs.closeSync(fd); }
    if (createHash('sha256').update(source).digest('hex') !== '1c9d71338b9ff09705a6a461a05eb094ac08c912f05b65b3344f474226d4152f')
        throw Error('Expected Joplin Desktop 3.7.24.');
    const hooks = createHash('sha256').update(fs.readFileSync(__filename));
    for (const name of ['joplin-hook', 'account-hook']) hooks.update(fs.readFileSync(path.join(root, 'scripts', name + '.py')));
    const file = path.join(cache, 'joplin-' + hooks.digest('hex').slice(0, 16) + '.cjs');
    if (fs.existsSync(file)) return file;
    const patched = execFileSync('python3', ['-c', `
import importlib, sys
bundle = sys.stdin.buffer.read()
for name in ("joplin-hook", "account-hook"):
    bundle = importlib.import_module(name).patch_renderer(bundle)
sys.stdout.buffer.write(bundle)
`], { input: source, cwd: path.join(root, 'scripts'), maxBuffer: source.length + 1024 * 1024 }).toString()
        .replaceAll('Qe(Qe("path").join(process.resourcesPath,"app.asar","lots","sync-policy.js"))',
            'Qe(' + JSON.stringify(path.join(root, 'scripts/runtime/sync-policy.js')) + ')')
        .replaceAll('Qe("./node_modules/node-fetch/lib/index.js")', 'globalThis.fetch');
    const end = '});w7u();})();';
    if (!patched.includes(end)) throw Error('The Joplin entry point changed.');
    fs.mkdirSync(cache, { recursive: true });
    const temporary = file + '.' + process.pid;
    fs.writeFileSync(temporary, patched.replace(end, `});module.exports=()=>({
        Note:ci().default, Folder:Fo().default, Setting:An().default, Tag:eh().default,
        NoteTag:xce().default, Resource:as().default, ResourceFetcher:$V().default, DecryptionWorker:HV().default,
        EncryptionService:Vx().default, KvStore:UV().default, BaseItem:za().default, BaseModel:Ii().default,
        JoplinDatabase:zni().default, itemIsReadOnly:lN().itemIsReadOnlySync, Shim:Nn().default, shimInit:RKt().shimInit,
        ItemChange:Vp().default, RevisionService:L7().default, restore:YMe().default,
        ModelType:Ii().ModelType, Registry:ly().default, BaseService:LT().default, FileDriver:IKe().default, FsDriver:_Xt().default,
        Logger:gr().default, Revision:G1e().default, MasterKey:S7().default,
        MarkdownIt:tMt(), MarkdownTasks:Tcr().default.plugin, MarkdownMark:qpr(), HtmlParser:sWe().Parser,
        Katex:Ccr(), MarkdownMath:zcr().default.plugin,
        ServerTarget:QRe().default, ShareService:fO().default, shareReducer:PT().default, BaseTarget:C2().default
    });})();`));
    fs.renameSync(temporary, file);
    return file;
}

let core, target, settings, profile;
const state = { appState: 'ready', syncStarted: false, settings: {}, shareService: { shares: [], shareInvitations: [], shareUsers: {} } };
const listeners = new Set();
const store = {
    getState: () => state,
    dispatch(action) { core.shareReducer(state, action); for (const notify of listeners) notify(); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
};
async function open(folder) {
    profile = folder;
    fs.mkdirSync(path.join(folder, 'resources'), { recursive: true });
    const saved = path.join(folder, 'settings.json');
    settings = fs.existsSync(saved) ? JSON.parse(fs.readFileSync(saved)) : {
        appType: 'desktop', appName: 'LotsOfNotes test', appId: 'test.local', env: 'prod', locale: 'en_US', syncVersion: 3,
        clientId: randomBytes(16).toString('hex'), profileDir: folder, resourceDir: path.join(folder, 'resources'), tempDir: folder,
        'sync.target': 0, 'sync.maxConcurrentConnections': 4, 'sync.wipeOutFailSafe': true, 'sync.lastPpkConsistencyCheck': {},
        'sync.resourceDownloadMode': 'manual', 'sync.interval': 300, 'sync.userId': '', 'welcome.wasBuilt': true,
    };
    core = require(bundle())();
    core.shimInit({ appVersion: '3.7.24' });
    Object.assign(core.Shim, {
        sqliteVec: () => null, clearTimeout,
        // Joplin waits between retries. Shorten only those pauses.
        setTimeout: (work, ms) => setTimeout(work, ms >= 1000 && ms <= 20000 ? 50 : ms), setInterval, clearInterval, platformName: () => 'darwin',
        msleep: (ms) => new Promise((done) => setTimeout(done, Math.min(ms, 50))), fsDriver: () => core.FileDriver.fsDriver_, appVersion: () => '3.7.24',
    });
    core.FileDriver.fsDriver_ = new core.FsDriver();
    core.EncryptionService.fsDriver_ = core.FileDriver.fsDriver_;
    core.Shim.waitForFrame = async () => {};
    core.Resource.fsDriver_ = core.FileDriver.fsDriver_;
    const logger = new core.Logger();
    if (process.env.DEBUG) { logger.addTarget('console'); logger.setLevel(core.Logger.LEVEL_INFO ?? 30); }
    core.Logger.initializeGlobalLogger(logger);
    core.BaseService.logger_ = logger;
    core.Registry.addClass(core.ServerTarget);
    for (const key of ['appId', 'appType', 'env', 'profileDir', 'resourceDir', 'tempDir']) core.Setting.setConstant(key, settings[key]);
    const sqlite = new DatabaseSync(path.join(folder, 'database.sqlite'));
    const run = (name) => async (query, args) => sqlite.prepare(query)[name](...(args || []));
    const db = new core.JoplinDatabase({ open: async () => {}, close: async () => sqlite.close(), sqliteErrorToJsError: (e) => e,
        selectAll: run('all'), selectOne: run('get'), exec: run('run') });
    core.BaseModel.setDb(db);
    await db.open({ name: path.join(folder, 'database.sqlite') });
    core.Setting.cache_ = [];
    core.Setting.value = (key) => settings[key];
    core.Setting.setValue = (key, value) => { settings[key] = value; fs.writeFileSync(saved, JSON.stringify(settings)); };
    core.Setting.saveAll = async () => {};
    core.BaseItem.syncShareCache = state.shareService;
    core.BaseItem.revisionService_ = core.RevisionService.instance();
    core.BaseItem.shareService_ = core.ShareService.instance();
    core.BaseItem.encryptionService_ = core.EncryptionService.instance();
    core.KvStore.instance().setDb(db);
    const worker = core.DecryptionWorker.instance();
    worker.setLogger(logger); worker.setKvStore(core.KvStore.instance()); worker.setEncryptionService(core.EncryptionService.instance());
    core.DecryptionWorker.instance().dispatch = () => {};
    core.BaseModel.dispatch = () => {};
    core.BaseTarget.dispatch = (action) => {
        if (action.type === 'SYNC_REPORT_UPDATE') state.syncReport = action.report;
    };
    for (const name of ['Folder', 'Note', 'Resource', 'Tag', 'NoteTag', 'MasterKey', 'Revision']) core.BaseItem.loadClass(name, core[name]);
    core.ShareService.instance().initialize(store, core.EncryptionService.instance());
    core.ServerTarget.prototype.logger = () => logger;
    target = new core.ServerTarget(db);
    target.setLogger(logger);
    window.lotsRuntime = {
        ...core, shim: core.Shim, bridge: {}, store, source: core.ItemChange.SOURCE_UNSPECIFIED, isSoleCacheWorkspace: () => true,
        createAttachmentCache: require('../../scripts/runtime/attachment-cache.js'), fs: fs.promises, path, crypto: require('node:crypto'),
        commands: { execute: async (command, ids) => {
            if (command === 'deleteNote') return core.Note.batchDelete(ids, { toTrash: true });
            if (command === 'restoreNote') return core.restore(core.ModelType.Note, await core.Note.byIds(ids, { fields: ['id', 'parent_id'] }));
            throw Error('Unexpected desktop command: ' + command);
        } },
    };
    window.LotsMarkdown = { fromHTML: (body) => body };
    for (const name of ['portable-format', 'organization', 'formula', 'editor', 'templates', 'export', 'adapter']) require('../../app/' + name + '.js');
    await window.notesAPI.ready;
}

let unlocked = false;
async function sync() {
    const engine = await target.synchronizer();
    const context = settings['sync.9.context'] ? JSON.parse(settings['sync.9.context']) : {};
    // The desktop registry saves the delta cursor after each pass.
    const next = await engine.start({ context, throwOnError: true, saveContextHandler: (value) => core.Setting.setValue('sync.9.context', JSON.stringify(value)) });
    if (next) core.Setting.setValue('sync.9.context', JSON.stringify(next));
    await core.ItemChange.waitForAllSaved();
    if (unlocked) await core.DecryptionWorker.instance().start({ materKeyNotLoadedHandler: 'throw', errorHandler: 'throw' });
    // The adapter does this when the desktop reports the end of a pass.
    await window.notesAPI.repairNotebooks();
    const report = engine.progressReport_ || {};
    if (report.errors?.length) throw Error(report.errors.map((e) => e.message || e).join('; '));
    return Object.fromEntries(Object.entries(report).filter(([, v]) => typeof v === 'number'));
}

async function encryption() {
    const service = core.EncryptionService.instance();
    for (let i = 0; !service.encryptionNonce_ && i < 800; i++) await new Promise((done) => setTimeout(done, 5));
    return service;
}
async function run(c) {
    const api = window.notesAPI, note = async () => (await api.snapshot()).notes.find((n) => n.id === c.id);
    const share = core && core.ShareService.instance();
    switch (c.op) {
        case 'open': await open(c.path); return true;
        case 'connect':
            for (const [key, value] of Object.entries({ path: c.url, userContentPath: '', username: c.email, password: c.password, apiKey: '' }))
                core.Setting.setValue('sync.9.' + key, value);
            core.Setting.setValue('sync.target', 9);
            // The same reset as a new sign-in in app/account.js.
            target = new core.ServerTarget(core.BaseModel.db());
            target.setLogger(core.BaseService.logger_);
            share.initialize(store, core.EncryptionService.instance());
            await sync();
            return { user: settings['sync.userId'] };
        case 'sync': return sync();
        case 'approve': return require('../../scripts/runtime/sync-policy.js').health.approve(
            require('../../scripts/runtime/sync-policy.js').health.pending()?.token);
        case 'book': return api.createNotebook(c.text, c.parent);
        case 'note': return api.createNote(c.parent, c.title, c.text);
        case 'edit': {
            const n = await note();
            await api.saveNote(c.id, { title: c.title ?? n.title, body: c.text ?? n.body }, n.updatedAt);
            return true;
        }
        case 'move': {
            const n = await note(), dest = (await api.snapshot()).notebooks.find(b => b.id === c.parent);
            await api.saveNote(c.id, {notebookId:c.parent, expectedBook:n.notebookId,
                expectedShare:n.shareId, moveShare:dest?.shareId}, n.updatedAt);
            return true;
        }
        case 'trash': await api.trashNote(c.id); return true;
        case 'restore': await api.restoreNote(c.id); return true;
        case 'trashBook': await api.trashNotebook(c.id); return true;
        case 'empty': {
            const view = await api.snapshot();
            await api.emptyTrash({ notes: view.notes.filter((n) => n.trashed), notebooks: view.trashedNotebooks });
            return true;
        }
        case 'renameBook': await api.renameNotebook(c.id, c.text); return true;
        case 'moveBook': {
            const book = (await api.snapshot()).notebooks.find((b) => b.id === c.id);
            await api.moveNotebook(c.id, c.parent || '', book.parentId);
            return true;
        }
        case 'tag': for (const title of c.tags) await api.changeTag(c.id, { title }, true); return true;
        case 'pin': case 'star': await api.organization.preference(c.op + '.' + c.id, c.on === false ? undefined : '1'); return true;
        case 'cover': await api.organization.cover(c.id, c.text); return true;
        case 'attach': {
            const file = await core.Shim.createResourceFromPath(c.text);
            const n = await note();
            await api.saveNote(c.id, { body: n.body + '<p><a href=":/' + file.id + '">' + file.title + '</a></p>' }, n.updatedAt);
            return file.id;
        }
        case 'fetch': {
            const file = path.join(profile, 'fetch-' + c.id), plain = file + '.plain';
            await (await target.fileApi()).get('.resource/' + c.id, { path: file, target: 'file' });
            if (fs.readFileSync(file).subarray(0, 5).toString() !== 'JED01') return fs.readFileSync(file).toString('base64');
            await core.EncryptionService.instance().decryptFile(file, plain);
            return fs.readFileSync(plain).toString('base64');
        }
        case 'key': {
            const key = await (await encryption()).generateMasterKey(c.text), now = Date.now();
            return { ...key, id: randomBytes(16).toString('hex'), created_time: now, updated_time: now };
        }
        case 'unlock': {
            const service = await encryption();
            for (const key of await core.MasterKey.all()) await service.loadMasterKey(key, c.text, true);
            unlocked = true;
            return true;
        }
        case 'invite': {
            await share.shareFolder(c.id);
            const made = (await share.refreshShares()).find((s) => s.folder_id === c.id);
            await share.addShareRecipient({ shareId: made.id, masterKeyId: '', recipientEmail: c.text,
                permissions: { can_read: 1, can_write: c.write === false ? 0 : 1 } });
            await share.refreshShares();
            return true;
        }
        case 'accept':
            await share.refreshShareInvitations();
            for (const i of state.shareService.shareInvitations) if (i.status === 0) await share.respondInvitation(i.id, i.share, i.master_key, true);
            await share.refreshShareInvitations();
            return true;
        case 'dump': {
            const items = [];
            for (const model of [core.Note, core.Folder, core.Tag, core.NoteTag, core.Resource])
                for (const r of await model.all(model === core.Note || model === core.Folder ? { includeDeleted: true } : {})) {
                    const { id, title, body, type_, ...fields } = r;
                    items.push({ id, type: type_ ?? model.modelType(), title: title || '', body: body || '',
                        fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, String(v ?? '')])) });
                }
            const view = await api.snapshot(), index = window.LotsOrganization.index({ notebooks: view.notebooks, notes: view.notes });
            const marks = (prefix) => [...index.entries].filter(([k, e]) => k.startsWith(prefix) && !e.d);
            return { items, waiting: (await api.pendingNoteIds()).length, conflicts: view.notes.filter((n) => n.conflict && !n.trashed).length,
                pinned: marks('pin.').map(([k]) => k.slice(4)), starred: marks('star.').map(([k]) => k.slice(5)),
                covers: Object.fromEntries(marks('cover.').map(([k, e]) => [k.slice(6), e.v])) };
        }
    }
    throw Error('Unsupported ' + c.op);
}
let last = Promise.resolve();
readline.createInterface({ input: process.stdin }).on('line', (line) => {
    last = last.then(async () => {
        try { print({ value: (await run(JSON.parse(line))) ?? true }); }
        catch (error) { if (process.env.DEBUG) console.error(error?.stack); print({ error: String(error?.message || error) }); }
    });
}).on('close', () => process.exit(0));
