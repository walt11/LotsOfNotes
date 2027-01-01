// node --disable-warning=ExperimentalWarning tests/joplin-backend.cjs [Joplin.app]
// Requires Node 24 or later with node:sqlite and the same Joplin build as the app.
// All notes, settings and remote files in this test are disposable.
'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'lotsofnotes-sync-test-'));
const loaderDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lotsofnotes-model-test-'));
global.window = new EventTarget();

function readStockModels() {
    const app = process.argv[2] || '/Applications/Joplin.app';
    const fd = fs.openSync(path.join(app, 'Contents/Resources/app.asar'), 'r');
    let bundle;
    try {
        const prefix = Buffer.alloc(16);
        fs.readSync(fd, prefix, 0, prefix.length, 0);
        const header = Buffer.alloc(prefix.readUInt32LE(12));
        fs.readSync(fd, header, 0, header.length, 16);
        const entry = JSON.parse(header).files['main-html.bundle.js'];
        bundle = Buffer.alloc(entry.size);
        fs.readSync(fd, bundle, 0, bundle.length, 8 + prefix.readUInt32LE(4) + Number(entry.offset));
    } finally {
        fs.closeSync(fd);
    }
    assert.equal(createHash('sha256').update(bundle).digest('hex'),
        '1c9d71338b9ff09705a6a461a05eb094ac08c912f05b65b3344f474226d4152f',
        'Expected the supported Joplin Desktop 3.7.24 build.');
    // Load the actual installed modules without launching the Electron window.
    const originalEntry = '});w7u();})();';
    const testEntry = `});module.exports=()=>({
        Note:ci().default, Folder:Fo().default, Setting:An().default, Tag:eh().default,
        NoteTag:xce().default, Resource:as().default, ResourceFetcher:$V().default, DecryptionWorker:HV().default,
        EncryptionService:Vx().default, KvStore:UV().default, BaseItem:za().default, BaseModel:Ii().default,
        JoplinDatabase:zni().default, itemIsReadOnly:lN().itemIsReadOnlySync, Shim:Nn().default, shimInit:RKt().shimInit,
        ItemChange:Vp().default, RevisionService:L7().default, restore:YMe().default,
        ModelType:Ii().ModelType, Registry:ly().default, BaseService:LT().default,
        SyncTarget:eri().default, FileDriver:IKe().default, FsDriver:_Xt().default,
        Logger:gr().default, Revision:G1e().default, MasterKey:S7().default,
        MarkdownIt:tMt(), MarkdownTasks:Tcr().default.plugin, MarkdownMark:qpr(), HtmlParser:sWe().Parser,
        Katex:Ccr(), MarkdownMath:zcr().default.plugin
    });})();`;
    // Exercise the pinned renderer hooks here as well as in the packaged Mac app.
    const patched = require('node:child_process').execFileSync('python3',['-c',`
import importlib, sys
bundle = sys.stdin.buffer.read()
for name in ("joplin-hook", "account-hook"):
    bundle = importlib.import_module(name).patch_renderer(bundle)
sys.stdout.buffer.write(bundle)
`],{input:bundle,cwd:path.join(__dirname,'../scripts'),maxBuffer:bundle.length+1024*1024});
    const text = patched.toString().replaceAll(
        'Qe(Qe("path").join(process.resourcesPath,"app.asar","lots","sync-policy.js"))',
        'Qe('+JSON.stringify(require.resolve('../scripts/runtime/sync-policy.js'))+')');
    assert.ok(text.includes(originalEntry));
    const file = path.join(loaderDir, 'joplin.cjs');
    // The standalone renderer resolves node-fetch from the ASAR. The test host
    // supplies Node's built-in equivalent, which filesystem sync never calls.
    fs.writeFileSync(file, text.replace(originalEntry, testEntry)
        .replaceAll('Qe("./node_modules/node-fetch/lib/index.js")','globalThis.fetch'));
    return require(file)();
}

async function database(core) {
    const sqlite = new DatabaseSync(':memory:');
    const driver = {
        open: async () => {},
        close: async () => sqlite.close(),
        sqliteErrorToJsError: error => error,
        selectAll: async (query, args) => sqlite.prepare(query).all(...(args || [])),
        selectOne: async (query, args) => sqlite.prepare(query).get(...(args || [])),
        exec: async (query, args) => sqlite.prepare(query).run(...(args || [])),
    };
    const database = new core.JoplinDatabase(driver);
    core.BaseModel.setDb(database);
    await database.open({ name: ':memory:' });
    return database;
}

const state = { appState: 'ready', route: { routeName: 'Main' }, shareService: {
    shares: [], shareInvitations: [], shareUsers: {},
} };
const initialSettings = {
    appType: 'desktop', appName: 'LotsOfNotes test', appId: 'test.local', env: 'prod', locale: 'en_US',
    'sync.target': 0, 'sync.2.path': remote, 'sync.maxConcurrentConnections': 4, syncVersion: 3, profileDir: loaderDir, resourceDir:path.join(loaderDir,"resources"),
    'sync.lastPpkConsistencyCheck': {}, 'sync.wipeOutFailSafe': true, tempDir: remote,
};
let settings = { ...initialSettings, clientId: 'a'.repeat(32) };

