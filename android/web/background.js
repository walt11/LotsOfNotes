'use strict';
// No job may run a second writer. A live Activity and a cold JobService
// use the same entry point and origin, with mutually exclusive ownership.
const jobArgs = location.hash.match(/^#job-(\d+)-(5101|5102)$/);
let idleTimer,
    autoRunning = false,
    needsSync = false;
// Avoid a second full pass on rapid app switches or when Android's job
// coincides with the foreground timer. A pending edit always wins.
function checkDue(now = Date.now()) {
    if (!prefs.connected) return false;
    const age = now - prefs.lastDownloadCheck;
    if (!(age >= 0 && age < 60000) || prefs.error || prefs.unreadable?.length) return true;
    if (!prefs.upload) return false;
    const { waiting, paused } = lib.syncQueue();
    return waiting > paused;
}
function scheduleSync(delay = 2200) {
    if (jobArgs || !prefs.connected) return;
    needsSync = true;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => automatic(false), delay);
}
// The same runner owns first sign-in, pull to refresh and automatic sync.
// Reserve the blocking busy flag for exclusive recovery and share transitions.
async function automatic(background, manual = false, allowCatchUp = true) {
    if (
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
            initial ? showSyncPhase : undefined,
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
        await lib.configure({ error: error.message });
    } finally {
        autoRunning = false;
        if (initial) {
            $('#initialSync').hidden = true;
            if (!failure && !locked && !document.hidden && !sheet.open && !current.note)
                toast('Initial download complete · ' + syncLabel());
        }
        syncIndicator();
        refreshSyncPage();
        if (!locked && sheet.open && sheet.querySelector('.syncSummary')) recovery();
        if (needsSync && !document.hidden) scheduleSync();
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
        if (
            r.dirty ||
            lib.draft(r) ||
            r.conflict ||
            r.id === current.note ||
            lib.protected(r) ||
            preserve.has(r.id)
        )
            links(r).forEach((id) => protectedFiles.add(id));
    }
    return lib
        .all(4)
        .filter((r) => r.base && !r.dirty && !r.f.share_id && !protectedFiles.has(r.id))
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
    if (!prefs.connected || sweeping || (prefs.encrypted && !keyring)) return;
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
