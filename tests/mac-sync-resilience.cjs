'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {DatabaseSync} = require('node:sqlite');
const {makeGuard} = require('../scripts/runtime/sync-policy.js');
const {LotsConflict} = require('../app/conflict-compare.js');
const source = name => fs.readFileSync(require.resolve('../app/'+name+'.js'),'utf8');

function fixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'lots-guard-'));
    const sql = new DatabaseSync(':memory:');
    t.after(()=>{ sql.close(); fs.rmSync(dir,{recursive:true}); });
    sql.exec(`CREATE TABLE notes (id TEXT, updated_time INTEGER, deleted_time INTEGER, is_conflict INTEGER DEFAULT 0);
        CREATE TABLE folders (id TEXT, updated_time INTEGER, deleted_time INTEGER);
        CREATE TABLE sync_items (item_id TEXT, sync_target INTEGER, sync_time INTEGER);`);
    const local = Array.from({length:10},(_,index)=>({id:'item'+index,type_:1,updated_time:7}));
    for (const note of local) {
        sql.prepare('INSERT INTO notes(id,updated_time,deleted_time) VALUES (?,7,0)').run(note.id);
        sql.prepare('INSERT INTO sync_items VALUES (?,9,7)').run(note.id);
    }
    const values={'sync.9.path':'https://private.test/server/','sync.9.username':'owner@test','sync.userId':'synthetic-account',profileDir:dir};
    const settings={value:key=>values[key],db:()=>({selectAll:q=>sql.prepare(q).all(),selectOne:q=>sql.prepare(q).get()})};
    const guard=makeGuard();
    return {dir,sql,local,values,guard,settings,begin:()=>guard.begin(settings,true,{cancelling:()=>false})};
}
test('sync identity lives only in the profile and fails closed on reset, account switch or file damage',async t=>{
    const {dir,values,settings,guard,begin}=fixture(t);
    await assert.rejects(guard.begin(settings,false),/reset/);
    await begin();
    const file=path.join(dir,'lots-sync-identity.json');
    assert.doesNotMatch(fs.readFileSync(file,'utf8'),/private|owner|synthetic/);
    assert.equal(fs.statSync(file).mode & 0o077,0);
    values['sync.9.path']='https://private.test/server';
    await begin();
    values['sync.userId']='other';
    await assert.rejects(makeGuard().begin(settings,true),/identity changed/);
    values['sync.userId']='synthetic-account';
    // Joplin clears the user ID after a failed sign-in or an offline start.
    values['sync.userId']='';
    const later=makeGuard();
    later.preflight(settings,{});
    await assert.rejects(later.begin(settings,true),/Could not confirm/);
    values['sync.userId']='synthetic-account';
    later.preflight(settings,{});
    await later.begin(settings,true);
    values['sync.userId']='';
    values['sync.9.path']='https://other.test/server';
    assert.throws(()=>later.preflight(settings,{}),/identity changed/);
    values['sync.userId']='synthetic-account';
    await assert.rejects(begin(),/identity changed/);
    fs.writeFileSync(file,'{');
    await assert.rejects(begin(),/read sync identity/);
});
test('local hard delete approval is single use and only applies to the same records',async t=>{
    const {guard,begin}=fixture(t), run=await begin();
    run.outgoing(['a']);
    assert.throws(()=>run.outgoing(['a','b','c']),{code:'failSafe'});
    const token=guard.pending().token;
    assert.equal(guard.approve('stale'),false);
    assert.equal(guard.approve(token),true);
    assert.throws(()=>run.outgoing(['a','b','d']),/Bulk deletion/);
    guard.approve(guard.pending().token);
    run.outgoing(['d','a','b']);
    assert.throws(()=>run.outgoing(['d','a','b']),/Bulk deletion/);
});
test('locally trashed changes require a review, already synchronized Trash is ignored',async t=>{
    const {sql,begin,guard}=fixture(t);
    sql.exec('UPDATE notes SET deleted_time=100,updated_time=120 WHERE rowid<=3');
    await assert.rejects((await begin()).trash(),/Bulk deletion/);
    assert.equal(guard.pending().count,3);
    guard.approve(guard.pending().token);
    await (await begin()).trash();
    sql.exec('UPDATE sync_items SET sync_time=120');
    await (await begin()).trash();
});
test('remote physical and soft deletions use native queue results and can stop on cancellation',async t=>{
    const {guard,begin,local}=fixture(t),run=await begin();
    const model={pathToId:name=>name.slice(0,-3),unserializeAndValidate:async()=>({deleted_time:20,updated_time:20})};
    const page=local.slice(0,3).map((note,i)=>({path:note.id+'.md',isDeleted:i!==2}));
    const queue={taskExists:()=>true,isDone:()=>true,taskResult:()=>({result:'Title\ndeleted_time: 20'})};
    await assert.rejects(run.page(page,local,model,queue),/Bulk deletion/);
    assert.equal(guard.pending().direction,'incoming');
    guard.approve(guard.pending().token);
    await run.page(page,local,model,queue);
    await run.page(page,local,model,{...queue,isDone:()=>false,isStopping:()=>true});
});
test('independent changes merge, competing edits and structural ambiguity require review',()=>{
    const note=(body,title='title',markupLanguage=1)=>({body,title,markupLanguage});
    const merge=LotsConflict.mergeIndependent;
    assert.deepEqual(merge(note('a\nb'),note('A\nb'),note('a\nB','renamed')), {title:'renamed',body:'A\nB'});
    assert.equal(merge(note('a'),note('B'),note('C')),null);
    assert.equal(merge(note('a'),note('A','one'),note('a','two')),null);
    assert.equal(merge(note('a\nb'),note('b\na'),note('A\nb')),null);
    const rich=(a,b)=>note('<p>'+a+'</p><p>'+b+'</p>','T',2);
    assert.deepEqual(merge(rich('a','b'),rich('A','b'),rich('a','B')), {title:'T',body:'<p>A</p><p>B</p>'});
    assert.equal(merge(null,note('A'),note('B')),null);
});
test('restarting a draft after a same-timestamp remote edit never overwrites the remote copy',async()=>{
    const disk=new Map();
    const window={localStorage:{get length(){return disk.size;},key:i=>[...disk.keys()][i],
        getItem:k=>disk.get(k),setItem:(k,v)=>disk.set(k,v),removeItem:k=>disk.delete(k)}};
    vm.runInNewContext(source('library-state'),{window,setTimeout:()=>0,clearTimeout:()=>{}});
    const api={draftDigest:note=>note.body,saveNote:()=>assert.fail('Unexpected save')};
    const original={id:'one',title:'First',body:'original',updatedAt:40};
    window.LotsDrafts.create(api).edit({...original,body:'local'},40,original);
    const latest=window.LotsDrafts.create(api);
    latest.reconcileOnRefresh([{...original,body:'remote'}]);
    await assert.rejects(latest.flush('one'),{code:'NOTE_CHANGED'});
    assert.equal(latest.all()[0].body,'local');
});
test('stalled sync detection, bounded retry, authentication and private diagnostics',async()=>{
    const window=new EventTarget();
    let observer, watch, retry, delay, now=1000, writes='',runs=0;
    const state={syncStarted:false,syncReport:{}};
    window.localStorage={getItem:()=>null,setItem:(_,v)=>{writes=v;}};
    window.lotsAccountRuntime={store:{getState:()=>state,subscribe:x=>{observer=x;}},health:makeGuard(),
        settings:{value:key=>key==='sync.target'?9:'test'},syncInfo:{getEncryptionEnabled:()=>false},
        reg:{waitForSyncFinishedThenSync:async()=>{runs++;}}};
    vm.runInNewContext(source('account'),{window,Event,Date:{now:()=>now},setTimeout:(fn,ms)=>{delay=ms;retry=fn;},
        setInterval:fn=>{watch=fn;},clearTimeout:()=>{},clearInterval:()=>{}});
    state.syncStarted=true;observer();now+=185000;watch();
    assert.equal(window.LotsHealthSync().stalled,true);
    state.syncStarted=false;
    state.syncReport={completedTime:now,errors:[Error('ECONNRESET https://private.example?token=test')]};observer();
    assert.equal(delay,30000);
    assert.doesNotMatch(writes,/private|token|ECONNRESET/);
    now+=delay;retry();
    assert.equal(runs,1);
    state.syncStarted=true;observer();state.syncStarted=false;
    state.syncReport={completedTime:now,errors:[{status:401}]};observer();
    assert.equal(window.LotsHealthSync().retryAt,0);
});