async function localClient(core) {
    core.shimInit({appVersion:'3.7.24'});
    Object.assign(core.Shim, {
        sqliteVec: () => null, setTimeout, clearTimeout, setInterval, clearInterval,
        platformName: () => 'darwin', msleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
        fsDriver: () => core.FileDriver.fsDriver_, appVersion: () => '3.7.24',
    });
    core.FileDriver.fsDriver_ = new core.FsDriver();
    core.Resource.fsDriver_ = core.FileDriver.fsDriver_;
    core.Logger.initializeGlobalLogger(new core.Logger());
    core.BaseService.logger_ = new core.Logger();
    core.Registry.addClass(core.SyncTarget);
    core.Setting.setConstant('appId', 'test.local');
    core.Setting.setConstant('appType', 'desktop');
    core.Setting.setConstant('env', 'dev');
    const db = await database(core);
    core.Setting.cache_ = [];
    core.Setting.value = key => settings[key];
    core.Setting.setValue = (key, value) => { settings[key] = value; };
    core.Setting.saveAll = async () => {};
    core.BaseItem.syncShareCache = state.shareService;
    core.BaseItem.revisionService_ = core.RevisionService.instance();
    core.BaseModel.dispatch = () => {};
    for (const model of ['Folder','Note','Resource','Tag','NoteTag','MasterKey','Revision']) {
        core.BaseItem.loadClass(model, core[model]);
    }

    // Headless desktop host. Model writes, permissions, restore and sync below
    // use the real upstream implementation. Native windows are tested separately.
    const listeners = new Set();
    window.lotsRuntime = {
        ...core, shim:core.Shim, bridge:core.testBridge = {}, store: {
            getState: () => state,
            subscribe(listener) {
                listeners.add(listener);
                return () => listeners.delete(listener);
            },
        }, source: core.ItemChange.SOURCE_UNSPECIFIED,
        isSoleCacheWorkspace:() => !state.hasOtherWorkspace,
        readUpNoteIndex:()=>core.testBridge.readUpNoteIndex(),
        backupCodec:require('../scripts/runtime/backup-codec.js'),
        reliability:require('../scripts/runtime/reliability.js'),
        async backupSecret(action,value){
            if(action!=='derive'||value!=='mock-sealed')return;
            const salt=require('node:crypto').randomBytes(16);
            return {key:require('node:crypto').pbkdf2Sync('synthetic password',salt,600000,32,'sha256'),salt};
        },
        createAttachmentCache:require('../scripts/runtime/attachment-cache.js'),
        fs: fs.promises, path, crypto: require('node:crypto'),
        runAttachmentPreview:require('./attachment-preview.cjs').render,
        commands: { execute: async (command, ids) => {
            if (command === 'deleteNote') return core.Note.batchDelete(ids, { toTrash: true });
            if (command === 'restoreNote') {
                return core.restore(core.ModelType.Note, await core.Note.byIds(ids, { fields: ['id','parent_id'] }));
            }
            throw new Error('Unexpected desktop command: ' + command);
        } },
    };
    require('../app/organization.js');
    require('../app/formula.js');
    require('../app/import-upnote.js');
    require('../app/editor.js');
    require('../app/templates.js');
    window.LotsMarkdown={fromHTML:body=>body}; // Headless fixtures have no browser DOM.
    require('../app/export.js');
    require('../app/portable-format.js');
    require('../app/adapter.js');
    let opened = false;
    window.notesAPI.ready.then(() => { opened = true; });
    for (const notify of listeners) notify();
    await Promise.resolve();
    assert.equal(opened, false, 'An empty first-run snapshot must wait for notebook initialization');
    core.Setting.setValue('welcome.wasBuilt', true);
    for (const notify of listeners) notify();
    await window.notesAPI.ready;
    assert.equal(listeners.size, 1, 'Only the native sync-state observer should remain after startup');
    const transitions = [];
    const observeSync = event => transitions.push(event.detail);
    window.addEventListener('lots-sync-state', observeSync);
    for (const running of [false,true,true,false]) {
        state.syncStarted = running;
        for (const notify of listeners) notify();
    }
    window.removeEventListener('lots-sync-state', observeSync);
    assert.deepEqual(transitions,[true,false], 'The UI should refresh once per sync transition');
    return db;
}

