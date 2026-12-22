'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const crypto = require('node:crypto');
const fs = require('node:fs');
const {EventEmitter} = require('node:events');
const stable = require('../scripts/runtime/stable-update');
const {privateKey,publicKey} = crypto.generateKeyPairSync('ed25519');
const current = {version:'1.1.1',build:52};
const data = Buffer.from('test archive');
const item = {...stable.artifact('1.1.10',53),size:data.length,
  sha256:crypto.createHash('sha256').update(data).digest('hex')};
const signature = crypto.sign(null,stable.payload(item),privateKey).toString('base64url');
const release = {tag_name:item.tag,draft:false,prerelease:false,
  body:'<!-- lots-stable-v1 '+item.sha256+' '+signature+' -->',
  assets:[{state:'uploaded',browser_download_url:item.url,size:item.size,name:item.name}]};
test('only newer stable Mac versions and build numbers qualify',()=>{
  const pick = (change={},installed=current) => stable.select([{...release,...change}],installed,publicKey);
  assert.deepEqual(pick({}, {version:'1.1.9',build:52}),item);
  for (const skip of [{draft:true},{prerelease:true},{tag_name:'android14'},{tag_name:'mac-v1.1.10-build53-beta'}])
    assert.equal(pick(skip),undefined);
  for (const installed of [item,{version:'1.1.11',build:42},{version:'1.1.0',build:54}])
    assert.equal(pick({},installed),undefined);
  assert.throws(()=>stable.select([release],current),/signature/);
  assert.throws(()=>pick({body:''}));
  assert.throws(()=>pick({assets:[{...release.assets[0],browser_download_url:'https://example.org/evil'}]}));
  assert.throws(()=>pick({assets:[{...release.assets[0],size:1}]}));
  assert.throws(()=>pick({body:release.body.replace(item.sha256,'0'.repeat(64))}));
});
test('download rejects changed, incomplete and oversized data',async t=>{
  const tmp = fs.mkdtempSync(require('node:os').tmpdir()+'/stable-');
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  let bytes = data;
  t.mock.method(global,'fetch',async()=>({ok:true,url:item.url,body:[bytes]}));
  await stable.download(item,tmp+'/valid',()=>{});
  assert.deepEqual(fs.readFileSync(tmp+'/valid'),data);
  for (bytes of [Buffer.alloc(data.length),Buffer.alloc(1),Buffer.alloc(99)])
    await assert.rejects(stable.download(item,tmp+'/'+bytes.length,()=>{}));
});
test('loopback feed serves only the authenticated ZIP and closes after staging',async t=>{
  const tmp = fs.mkdtempSync(require('node:os').tmpdir()+'/stable-');
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  fs.writeFileSync(tmp+'/file',data);
  const updater = new EventEmitter();
  let url;
  updater.setFeedURL = options => { url=options.url; };
  updater.checkForUpdates = async () => {
    try {
      assert.equal((await fetch(new URL('/',url))).status,404);
      const feed = await (await fetch(url)).json();
      assert.deepEqual(Buffer.from(await (await fetch(feed.url)).arrayBuffer()),data);
      updater.emit('update-downloaded');
    } catch (e) { updater.emit('error',e); }
  };
  await stable.stage(updater,item,tmp+'/file');
  await assert.rejects(fetch(url));
  updater.checkForUpdates = () => updater.emit('error',Error('bad code signature'));
  await assert.rejects(stable.stage(updater,item,tmp+'/file'),/bad code signature/);
});
test('daily checks, opt-out, trusted IPC and safe restart',async t=>{
  const root = fs.mkdtempSync(require('node:os').tmpdir()+'/updater-');
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const app = Object.assign(new EventEmitter(),{getPath:()=>root,whenReady:()=>Promise.resolve()});
  const autoUpdater = new EventEmitter();
  let tick, handle, checks=0, installs=0, safe=false, starts=0, stops=0;
  const content = {executeJavaScript:async()=>safe};
  const dialogs=[];
  const electron = {autoUpdater,BrowserWindow:{getAllWindows:()=>[{webContents:content}]},
    dialog:{showMessageBox:async options=>{dialogs.push(options);return {response:1};}}};
  const mock = {...stable,latest:async()=>{checks++;return item;},download:async()=>{},
    verifyBundle:async()=>{},stage:async()=>{}};
  autoUpdater.quitAndInstall = () => installs++;
  const output = {};
  const timer = fn => {tick=fn;return {unref(){}};};
  require('node:vm').runInNewContext(fs.readFileSync(require.resolve('../scripts/runtime/updates-main'),'utf8'),{
    module:output,process:{execPath:'/Applications/fixture',env:{},arch:'arm64'},
    setTimeout:timer,setInterval:timer,require:name=>({
      electron,'./update-progress.js':{start(dir,release){
        assert.equal(dir,root);assert.equal(release,item);starts++;return ()=>stops++;
      }},'./mac-version.json':{...current,distribution:true},'./stable-update.js':mock
    })[name] || require(name)
  });
  const writingPanes = new Map();
  const menuCheck=output.exports.install({app,root,ipcMain:{handle:(_,fn)=>{handle=fn;}},trustedWorkspace:e=>e===content,
    writingPanes,shellWindows:new Set([content])});
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  await settle();
  assert.equal(handle({},'check'),undefined);
  handle(content,'automatic',false);
  tick();
  assert.equal(checks,0);
  handle(content,'automatic',true);
  handle(content,'download',false);
  tick();
  await settle();
  tick();
  assert.equal(checks,1);
  assert.equal(handle(content).ready,false);
  assert.equal(dialogs.pop().buttons[0],'Download Update');
  const availableRelease=mock.latest;
  mock.latest=async()=>null;
  for (let i=0;i<2;i++) {
    handle(content,'check');
    await settle();
    assert.equal(handle(content).message,'You’re up to date.');
    assert.equal(handle(content).busy,false);
    assert.equal(dialogs.length,0);
  }
  await menuCheck();
  assert.equal(dialogs.pop().detail,'You’re up to date.');
  mock.latest=async()=>{throw Error('offline');};
  handle(content,'check');
  await settle();
  assert.match(dialogs.pop().detail,/Could not check GitHub/);
  mock.latest=availableRelease;
  handle(content,'check');
  await settle();
  assert.equal(dialogs.pop().buttons[0],'Download Update');
  // A failed cleanup must neither mask a rejection nor invalidate a staged update.
  const cleanup=mock.removeTemporaryTree;
  let cleanups=0,stages=0;
  mock.removeTemporaryTree=folder=>{cleanups++;cleanup(folder);throw Error('ENOTEMPTY');};
  mock.stage=async()=>{stages++;};
  mock.verifyBundle=async()=>{throw Error('signature');};
  handle(content,'check');
  await settle();
  assert.equal(stages,0);
  assert.equal(handle(content).ready,false);
  assert.match(handle(content).message,/did not pass verification/);
  mock.verifyBundle=async()=>{};
  // Leave a download dialog open while another check stages the update.
  const show = electron.dialog.showMessageBox;
  let answerDownload;
  electron.dialog.showMessageBox = () => new Promise(resolve => { answerDownload=resolve; });
  handle(content,'check');
  await settle();
  electron.dialog.showMessageBox = show;
  handle(content,'download',true);
  handle(content,'check');
  await settle();
  assert.equal(cleanups,2);
  assert.equal(stages,1);
  assert.equal(handle(content).ready,true);
  handle(content,'restart');
  await settle();
  assert.equal(installs,0);
  assert.equal(starts,0);
  assert.equal(output.exports.isRestartPending(),false);
  safe=true;
  answerDownload({response:0});
  await settle();
  assert.equal(installs,0,'A stale Download click triggered a restart');
  const prepare = content.executeJavaScript;
  content.executeJavaScript = async () => { writingPanes.set(content,{}); return true; };
  handle(content,'restart');
  await settle();
  assert.equal(installs,0,'A new detached editor was ignored during restart');
  content.executeJavaScript = prepare;
  writingPanes.clear();
  handle(content,'restart');
  await settle();
  assert.equal(installs,1);
  assert.equal(starts,1);
  assert.equal(output.exports.isRestartPending(),true);
  assert.equal(handle(content,'restart').busy,true);
  await settle();
  assert.equal(installs,1);
  const oldTimeout = tick;
  autoUpdater.emit('error',Error('restart failed'));
  assert.equal(stops,1);
  assert.equal(output.exports.isRestartPending(),false);
  assert.equal(handle(content).busy,false);
  handle(content,'restart');
  await settle();
  oldTimeout();
  assert.equal(handle(content).busy,true);
  tick();
  assert.equal(handle(content).busy,false);
  assert.equal(stops,2);
  assert.equal(output.exports.isRestartPending(),false);
});
