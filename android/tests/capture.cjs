const {test} = require('node:test');
const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync(require.resolve('../web/capture'),'utf8');
const harness = new Function(`
    const sheet=new EventTarget(), buttons={}, discarded=[];
    let resolve, locked=false, dialogs=0;const current={note:''};
    const pick=new Promise(done=>resolve=done);
    const native=async (action,data)=>{
        if (action==='pick') return pick;
        if (action==='discardScan') return discarded.push(...data.ids);
        throw Error('unexpected '+action);
    };
    const el=()=>({getContext:()=>({})}),text=()=>{},button=(label,action)=>buttons[label]=action;
    const modal=()=>{sheet.open=true; dialogs++;};
    ${source.slice(source.indexOf('function scanner('),source.indexOf('function drawing('))}
    return {scanner,buttons,resolve,discarded,dialogs:()=>dialogs,
        cancel(){sheet.open=false;sheet.dispatchEvent(new Event('close'));sheet.open=true;}};
`);
test('Late scan images are discarded when the user opens another sheet', async()=>{
    const h=harness();
    await h.scanner();
    const pending=h.buttons['Choose photos']();
    h.cancel();
    h.resolve([{id:'page-one'},{id:'page-two'}]);
    await pending;
    assert.deepEqual(h.discarded,['page-one','page-two']);
    assert.equal(h.dialogs(),1);
});

const mobile = require('node:fs').readFileSync(require.resolve('../web/mobile'),'utf8');
const portable = require('node:fs').readFileSync(require.resolve('../web/portable'),'utf8');
const between = (text,from,to) => { const at=text.indexOf(from); return text.slice(at,text.indexOf(to,at)); };
const insertion = () => new Function(`
    const rows=new Map([['note',{id:'note',f:{}}],['other',{id:'other',f:{}}]]), inserted=[], released=[], stored={};
    const lib={get:id=>rows.get(id),writable:r=>!!r,save:async r=>{rows.set(r.id,r);}};
    const prefs={inboxQueue:[{files:[{id:'queued'}]}]}, current={note:'note'};
    let generation='g1', locked=false, waiting;
    const localStorage={getItem:k=>stored[k]??null,setItem:(k,v)=>stored[k]=v,removeItem:k=>delete stored[k]};
    const make=(type,title,f,body,id)=>({type,title,f,id});
    const create=async()=>{current.note='other';};
    const phoneWriter={insert:x=>inserted.push(x)};
    const native=(action,data)=>action==='release' ? (released.push(...data.ids),Promise.resolve(true))
        : new Promise(done=>waiting=done);
    ${between(mobile,'function release(','function kindOf(')}
    ${between(portable,'function dropPicked(','async function openBackup(')}
    return {pick,release,dropPicked,current,inserted,released,stored,finish:v=>waiting(v),
        redraw(){generation='g2';},lock(){locked=true;}};
`)();
const photo = {id:'photo',title:'Photo.jpg',mime:'image/jpeg',size:3};
test('A sync redraw while picking keeps the picked photo in the same note', async()=>{
    const h=insertion(), pending=h.pick('photo');
    h.redraw(); h.finish([photo]);
    await pending;
    assert.deepEqual(h.inserted.map(x=>[x.id,x.noteID,x.generation]),[['photo','note','g2']]);
    assert.deepEqual(h.released,[]);
});
test('A picked photo never lands in another or locked note, and its copy is removed', async()=>{
    for (const leave of [h=>h.current.note='other', h=>h.lock()]) {
        const h=insertion(), pending=h.pick('photo');
        leave(h); h.finish([photo]);
        await assert.rejects(pending,/note changed/);
        assert.deepEqual([h.inserted,h.released],[[],['photo']]);
    }
});
test('Cancelling a picker does nothing', async()=>{
    const h=insertion(), pending=h.pick('photo');
    h.finish(null);
    await pending;
    assert.deepEqual([h.inserted,h.released],[[],[]]);
});
test('Releasing copies keeps files that a note or waiting capture uses', async()=>{
    const h=insertion();
    h.release([{id:'note'},{id:'queued'},{id:'loose'}]);
    assert.deepEqual(h.released,['loose']);
});
test('A backup copy is removed once, and only the current one', ()=>{
    const h=insertion();
    h.dropPicked();
    h.stored['lots.pickedBackup']='zip';
    h.dropPicked('older');
    assert.deepEqual(h.released,[]);
    h.dropPicked('zip'); h.dropPicked('zip');
    assert.deepEqual([h.released,h.stored],[['zip'],{}]);
});
