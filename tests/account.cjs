// Exercise the account sheets with a synthetic server and in-memory settings.
// Opening this test cannot open a network connection or read a user profile.
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname,'../app/account.js'),'utf8');
const tick = () => new Promise(resolve=>setImmediate(resolve));
class Element extends EventTarget {
    constructor(tag){super();this.tagName=tag;this.children=[];this.attributes={};this.textContent='';this.classList={toggle(){}};}
    append(...children){for(const child of children)child.parent=this;this.children.push(...children);}
    replaceChildren(...children){this.children=[];this.append(...children);}
    setAttribute(key,val){this.attributes[key]=val;}
    removeAttribute(key){delete this.attributes[key];}
    remove(){this.parent.children=this.parent.children.filter(c=>c!==this);}
    focus(){}
    *descendants(){for(const child of this.children){yield child;yield*child.descendants();}}
    querySelectorAll(s){return [...this.descendants()].filter(e=>s==='input[type=password]' && e.type==='password');}
}
async function client(initial={},storage=new Map(),profile='first'){
    const root=new Element('main');
    const values={'sync.target':0,'sync.interval':300,...initial}, checks=[],calls=[],schedules=[];
    const service={
        enabled:true, state:{shareUsers:{}}, shareInvitations:[],
        initialize(){}, async refreshShares(){}, folderShare(){return null;},
        async userPublicKey(){return {publicKey:'current'};},async publicKeyStatus(){return 3;},
        async markPublicKeyAsConfirmed(){calls.push('confirmed');},
        async shareFolder(){calls.push('shared');return {id:'share',master_key_id:'key'};},
        async addShareRecipient(r){calls.push([r.recipientEmail,r.publicKey?.publicKey,r.permissions.can_write]);},
        async refreshShareInvitations(){}, setProcessingShareInvitationResponse(x){calls.push(x);},
        async respondInvitation(id,share,key,yes){calls.push([id,share.id,key,yes]);this.shareInvitations=[];},
    };
    const syncReport={completedTime:0};
    const engine={settings:{value:key=>values[key],setValue:(k,v)=>values[k]=v,saveAll:async()=>{}},
        targets:{classById:()=>({checkConfig:async fields=>{
            checks.push([fields.path(),fields.username(),fields.password()]);return {ok:fields.password()==='test-pass'};
        }})},
        syncInfo:{getEncryptionEnabled:()=>!!values.encrypted},keys:{},store:{getState:()=>({syncReport})},
        share:service,shareModule:{PublicKeyStatus:{Changed:3}},fingerprint:async()=>'ABCD',
        folder:{load:async id=>({id,title:'Synthetic notebook'})},
        reg:{resetSyncTarget(){},waitForSyncFinishedThenSync:async()=>{syncReport.completedTime++;},
            setupRecurrentSync(){schedules.push('recurring');},async scheduleSync(delay){schedules.push(delay);}},
    };
    const window=new EventTarget();
    window.lotsDraftNamespace=profile;
    window.localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)};
    window.lotsAccountRuntime=engine;window.notesAPI={ready:Promise.resolve(),shareReview:async()=>({folders:1,notes:2,digest:'original'})};
    vm.runInNewContext(code,{window,document:{getElementById:()=>root,createElement:t=>new Element(t)}, HTMLElement:Element,URL,Event});
    const find=p=>[...root.descendants()].find(p);
    const action=text=>find(e=>e.tagName==='button'&&e.textContent===text);
    const field=label=>find(e=>e.attributes['aria-label']===label);
    const submit=async()=>{find(e=>e.tagName==='form').dispatchEvent(new Event('submit',{cancelable:true}));await tick();};
    return {engine,window,root,values,calls,checks,schedules,action,field,submit,open:window.LotsAccount};
}