async function verifyEditor(api, core) {
    const initial = await api.snapshot();
    assert.equal(initial.sync.configured, false);
    assert.equal(initial.notes.length, 0);
    const opened = [];
    window.LotsAccount = {
        openSettings() { opened.push('settings'); }, openInvitations() { opened.push('invitations'); },
        openShare(id) { opened.push(id); },
        async checkMoveAccess(from,to) {
            // Synthetic notebook grants in this offline Joplin profile.
            assert.ok([from,to].every(id => ['', 'c'.repeat(32), 'e'.repeat(32)].includes(id)));
            return () => {};
        },
    };
    await api.sync();
    await api.invitations();
    assert.deepEqual(opened, ['settings', 'invitations']);
    const top = await api.createNotebook('Home');
    const folder = await api.createNotebook('Recipes', top);
    // Background batches share the connection. One that fails must not erase a note
    // saved at the same time, which the editor already shows as saved.
    const db = core.Note.db();
    const batch = db.transactionExecBatch([...Array(300).fill('UPDATE version SET version = version'), 'INSERT INTO no_such_table VALUES (1)']);
    const saving = api.createNote(top, 'Written during a failing batch', '<p>Keep me</p>');
    await assert.rejects(batch, /no_such_table/);
    const survivor = await saving;
    assert.equal((await core.Note.load(survivor))?.title, 'Written during a failing batch', 'A failed background batch erased a saved note');
    await assert.rejects(db.transactionExecBatch(['INSERT INTO no_such_table VALUES (1)']), /no_such_table/);
    await core.Note.batchDelete([survivor], {toTrash:false, sourceDescription:'test'});
    // A plugin can register a setting while the save waits for the keychain. Saving
    // that setting again must replace it, not fail and roll the save back.
    const Setting = core.Setting, own = {};
    for (const key of ['cache_','keys','isSecureKey','keyStorage','valueToString']) own[key] = Object.getOwnPropertyDescriptor(Setting, key);
    Object.assign(Setting, {cache_:[{key:'late.setting',value:'on'}], keys:() => ['known'], isSecureKey:() => false, keyStorage:() => 1, valueToString:(key,value) => value});
    try {
        for (let n = 0; n < 2; n++) await db.transactionExecBatch((await Setting.getFileValuesAndDbUpdateQueries()).queries);
        assert.deepEqual((await db.selectAll("SELECT value FROM settings WHERE key = 'late.setting'")).map(row => row.value), ['on']);
        await db.exec("DELETE FROM settings WHERE key = 'late.setting'");
    } finally {
        for (const [key, value] of Object.entries(own)) if (value) Object.defineProperty(Setting, key, value); else delete Setting[key];
    }
    const richBody = '<h2>Dinner</h2><p>Bring <strong>tomatoes</strong>.</p>';
    const id = await api.createNote(folder, 'Pasta', richBody);
    // Existing libraries and journals may contain Markdown. Browsing and title edits
    // must not rewrite the source, including formatting specific to another client.
    const legacy = await api.createNote(top, 'Recipe index', '# Dinner\n\n- [ ] ==Check the pantry==', 1);
    const view = api.renderMarkdown((await api.snapshot()).notes.find(n => n.id === legacy).body);
    assert.match(view, /<h1>Dinner<\/h1>/);
    assert.match(view, /<input type="checkbox">/);
    assert.match(view, /<mark>Check the pantry<\/mark>/);
    const snippet = api.renderMarkdown('~~~c++\nif (x < 2) return;\n~~~');
    assert.match(snippet, /<pre><code class="language-c\+\+">if \(x &lt; 2\) return;/);
    const imported = api.renderMarkdown('<pre class="extra language-js"><code class="hljs">const x = 1</code></pre>');
    assert.ok(imported.includes('<pre class="language-js"><code>const x = 1</code></pre>'));
    await api.changeTag(legacy, {title:'Direct edits'}, true);
    const readLegacy = (await api.snapshot()).notes.find(n => n.id === legacy);
    await api.saveNote(legacy, { title: 'Pantry', markupLanguage: 1 }, readLegacy.updatedAt);
    await assert.rejects(() => api.saveNote(legacy, { body: view, markupLanguage: 2 }), /format/);
    const kept = (await api.snapshot()).notes.find(n => n.id === legacy);
    assert.equal(kept.markupLanguage, 1);
    assert.equal(kept.body, '# Dinner\n\n- [ ] ==Check the pantry==');
    const editedHtml = view + '<p>Order the groceries.</p>';
    await assert.rejects(() => api.saveNote(legacy, { body: editedHtml, markupLanguage: 2 }, kept.updatedAt - 1),
        error => error.code === 'NOTE_CHANGED');
    await assert.rejects(() => api.saveNote(legacy, { title: 'Title only', markupLanguage: 2 }, kept.updatedAt), /format/);
    assert.equal((await api.snapshot()).notes.find(n => n.id === legacy).body, kept.body);
    const countBefore = (await api.snapshot()).notes.length;
    await api.saveNote(legacy, { body: editedHtml, markupLanguage: 2 }, kept.updatedAt);
    const after = await api.snapshot();
    const stored = after.notes.find(n => n.id === legacy);
    assert.equal(after.notes.length, countBefore);
    assert.equal(stored.markupLanguage, 2); assert.equal(stored.body, editedHtml);
    assert.equal(stored.notebookId, kept.notebookId); assert.equal(stored.title, kept.title);
    assert.deepEqual(stored.tags, kept.tags); assert.equal(stored.createdAt, kept.createdAt);
    assert.equal(fs.existsSync(path.join(loaderDir, 'RichTextOriginals')), false);
    const diagram = await api.createNote(top, 'Diagram', '~~~mermaid\ngraph TD\n~~~', 1);
    const oldDiagram = (await api.snapshot()).notes.find(n => n.id === diagram);
    const updatedDiagram = api.renderMarkdown(oldDiagram.body) + '<p>Design feedback.</p>';
    await api.saveNote(diagram, { body: updatedDiagram, markupLanguage: 2 }, oldDiagram.updatedAt);
    const richDiagram = (await api.snapshot()).notes.find(n => n.id === diagram);
    assert.equal(richDiagram.markupLanguage, 2); assert.equal(richDiagram.body, updatedDiagram);
    // Queued writers share an optimistic base revision. Only the first edit may convert the note.
    const concurrent = await api.createNote(top, 'Concurrent edits', 'Original', 1);
    // A peer's clock may be ahead; a local body edit must still advance its revision token.
    await core.Note.save({id:concurrent, updated_time:Date.now()+1000}, {autoTimestamp:false});
    const revision = (await api.snapshot()).notes.find(n => n.id === concurrent).updatedAt;
    const results = await Promise.allSettled([
        api.saveNote(concurrent, { body:'<p>First edit</p>', markupLanguage:2 }, revision),
        api.saveNote(concurrent, { body:'<p>Stale edit</p>', markupLanguage:2 }, revision),
    ]);
    assert.equal(results[0].status,'fulfilled'); assert.equal(results[1].reason.code,'NOTE_CHANGED');
    assert.equal((await api.snapshot()).notes.find(n => n.id === concurrent).body,'<p>First edit</p>');
    const resId = '9'.repeat(32);
    const local = api.renderMarkdown('![Photo](:/' + resId + ')');
    assert.match(local, new RegExp('src=":/' + resId + '"'));
    assert.equal(api.textFromHtml(richBody), 'Dinner Bring tomatoes.');
    const fixture = '<style>unsuitable</style><a href="file:sample">link</a><img src="https://images.invalid/preview.png" alt="Image label">';
    const inert = api.renderMarkdown(fixture);
    assert.equal(api.textFromHtml(inert),'linkImage label');
    assert.doesNotMatch(inert,/file:|src=|<style>|unsuitable/);
    assert.ok(inert.includes('data-lon-image="https://images.invalid/preview.png"'));
    const targetId = '8'.repeat(32);
    const safeMedia = api.renderMarkdown('[Notebook](lotsofnotes://notebook/'+targetId+')\n\n<audio src=":/'+targetId+'"></audio>');
    assert.ok(safeMedia.includes('lotsofnotes://notebook/'+targetId) && safeMedia.includes('href=":/'+targetId+'"'));
    assert.doesNotMatch(safeMedia,/<audio|\bsrc=/);
    let snapshot = await api.snapshot();
    assert.equal(snapshot.notebooks.find(n => n.id === folder).parentId, top);
    const note = snapshot.notes.find(n => n.id === id);
    assert.equal(note.readOnly, false);
    assert.equal(note.markupLanguage, 2);
    assert.equal(note.body, richBody);
    await api.saveNote(id, { title: 'Edited' }, note.updatedAt);
    await assert.rejects(() => api.saveNote(id, { body: 'stale' }, note.updatedAt - 1),
        error => error.code === 'NOTE_CHANGED');
    const managed=await api.changeTag(id,{title:'Batch sample'},true);
    await assert.rejects(api.manageTag(managed.id,managed.title,'new label',[]));
    await api.manageTag(managed.id,managed.title,'new label',[id]);
    assert.equal((await core.Tag.load(managed.id)).title,'new label');
    await api.manageTag(managed.id,'new label',null,[id]);
    assert.ok(!(await core.NoteTag.all()).some(j=>j.tag_id===managed.id));
    const article = await api.changeTag(id, {title: 'Reference'}, true);
    await api.changeTag(id, {id: article.id}, true);
    const textTag = await api.changeTag(id, {title: 'Garden'}, true);
    const chosen = (await api.noteTags(id)).tags.filter(t => t.applied);
    assert.deepEqual(chosen.map(t => t.title).sort(), ['Garden', 'Reference']);
    assert.deepEqual((await api.snapshot()).notes.find(n => n.id === id).tags.sort(), ['Garden', 'Reference']);
    await api.changeTag(id, {id:textTag.id}, false);
    await api.changeTag(id, {id:textTag.id}, false);
    assert.deepEqual((await api.noteTags(id)).tags.filter(t => t.applied).map(t => t.title), ['Reference']);
    const choices = await api.linkChoices(legacy);
    assert.ok(!choices.some(target => target.id === legacy));
    assert.equal(choices.find(target => target.id === id).notebook, 'Home / Recipes');
    assert.equal((await api.linkTarget(id)).title, 'Edited');
    await api.renameNotebook(folder, 'Dinner');
    const rootBook = await api.createNotebook('Disposable tree');
    const nested = await api.createNotebook('Nested', rootBook);
    const untouched = await api.createNotebook('Previously trashed', rootBook);
    await api.trashNotebook(untouched);
    const existing = await api.createNote(rootBook, 'Old trash', 'Stay deleted');
    await api.trashNote(existing);
    const member = await api.createNote(nested, 'Inside', '<p>Keep me</p>');
    const policy = window.LotsPrivacy;
    window.LotsPrivacy = {canAccessNote:key=>key!==member,canAccessFolder:()=>true};
    try {
        assert.deepEqual(await api.notebookTrashIssues(rootBook), [{id:member, folder:false, kind:'local'}]);
        await assert.rejects(api.trashNotebook(rootBook), /Unlock/);
    }
    finally { window.LotsPrivacy = policy; }
    await assert.rejects(api.trashNotebook(rootBook, async()=>{throw Error('Unsaved draft');}), /Unsaved draft/);
    assert.ok((await api.snapshot()).notebooks.some(b=>b.id===rootBook));
    const originalSave = core.Folder.save;
    core.Folder.save = async function(row,...args) {
        if (row.id===rootBook && row.deleted_time) throw Error('Interrupted');
        return originalSave.call(this,row,...args);
    };
    try { await assert.rejects(api.trashNotebook(rootBook), /Interrupted/); }
    finally { core.Folder.save = originalSave; }
    assert.ok(!(await core.Note.load(member)).deleted_time && !(await core.Folder.load(nested)).deleted_time);
    await api.trashNotebook(rootBook, ids=>assert.deepEqual(ids,[member]));
    const trash = await api.snapshot();
    for (const key of [nested,rootBook,untouched]) {
        assert.ok(!trash.notebooks.some(b=>b.id===key));
        assert.ok(trash.trashedNotebooks.some(b=>b.id===key));
    }
    assert.ok(trash.notes.find(n=>n.id===member).trashed);
    await assert.rejects(api.restoreNotebook(nested), /unavailable/);
    await assert.rejects(api.restoreNote(member), /notebook first/);
    await api.restoreNotebook(rootBook);
    const restored = await api.snapshot();
    assert.ok(restored.notebooks.some(b=>b.id===nested && b.parentId===rootBook));
    assert.ok(restored.trashedNotebooks.some(b=>b.id===untouched));
    assert.ok(restored.notes.find(n=>n.id===existing).trashed);
    assert.ok(restored.notes.some(n=>n.id===member && !n.trashed && n.body==='<p>Keep me</p>'));
    await api.restoreNotebook(untouched);
    console.log('PASS: notebook Trash, nested restore, earlier deletions, locks, pending edits and interrupted writes.');
    const doomed = await api.createNotebook('Delete after confirmation');
    const child = await api.createNotebook('Nested trash', doomed);
    const source = await api.createNote(child, 'Original','<p>Keep separate</p>');
    await api.changeTag(source,{title:'Disposable tag'},true);
    await api.trashNote(source);
    const conflict = (await core.Note.save({title:'Local copy',body:'<p>Keep separate</p>',parent_id:child,
        markup_language:2,is_conflict:1,conflict_original_id:source},{isNew:true})).id;
    const copy = (await api.snapshot()).notes.find(n=>n.id===conflict);
    assert.equal(copy.conflictOriginalId,source);
    assert.ok(copy.readOnly && copy.conflict && copy.canManageConflict);
    await assert.rejects(api.saveNote(conflict,{body:'overwrite'}),/unavailable/);
    await api.trashNote(conflict);
    assert.ok((await core.Note.load(conflict)).deleted_time);
    await api.restoreNote(conflict);
    await api.trashNotebook(doomed);
    assert.ok((await core.Note.load(conflict)).deleted_time);
    await api.restoreNotebook(doomed);
    assert.ok((await core.Note.load(source)).deleted_time);
    assert.equal((await core.Note.load(conflict)).is_conflict,1);
    assert.equal((await core.Note.load(conflict)).body,'<p>Keep separate</p>');
    await api.trashNotebook(doomed);
    async function selection() {
        const view = await api.snapshot();
        return {notes:view.notes.filter(n=>n.trashed && n.notebookId===child),
            notebooks:view.trashedNotebooks.filter(f=>[doomed,child].includes(f.id))};
    }
    const confirmed = await selection();
    await assert.rejects(api.emptyTrash({...confirmed,notes:[confirmed.notes[0]]}),/outside/);
    window.LotsPrivacy = {canAccessNote:key=>key!==source,canAccessFolder:()=>true};
    try { await assert.rejects(api.emptyTrash(confirmed),/Unlock/); }
    finally { window.LotsPrivacy=policy; }
    await api.restoreNotebook(doomed);
    await assert.rejects(api.emptyTrash(confirmed),/changed/);
    assert.ok(await core.Note.load(source));
    await api.trashNotebook(doomed);
    await api.emptyTrash(await selection());
    for (const key of [conflict,source]) assert.ok(!await core.Note.load(key));
    for (const key of [doomed,child]) assert.ok(!await core.Folder.load(key));
    assert.ok(!(await core.NoteTag.all()).some(j=>j.note_id===source));
    assert.ok((await core.Note.load(existing)).deleted_time && (await core.Note.load(member)).body==='<p>Keep me</p>');
    console.log('PASS: conflict copy, notebook recovery, scoped Empty Trash, stale selection, protected rows and tag links.');
    await api.trashNote(id);
    assert.equal((await api.snapshot()).notes.find(n => n.id === id).trashed, true);
    await core.Note.save({id, is_locked:1});
    await assert.rejects(api.restoreNote(id), /Joplin-locked/);
    assert.ok((await core.Note.load(id)).deleted_time);
    await core.Note.save({id, is_locked:0});
    await assert.rejects(() => api.linkTarget(id), /unavailable|no longer available/);
    await assert.rejects(() => api.changeTag(id, {title: 'no'}, true), /unavailable/);
    assert.ok(!(await api.linkChoices('')).some(n => n.id === id));
    await api.restoreNote(id);
    snapshot = await api.snapshot();
    assert.equal(snapshot.notes.find(n => n.id === id).trashed, false);
    assert.equal(await api.resourceURL('not-an-id'), null);
    await assert.rejects(() => api.openExternal('file:///example'), /Unsupported/);
    await assert.rejects(() => api.shareNotebook(top), /Connect to Joplin/);
    settings['sync.target'] = 9;
    await api.shareNotebook(top);
    assert.equal(opened.at(-1), top);
    settings['sync.target'] = 0;
    return {id, edited:stored};
}

