'use strict';
// No job may run a second writer. A live Activity and a cold JobService
// use the same entry point and origin, with mutually exclusive ownership.
const offlineRecovery = location.hash === '#safe';
let transfer, lastTransfer;
function transferMessage() {
    if (!transfer) return 'Checking server…';
    const { label, done, total, start } = transfer;
    const seconds = Math.round((Date.now() - start) * (total - done) / (done * 1000));
    return label + (total ? ' · ' + done + ' / ' + total +
        (done && seconds > 0 ? ' · ~' + seconds + 's left in this batch' : '') : '') +
        (Date.now() - lastTransfer > 45000 ? ' · Waiting for the server. Requests have a time limit.' : '');
}
function retryDelay(attempt, retryAfter, now = Date.now()) {
    const limit = 86400000;
    const requested = /^\d+$/.test(retryAfter) ? Number(retryAfter)*1000 : Date.parse(retryAfter)-now;
    return Math.min(limit, Math.max(requested || 0, Math.min(900000, 15000 * 2 ** Math.min(6,attempt-1)) * (1+Math.random()/5)));
}
const jobArgs = location.hash.match(/^#job-(\d+)-(5101|5102)$/);
let idleTimer,
    autoRunning = false,
    needsSync = false;
// Avoid a second full pass on rapid app switches or when Android's job
// coincides with the foreground timer. A pending edit always wins.
function checkDue(now = Date.now()) {
    if (offlineRecovery || !prefs.connected || prefs.removalReview ||
        (prefs.retryAt > now && prefs.retryAt - now <= 86400000)) return false;
    const age = now - prefs.lastDownloadCheck;
    if (!(age >= 0 && age < 60000) || prefs.error || prefs.unreadable?.length) return true;
    if (!prefs.upload) return false;
    const { waiting, paused } = lib.syncQueue();
    return waiting > paused;
}
function scheduleSync(delay = 2200) {
    if (offlineRecovery || jobArgs || !prefs.connected) return;
    needsSync = true;
    if (prefs.retryAt > Date.now() && prefs.retryAt-Date.now() <= 86400000)
        delay = Math.max(delay, prefs.retryAt-Date.now()+10);
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => automatic(false), delay);
}
// The same runner owns first sign-in, pull to refresh and automatic sync.
// Reserve the blocking busy flag for exclusive recovery and share transitions.
async function automatic(background, manual = false, allowCatchUp = true) {
    if (
        offlineRecovery ||
        (!manual && (prefs.removalReview || (prefs.retryAt > Date.now() && prefs.retryAt-Date.now() <= 86400000))) ||
        !prefs.connected ||
        busy ||
        autoRunning ||
        (!background && !manual && (document.hidden || locked || sheet.open))
    )
        return;
    if (prefs.encrypted && !keyring) {
        if (manual) encryptionPrompt();
        return;
    }
    clearTimeout(idleTimer);
    needsSync = false;
    autoRunning = true;
    const started = Date.now();
    lastTransfer = started;
    transfer = { label: 'Checking server', start: started };
    const monitor = setInterval(() => {
        if (sheet.open && !locked) {
            const label = sheet.querySelector('.liveTransfer');
            if (label) label.textContent = transferMessage();
        }
    }, 2000);
    const initial = !jobArgs && !prefs.lastDownloadCheck && !prefs.lastSync;
    if (initial) {
        countSyncedNotes();
        showSyncPhase('Checking server');
    }
    syncIndicator();
    let failure;
    try {
        await synchronize(
            lib,
            server,
            () => {
                if (initial) countSyncedNotes();
                refreshSyncPage();
            },
            (label,done,total) => {
                lastTransfer = Date.now();
                transfer = { label, done, total, start: label === transfer.label ? transfer.start : lastTransfer };
                if (initial) showSyncPhase(label, done, total);
            },
        );
        if (initial && prefs.offline?.length) showSyncPhase('Saving offline files');
        if (!locked)
            for (const id of prefs.offline || []) {
                const r = lib.get(id);
                if (r && lib.visible(r) && !lib.trash(r)) {
                    try { await keepOffline(r, true); }
                    catch (error) { if (!document.hidden) toast(error.message); }
                }
            }
    } catch (error) {
        failure = error;
    } finally {
        clearInterval(monitor);
        autoRunning = false;
        const attempts = failure ? Math.min(10, (prefs.attempts || 0) + 1) : 0;
        const retryAt = failure && !prefs.removalReview ? Date.now() + retryDelay(attempts, failure.retryAfter) : 0;
        const event = { time: started, duration: Date.now()-started, ok: !failure, background: !!background };
        await lib.configure?.({ attempts, retryAt, error: failure?.message || '',
            syncLog: [event,...(prefs.syncLog || [])].slice(0,30) });
        if (retryAt && !jobArgs) scheduleSync(retryAt - Date.now() + 10);
        if (initial) {
            $('#initialSync').hidden = true;
            if (!failure && !locked && !document.hidden && !sheet.open && !current.note)
                toast('Initial download complete · ' + syncLabel());
        }
        syncIndicator();
        refreshSyncPage();
        if (!locked && sheet.open && sheet.querySelector('.syncSummary')) recovery();
        if (!failure && needsSync && !document.hidden) scheduleSync();
    }
    // The user can leave after the active pass took its upload snapshot.
    // A hidden WebView may suspend its debounce timer. Drain new edits once
    // before handing control back to the job, without looping on failures.
    if (allowCatchUp && !failure && needsSync && document.hidden && prefs.backgroundSync && prefs.upload) {
        const { waiting, paused } = lib.syncQueue();
        if (waiting > paused) await automatic(true, false, false);
    }
    if (
        manual &&
        (failure || (!prefs.upload && lib.syncQueue().waiting)) &&
        !locked &&
        !document.hidden &&
        !sheet.open &&
        !current.note &&
        !document.activeElement?.matches('input')
    ) {
        if (failure instanceof UnlockNeeded) encryptionPrompt();
        else recovery();
    }
}
function offlineCoverage(pins) {
    const ids=new Set(pins);
    if(!ids.size)return ids;
    for(const row of lib.all(2)) if(lib.ancestors(row).some(b=>ids.has(b.id)))ids.add(row.id);
    for(const n of lib.all(1)) if(ids.has(n.f.parent_id))ids.add(n.id);
    for(const key of Object.keys(lib.org)){
        if(!key.startsWith('member.'))continue;
        const [,note,book]=key.split('.');
        if(ids.has(book))ids.add(note);
    }
    return ids;
}
function cacheCandidates() {
    if (!+prefs.retention) return [];
    const preserve = offlineCoverage(prefs.offline || []),
        protectedFiles = new Set();
    for (const r of lib.all(1)) {
        for (const old of [...(r.history || []), lib.draft(r), r.ancestor, r.attempted])
            if (old?.body) links(old).forEach(id => protectedFiles.add(id.toLowerCase()));
        if (
            r.dirty ||
            lib.draft(r) ||
            r.conflict ||
            r.id === current.note ||
            lib.protected(r) ||
            preserve.has(r.id)
        )
            links(r).forEach((id) => protectedFiles.add(id.toLowerCase()));
    }
    return lib
        .all(4)
        .filter((r) => r.base && !r.dirty && !r.f.share_id && !+r.f.is_shared && !preserve.has(r.id) && !protectedFiles.has(r.id.toLowerCase()))
        .map((r) => r.id);
}
async function fileSchedule() {
    const stats = await native('cacheStats', { ids: cacheCandidates() });
    const due = stats.files
        .map(([id, modified]) => ({ id, date: modified + 86400000 * +prefs.retention }))
        .sort((a, b) => a.date - b.date);
    return { due, bytes: stats.bytes };
}
async function storagePanel(message = '') {
    const { due, bytes } = await fileSchedule();
    modal(
        'Downloads and storage',
        text((bytes / 1048576).toFixed(1) + ' MB saved locally'),
        message && text(message),
        text(
            'Only verified downloads can be removed. Open notes, local edits and files kept offline are protected.',
        ),
        prefs.lastSweep && text('Last check · ' + new Date(prefs.lastSweep).toLocaleString()),
        el('h3', '', 'Next files due for verification'),
        due.length
            ? card(
                  ...due
                      .slice(0, 5)
                      .map((item) =>
                          text(nameOf(lib.get(item.id)) + ' · ' + new Date(item.date).toLocaleString()),
                      ),
              )
            : text('No eligible downloads'),
        card(
            button('Verify and clean expired files', async () => {
                if (!prefs.connected) throw Error('Connect to your server to verify downloads.');
                if (prefs.encrypted && !keyring) return encryptionPrompt();
                const result = await maintain();
                if (!locked)
                    await storagePanel(
                        result === undefined
                            ? 'Another check is running.'
                            : result + ' verified downloads removed.',
                    );
            }),
        ),
    );
}
let sweeping = false;
async function maintain() {
    if (busy || offlineRecovery || prefs.removalReview || !prefs.connected || sweeping || (prefs.encrypted && !keyring)) return;
    if (!+prefs.retention) return 0;
    sweeping = true;
    try {
        const { due } = await fileSchedule();
        const expired = due.filter((item) => item.date <= Date.now());
        const verified = [];
        if (expired.length) await verifyTarget();
        for (const { id } of expired.slice(0, 25)) {
            const r = lib.get(id);
            if (!r?.base || r.dirty) continue;
            const result = await server('read', { id });
            if (result.status !== 200 || (await hash(result.body)) !== r.base) continue;
            const check = await requestServer('available', { id });
            if (check.status === 200 && lib.get(id) === r) verified.push(r);
        }
        const eligible = new Set(cacheCandidates());
        const ids = verified.filter((r) => lib.get(r.id) === r && eligible.has(r.id)).map((r) => r.id);
        const count = ids.length ? await native('cleanup', { days: +prefs.retention, ids }) : 0;
        await lib.configure({ lastSweep: Date.now() });
        return count;
    } finally {
        sweeping = false;
    }
}
async function runJob(token, tasksOnly) {
    let retry = false;
    try {
        if (busy || autoRunning) {
            retry = true;
            return;
        }
        if (!locked) await applyTasks();
        if (prefs.backgroundSync && checkDue()) await automatic(true);
        if (!tasksOnly) await maintain();
        await snapshots();
        await lib.configure({ lastJob: Date.now() });
    } catch {
        retry = true;
    } finally {
        await native('jobDone', { token, retry });
    }
}