test('failed server check leaves current settings intact and never caches an unverified password',async()=>{
    const c=await client();const done=c.open.openSettings();await tick();
    c.field('Server address').value='https://sync.example.test/sub/';
    c.field('Email').value='person@example.test';c.field('Password').value='wrong';await c.submit();
    assert.equal(c.values['sync.target'],0);assert.equal(c.values['sync.9.password'],undefined);
    assert.deepEqual(c.schedules,[]);
    c.field('Password').value='test-pass';await c.submit();
    assert.equal(c.values['sync.target'],9);assert.equal(c.values['sync.9.path'],'https://sync.example.test/sub');
    assert.deepEqual(c.schedules,['recurring',0], 'Connecting should start automatic note sync');
    assert.equal(c.field('Password').value,'');
    c.field('Server address').value='https://different.example.test';await c.submit();
    assert.equal(c.checks.length,2);assert.equal(c.values['sync.9.path'],'https://sync.example.test/sub');
    c.action('×').dispatchEvent(new Event('click'));await done;
});
test('sync policy migrates incoming requests, preserves cached and outbound items, and keeps explicit requests on relaunch',async()=>{
    const configureSync=require('../scripts/runtime/sync-policy.js');
    const {DatabaseSync}=require('node:sqlite');
    const db=new DatabaseSync(':memory:');
    try {
        db.exec(`CREATE TABLE resources_to_download(resource_id TEXT PRIMARY KEY);
            CREATE TABLE resource_local_states(resource_id TEXT PRIMARY KEY, fetch_status INTEGER);
            CREATE TABLE sync_items(item_id TEXT PRIMARY KEY);
            INSERT INTO resources_to_download VALUES ('remote'),('partial'),('failed'),('cached');
            INSERT INTO resource_local_states VALUES ('remote',0),('partial',1),('failed',3),('cached',2);
            INSERT INTO sync_items VALUES ('outgoing');`);
        const values={'sync.interval':0,'sync.resourceDownloadMode':'auto'};
        let saves=0;
        const settings={value:k=>values[k],setValue:(k,v)=>{values[k]=v;},db:()=>db,saveAll:async()=>{saves++;}};
        const pending=()=>db.prepare('SELECT resource_id AS id FROM resources_to_download ORDER BY resource_id').all().map(r=>r.id);
        await configureSync(settings);
        assert.deepEqual(values,{'sync.interval':300,'sync.resourceDownloadMode':'manual'});
        assert.deepEqual(pending(),['cached']);
        assert.equal(db.prepare('SELECT count(*) AS n FROM resource_local_states').get().n,4);
        assert.equal(db.prepare('SELECT item_id FROM sync_items').get().item_id,'outgoing');
        db.exec("INSERT INTO resources_to_download VALUES ('remote')");
        await configureSync(settings);
        assert.deepEqual(pending(),['cached','remote']);assert.equal(saves,1);
        values['sync.interval']=600;values['sync.resourceDownloadMode']='always';
        await configureSync(settings);
        assert.equal(values['sync.interval'],600);assert.equal(saves,2);
    } finally {db.close();}
});
test('note opening downloads by default and each profile remembers its selected attachment mode',async()=>{
    const storage=new Map();
    const c=await client({},storage);
    let notifications=0;
    c.window.addEventListener('lots-download-preference',()=>notifications++);
    assert.equal(c.open.attachmentDownloadMode(),'note');
    const done=c.open.openSettings();await tick();
    const select=c.field('Download attachments');
    assert.equal(select.value,'note');
    assert.deepEqual(select.children.map(o=>o.textContent),['When I open a note','When a preview is visible','When I click a file']);
    select.value='visible';select.dispatchEvent(new Event('change'));
    assert.equal(notifications,1);assert.equal(c.open.attachmentDownloadMode(),'visible');
    c.action('×').dispatchEvent(new Event('click'));await done;
    const again=await client({},storage);
    const reopened=again.open.openSettings();await tick();
    assert.equal(again.field('Download attachments').value,'visible');
    assert.equal((await client({},storage,'second')).open.attachmentDownloadMode(),'note');
    again.field('Download attachments').value='click';again.field('Download attachments').dispatchEvent(new Event('change'));
    assert.equal(again.open.attachmentDownloadMode(),'click');
    again.action('×').dispatchEvent(new Event('click'));await reopened;
});
test('changing the recipient encryption key requires explicit fingerprint verification',async()=>{
    const c=await client({'sync.target':9,encrypted:true});const done=c.open.openShare('folder');await tick();
    c.field('Invite someone').value='recipient@example.test';await c.submit();
    assert.deepEqual(c.calls,[]);
    c.action('Fingerprints match · Invite').dispatchEvent(new Event('click'));await tick();
    assert.deepEqual(c.calls,['confirmed','shared',['recipient@example.test','current',1]]);
    c.action('×').dispatchEvent(new Event('click'));await done;
});
test('accepting an invitation forwards the existing encrypted key to the share service',async()=>{
    const c=await client({'sync.target':9});
    c.engine.share.shareInvitations=[{id:'invite',status:0,share:{id:'shared',user:{email:'owner@example.test'}},master_key:'encrypted'}];
    const done=c.open.openInvitations();await tick();
    c.action('Accept').dispatchEvent(new Event('click'));await tick();
    assert.deepEqual(c.calls,[true,['invite','shared','encrypted',true],false]);
    c.action('×').dispatchEvent(new Event('click'));await done;
});