async function synchronizer(core, db) {
    const target = new core.SyncTarget(db);
    target.setLogger(new core.Logger());
    return target.initSynchronizer();
}

async function verifyRoundTrip(core, primaryDb, id, edited) {
    settings['sync.target'] = 2;
    const primarySettings = settings;
    const onDemand = require('./ondemand-sync.cjs');
    const fileFixture = await onDemand.createSource(core,window.notesAPI);
    const primary = await synchronizer(core, primaryDb);
    await primary.start({ throwOnError: true });
    assert.ok(fs.existsSync(path.join(remote, id + '.md')));
    const receipts = await window.notesAPI.pendingNoteIds();
    assert.ok(!receipts.includes(id) && receipts.receipts.get(id)>0);
    const fetcher = core.ResourceFetcher.instance();
    const originalFileApi = fetcher.fileApi, privacy = window.LotsPrivacy;
    try {
        let allowed = true;
        window.LotsPrivacy = {canAccessNote:key=>allowed && key===id};
        fetcher.fileApi = async () => ({get: async name => {
            assert.equal(name,id + '.md');
            return fs.promises.readFile(path.join(remote,name),'utf8');
        }});
        const local = await core.Note.load(id);
        assert.deepEqual(await window.notesAPI.compareRemote(id),{title:local.title,body:local.body});
        allowed = false;
        await assert.rejects(window.notesAPI.compareRemote(id),/unlock/);
    } finally {
        fetcher.fileApi = originalFileApi;
        window.LotsPrivacy = privacy;
    }
    await require('./organization.cjs').verifyOfflineOrganization(window.notesAPI);
    await core.ItemChange.waitForAllSaved();
    const peerDirectory = path.join(loaderDir,'peer-profile');
    settings = { ...initialSettings, clientId: 'b'.repeat(32), 'sync.target': 2, profileDir:peerDirectory,
        resourceDir:path.join(peerDirectory,'resources'), 'sync.resourceDownloadMode':'always' };
    const otherDb = await database(core);
    const peer = await synchronizer(core, otherDb);
    await onDemand.verifyPeer(core,window.notesAPI,peer,fileFixture,remote,state);
    await require('./templates.cjs').verifySyncedTemplates();
    await require('./import-upnote.cjs').verifySyncedUpNote(core);
    await require('./attachment-preview.cjs').verifySyncedAttachments(core);
    await require('./organization.cjs').verifySyncedOrganization(core, window.notesAPI);
    await require('./formula.cjs').verifySyncedFormula(core);
    await require('./history.cjs').verifySyncedHistory();
    const peerEdited = await core.Note.load(edited.id);
    assert.equal(peerEdited.markup_language, 2); assert.equal(peerEdited.body, edited.body);
    assert.equal(peerEdited.parent_id, edited.notebookId);
    assert.deepEqual((await core.Tag.tagsByNoteId(edited.id)).map(t => t.title), ['Direct edits']);
    const copy = await core.Note.load(id);
    assert.equal(copy.title, 'Edited');
    assert.equal(copy.markup_language, 2);
    assert.deepEqual((await core.Tag.tagsByNoteId(id)).map(t => t.title), ['Reference']);
    const sharedTag = await core.Tag.loadByTitle('Reference');
    await core.Tag.removeNote(sharedTag.id, id);
    await core.Tag.addNoteTagByTitle(id, 'Peer tag');
    assert.match(copy.body, /<strong>tomatoes<\/strong>/);
    assert.equal((await core.Folder.load(copy.parent_id)).title, 'Dinner');
    await core.Note.save({ id, body: '<p><u>Edit from second client</u></p>' });
    await peer.start({ throwOnError: true });
    await core.ItemChange.waitForAllSaved();
    core.BaseModel.setDb(primaryDb);
    settings = primarySettings;
    await primary.start({ throwOnError: true });
    await require('./organization.cjs').verifyReturnedOrganization(window.notesAPI);
    assert.equal((await window.notesAPI.snapshot()).notes.find(n => n.id === id).body, '<p><u>Edit from second client</u></p>');
    assert.deepEqual((await window.notesAPI.noteTags(id)).tags.filter(t => t.applied).map(t => t.title), ['Peer tag']);
    await otherDb.close();
}