// Keep history content-free. Diagnostics stay in the app's private database.
function healthPanel(message = '') {
    const copies = JSON.parse(lib.db.copies());
    const drafts = lib.all(1).filter(r => lib.visible(r) && r.history?.some(h => h.recovered));
    modal('Library health',
        message && text(message),
        !lib.db.room(0) && text('Low storage · Free space to resume sync and downloads.'),
        prefs.rescan && text('Reconciliation saved · ' + prefs.rescan.remaining.length + ' items left to check'),
        card(
            button('Run database check', () => healthPanel(lib.db.integrity()
                ? 'SQLite consistency check passed.' : 'Database check failed. Keep the app installed for recovery.')),
            !offlineRecovery && prefs.connected && button('Compare library with server', () => auditLibrary(false)),
            !offlineRecovery && prefs.connected && button('Verify and repair downloads', () => auditLibrary(true)),
            button('Create recovery copy', () => { lib.snapshot('manual'); healthPanel('Copy saved.'); }),
        ),
        drafts.length && el('h3', '', 'Recovered edits'),
        drafts.length && card(...drafts.map(r => button(nameOf(r), () => historyMenu(r)))),
        el('h3', '', 'Recovery copies'),
        text('The three latest database copies are kept on this device. Restore individual private notes as copies. Attachment files are not duplicated.'),
        copies?.length ? card(...copies.map(([stamp, reason]) =>
            button(new Date(stamp).toLocaleString() + ' · ' + reason, () => browseCopy(stamp)))) : text('No copies yet'),
        el('h3', '', 'Recent syncs'),
        card(...(prefs.syncLog || []).map(entry => text(new Date(entry.time).toLocaleString() +
            (entry.background ? ' · Background' : ' · In app') + (entry.ok ? ' · Complete' : ' · Paused') +
            ' · ' + Math.round(entry.duration/1000) + 's')),
            button('Clear sync history', async () => { await lib.configure({ syncLog: [] }); healthPanel(); })));
}

