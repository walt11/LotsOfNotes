'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

// The native SQLite models, fetch queue, encryption service and decryption worker
// run normally. The injected FileApi lets each failure and privacy transition be
// reproduced without a network connection or credentials.
async function verifyDownloads(core, api) {
    const source = path.join(core.Setting.value('profileDir'),'manual-download.txt');
    const bytes = Buffer.from('Attachment download and decryption fixture.');
    await fs.writeFile(source,bytes);
    const resource = await core.Shim.createResourceFromPath(source,null,{resizeLargeImages:'never',userSideValidation:true});
    const cache = core.Resource.fullPath(resource);
    const notebook = await api.createNotebook('Resource downloads');
    const link = '<a href=":/' + resource.id + '">Attachment</a>';
    const note = await api.createNote(notebook,'Manual download',link);
    const unrelated = await api.createNote(notebook,'Unreferenced resource',':/' + resource.id);
    const metadata = () => api.attachmentInfo(resource.id,note);
    const download = () => api.downloadAttachment(resource.id,note);
    const fetcher = core.ResourceFetcher.instance();
    const worker = core.DecryptionWorker.instance();
    const encryption = core.EncryptionService.instance();
    const originalFileApi = fetcher.fileApi_;
    const oldTarget = core.Setting.value('sync.target'), oldMode = core.Setting.value('sync.resourceDownloadMode');
    const oldPrivacy = window.LotsPrivacy, oldEncryption = core.BaseItem.encryptionService_;
    let fetchCount = 0, fileApiCount = 0, responder, encryptedFile;
    fetcher.setFileApi(() => {
        fileApiCount++;
        return {async get(key,options) {
            assert.equal(key,'.resource/'+resource.id);
            fetchCount++;
            await responder(options.path);
        }};
    });
    async function emptyCache() {
        await fs.rm(cache,{force:true});
        await core.Resource.setLocalState(resource,{fetch_status:core.Resource.FETCH_STATUS_IDLE,fetch_error:''});
    }
    try {
        core.Setting.setValue('sync.target',2);
        core.Setting.setValue('sync.resourceDownloadMode','manual');
        assert.equal((await download()).local,true);
        await emptyCache();
        assert.equal((await metadata()).previewSupported,true);
        assert.equal((await metadata()).state,'missing');
        assert.equal((await api.previewAttachment(resource.id,note)).local,false);
        await assert.rejects(api.downloadAttachment(resource.id,unrelated),/unavailable/);
        window.LotsPrivacy = {canAccessFolder:()=>true,canAccessNote:id=>id!==note};
        await assert.rejects(download(),/unavailable/);
        window.LotsPrivacy = oldPrivacy;
        await fs.symlink(source,cache);
        await assert.rejects(download(),/unavailable/);
        await fs.unlink(cache);
        assert.equal(fileApiCount,0);
        core.Setting.setValue('sync.target',0);
        await assert.rejects(download(),/Sync settings/);
        core.Setting.setValue('sync.target',2);
        responder = async () => {throw new Error('401 Unauthorized at https://example.invalid/private-token');};
        await assert.rejects(download(),error=>/Sign in again/.test(error.message) && !error.message.includes('private-token'));
        assert.equal((await metadata()).state,'download-error');
        assert.equal(fetchCount,1);
        responder = async () => {throw new Error('ENETDOWN');};
        await assert.rejects(download(),/connection/);
        assert.equal(fetchCount,2);
        let enter,release;
        const started = new Promise(resolve=>{enter=resolve;});
        const gate = new Promise(resolve=>{release=resolve;});
        responder = async destination => {enter(); await gate; await fs.writeFile(destination,bytes);};
        const first = download(), second = download();
        await started;
        assert.equal((await metadata()).state,'downloading');
        release();
        for (const result of await Promise.all([first,second])) assert.equal(result.local,true);
        assert.equal(fetchCount,3,'Concurrent retries coalesce into one transfer');
        assert.deepEqual(await fs.readFile(cache),bytes);

        // A relock during a requested download must discard both the result and
        // any queued open. Joplin can safely finish writing the already requested
        // blob in its local cache.
        await emptyCache();
        const inflightStarted = new Promise(resolve=>{enter=resolve;});
        const inflightGate = new Promise(resolve=>{release=resolve;});
        responder = async destination => {enter(); await inflightGate; await fs.writeFile(destination,bytes);};
        const rejected = assert.rejects(api.openResource(resource.id,note),/unavailable/);
        await inflightStarted;
        window.dispatchEvent(new Event('lots-privacy-change'));
        release();
        await rejected;
        await fetcher.waitForAllFinished();

        // Joplin's directory target returns null for a missing remote object.
        // An old incomplete file already on disk must not fulfill such a GET.
        await emptyCache();
        await fs.writeFile(cache,'partial');
        responder = async () => null;
        await assert.rejects(download(),/incomplete/);
        assert.equal((await metadata()).state,'download-error');
        assert.equal(fetchCount,5);

        // Real Joplin ciphertext is received by the fetcher before any key is
        // present. Unlocking runs its own decrypter, even offline, with no second
        // transfer. The renderer is never handed ciphertext.
        core.EncryptionService.fsDriver_ = core.FileDriver.fsDriver_;
        const password = crypto.randomBytes(16).toString('hex');
        const key = await encryption.generateMasterKey(password);
        key.id = crypto.randomUUID().replace(/-/g,'');
        await encryption.loadMasterKey(key,password);
        encryptedFile = path.join(core.Setting.value('profileDir'),'test-encoded-blob');
        await encryption.encryptFile(source,encryptedFile,{masterKeyId:key.id});
        encryption.unloadMasterKey(key);
        const kv = core.KvStore.instance();
        kv.setDb(core.BaseModel.db());
        worker.setEncryptionService(encryption);
        worker.setKvStore(kv);
        core.BaseItem.encryptionService_ = encryption;
        await emptyCache();
        await core.Resource.save({id:resource.id,encryption_blob_encrypted:1});
        assert.equal((await core.Resource.load(resource.id)).encryption_blob_encrypted,1,'Incoming encrypted metadata');
        assert.equal((await metadata()).state,'missing','Incoming blob still needs bytes');
        assert.equal(encryption.loadedMasterKeysCount(),0,'No decryption key is available');
        responder = async destination => fs.copyFile(encryptedFile,destination);
        await assert.rejects(download(),/Unlock end-to-end encryption/);
        assert.equal((await metadata()).state,'encrypted');
        assert.equal((await api.previewAttachment(resource.id,note)).text,undefined);
        assert.equal(fetchCount,6);
        core.Setting.setValue('sync.target',0);
        await encryption.loadMasterKey(key,password);
        assert.equal((await download()).local,true);
        assert.equal((await api.previewAttachment(resource.id,note)).text,bytes.toString());
        assert.equal(fetchCount,6);
        core.Setting.setValue('sync.target',2);
        const clean = await core.Resource.load(resource.id);
        const encryptedMetadata = {...clean, encryption_blob_encrypted:1, type_:core.Resource.modelType()};
        const plainWire = await core.Resource.serialize(encryptedMetadata);
        const envelope = {id:resource.id,type_:core.Resource.modelType(),encryption_applied:1,
            encryption_cipher_text:await encryption.encryptString(plainWire,{masterKeyId:key.id})};
        const wire = await core.Resource.serialize(envelope,['id','type_','encryption_applied','encryption_cipher_text']);
        await core.BaseItem.saveSyncTime(2,clean,Date.now()+1000);
        await core.Setting.db().exec('UPDATE lots_downloaded_attachment_cache SET last_access=1,last_check=0 WHERE resource_id=?',[resource.id]);
        fetcher.setFileApi(() => ({
            stat:async path => path === '.resource/'+resource.id && {path},
            get:async(path, options) => {
                if (path === resource.id+'.md') return wire;
                assert.equal(path,'.resource/'+resource.id);
                return fs.copyFile(encryptedFile,options.path);
            },
        }));
        await api.sweepAttachmentCache();
        await assert.rejects(fs.stat(cache),{code:'ENOENT'});
        assert.equal((await core.Resource.load(resource.id)).encryption_blob_encrypted,1);
        assert.equal((await download()).local,true);
        assert.equal((await api.previewAttachment(resource.id,note)).text,bytes.toString());
        encryption.unloadMasterKey(key);
        console.log('PASS: encrypted metadata verification, ciphertext-aware eviction and native decryption after re-download.');
        console.log('PASS: explicit native resource retries, deduplication, revocation, auth errors, and offline decryption with real Joplin ciphertext.');
    } finally {
        // This isolated fake remote must not register as an earlier successful
        // sync when the next fixture connects to a new, empty sync directory.
        await core.Setting.db().exec('DELETE FROM sync_items WHERE sync_target=2 AND item_id=?',[resource.id]);
        await fetcher.waitForAllFinished();
        fetcher.setFileApi(originalFileApi);
        window.LotsPrivacy = oldPrivacy;
        core.Setting.setValue('sync.target',oldTarget);
        core.Setting.setValue('sync.resourceDownloadMode',oldMode);
        core.BaseItem.encryptionService_ = oldEncryption;
    }
}
async function verifyReadOnlyShare(core,api,noteId) {
    const note = await core.Note.load(noteId);
    const id = note.body.match(/href=":\/([0-9a-f]{32})">New attachment/)[1];
    const resource = await core.Resource.load(id);
    const file = core.Resource.fullPath(resource);
    const original = await fs.readFile(file);
    const fetcher = core.ResourceFetcher.instance();
    const previousFileApi = fetcher.fileApi_, previousMode = core.Setting.value('sync.resourceDownloadMode');
    await assert.rejects(api.saveNote(noteId,{title:'Unwritable'}),/unavailable/);
    try {
        core.Setting.setValue('sync.resourceDownloadMode','manual');
        await fs.unlink(file);
        await core.Resource.setLocalState(resource,{fetch_status:core.Resource.FETCH_STATUS_IDLE});
        let calls = 0;
        fetcher.setFileApi(()=>({async get(key,options) {
            assert.equal(key,'.resource/'+id);
            calls++;
            return fs.writeFile(options.path,original);
        }}));
        assert.equal((await api.downloadAttachment(id,noteId)).local,true);
        assert.deepEqual(await fs.readFile(file),original);
        assert.equal(calls,1);
        assert.equal((await core.Note.load(noteId)).updated_time,note.updated_time);
        assert.equal((await core.Resource.load(id)).share_id,note.share_id);
    } finally {
        await fetcher.waitForAllFinished();
        fetcher.setFileApi(previousFileApi);
        core.Setting.setValue('sync.resourceDownloadMode',previousMode);
    }
    console.log('PASS: a read-only share can download a referenced attachment without changing the shared note.');
}
module.exports = {verifyDownloads,verifyReadOnlyShare};