async function verifyProtectedRecords(core, api, id) {
    // These records simulate an incoming shared notebook and a locked note.
    const shareId = 'c'.repeat(32);
    const privateFolder = (await core.Note.load(id)).parent_id;
    const sharedFolder = await api.createNotebook('Household');
    await core.Folder.save({ id: sharedFolder, share_id: shareId });
    async function reviewed(noteId, notebookId, moveShare) {
        const row = await core.Note.load(noteId);
        await api.saveNote(noteId, {notebookId, moveShare, expectedBook:row.parent_id,
            expectedShare:row.share_id || ''}, row.updated_time);
    }
    await assert.rejects(api.saveNote(id,{notebookId:sharedFolder}), /Confirm/);
    await assert.rejects(reviewed(id,sharedFolder,''), /Sharing changed/);
    const fileNote = await api.createNote(privateFolder,'Move with file','',2);
    core.testBridge.showOpenDialog=async()=>[path.join(core.Setting.value('profileDir'),'Readme.txt')];
    const picked = await api.pickRichAttachment(fileNote);
    await api.saveNote(fileNote,{body:'<a href=":/'+picked.id+'">File</a><code>:/'+picked.id+'</code>'});
    await reviewed(fileNote,sharedFolder,shareId);
    const moved = await core.Note.load(fileNote);
    const [copy] = api.referenceIds(moved);
    assert.notEqual(copy,picked.id);
    assert.ok(moved.body.includes('<code>:/'+picked.id+'</code>'));
    assert.equal((await core.Resource.load(copy)).share_id,shareId);
    assert.equal((await core.Resource.load(picked.id)).share_id || '','');
    assert.equal((await api.previewAttachment(copy,fileNote)).text,'UTF-8 attachment\n<literal>');
    const otherShare = 'e'.repeat(32);
    const otherFolder = await api.createNotebook('Other team');
    await core.Folder.save({id:otherFolder,share_id:otherShare});
    await reviewed(fileNote,otherFolder,otherShare);
    const secondMove = await core.Note.load(fileNote);
    const [secondCopy] = api.referenceIds(secondMove);
    assert.equal(secondMove.share_id,otherShare);
    assert.notEqual(secondCopy,copy);
    assert.equal((await core.Resource.load(secondCopy)).share_id,otherShare);
    assert.equal((await api.previewAttachment(secondCopy,fileNote)).text,'UTF-8 attachment\n<literal>');
    await reviewed(fileNote,privateFolder,'');
    assert.equal((await core.Resource.load(copy)).share_id,shareId);
    await reviewed(id,sharedFolder,shareId);
    // Stock Synchronizer calls updateAllShareIds before uploads, including
    // updateNoteShareIds below. Verify transitions in both directions.
    await core.Folder.updateNoteShareIds();
    assert.equal((await core.Note.load(id)).share_id, shareId);
    await reviewed(id,privateFolder,'');
    await core.Folder.updateNoteShareIds();
    assert.equal((await core.Note.load(id)).share_id, '');
    await reviewed(id,sharedFolder,shareId);
    await core.Folder.updateNoteShareIds();
    settings['sync.target'] = 9;
    settings['sync.userId'] = 'd'.repeat(32);
    state.shareService.shareInvitations.push({ share: { id: shareId, user: { id: 'owner' } }, status: 1, can_write: 0 });
    assert.equal((await api.snapshot()).notes.find(n => n.id === id).readOnly, true);
    await assert.rejects(() => api.saveNote(id, { title: 'denied' }), /unavailable/);
    const readOnlyTags = await api.noteTags(id);
    assert.equal(readOnlyTags.writable, false);
    await assert.rejects(() => api.changeTag(id, {title:'unwritable'}, true), /unavailable/);
    assert.equal(await core.Tag.loadByTitle('unwritable'), null);
    await assert.rejects(() => api.saveNote(id, { notebookId: privateFolder }), /unavailable/);
    await assert.rejects(() => api.createNote(sharedFolder, 'denied', 'denied'), /unavailable/);
    state.shareService.shareInvitations[0].can_write = 1;
    const sharedNote = await core.Note.load(id);
    await assert.rejects(api.saveNote(id,{body:'Private draft',expectedShare:''},sharedNote.updated_time),
        error => error.code==='NOTE_CHANGED');
    assert.equal((await core.Note.load(id)).body,sharedNote.body);
    await api.saveNote(id, {body:'Edit authorized by share',expectedShare:shareId},sharedNote.updated_time);
    await require('./attachment-preview.cjs').verifySharedPicker(core,api,id);
    state.shareService.shareInvitations[0].can_write = 0;
    await require('./attachment-download.cjs').verifyReadOnlyShare(core,api,id);
    state.shareService.shareInvitations[0].can_write = 1;
    await core.Note.save({ id, is_locked: 1, body: 'sample ciphertext' });
    const locked = (await api.snapshot()).notes.find(n => n.id === id);
    assert.equal(locked.body, '');
    assert.ok((await api.notebookTrashIssues(sharedFolder)).some(r=>r.id===id && r.kind==='joplin'));
    await assert.rejects(api.trashNotebook(sharedFolder), /Joplin-locked/);
    assert.equal(locked.readOnly, true);
    await assert.rejects(() => api.noteTags(id), /unavailable/);
    await assert.rejects(() => api.linkTarget(id), /unavailable|no longer available/);
    assert.ok(!(await api.linkChoices('')).some(n => n.id === id));
    await assert.rejects(() => api.saveNote(id, { body: 'overwrite locked note' }), /unavailable/);
}

