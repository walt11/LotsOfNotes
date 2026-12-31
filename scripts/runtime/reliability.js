'use strict';
const fs=require('node:fs'), path=require('node:path');
const disk=fs.promises, MiB=1024*1024;
async function space(folder,bytes=0){
  const info=await disk.statfs(folder);
  const free=info.bavail*info.bsize;
  if(free<128*MiB+Math.max(0,Number(bytes)||0))
    throw Object.assign(Error('Free space on this disk before continuing. Keep at least 128 MB free after the operation.'),{code:'ENOSPC'});
  return free;
}

// Rebuild a disposable relational index after validating the source and
// attachment hashes. Never call the live Joplin models during verification.
function drill(pkg,map,source){
  const {DatabaseSync}=require('node:sqlite');
  const db=new DatabaseSync(':memory:');
  try{
    db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE book(id TEXT PRIMARY KEY NOT NULL,parent TEXT REFERENCES book DEFERRABLE INITIALLY DEFERRED);
      CREATE TABLE note(id TEXT PRIMARY KEY NOT NULL, body TEXT NOT NULL);
      CREATE TABLE membership(book TEXT REFERENCES book,note TEXT REFERENCES note,PRIMARY KEY(book,note));
      CREATE TABLE asset(id TEXT PRIMARY KEY NOT NULL,hash TEXT NOT NULL);
      BEGIN`);
    const book=db.prepare('INSERT INTO book VALUES(?,?)'), note=db.prepare('INSERT INTO note VALUES(?,?)');
    const membership=db.prepare('INSERT INTO membership VALUES(?,?)'), asset=db.prepare('INSERT INTO asset VALUES(?,?)');
    for(const b of pkg.books)book.run(map[b.id],b.parent?map[b.parent]:null);
    for(const n of pkg.notes){
      note.run(map[n.id],source.get(n.id));
      for(const id of n.books)membership.run(map[id],map[n.id]);
    }
    for(const f of pkg.files)asset.run(map[f.id],f.hash);
    db.exec('COMMIT');
    if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok'||
       db.prepare('SELECT count(DISTINCT note) n FROM membership').get().n!==pkg.notes.length)
      throw Error('The test restore did not reproduce every note.');
  }finally{db.close();}
}

function connect(core,cache,save){
  const profile=()=>core.Setting.value('profileDir');
  async function directory(){
    const dir=path.join(profile(),'Recovery');
    await disk.mkdir(dir,{recursive:true,mode:0o700});
    if(await disk.realpath(dir)!==path.join(await disk.realpath(profile()),'Recovery'))throw Error('Recovery folder must not be a link.');
    return disk.realpath(dir);
  }
  let pending=false;
  async function checkpoint(reason,bytes){
    if(pending)throw Error('Wait for the current recovery point to finish.');
    pending=true;
    try{
      const folder=await directory();
      await space(folder,bytes);
      const {dev,ino}=await disk.stat(folder);
      try{
        await save({folder,device:dev,inode:ino,attachments:false,reason});
      }catch(e){
        if(e.message!=='No eligible notes were found in this selection.')throw e;
      }
      await space(folder,bytes);
    }finally{pending=false;}
  }
  async function health(){
    const dir=await directory(),db=core.Setting.db();
    const {bavail,bsize}=await disk.statfs(dir);
    const integrity=await db.selectOne('PRAGMA quick_check(1)');
    const orphan=await db.selectOne('SELECT count(*) n FROM notes n LEFT JOIN folders f ON f.id=n.parent_id WHERE f.id IS NULL AND n.deleted_time=0 AND n.is_conflict=0 AND n.encryption_applied=0');
    const points=(await disk.readdir(dir)).filter(n=>n.startsWith('Snapshot ')).length;
    const audit=await cache.audit();
    return {healthy:Object.values(integrity)[0]==='ok',orphan:orphan.n,available:Math.floor(bavail*bsize/MiB),points,...audit};
  }
  return {checkpoint,health,clean:()=>cache.sweep(),directory};
}

function startup(root,version,{app,dialog,shell}){
  const file=path.join(root,'launch-health.json'),temp=file+'.'+process.pid;
  let state={};
  try{state=JSON.parse(fs.readFileSync(file,'utf8'))||{};}catch{}
  const alive=pid=>{
    if(!Number.isSafeInteger(pid)||pid<=0)return false;
    try{process.kill(pid,0);return true;}catch(e){return e.code==='EPERM';}
  };
  if(alive(state.pid))return;
  // Joplin trusts its lock file for ten seconds after a crash and quits without a
  // word. Remove the file when the process that made it is gone. A second copy keeps
  // the first one's record, so it can never clear the lock of a running app.
  const running=alive(state.owner),owner=running?state.owner:process.pid;
  if(!running&&Number.isSafeInteger(state.owner))try{fs.rmSync(path.join(root,'profile','lock'),{force:true});}catch{}
  const failures=state.pid?1+(Number(state.failures)||0):0;
  const prior=state.good;
  let corrupt=false;
  const dbFile=path.join(root,'profile','database.sqlite');
  if(failures&&fs.existsSync(dbFile)){
    let db;
    try{
      db=new (require('node:sqlite').DatabaseSync)(dbFile,{readOnly:true});
      corrupt=db.prepare('PRAGMA quick_check(1)').get().quick_check!=='ok';
    }catch(e){corrupt=[11,26].includes(e.errcode);}
    finally{db?.close();}
  }
  if(failures>=2||corrupt){
    const older=prior&&Number.isSafeInteger(prior.build)&&prior.build>0&&prior.build<version.build&&/^\d+\.\d+\.\d+$/.test(prior.version);
    const buttons=['Quit','Show local backups','Try normal launch'];
    if(older)buttons.push('Find previous release');
    const answer=dialog.showMessageBoxSync({type:'warning',buttons,defaultId:0,cancelId:0,
      message:corrupt?'The library failed its integrity check.':'LotsOfNotes did not finish starting.',
      detail:'Recovery mode paused startup and sync. Preserve the profile before restoring or changing versions. No data has been replaced.'});
    if(answer!==2){
      app.whenReady().then(async()=>{
        if(answer===1)await shell.openPath(root);
        if(answer===3&&older)await shell.openExternal('https://github.com/walt11/LotsOfNotes/releases/tag/mac-v'+prior.version+'-build'+prior.build);
      }).finally(()=>app.exit(0));
      return {stop:true};
    }
  }
  function write(data){
    try{fs.writeFileSync(temp,JSON.stringify(data),{mode:0o600,flag:'wx'});fs.renameSync(temp,file);}catch{}
  }
  write({pid:process.pid,owner,failures,good:prior});
  let complete=false;
  return {healthy(){
    if(complete)return;
    complete=true;
    write({owner,good:{version:version.version,build:version.build}});
  }};
}
module.exports={space,connect,drill,startup};