test('an encryption settings change during key review cannot downgrade an invitation',async()=>{
    const c=await client({'sync.target':9,encrypted:true});const done=c.open.openShare('folder');await tick();
    c.field('Invite someone').value='recipient@example.test';await c.submit();
    c.values.encrypted=false;
    c.action('Fingerprints match · Invite').dispatchEvent(new Event('click'));await tick();
    assert.deepEqual(c.calls,[]);
    c.action('×').dispatchEvent(new Event('click'));await done;
});

test('a recipient cannot be added after the reviewed tree changes',async()=>{
    const c=await client({'sync.target':9});
    const done=c.open.openShare('folder');await tick();
    c.field('Invite someone').value='recipient@example.test';
    c.window.notesAPI.shareReview=async()=>({folders:1,notes:3,digest:'changed'});
    await c.submit();
    assert.deepEqual(c.calls,[]);
    c.action('×').dispatchEvent(new Event('click'));await done;
});

test('manual sync in settings saves drafts before requesting the next pass',async()=>{
    const c=await client({'sync.target':9});
    const order=[];
    c.window.lotsFlushDrafts=async()=>{await tick();order.push('save');};
    c.engine.reg.waitForSyncFinishedThenSync=async()=>{order.push('sync'); c.engine.store.getState().syncReport.completedTime++;};
    const done=c.open.openSettings();
    await tick();
    c.action('Sync now').dispatchEvent(new Event('click'));
    await tick();await tick();
    assert.deepEqual(order,['save','sync']);
    c.action('×').dispatchEvent(new Event('click'));
    await done;
});