async function verifyMarkdown(api,core) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(),'lots-md-'));
    const original = window.LotsPrivacy, bridge = core.testBridge;
    const source = '---\ntags: [design]\n---\n\n# Café 📒\n\n- [x] Finish **draft**  \n  Today\n';
    const sourceFile = path.join(directory,'Draft.md'), otherFile=path.join(directory,'Draft.markdown');
    const output = path.join(directory,'export.md');
    fs.writeFileSync(sourceFile,source);
    fs.writeFileSync(otherFile,'\ufeffSecond note');
    let allowed = true;
    window.LotsPrivacy = {status:()=>({appLocked:!allowed}),canAccessNote:()=>allowed,canAccessFolder:()=>allowed};
    try {
        bridge.showOpenDialog = async options => {
            assert.ok(options.properties.includes('multiSelections'));
            return [sourceFile,otherFile];
        };
        const docs = await api.chooseMarkdownFiles();
        assert.deepEqual(docs,[{title:'Draft',body:source},{title:'Draft',body:'Second note'}]);
        const folder=await api.createNotebook('Markdown QA');
        const rows=[];
        for (const doc of docs) {
            const id=await api.createNote(folder,doc.title,doc.body,1,'');
            const record=await core.Note.load(id);
            assert.equal(record.markup_language,1);
            assert.equal(record.body,doc.body);
            rows.push({id,notebookId:folder,title:doc.title});
        }
        await assert.rejects(api.createNote(folder,'Private','hidden',1,'other-share'),/sharing changed/);
        bridge.showSaveDialog=async opts=>{assert.equal(opts.defaultPath,'Draft.md');return output;};
        assert.equal(await window.LotsExport.open(rows[0],'md'),true);
        assert.equal(fs.readFileSync(output,'utf8'),source);
        bridge.showSaveDialog=async()=>path.join(directory,'combined.md');
        assert.equal(await window.LotsExport.combined(rows),true);
        assert.equal(fs.readFileSync(path.join(directory,'combined.md'),'utf8'),'# Draft\n\n'+source+'\n\n# Draft\n\nSecond note');
        bridge.showSaveDialog=async()=>output;
        bridge.showOpenDialog=async()=>[directory];
        const dest=path.join(directory,await window.LotsExport.collection(rows,'Team/Inbox'));
        assert.equal(fs.readFileSync(path.join(dest,'Draft.md'),'utf8'),source);
        assert.equal(fs.readFileSync(path.join(dest,'Draft (2).md'),'utf8'),'Second note');
        fs.writeFileSync(otherFile,Buffer.from([0xff,0x00]));
        bridge.showOpenDialog=async()=>[otherFile];
        await assert.rejects(api.chooseMarkdownFiles(),/UTF-8/);
        bridge.showOpenDialog=async()=>[];
        assert.deepEqual(await api.chooseMarkdownFiles(),[]);
        allowed=false;
        await assert.rejects(window.LotsExport.open(rows[0],'md'),/Unlock/);
        await assert.rejects(api.chooseMarkdownFiles(),/Unlock/);
        console.log('PASS: multi-file Markdown import, raw source round trip, duplicate filenames, privacy, share change, invalid UTF-8 and cancellation.');
    } finally {
        window.LotsPrivacy=original;
        delete bridge.showOpenDialog; delete bridge.showSaveDialog;
        fs.rmSync(directory,{force:true,recursive:true});
    }
}

