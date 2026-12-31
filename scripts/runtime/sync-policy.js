'use strict';

module.exports = async function configureSync(settings) {
    const migrateDownloads = settings.value('sync.resourceDownloadMode') !== 'manual';
    const enableSync = !(settings.value('sync.interval') > 0);
    if (!migrateDownloads && !enableSync) return;
    if (migrateDownloads) {
        // On an upgrade, Joplin may have queued every link in previously opened
        // notes. Remove only unfinished incoming requests. A completed fetch
        // has native fetch_status 2. Leave the files and upload records alone.
        await settings.db().exec(
            'DELETE FROM resources_to_download WHERE resource_id IN ' +
            '(SELECT resource_id FROM resource_local_states WHERE fetch_status <> 2)'
        );
        settings.setValue('sync.resourceDownloadMode', 'manual');
    }
    if (enableSync) settings.setValue('sync.interval', 300);
    await settings.saveAll();
};

// This module is also loaded by the pinned synchronizer. Guard automatic,
// startup and user-initiated runs before they can change the other library.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function stop(message) {
    throw Object.assign(new Error(message), {code:'failSafe'});
}
function identify(settings) {
    const url = new URL(settings.value('sync.9.path'));
    const login = String(settings.value('sync.9.username') || '').trim().toLowerCase();
    const id = settings.value('sync.userId');
    return {account:hash([url.href.replace(/\/+$/,''),login]), user:id ? hash(id) : ''};
}
function pin(settings, initialized, previouslySynced) {
    const file = path.join(settings.value('profileDir'),'lots-sync-identity.json');
    let old;
    try {
        old = JSON.parse(fs.readFileSync(file,'utf8'));
        if (!old || typeof old.account !== 'string' || typeof old.user !== 'string') throw Error();
    } catch (error) {
        if (error.code !== 'ENOENT') stop('Unable to read sync identity.');
    }
    const current = identify(settings);
    // Joplin clears the user ID when it cannot sign in, such as after starting
    // offline. That is not another account. Share maintenance fills it in again
    // before begin(), which still refuses to continue without it.
    if (old?.user && !current.user && old.account === current.account) {
        if (initialized === null) return;
        throw new Error('Could not confirm the server account. Check your connection and sign-in, then retry sync.');
    }
    if ((old && (old.account !== current.account || old.user && old.user !== current.user)) ||
        (initialized===false && (old || previouslySynced))) stop('Sync identity changed or server reset.');
    if (initialized && (!old || old.user !== current.user)) {
        const tmp = file+'.'+crypto.randomUUID();
        try {
            fs.writeFileSync(tmp,JSON.stringify(current),{mode:0o600,flag:'wx',flush:true});
            fs.renameSync(tmp,file);
        } catch {
            try { fs.unlinkSync(tmp); } catch {}
            stop('Unable to save sync identity.');
        }
    }
    return hash(current);
}
function makeGuard() {
    let pending, active;
    const approvals = new Map();
    // Only retain fingerprints of uncertain uploads for retries in this process.
    const uncertain = new Map();
    return {
        pending: () => pending && {...pending},
        approve(token) {
            if (!pending || pending.token !== token) return false;
            approvals.set(token,Date.now()+300000);
            pending = null;
            return true;
        },
        cancel() { active?.cancel(); },
        preflight(settings, sync) {
            active = sync;
            // Before share maintenance, compare any existing binding without
            // establishing a new one until the target answers successfully.
            pin(settings,null,false);
        },
        async begin(settings, initialized, sync) {
            active = sync;
            const db = settings.db();
            const known = !initialized && await db.selectOne('SELECT 1 AS known FROM sync_items WHERE sync_target=9 AND sync_time>0 LIMIT 1');
            const identity = pin(settings,initialized,!!known);
            const {total} = await db.selectOne('SELECT (SELECT count(*) FROM notes WHERE is_conflict=0 AND deleted_time=0) + (SELECT count(*) FROM folders WHERE deleted_time=0) AS total');
            const check = (direction, rows, size) => {
                const count = rows.length;
                if (!count || (count < 20 && (count < 3 || count*5 < size) && count < size)) return;
                const token = hash([identity,direction,rows.sort()]);
                if (Date.now() <= approvals.get(token)) {
                    if (direction!=='trash') approvals.delete(token);
                    pending = null;
                    return;
                }
                pending = {token,direction,count};
                stop('Bulk deletion awaiting confirmation.');
            };
            for (const [token,expires] of approvals) if (expires<Date.now()) approvals.delete(token);
            pending = null;
            return {
                outgoing: rows => check('outgoing',rows,total+rows.length),
                uncertainUpload(note) {
                    if (note.markup_language !== 2 || note.encryption_applied) return;
                    if (uncertain.size >= 128) uncertain.delete(uncertain.keys().next().value);
                    uncertain.set(note.id,hash([identity,note.sync_time,note.title,note.body]));
                },
                async cropRefresh(model,local,remote) {
                    // Only rebase framing changes over a known copy of our own content.
                    if (local.markup_language !== 2 || local.encryption_applied || local.deleted_time ||
                        local.is_conflict || local.updated_time <= remote.updated_time ||
                        !local.body || !remote.body || local.title !== remote.title) return false;
                    const strip = body => body.replace(/ data-lon-framing="[0-3](?:,\d{1,7}){4}"/g,'');
                    if (local.body === remote.body || strip(local.body) !== strip(remote.body)) return false;
                    const base = await model.syncBaseContent(9,local.id);
                    if (!(base?.base_body === remote.body && base.base_title === remote.title) &&
                        uncertain.get(local.id) !== hash([identity,local.sync_time,remote.title,remote.body])) return false;
                    // Compare canonical wire fields, including notebook, sharing and protection.
                    const wire = await model.unserialize(await model.serialize(local));
                    return Object.keys({...wire,...remote}).every(key =>
                        ['updated_time','user_updated_time','extracted_resource_ids','body'].includes(key) ||
                        wire[key] === remote[key]);
                },
                async trash() {
                    const rows = await db.selectAll(`SELECT n.id,n.deleted_time FROM
                        (SELECT id,deleted_time,updated_time FROM notes WHERE is_conflict=0 AND deleted_time>0
                        UNION ALL SELECT id,deleted_time,updated_time FROM folders WHERE deleted_time>0) n
                        JOIN sync_items s ON s.item_id=n.id AND s.sync_target=9 AND s.sync_time<n.updated_time`);
                    check('trash',rows.map(row=>row.id+'@'+row.deleted_time),total+rows.length);
                },
                async page(items, local, model, queue) {
                    const live = new Map(local.filter(row=>[1,2].includes(row.type_) && !row.deleted_time).map(row=>[row.id,row]));
                    const changes = [];
                    for (const item of items) {
                        const id = model.pathToId(item.path);
                        if (!live.has(id)) continue;
                        if (item.isDeleted) changes.push(id+'@delete');
                        else if (queue.taskExists(item.path)) {
                            // Reuse the native queue. Do not issue another network request.
                            // Native waitForResult never resolves for an unstarted task
                            // if cancellation stops the queue while this page is pending.
                            while (!queue.isDone(item.path)) {
                                if (queue.isStopping() || sync.cancelling()) return;
                                await new Promise(resolve=>setTimeout(resolve,100));
                            }
                            const value = queue.taskResult(item.path);
                            if (value.error) throw value.error;
                            if (!value.result || !/\ndeleted_time: [1-9]/.test(value.result)) continue;
                            const remote = await model.unserializeAndValidate({content:value.result,itemPath:item.path});
                            if (remote?.deleted_time && remote.updated_time > live.get(id).updated_time)
                                changes.push(id+'@'+remote.deleted_time);
                        }
                    }
                    check('incoming',changes,total);
                }
            };
        },
        finish(sync) { if (active===sync) active=null; }
    };
}
module.exports.makeGuard = makeGuard;
module.exports.health = makeGuard();