test('invitation review explains known and unknown access, with notebook and recipient',async()=>{
    const c=await client({'sync.target':9,'sync.9.username':'me@example.test'});
    c.engine.share.shareInvitations=[
        {id:'invite1',status:0,share:{id:'shared',folder:{title:'Recipes'},user:{email:'owner@example.test'}}},
        {id:'invite2',status:0,can_write:"0",share:{id:'other',folder_title:'Read this',user:{email:'owner@example.test'}}}
    ];
    const done=c.open.openInvitations();await tick();
    const text=[...c.root.descendants()].map(n=>n.textContent).join('\n');
    assert.match(text,/Recipes/);
    assert.match(text,/To me@example\.test · Access not reported/);
    assert.match(text,/Read this/);
    assert.equal(text.match(/Can view/g)?.length,1);
    c.engine.share.shareInvitations[0].can_write=1;
    c.action('Accept').dispatchEvent(new Event('click'));await tick();
    assert.deepEqual(c.calls,[]);
    c.action('×').dispatchEvent(new Event('click'));await done;
});
test('a fixed invitation displays editing access and a changing grant cannot be sent',async()=>{
    const c=await client({'sync.target':9,'sync.10.canUseSharePermissions':false});
    const done=c.open.openShare('folder');await tick();
    const input=c.field('Invite someone');
    input.value='recipient@example.test';
    input.dispatchEvent(new Event('input'));
    const content=[...c.root.descendants()].map(el=>el.textContent).join('\n');
    assert.match(content,/Synthetic notebook.*recipient@example\.test.*Can edit · set by server/);
    c.values['sync.10.canUseSharePermissions']=true;
    await c.submit();
    assert.deepEqual(c.calls,[]);
    c.action('×').dispatchEvent(new Event('click'));await done;
});
test('sync details report actionable errors without URLs, server responses or credentials',async()=>{
    const c=await client();
    assert.equal(c.open.syncFailure({syncReport:{errors:[]}}),'');
    const message=c.open.syncFailure({syncReport:{errors:[{code:'ECONNREFUSED',message:'https://private.example/?auth=secret'}]}});
    assert.match(message,/connection/i);
    assert.doesNotMatch(message,/secret|private/);
    assert.match(c.open.syncFailure({syncReport:{errors:[{status:413}]}}),/upload limit/);
});

test('rejected sync requests hide server output and keep their actionable description when reported again',async()=>{
    const c=await client({'sync.target':9});
    for (const [code,phrase] of [[429,/limiting requests/],[507,/server is out/],['ENOSPC',/Mac is out/]]) {
        c.engine.reg.waitForSyncFinishedThenSync=async()=>{
            throw Object.assign(Error('https://private.example/?auth=secret'),{code});
        };
        await assert.rejects(c.open.synchronize(),error=>{
            assert.match(error.message,phrase);
            assert.doesNotMatch(error.message,/secret|private/);
            assert.equal(c.open.syncFailure({syncReport:{errors:[error]}}),error.message);
            return true;
        });
    }
});
test('pending connection checks cannot change a new account or outlive a privacy transition',async()=>{
    for(const change of ['account','lock']){
        const c=await client();const done=c.open.openSettings();await tick();
        c.field('Server address').value='https://sync.example.test';
        c.field('Email').value='person@example.test';c.field('Password').value='test-pass';
        c.engine.targets.classById=()=>({checkConfig:async()=>{
            if(change==='account') c.values['sync.target']=10;
            else c.window.dispatchEvent(new Event('lots-privacy-change'));
            return {ok:true};
        }});
        await c.submit();
        assert.equal(c.values['sync.target'],change==='account'?10:0);
        assert.equal(c.values['sync.9.password'],undefined);
        assert.deepEqual(c.schedules,[]);
        c.action('×')?.dispatchEvent(new Event('click'));await done;
    }
});
test('an in-place replacement of a reviewed share or its key requires a fresh invitation review',async()=>{
    for(const change of ['share','key','account']){
        const c=await client({'sync.target':9});
        const invitation={id:'invite',status:0,share:{id:'shared',user:{email:'owner@example.test'}},master_key:'encrypted'};
        c.engine.share.shareInvitations=[invitation];
        const done=c.open.openInvitations();await tick();
        if(change==='share') invitation.share.id='different';
        if(change==='key') invitation.master_key='changed';
        if(change==='account') c.values['sync.9.username']='new@example.test';
        c.action('Accept').dispatchEvent(new Event('click'));await tick();
        assert.deepEqual(c.calls,[]);
        c.action('×').dispatchEvent(new Event('click'));await done;
    }
});