async function verifyDesktopMutations(core, api) {
    const top = await api.createNotebook('Concurrent writes');
    const nested = await api.createNotebook('Nested', top);
    const later = await api.createNotebook('Later');
    const token = await api.changeToken();
    const id = '7e13c3de7a4140298c199d90001dc111';
    assert.equal(await api.createNote(nested,'First','Markdown body',1,'',id), id);
    await assert.rejects(api.createNote(nested,'Duplicate','',1,'',id));
    assert.notEqual(await api.changeToken(),token);
    const review = await api.shareReview(top);
    assert.equal(review.notes,1);
    assert.equal(review.folders,2);
    const policy = window.LotsPrivacy;
    window.LotsPrivacy = {canAccessNote:()=>true,canAccessFolder:()=>true,status:()=>({notes:[id]})};
    try { await assert.rejects(api.shareReview(top), /protected on this Mac/); }
    finally { window.LotsPrivacy = policy; }
    let late;
    await assert.rejects(api.trashNotebook(nested,async () => {
        late = await api.createNote(nested,'Arrived after review','Retain me',1);
    }), /notebook changed/);
    for (const member of [id,late]) assert.ok(!(await core.Note.load(member)).deleted_time);
    assert.ok(!(await core.Folder.load(nested)).deleted_time);
    assert.notEqual((await api.shareReview(top)).digest,review.digest);
    const save = core.Folder.save;
    let moved = false;
    core.Folder.save = async function(patch,...args) {
        if(!moved && patch.id===nested && patch.title==='Renamed') {
            moved = true;
            await save.call(this,{id:nested,parent_id:later},{userSideValidation:true});
        }
        return save.call(this,patch,...args);
    };
    try { await api.renameNotebook(nested,'Renamed'); } finally { core.Folder.save = save; }
    const renamed = await core.Folder.load(nested);
    assert.equal(renamed.parent_id,later);
    assert.equal(renamed.title,'Renamed');
    await assert.rejects(api.moveNotebook(later,nested,''), /outside/);
    await api.moveNotebook(nested,top,later);
    assert.equal((await core.Folder.load(nested)).parent_id,top);
    const target = core.Setting.value('sync.target');
    core.Setting.setValue('sync.target',2);
    try { assert.ok((await api.pendingNoteIds()).includes(id)); }
    finally {core.Setting.setValue('sync.target',target);}
    console.log('PASS: Mac notebook races, shared descendants, preallocated IDs and database change detection.');
}

async function verifyMarkdownUndo(api, core) {
    const enabled = core.Setting.value('revisionService.enabled');
    core.Setting.setValue('revisionService.enabled', true);
    try {
        const folder = await api.createNotebook('Markdown undo');
        const source = {body:'## Chai ☕\n\n- [ ] ==Milk==  \n', markupLanguage:1};
        const rich = {body:'<h2>Chai ☕</h2><p>Oat milk</p>', markupLanguage:2};
        const id = await api.createNote(folder, 'Chai', source.body, 1);
        const html = await api.createNote(folder, 'Already HTML', rich.body, 2);
        const first = await api.saveNote(id, rich, (await core.Note.load(id)).updated_time);
        const second = await api.saveNote(id, {body:rich.body + '<p>Tea</p>'}, first);
        const latest = await api.saveNote(id, {title:'Tea time'}, second);
        await assert.rejects(api.saveNote(html, source, (await core.Note.load(html)).updated_time), /format/);
        await assert.rejects(api.saveNote(id, {...source, body:source.body.trim()}, latest), /format/);
        await assert.rejects(api.saveNote(id, source), /format/);
        await assert.rejects(api.saveNote(id, source, first), error => error.code === 'NOTE_CHANGED');
        const before = await core.Note.load(id);
        core.Setting.setValue('revisionService.enabled', false);
        await assert.rejects(api.saveNote(id, source, latest), /disabled/);
        assert.equal((await core.Note.load(id)).body, before.body);
        core.Setting.setValue('revisionService.enabled', true);
        const undone = await api.saveNote(id, source, latest);
        const original = await core.Note.load(id);
        assert.equal(original.markup_language, 1);
        assert.equal(original.body, source.body);
        assert.equal(original.title, 'Tea time');
        const backup = (await window.LotsHistory.revisions(id)).at(-1);
        assert.deepEqual(await window.LotsHistory.readVersion(id, backup.id),
            {title:before.title, body:before.body, markupLanguage:2});
        const redone = await api.saveNote(id, rich, undone);
        const restored = await core.Note.load(id);
        assert.equal(restored.markup_language, 2);
        assert.equal(restored.body, rich.body);
        const again = await api.saveNote(id, source, redone);
        const converted = await api.saveNote(id, rich, again);
        // A peer edit breaks the local chain even if the caller knows its current timestamp.
        await core.Note.save({id, body:'<p>Peer edit</p>', updated_time:converted + 1}, {autoTimestamp:false});
        await assert.rejects(api.saveNote(id, source, converted + 1), /format/);
        assert.equal((await core.Note.load(id)).body, '<p>Peer edit</p>');
        console.log('PASS: exact Markdown undo and redo after rich autosaves, checkpoint protection and rejected foreign or stale revisions.');
    } finally {
        core.Setting.setValue('revisionService.enabled', enabled);
    }
}

