// Only downloads with a recorded file identity enter this local cache. Joplin
// owns all resource records, outbound uploads and user-created originals.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const week = 7 * 24 * 60 * 60 * 1000;

module.exports = function attachmentCache(core, fileFor, inUse) {
    const table = 'lots_downloaded_attachment_cache';
    const db = () => core.Setting.db();
    let database, initialized, sweeping;
    const pendingRemoval = -1;
    const evicting = new Map();
    const external = new Set();
    let pinned = new Set(), retention = week;
    let visible = new Set();

    function initialize() {
        if (!initialized || database !== db()) {
            database = db();
            initialized = database.exec(`CREATE TABLE IF NOT EXISTS ${table} (
                resource_id TEXT PRIMARY KEY, sync_target INTEGER NOT NULL,
                blob_time INTEGER NOT NULL, plain TEXT NOT NULL, cipher TEXT NOT NULL,
                last_access INTEGER NOT NULL, last_check INTEGER NOT NULL DEFAULT 0)`)
                .then(()=>database.exec('CREATE TABLE IF NOT EXISTS lots_download_hashes(resource_id TEXT PRIMARY KEY,plain TEXT NOT NULL,digest TEXT NOT NULL)'))
                .then(recoverInterrupted)
                .catch(error => { initialized = null; throw error; });
        }
        return initialized;
    }
    function snapshot(file) {
        if (!file) throw Error('Invalid cache path');
        const name = path.join(fs.realpathSync(file.directory), file.basename);
        let stat;
        try { stat = fs.lstatSync(name, {bigint:true}); }
        catch (e) { if (e.code === 'ENOENT') return {name, fingerprint:''}; throw e; }
        if (!stat.isFile() || stat.nlink !== 1n) throw Error('Invalid cache file');
        return {name, fingerprint:[stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/')};
    }
    async function recoverInterrupted() {
        // The process can quit between the DB commit and the unlink. Restore
        // availability offline if its plain file still exists; a missing file
        // already has the right idle state for the normal downloader.
        const rows = await db().selectAll(`SELECT * FROM ${table} WHERE last_check=?`,[pendingRemoval]);
        for (const row of rows) {
            if (!core.isSoleCacheWorkspace()) break;
            try { await repair(row); } catch { /* Keep an inaccessible cache journal for the next launch. */ }
        }
    }
    async function repair(row) {
        const resource = await core.Resource.load(row.resource_id);
        if (resource && resource.blob_updated_time === row.blob_time &&
            (await core.Resource.localState(resource)).fetch_status === core.Resource.FETCH_STATUS_IDLE) {
            const plain = snapshot(fileFor(resource));
            if (plain.fingerprint) {
                await db().transactionExecBatch([
                    {sql:'UPDATE resources SET encryption_blob_encrypted=0 WHERE id=?',params:[resource.id]},
                    {sql:'UPDATE resource_local_states SET fetch_status=2 WHERE resource_id=?',params:[resource.id]},
                ]);
                if (plain.fingerprint === row.plain) {
                    await db().exec(`UPDATE ${table} SET cipher=?,last_check=0 WHERE resource_id=?`,
                        [snapshot(fileFor(resource,true)).fingerprint,resource.id]);
                    return;
                }
            }
        }
        await db().exec(`DELETE FROM ${table} WHERE resource_id=?`,[row.resource_id]);
    }
    async function digest(file) {
        const hash=require('node:crypto').createHash('sha256');
        for await (const chunk of fs.createReadStream(file.name,{flags:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK}))hash.update(chunk);
        return hash.digest('hex');
    }
    async function audit(){
        await initialize();
        const counts={checked:0,changed:0,missing:0};
        const rows=await db().selectAll(`SELECT c.*,h.digest FROM ${table} c
            JOIN resources r ON r.id=c.resource_id AND r.blob_updated_time=c.blob_time
            LEFT JOIN lots_download_hashes h ON c.resource_id=h.resource_id AND c.plain=h.plain WHERE c.plain<>''`);
        for(const row of rows){
            const item=await core.Resource.load(row.resource_id);
            if(!item||busy(item.id))continue;
            counts.checked++;
            try{
                const file=snapshot(fileFor(item));
                if(!file.fingerprint)counts.missing++;
                else if(file.fingerprint!==row.plain||(row.digest&&await digest(file)!==row.digest))counts.changed++;
            }catch{counts.changed++;}
        }
        return counts;
    }
    async function record(resource, target) {
        await initialize();
        const connected = Number(core.Setting.value('sync.target'));
        if (!target) {
            // A native E2EE download may finish decrypting offline or after a
            // relaunch. Its originating target is recorded before decryption.
            const entry = await db().selectOne(`SELECT sync_target FROM ${table}
                WHERE resource_id=? AND blob_time=? AND plain=''`,[resource.id,resource.blob_updated_time]);
            target = entry?.sync_target;
            if (!target || (connected && target !== connected)) return;
        } else if (connected !== target) return;
        const plain = snapshot(fileFor(resource)), cipher = snapshot(fileFor(resource, true));
        if (resource.encryption_blob_encrypted ? !cipher.fingerprint : !plain.fingerprint) return;
        await db().exec(`INSERT OR REPLACE INTO ${table}
            (resource_id, sync_target, blob_time, plain, cipher, last_access)
            VALUES (?, ?, ?, ?, ?, ?)`, [resource.id,target,resource.blob_updated_time,resource.encryption_blob_encrypted ? '' : plain.fingerprint,cipher.fingerprint,Date.now()]);
        if(!resource.encryption_blob_encrypted){
            const sum=await digest(plain);
            if(snapshot(fileFor(resource)).fingerprint===plain.fingerprint)
                await db().exec('INSERT OR REPLACE INTO lots_download_hashes VALUES(?,?,?)',[resource.id,plain.fingerprint,sum]);
        }
    }
    async function touch(ids) {
        if (!ids.length) return;
        await initialize();
        for (let n=0; n<ids.length; n+=200) {
            const batch = ids.slice(n,n+200);
            await db().exec(`UPDATE ${table} SET last_access=? WHERE resource_id IN (${batch.map(() => '?').join(',')})`,[Date.now(),...batch]);
        }
    }
    function setVisible(ids) {
        // Advance the clock when entering AND leaving a note. A note left open
        // for a week is still available offline after switching away from it.
        const previous = visible;
        visible = new Set(ids);
        return touch([...new Set([...previous,...visible])]);
    }
    function busy(id) {
        const state = core.store.getState();
        return pinned.has(id) || visible.has(id) || external.has(id) || inUse(id) || !!state.syncStarted ||
            !!state.watchedResources?.[id] ||
            Object.values(state.backgroundWindows || {}).some(win => win.watchedResources?.[id]);
    }
    const clean = `SELECT c.*, r.updated_time FROM ${table} c
        JOIN resources r ON r.id=c.resource_id AND r.blob_updated_time=c.blob_time
        JOIN resource_local_states l ON l.resource_id=r.id AND l.fetch_status=2
        JOIN sync_items s ON s.item_id=r.id AND s.sync_target=c.sync_target AND s.item_type=?
        WHERE s.sync_time>0 AND s.sync_time>=r.updated_time AND s.sync_time>=r.blob_updated_time
        AND s.force_sync=0 AND s.sync_disabled=0 AND r.encryption_applied=0 AND r.encryption_blob_encrypted=0
        AND c.sync_target=? AND c.last_access<?`;

    async function remoteCopy(resource) {
        const api = await core.ResourceFetcher.instance().fileApi();
        if (!api || !await api.stat('.resource/' + resource.id)) return null;
        const raw = await api.get(resource.id + '.md');
        if (typeof raw !== 'string') return null;
        let item = await core.Resource.unserialize(raw);
        if (item.encryption_applied) {
            const plain = await core.Resource.encryptionService().decryptString(item.encryption_cipher_text);
            item = await core.Resource.unserialize(plain);
        }
        return item.id === resource.id && item.type_ === core.Resource.modelType() &&
            item.blob_updated_time === resource.blob_updated_time && item.size === resource.size &&
            (item.share_id || '') === (resource.share_id || '') ? item : null;
    }
    async function offload(candidate, args, target) {
        const id = candidate.resource_id;
        if (busy(id)) return;
        const resource = await core.Resource.load(id);
        if (!resource || busy(id)) return;
        const remote = await remoteCopy(resource);
        if (!remote || busy(id) || target !== Number(core.Setting.value('sync.target'))) return;
        const run = async () => {
            const current = await db().selectOne(clean + ' AND c.resource_id=?', [...args,id]);
            if (!current || current.updated_time !== resource.updated_time || busy(id) || !core.isSoleCacheWorkspace()) return;
            const plain = snapshot(fileFor(resource)), cipher = snapshot(fileFor(resource,true));
            if (!plain.fingerprint || plain.fingerprint !== current.plain || cipher.fingerprint !== current.cipher) return;
            const saved=await db().selectOne('SELECT digest FROM lots_download_hashes WHERE resource_id=? AND plain=?',[id,plain.fingerprint]);
            if(saved&&await digest(plain)!==saved.digest)return;
            if(busy(id)||snapshot(fileFor(resource)).fingerprint!==plain.fingerprint)return;
            const encrypted = remote.encryption_blob_encrypted ? 1 : 0;
            // Clear the explicit mark as well as local state, or Joplin's
            // fetcher immediately downloads the file again. Commit first: an
            // interruption can leave a recoverable extra file, never a falsely
            // completed download. No note, sync row or remote object is deleted.
            await db().transactionExecBatch([
                {sql:`UPDATE ${table} SET last_check=? WHERE resource_id=?`,params:[pendingRemoval,id]},
                {sql:'DELETE FROM resources_to_download WHERE resource_id=?',params:[id]},
                {sql:"UPDATE resource_local_states SET fetch_status=0, fetch_error='' WHERE resource_id=?",params:[id]},
                {sql:'UPDATE resources SET encryption_blob_encrypted=? WHERE id=?',params:[encrypted,id]},
            ]);
            // No asynchronous gap between final file identity checks and removal.
            // Opposing opens wait on evicting until local state is consistent.
            if (busy(id) || !core.isSoleCacheWorkspace() || snapshot(fileFor(resource)).fingerprint !== current.plain ||
                snapshot(fileFor(resource,true)).fingerprint !== current.cipher) {
                await db().transactionExecBatch([
                    {sql:'UPDATE resources SET encryption_blob_encrypted=0 WHERE id=?',params:[id]},
                    {sql:'UPDATE resource_local_states SET fetch_status=2 WHERE resource_id=?',params:[id]},
                    {sql:`UPDATE ${table} SET last_check=? WHERE resource_id=?`,params:[Date.now(),id]},
                ]);
                return;
            }
            if (cipher.fingerprint && cipher.name !== plain.name) fs.unlinkSync(cipher.name);
            fs.unlinkSync(plain.name);
            await db().exec(`DELETE FROM ${table} WHERE resource_id=?`,[id]);
        };
        const task = run();
        evicting.set(id,task);
        try { await task; } finally { evicting.delete(id); }
    }
    async function sweep() {
        const target = Number(core.Setting.value('sync.target'));
        if (!target || !core.isSoleCacheWorkspace() || core.store.getState().syncStarted) return;
        await initialize();
        const args = [core.Resource.modelType(),target,Date.now()-retention];
        const rows = await db().selectAll(clean + ' AND c.last_check<? ORDER BY c.last_check,c.last_access LIMIT 32',
            [...args,Date.now()-60*60*1000]);
        for (const row of rows) {
            if (target !== Number(core.Setting.value('sync.target')) || core.store.getState().syncStarted) break;
            await db().exec(`UPDATE ${table} SET last_check=? WHERE resource_id=?`,[Date.now(),row.resource_id]);
            try { await offload(row,args,target); }
            catch { /* Offline, unverified and changed files stay on this Mac. */ }
        }
        await db().exec(`DELETE FROM lots_download_hashes WHERE NOT EXISTS (SELECT 1 FROM resources WHERE id=resource_id)`);
        await db().exec(`DELETE FROM ${table} WHERE NOT EXISTS (SELECT 1 FROM resources WHERE id=resource_id)`);
    }
    return {
        configure(ids,days) {
          pinned = new Set(ids);
          retention = Math.max(1,Math.min(90,Number(days)||7))*86400000;
        },
        audit, record, touch, setVisible, openedExternally:id => external.add(id),
        async whenIdle(id) {
            // Local cache accounting cannot block an ordinary authorized read.
            try { await initialize(); await evicting.get(id); } catch { /* The native fetcher rechecks its own state. */ }
        },
        sweep() {
            if (!sweeping) sweeping = sweep().finally(() => { sweeping=null; });
            return sweeping;
        },
    };
};
