const { test } = require('node:test');
const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync(require.resolve('../web/mobile'),'utf8');
const harness = new Function(`
    let stack=[{scope:'all'}], current={scope:'all',note:'A'}, locked=false;
    let resolve;
    const saved = new Promise(done=>resolve=done);
    const phoneWriter={flush:()=>saved};
    const nav={},library={},sheet={},prefs={},busy=false,endFind=null,needsSync=false;
    const $=()=>null,render=()=>{},lib={visible:()=>true};
    ${source.slice(source.indexOf('async function go('),source.indexOf('const wide = matchMedia'))}
    ${source.slice(source.indexOf('async function openNote('),source.indexOf('// Keep find confined'))}
    return {back,go,openNote,resolve,position:()=>current,depth:()=>stack.length,
        lock(){locked=true;stack=[];current={scope:'home'}}};
`);
test('Two Back events during a pending save cannot pop past the library', async ()=>{
    const h=harness(), first=h.back(), second=h.back();
    h.resolve(); await Promise.all([first,second]);
    assert.deepEqual(h.position(),{scope:'all'});
});
test('A lock during a navigation flush keeps the previous library off the back stack', async ()=>{
    for (const move of [h=>h.go('tasks'),h=>h.openNote({id:'B'}),h=>h.back()]) {
        const h=harness(), p=move(h);
        h.lock(); h.resolve(); await p;
        assert.deepEqual(h.position(),{scope:'home'});
        assert.equal(h.depth(),0);
    }
});
function creation() {
    return new Function(`
        let locked=false,busy=false,current={scope:'home'},resolve;
        const prefs={space:'personal'}, ready=new Promise(done=>resolve=done);
        let writes=0;
        const lib={get:()=>null,note:async()=>({id:String(++writes)})};
        const destination=()=>ready, openNote=async row=>{current={note:row.id}};
        ${source.slice(source.indexOf('let creating = false;'),source.indexOf('async function openNote('))}
        return {create,resolve,writes:()=>writes,lock:()=>{locked=true},move:()=>{current={scope:'other'}}};
    `)();
}
test('A changed destination or lock while opening Inbox prevents creating a note', async()=>{
    for (const change of ['lock','move']) {
        const h=creation(), p=h.create('check');
        h[change](); h.resolve('inbox');
        await assert.rejects(p);
        assert.equal(h.writes(),0);
    }
});
test('Two rapid compose taps cannot save two notes',async()=>{
    const h=creation(),first=h.create('check'),second=h.create('check');
    h.resolve('inbox');
    const values=await Promise.allSettled([first,second]);
    assert.equal(h.writes(),1);
    assert.equal(values[0].status,'fulfilled');
});
