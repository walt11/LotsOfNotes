'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../app/app.js'), 'utf8');
const start = source.indexOf('    let pollTimer;');
const end = source.indexOf("    window.addEventListener('lots-sync-state'", start);
assert.ok(start > 0 && end > start);
const timers = new Set();
let visibility, reads = 0, refreshes = 0;
const state = { sync: { running: false } };
const document = { hidden: false, addEventListener(name, listener) {
    assert.equal(name, 'visibilitychange');
    visibility = listener;
} };
const context = {
    state, document, root: {}, loadingView: null, snapshotToken: 'old',
    api: { changeToken: async () => { reads++; return 'new'; } },
    report: assert.fail, scheduleRefresh() { if (!document.hidden) refreshes++; },
    setTimeout(fn, delay) { assert.equal(delay, 30000); timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); }
};
vm.runInNewContext(source.slice(start, end), context);
async function tick() {
    assert.equal(timers.size, 1);
    await [...timers][0]();
}
(async () => {
    await tick();
    assert.equal(reads, 1);
    assert.equal(refreshes, 1);
    document.hidden = true;
    visibility();
    assert.equal(timers.size, 0);
    document.hidden = false;
    visibility();
    state.sync.running = true;
    await tick();
    assert.equal(reads, 1);
    state.sync.running = false;
    context.api.changeToken = async () => { document.hidden = true; visibility(); return 'old'; };
    await tick();
    assert.equal(timers.size, 0);
    console.log('Mac change polling stops while hidden and coalesces with server activity');
})().catch(error => { console.error(error); process.exitCode = 1; });