function browseCopy(stamp) {
    const archive = new Library();
    let after = '';
    for (;;) {
        const page = JSON.parse(lib.db.archived(after, stamp));
        if (!page) throw Error('The recovery copy could not be read.');
        if (!page.length) break;
        for (const r of page) {
            if (!(r.id > after)) throw Error('Invalid recovery copy.');
            if (r.id === 'settings') archive.prefs = r;
            else archive.rows.set(r.id,r);
            after = r.id;
        }
    }
    archive.index();
    const allowed = row => archive.visible(row) && !archive.protected(row) && !row.conflict &&
        !archive.ancestors(row).some(r => r.f.share_id || +r.f.is_shared || prefs.locked.includes(r.id)) &&
        (!lib.get(row.id) || (lib.visible(lib.get(row.id)) && !lib.protected(lib.get(row.id)) && !shared(lib.get(row.id))));
    const notes = archive.all(1).filter(allowed);
    if (!notes.length) return healthPanel('No eligible private notes in this copy.');
    const pick = document.createElement('select');
    pick.setAttribute('aria-label', 'Saved note');
    for (const row of notes) pick.add(new Option(nameOf(row), row.id));
    modal('Restore a note', text('A new notebook and a private copy will be created. Existing notes stay unchanged.'),
        pick, card(button('Restore as a copy', async () => {
            const row = archive.get(pick.value);
            if (locked || !row || !allowed(row)) throw Error('The note is no longer available.');
            const folder = make(2, 'Recovered notes', { parent_id: '' });
            const note = make(1, row.title, { parent_id: folder.id, markup_language: row.f.markup_language || '1' }, row.body);
            await lib.save(folder,note);
            close();
            await openNote(note);
        })));
}

