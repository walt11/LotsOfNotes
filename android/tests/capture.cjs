const {test} = require('node:test');
const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync(require.resolve('../web/capture'),'utf8');
const harness = new Function(`
    const sheet=new EventTarget(), buttons={}, discarded=[];
    let resolve, generation=0,locked=false, dialogs=0;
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
