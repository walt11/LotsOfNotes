'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const crypto=require('node:crypto');
const {startup,space,drill}=require('../scripts/runtime/reliability.js');
const cipher=require('../scripts/runtime/backup-codec.js');
const vector=require('./portable-encryption.json');
async function folder(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lots-recovery-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  return dir;
}
test('portable backup shared vector, authenticated paths, unique nonces',async()=>{
  const bytes=Buffer.from(vector.fileBase64,'base64'),key=await cipher.fromPassword(vector.password,bytes.subarray(8,24));
  assert.equal(key.open(vector.path,bytes).toString(),vector.plaintext);
  assert.throws(()=>key.open('another',bytes));
  assert.notDeepEqual(key.seal('n','text'),key.seal('n','text'));
  key.dispose();
});
test('scheduled backups require the trusted workspace and unlocked secret',async t=>{
  let handler;
  cipher.install({ipcMain:{handle:(_,fn)=>handler=fn},trustedWorkspace:v=>v===1,
    safeStorage:{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()}});
  assert.equal(await handler(0,'wrap',vector.password),undefined);
  const token=await handler(1,'wrap',vector.password);
  assert.equal(await handler(0,'derive',token),undefined);
  const session=await handler(1,'derive',token);
  const codec=cipher.codec(session.key,session.salt);
  const key=await cipher.fromPassword(vector.password,session.salt);
  assert.equal(key.open('n',codec.seal('n','text')).toString(),'text');
  const dir=await folder(t),data=crypto.randomBytes(580019);
  const write=async(name,content)=>fs.writeFile(path.join(dir,name),content);
  const transfer=async(name,to,encrypt)=>{
    const h=await fs.open(path.join(dir,name));
    try{return await codec.transfer(h,(await h.stat()).size,'Assets/123',path.join(dir,to),encrypt);}
    finally{await h.close();}
  };
  await write('src',data);
  assert.equal(await transfer('src','encrypted',true),await transfer('encrypted','out',false));
  assert.deepEqual(await fs.readFile(path.join(dir,'out')),data);
  const broken=await fs.readFile(path.join(dir,'encrypted'));broken[1024]^=2;
  await write('broken',broken);
  await assert.rejects(transfer('broken','partial',false),/damaged/);
  await assert.rejects(fs.stat(path.join(dir,'partial')),{code:'ENOENT'});
  await assert.rejects(space(dir,Number.MAX_SAFE_INTEGER),{code:'ENOSPC'});
});
test('trial restore rejects missing notebook and lost text',()=>{
  const pkg={notes:[{id:'n',books:['b']}],books:[{id:'b'}],files:[]};
  const map={n:'new',b:'book',x:'other'},source=new Map([['n','test']]);
  drill(pkg,map,source);
  assert.throws(()=>drill(pkg,map,new Map()));
  pkg.notes[0].books=['x'];
  assert.throws(()=>drill(pkg,map,source));
});
test('a failed upgrade pauses before Joplin loads and retains last good build',async t=>{
  const root=await folder(t),file=path.join(root,'launch-health.json');
  let buttons,exit=false;
  const host={app:{whenReady:async()=>{},exit:()=>{exit=true;}},dialog:{showMessageBoxSync:opts=>{buttons=opts.buttons;return 0;}}};
  const good={version:'1.1.12',build:63};
  startup(root,good,host).healthy();
  assert.deepEqual(JSON.parse(await fs.readFile(file)).good,good);
  await fs.writeFile(file,JSON.stringify({pid:999999,failures:1,good}));
  assert.equal(startup(root,{version:'1.1.13',build:64},host).stop,true);
  await new Promise(r=>setImmediate(r));
  assert.ok(exit&&buttons.includes('Find previous release'));
});
test('a crash does not block the next launch, and a running app keeps its lock',async t=>{
  const root=await folder(t),file=path.join(root,'launch-health.json'),lock=path.join(root,'profile','lock');
  const version={version:'1.1.13',build:64},host={};
  const exists=()=>fs.stat(lock).then(()=>true,()=>false);
  await fs.mkdir(path.dirname(lock));
  // A profile from an earlier version names no owner. Leave its lock to Joplin.
  await fs.writeFile(lock,'');
  startup(root,version,host).healthy();
  assert.ok(await exists());
  assert.equal(JSON.parse(await fs.readFile(file)).owner,process.pid);
  // Another copy starts while the owner runs, then a third after that copy has quit.
  await fs.writeFile(file,JSON.stringify({owner:process.ppid,good:version}));
  startup(root,version,host);
  assert.ok(await exists());
  assert.equal(JSON.parse(await fs.readFile(file)).owner,process.ppid);
  await fs.writeFile(file,JSON.stringify({owner:999999,good:version}));
  startup(root,version,host);
  assert.ok(!await exists());
});
