'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const configureSync = require('../scripts/runtime/sync-policy.js');

async function createSource(core, api) {
    const folder = await api.createNotebook('On-demand sync');
    const files = [
        {name:'diagram.png', bytes:Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4FBzsmtHKsHnVNB5lVwAo2gUykfRi6QAAAABJRU5ErkJggg==', 'base64')},
        {name:'transcript.txt', bytes:Buffer.from('Document that should stay on the server.')},
    ];
    const input = await fs.mkdtemp(path.join(core.Setting.value('profileDir'), 'source-attachments-'));
    for (const file of files) {
        const source = path.join(input,file.name);
        await fs.writeFile(source,file.bytes);
        const resource = await core.Shim.createResourceFromPath(source,null,{resizeLargeImages:'never',userSideValidation:true});
        file.id = resource.id;
        assert.deepEqual(await fs.readFile(core.Resource.fullPath(resource)),file.bytes);
    }
    const body = '<p>Peer-visible body</p><img data-lon-attachment-mode="thumbnail" src=":/' + files[0].id +
        '"><p><a href=":/' + files[1].id + '">Transcript</a></p>';
    const note = await api.createNote(folder,'Note with two remote files',body,2);
    return {files,note,body};
}

async function verifyPeer(core, api, peer, fixture, remote, workspace) {
    const {files,note,body} = fixture;
    const [image, text] = files;
    const cache = core.Setting.value('resourceDir');
    await fs.mkdir(cache,{recursive:true});
    for (const file of files) {
        assert.deepEqual(await fs.readFile(path.join(remote,'.resource',file.id)),file.bytes,
            'The source must have uploaded the actual attachment');
    }
    await configureSync(core.Setting);
    assert.equal(core.Setting.value('sync.resourceDownloadMode'),'manual');
    const target = peer.api();
    const originalGet = target.get;
    const fetcher = core.ResourceFetcher.instance();
    const originalProvider = fetcher.fileApi_;
    const nativeTargetId = core.Setting.value('sync.target');
    const blobReads = [];
    target.get = function(key,...args) {
        if (key.startsWith('.resource/')) blobReads.push(key);
        return originalGet.call(this,key,...args);
    };
    fetcher.setFileApi(() => target);
    try {
        await peer.start({throwOnError:true});
        await fetcher.startAndWait();
        const checkMissingFiles = async () => {
            await fetcher.waitForAllFinished();
            assert.deepEqual(blobReads,[], 'A background or thumbnail read fetched attachment bytes');
            assert.deepEqual(await fs.readdir(cache),[], 'The receiver cache changed before explicit download');
        };
        await checkMissingFiles();
        const localNote = (await api.snapshot()).notes.find(row => row.id === note);
        assert.equal(localNote.body,body);
        for (const file of files) {
            const meta = await api.attachmentInfo(file.id,note);
            assert.equal(meta.title,file.name);
            assert.equal(meta.size,file.bytes.length);
            assert.equal(meta.local,false);
            assert.equal(meta.state,'missing');
            assert.equal((await api.previewAttachment(file.id,note,1,128)).local,false);
        }
        assert.equal(await api.resourceURL(image.id,note,128),null);
        await fetcher.autoAddResources();
        await checkMissingFiles();

        const fetched = await api.downloadAttachment(image.id,note);
        await fetcher.waitForAllFinished();
        assert.equal(fetched.local,true);
        assert.deepEqual(blobReads,['.resource/'+image.id]);
        const cachedPath = core.Resource.fullPath(await core.Resource.load(image.id));
        assert.deepEqual(await fs.readFile(cachedPath),image.bytes);
        const cacheNames = [path.basename(cachedPath)];
        assert.deepEqual(await fs.readdir(cache),cacheNames);
        assert.equal((await api.attachmentInfo(text.id,note)).local,false);

        let offlineAttempts = 0;
        fetcher.setFileApi(() => {offlineAttempts++; throw Error('Fixture is disconnected');});
        core.Setting.setValue('sync.target',0);
        assert.equal((await api.downloadAttachment(image.id,note)).local,true);
        assert.match(await api.resourceURL(image.id,note,128),/^data:image\/png;base64,/);
        assert.equal((await api.previewAttachment(image.id,note,1,128)).state,'ready');
        assert.equal((await api.previewAttachment(text.id,note)).local,false);
        assert.deepEqual(await fs.readdir(cache),cacheNames);
        assert.equal(offlineAttempts,0);
        assert.deepEqual(blobReads,['.resource/'+image.id]);
        core.Setting.setValue('sync.target',nativeTargetId);
        fetcher.setFileApi(() => target);
        const db = core.Setting.db();
        const age = async () => db.exec('UPDATE lots_downloaded_attachment_cache SET last_access=1,last_check=0');
        const unchanged = async () => assert.deepEqual(await fs.readFile(cachedPath),image.bytes);
        const beforeOffload = await core.Resource.load(image.id);
        assert.ok(await db.selectOne('SELECT 1 FROM lots_downloaded_attachment_cache WHERE resource_id=?',[image.id]));
        await api.sweepAttachmentCache();
        await unchanged(); // The newly downloaded blob stays available offline.
        await api.viewAttachments(await core.Note.load(note));
        await age(); await api.sweepAttachmentCache(); await unchanged();
        await api.viewAttachments(null);
        workspace.hasOtherWorkspace = true;
        try { await age(); await api.sweepAttachmentCache(); await unchanged(); }
        finally { workspace.hasOtherWorkspace = false; }
        await age();
        await db.exec('UPDATE sync_items SET force_sync=1 WHERE item_id=?',[image.id]);
        await api.sweepAttachmentCache(); await unchanged();
        await db.exec('UPDATE sync_items SET force_sync=0 WHERE item_id=?',[image.id]);
        fetcher.setFileApi(() => ({stat:async()=>null}));
        await age(); await api.sweepAttachmentCache(); await unchanged();
        fetcher.setFileApi(() => target);
        await age(); await api.sweepAttachmentCache();
        await assert.rejects(fs.stat(cachedPath),{code:'ENOENT'});
        assert.equal((await api.attachmentInfo(image.id,note)).state,'missing');
        assert.deepEqual(await core.Resource.load(image.id),beforeOffload);
        assert.equal((await core.Note.load(note)).body,body);
        assert.deepEqual(await fs.readFile(path.join(remote,'.resource',image.id)),image.bytes);
        await fetcher.autoAddResources(); await fetcher.waitForAllFinished();
        assert.deepEqual(blobReads,['.resource/'+image.id], 'Offloading must not immediately enqueue a fetch');
        await api.downloadAttachment(image.id,note);
        await unchanged();
        assert.equal((await api.attachmentInfo(text.id,note)).local,false);
        const userEdit = Buffer.from(image.bytes); userEdit[0] ^= 1;
        await fs.writeFile(cachedPath,userEdit);
        await age(); await api.sweepAttachmentCache();
        assert.deepEqual(await fs.readFile(cachedPath),userEdit);
        console.log('PASS: native sync, download, offline reopen, active and unsynced protection, remote verification, seven-day cache offload and native redownload.');
    } finally {
        await fetcher.waitForAllFinished();
        core.Setting.setValue('sync.target',nativeTargetId);
        fetcher.setFileApi(originalProvider);
        target.get = originalGet;
    }
}

module.exports = {createSource,verifyPeer};