// Exercise the actual server-only branch with an isolated filesystem driver.
// No Joplin Server credentials or external connections are needed.
async function verifyPhotoCrops(core,target,remotePath,parent_id) {
    const photos=['a','b','c'].map(c=>c.repeat(32));
    const markup=n=>photos.map((key,i)=>'<img src=":/'+key+'"'+
        (i<n?' data-lon-framing="1,10000,0,1000000,1000000"':'')+'>').join('');
    const {id}=await core.Note.save({parent_id,title:'Camera',body:markup(0),markup_language:2});
    const file=path.join(remotePath,id+'.md');
    const sync=()=>target.start({throwOnError:true});
    await sync();
    const remote=()=>core.Note.unserialize(fs.readFileSync(file,'utf8'));
    for(let n=1;n<=3;n++){
        const before=await core.Note.load(id);
        const server=await remote();
        server.updated_time+=1;
        server.extracted_resource_ids=photos.join(',');
        fs.writeFileSync(file,await core.Note.serialize(server));
        const api=window.notesAPI;
        await core.Note.save({id,updated_time:before.updated_time+1},{autoTimestamp:false});
        await api.saveNote(id,{body:markup(n),markupLanguage:2,expectedDigest:api.draftDigest(before),
            expectedBook:parent_id,expectedShare:''},before.updated_time);
        await sync();
        await sync();
        const copies=await core.Note.db().selectAll('SELECT id FROM notes WHERE is_conflict=1 AND conflict_original_id=?',[id]);
        assert.equal(copies.length,0,'A server metadata refresh created a conflict');
        assert.equal((await core.Note.load(id)).body,markup(n));
        assert.equal((await remote()).body,markup(n));
    }
    const driver=target.api(), put=driver.put;
    await core.Note.save({id,body:markup(2)});
    driver.put=async function(key,...args){
        const result=await put.call(this,key,...args);
        if(key===id+'.md'){
            await core.Note.save({id,body:markup(1)});
            throw Error('Lost crop receipt');
        }
        return result;
    };
    try { await assert.rejects(sync(),/Lost crop receipt/); } finally { driver.put=put; }
    await sync();
    await sync();
    assert.equal((await remote()).body,markup(1));
    const other=await remote();
    other.updated_time++;
    other.body=markup(3);
    fs.writeFileSync(file,await core.Note.serialize(other));
    await core.Note.save({id,body:markup(0)});
    await sync();
    await sync();
    const kept=await core.Note.db().selectAll('SELECT body FROM notes WHERE is_conflict=1 AND conflict_original_id=?',[id]);
    assert.deepEqual(kept.map(row=>row.body),[markup(0)]);
    assert.equal((await remote()).body,markup(3));
}

async function verifySyncGuards(core) {
    const dir = fs.mkdtempSync(path.join(loaderDir,'guard-profile-'));
    const remotePath = fs.mkdtempSync(path.join(loaderDir,'guard-remote-'));
    settings = {...initialSettings,clientId:'e'.repeat(32),profileDir:dir,resourceDir:path.join(dir,'resources'),
        'sync.target':9,'sync.2.path':remotePath,'sync.9.path':'https://synthetic.invalid','sync.9.username':'disposable@example.test'};
    const db = await database(core);
    try {
        const target = await synchronizer(core,db);
        target.api().setSyncTargetId(9);
        core.Registry.addClass({id:()=>6,targetName:()=>'webdav'});
        core.Registry.addClass({id:()=>9,targetName:()=>'joplinServer'});
        const folder=await core.Folder.save({title:'Disposable folder'});
        const ids=[];
        for(let i=0;i<5;i++) ids.push((await core.Note.save({parent_id:folder.id,title:'test'+i,body:'hello'})).id);
        const guard=require('../scripts/runtime/sync-policy.js').health;
        await target.start({throwOnError:true});
        await target.start({throwOnError:true});
        assert.ok(fs.existsSync(path.join(remotePath,ids[0]+'.md')));
        await verifyPhotoCrops(core,target,remotePath,folder.id);
        await core.Note.batchDelete(ids.slice(0,3),{toTrash:true});
        await assert.rejects(target.start({throwOnError:true}),/Bulk deletion/);
        assert.equal(guard.pending().count,3);
        assert.ok(guard.approve(guard.pending().token));
        await target.start({throwOnError:true});
        await target.start({throwOnError:true});
        let n=0, checkpoint=null;
        target.api().delta=async()=>{
            if (++n===2) throw Error('synthetic timeout');
            return {items:[],context:{cursor:'safe'},hasMore:true};
        };
        const result=await target.start({syncSteps:['delta'],saveContextHandler:c=>{checkpoint=c;}});
        assert.equal(checkpoint.delta.cursor,'safe');
        assert.equal(result.delta.cursor,'safe');
        settings['sync.9.username']='changed@example.test';
        await assert.rejects(target.start({throwOnError:true}),/identity/);
        await core.ItemChange.waitForAllSaved();
        console.log('PASS: Joplin bulk deletion guard, interrupted page checkpoint and switched account.');
    } finally { await db.close(); }
}

async function main() {
    const core = readStockModels();
    const db = await localClient(core);
    if (process.argv.includes('--guard-only')) {
        await db.close();
        return verifySyncGuards(core);
    }
    const {id:note, edited} = await verifyEditor(window.notesAPI, core);
    await verifyMarkdown(window.notesAPI,core);
    await require('./portable.cjs')(core,window.notesAPI,async (shareId,run)=>{
        const previous=settings;
        settings={...settings,'sync.target':9,'sync.userId':'d'.repeat(32)};
        state.shareService.shareInvitations.push({share:{id:shareId,user:{id:'owner'}},status:1,can_write:0});
        try { return await run(); }
        finally { state.shareService.shareInvitations.pop(); settings=previous; }
    });
    await require('./history.cjs').verifyHistory(core, window.notesAPI);
    await verifyMarkdownUndo(window.notesAPI, core);
    await require('./templates.cjs').verifyTemplates(core, window.notesAPI);
    await require('./import-upnote.cjs').verifyUpNote(core, window.notesAPI);
    await require('./upnote-recovery.cjs').verifyRecovery(core,window.notesAPI);
    await require('./attachment-preview.cjs').verifyAttachments(core, window.notesAPI);
    await require('./attachment-download.cjs').verifyDownloads(core, window.notesAPI);
    await require('./organization.cjs').verifyOrganization(core, window.notesAPI);
    await require('./formula.cjs').verifyFormula(core, window.notesAPI);
    await verifyDesktopMutations(core,window.notesAPI);
    await verifyRoundTrip(core, db, note, edited);
    await require('./templates.cjs').verifySharedTemplateAttachments(core, window.notesAPI);
    await verifyProtectedRecords(core, window.notesAPI, note);
    await core.ItemChange.waitForAllSaved();
    await db.close();
    await verifySyncGuards(core);
    console.log('PASS: visual HTML content, direct same-note rich editing, permissions, and an actual Joplin filesystem sync between two SQLite profiles.');
}
main().catch(error => {
    console.error(error);
    process.exitCode = 1;
}).finally(() => {
    fs.rmSync(loaderDir, { recursive: true, force: true });
    fs.rmSync(remote, { recursive: true, force: true });
});