test('manual sync rejects an old receipt, an interrupted pass or a changed account',async()=>{
    const c=await client({'sync.target':9});
    const report=c.engine.store.getState().syncReport;
    report.completedTime=111;
    c.engine.reg.waitForSyncFinishedThenSync=async()=>{};
    await assert.rejects(c.open.synchronize(),/did not confirm/);
    c.engine.reg.waitForSyncFinishedThenSync=async()=>{report.completedTime++;report.cancelling=true;};
    await assert.rejects(c.open.synchronize(),/interrupted/);
    report.cancelling=false;
    c.engine.reg.waitForSyncFinishedThenSync=async()=>{report.completedTime++;c.values['sync.target']=0;};
    await assert.rejects(c.open.synchronize(),/access changed/);
});

test('a scheduled pass that starts first delays a requested sync instead of failing it',async()=>{
    const c=await client({'sync.target':9});
    const state=c.engine.store.getState();
    c.engine.store.getState=()=>state;
    let calls=0;
    c.engine.reg.waitForSyncFinishedThenSync=async()=>{
        // The first request meets a pass that is already running.
        if (++calls===1) { state.syncStarted=true; return; }
        state.syncStarted=false; state.syncReport.completedTime++;
    };
    await c.open.synchronize();
    assert.equal(calls,2);
    c.engine.reg.waitForSyncFinishedThenSync=async()=>{calls++;state.syncStarted=true;};
    await assert.rejects(c.open.synchronize(),/did not confirm/);
    assert.equal(calls,7);
});

test('competing Mac sync actions share one follow-up and recover from rejection',async()=>{
    const c=await client({'sync.target':9});
    let calls=0, release;
    c.engine.reg.waitForSyncFinishedThenSync=async()=>{
        calls++;
        if(calls===1)await new Promise(resolve=>{release=resolve;});
        c.engine.store.getState().syncReport.completedTime++;
    };
    const work=[c.open.synchronize(),c.open.synchronize(),c.open.synchronize()];
    assert.equal(calls,1);
    release();
    await Promise.all(work);
    assert.equal(calls,2);
    c.engine.reg.waitForSyncFinishedThenSync=async()=>{throw Error('offline');};
    const failures=await Promise.allSettled([c.open.synchronize(),c.open.synchronize()]);
    assert.ok(failures.every(f=>f.status==='rejected'));
    c.engine.reg.waitForSyncFinishedThenSync=async()=>{c.engine.store.getState().syncReport.completedTime++;};
    await c.open.synchronize();
});

test('Mac catches up once after in-flight saves and rechecks the account after waiting',async()=>{
    const c=await client({'sync.target':9});
    let calls=0, saved=false;
    c.engine.reg.waitForSyncFinishedThenSync=async()=>{
        if (++calls===2) assert.ok(saved);
        c.engine.store.getState().syncReport.completedTime++;
    };
    await c.open.synchronize(()=>Promise.resolve().then(()=>{saved=true;}));
    assert.equal(calls,2);
    await c.open.synchronize(()=>null);
    assert.equal(calls,3);
    await assert.rejects(c.open.synchronize(()=>Promise.resolve().then(()=>{
        c.values['sync.target']=0;
    })),/access changed/);
    assert.equal(calls,4);
});

test('moving between shares requires current ownership or an accepted writable invitation on each side', async()=>{
    const c=await client({'sync.target':9,'sync.userId':'user'});
    const share=c.engine.share;
    share.shares=[{id:'owned',user:{id:'user'}}];
    share.shareInvitations=[{status:1,share:{id:'team'},can_read:1,can_write:1}];
    const guard=await c.open.checkMoveAccess('owned','team');
    guard();
    share.refreshShareInvitations=async()=>{share.shareInvitations[0].can_write=0;};
    await assert.rejects(c.open.checkMoveAccess('team','owned'),/edit access/);
    await assert.rejects(c.open.checkMoveAccess('','team'),/edit access/);
    await assert.rejects(c.open.checkMoveAccess('owned','missing'),/edit access/);
    c.values['sync.userId']='different';
    assert.throws(guard,/Access changed/);
});