function reviewRemovals() {
    const review = prefs.removalReview;
    const names = (prefs.held || []).map(id => lib.get(id))
        .filter(r => r && lib.visible(r) && !lib.protected(r)).map(nameOf);
    modal('Review server removals',
        text('Check that this is the expected server and account. ' + review.count +
            ' items would be removed or moved to Trash. A recovery copy is saved before applying.'),
        text('Visible items · ' + names.slice(0,30).join(', ') + (names.length > 30 ? '…' : '')),
        card(button('Keep paused', close), button('Check server again', () => automatic(false,true)),
            button('Allow these removals', () => confirmAction('Apply removals?', 'Only the reviewed changes will be approved.',
                'Apply and sync', async () => {
                    if (prefs.removalReview !== review || autoRunning || busy) throw Error('Review the current changes first.');
                    await lib.configure({ removalApproval: review.digest });
                    await automatic(false,true);
                }), 'danger')));
}

async function auditLibrary(files) {
    if (busy || sweeping || autoRunning || locked || offlineRecovery) return toast('Wait for the current operation to finish.');
    busy = true;
    const label = text('Checking server…');
    modal(files ? 'Download integrity' : 'Library comparison', label, text('Close this panel to stop after the current check.'));
    try {
        if (prefs.identity && prefs.identity !== await server.identity()) throw Error('Reconnect your original account.');
        await verifyTarget();
        const candidates = [...lib.rows.values()].filter(r => r.base && !r.dirty && !r.removed &&
            !r.conflict && !r.f.share_id && !+r.f.is_shared && !lib.protected(r) && (!files || r.type === 4));
        const changed = [];
        let inspected = 0, mismatches = 0, repaired = 0;
        for (const [i,row] of candidates.entries()) {
            if (locked || !label.isConnected) return;
            label.textContent = 'Checking ' + (i+1) + ' of ' + candidates.length;
            const id = row.id;
            if (files && !await native('exists',{ id })) continue;
            if (lib.get(id) !== row) continue;
            inspected++;
            if (files && await native('verified',{ id })) continue;
            const check = await server('read', { id });
            if (check.status === 404) { mismatches++; continue; }
            const change = await prepareChange(id, checked(check).body);
            if (!sameBase(row,change.baseline,change.digest)) { changed.push(id); mismatches++; continue; }
            if (files && !locked && label.isConnected && lib.get(id) === row) {
                checked(await server('binary',{ id, size: +row.f.size, repair: true }));
                repaired++;
            }
        }
        if (changed.length) await lib.configure({ unreadable: [...new Set([...(prefs.unreadable || []), ...changed])] });
        if (!locked && label.isConnected) healthPanel(inspected + ' checked · ' +
            mismatches + ' differ from the server' + (files ? ' · ' + repaired + ' downloads refreshed' : '') +
            (mismatches ? '. Run sync to reconcile changes. No uncertain copies were removed.' : ''));
    } finally { busy = false; }
}
