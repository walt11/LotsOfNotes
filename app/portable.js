// Publish a folder only after every included note and attachment has been verified.
// The manifest carries no credentials, catalog rows or historical revisions.
(() => {
  'use strict';
  const fmt=globalThis.LotsPortableFormat;
  const fail=msg=>{throw Error(msg)};
  const ask=message=>window.confirm(message);
  const lookupID=()=>globalThis.crypto.randomUUID().replaceAll('-','');
  function unlocked() {
    if(!window.LotsPrivacy || window.LotsPrivacy.status().appLocked)fail('Unlock Lots of Notes to continue.');
  }
  const byteLength=text=>new TextEncoder().encode(text).length;
  function digest(core,str){return core.crypto.createHash('sha256').update(str).digest('hex')}
  async function readFile(core,dir,relative,limit,output) {
    const {fs,path}=core;
    const absolute=path.join(dir,relative);
    if(!absolute.startsWith(dir+path.sep)||await fs.realpath(absolute)!==absolute)fail('A file is outside the selected folder or is a link.');
    const h=await fs.open(absolute,fs.constants.O_RDONLY|fs.constants.O_NONBLOCK|fs.constants.O_NOFOLLOW);
    try{
      const st=await h.stat();
      if(!st.isFile()||st.nlink!==1||st.size>limit)fail('Unexpected file type or size in portable export.');
      if(!output)return await h.readFile();
      const hash=core.crypto.createHash('sha256'),dest=await fs.open(output,'wx',0o600);
      try{
        let size=0;
        for await(const part of h.createReadStream({autoClose:false})){
          size+=part.length;if(size>limit)fail('Attachment exceeds the transfer limit.');
          hash.update(part);await dest.writeFile(part);
        }
        return hash.digest('hex');
      }finally{await dest.close()}
    }finally{await h.close()}
  }
  async function planFor({notebookId,noteId,library=false},backup){
    unlocked();
    const privacy=window.LotsPrivacy, snapshot=await window.notesAPI.snapshot(), org=window.LotsOrganization.index(snapshot);
    const books=new Map(org.notebooks.map(b=>[b.id,b])), tree=new Set(), added=new Set();
    const pkg={format:'LotsOfNotes/1',books:[],notes:[],files:[],external:[]};
    // A library schedule must never inherit a temporary privacy unlock.
    // Check the complete parent chain, including secondary memberships.
    const permitted=new Map();
    function eligibleTree(id,depth=0){
      if(permitted.has(id))return permitted.get(id);
      const b=books.get(id);
      if(!b||depth>64||b.trashed||org.scope(id)===null||b.privacyLocked||privacy.isProtected(id))return false;
      const ok=(!b.parentId||eligibleTree(b.parentId,depth+1))&&privacy.canAccessFolder(id,snapshot.notebooks);
      permitted.set(id,ok);
      return ok;
    }
    if(library){
      for(const id of books.keys())if(eligibleTree(id))tree.add(id);
    }else if(notebookId){
      if(!books.has(notebookId))fail('The notebook has moved. Choose it again.');
      tree.add(notebookId);
      for(const id of tree)for(const b of books.values())if(b.parentId===id)tree.add(b.id);
    }
    function include(id,depth=0){
      if(added.has(id))return;
      const b=books.get(id);
      if(!eligibleTree(id)||depth>64)fail('A notebook is protected or its sharing status is unavailable.');
      if(!backup && org.scope(id)!=='')
        fail('Portable export requires an unprotected private selection. Resolve protected or shared notebooks first.');
      if(b.parentId)include(b.parentId,depth+1);
      added.add(id);pkg.books.push({id,title:b.title,parent:b.parentId||''});
    }
    for(const id of tree)include(id);
    const rows=[];
    let skipped=0;
    // Only aggregate counts leave the planner. Never persist excluded identities.
    const exclusions={conflict:0,protected:0,membership:0};
    for(const n of snapshot.notes){
      const memberships=org.notebookIds(n);
      if(n.trashed)continue;
      if(!library && (noteId ? n.id!==noteId : !memberships.some(id=>tree.has(id))))continue;
      // Require the note and its complete notebook path to agree on the share.
      if(org.noteScope(n)===null||(!backup&&n.shareId)||n.conflict||n.protected||n.privacyLocked||privacy.isNoteProtected(n.id)||
         !privacy.canAccessNote(n.id,n.notebookId,snapshot.notebooks)||
         (library && (!memberships.length||!memberships.every(id=>tree.has(id))))) {
        if(library){
          skipped++;
          if(n.conflict) exclusions.conflict++;
          else if(n.protected||n.privacyLocked||privacy.isNoteProtected(n.id)||
                  !privacy.canAccessNote(n.id,n.notebookId,snapshot.notebooks)) exclusions.protected++;
          else exclusions.membership++;
          continue;
        }
        fail('Resolve locked, shared or conflicting notes before exporting this selection.');
      }
      for(const id of memberships)include(id);
      rows.push(n);
      pkg.notes.push({id:n.id,title:n.title||'',books:memberships,tags:n.tags||[],language:n.markupLanguage});
    }
    if(!rows.length)fail('No eligible notes were found in this selection.');
    // Recheck sharing before publication without storing share IDs in the package.
    const scopes=pkg.books.map(b=>org.scope(b.id));
    return {pkg,rows,skipped,exclusions,sharedBooks:scopes.filter(Boolean).length,
      stamp:JSON.stringify([pkg,scopes,rows.map(n=>[n.id,n.shareId,n.updatedAt,n.body])])};
  }
  async function portable(core,scope,markdown,backup){
    const {path,fs}=core,{pkg,rows,skipped,exclusions,sharedBooks,stamp}=await planFor(scope,backup);
    if(!backup&&!ask('Export '+rows.length+' notes, their notebook paths and original files? Missing attachments will be downloaded. The new folder contains readable, unencrypted copies.'))return false;
    const chosen=backup?[backup.folder]:await core.bridge.showOpenDialog({properties:['openDirectory','createDirectory'],title:'Save Markdown with files and folders'});
    if(!chosen?.length)return false;
    const root=backup ? backup.folder : await fs.realpath(chosen[0]);
    async function checkDestination(){
      if(!backup)return;
      try {
        const stat=await fs.stat(root);
        if(!stat.isDirectory() || await fs.realpath(root)!==root || stat.ino!==backup.inode ||
           (backup.device!==undefined && stat.dev!==backup.device))
          fail('Backup destination changed. Use Choose folder to confirm the destination again.');
      } catch(error) {
        if(!['ENOENT','ENOTDIR','EACCES','EPERM','ELOOP'].includes(error.code))throw error;
        const missing=['ENOENT','ENOTDIR'].includes(error.code);
        const reason=missing ? 'Backup folder not found' : 'Cannot access backup folder';
        const next=missing ? 'Reconnect the drive or select a new folder.' : 'Check permissions or select a new folder.';
        throw Object.assign(Error(reason+' “'+path.basename(root)+'”. '+next),{code:missing?'BACKUP_MISSING':'BACKUP_ACCESS'});
      }
    }
    await checkDestination();
    const dir=await fs.mkdtemp(path.join(root,'.lots-portable-'));
    let published=false;
    try{
      for(const name of ['Source','Assets','Notes'])await fs.mkdir(path.join(dir,name),{mode:0o700});
      const sources=new Map(), files=new Map();
      const write=async(rel,data)=>{await fs.writeFile(path.join(dir,rel),data,{flag:'wx',mode:0o600})};
      for(const n of rows){
        unlocked();
        const row=await core.Note.load(n.id);
        if(!row||row.deleted_time||row.parent_id!==n.notebookId||(row.share_id||'')!==(n.shareId||'')||row.is_locked||row.encryption_applied||row.body!==n.body||row.updated_time!==n.updatedAt)fail('A note changed. Choose the export again.');
        sources.set(n.id,row);
        if (backup?.attachments===false) continue;
        for(const id of window.notesAPI.referenceIds(row)){
          if(files.has(id)){
            if((files.get(id).item.share_id||'')!==(n.shareId||''))fail('An attachment belongs to another share.');
            continue;
          }
          let item=await window.notesAPI.permittedResource(id,n.id);
          if(!item){
            if(await core.Note.load(id,{fields:['id']}))continue;
            fail('A linked file is unavailable. Sync and check the note before exporting.');
          }
          if(!await core.Resource.isReady(item))await window.notesAPI.downloadAttachment(id,n.id);
          item=await window.notesAPI.permittedResource(id,n.id);
          if(!item||(item.share_id||'')!==(n.shareId||'')||!await core.Resource.isReady(item))fail('Attachment unavailable. Download it before exporting.');
          const title=path.basename(item.filename||item.title||'Attachment').replace(/[\\:\x00-\x1f\x7f/]/g,'-').replace(/^\.+/,'')||'Attachment';
          pkg.files.push({id,title});
          files.set(id,{item,note:n.id});
        }
      }
      const paths=fmt.paths(pkg),external=new Set();
      for(const f of pkg.files){
        unlocked();
        const {item,note}=files.get(f.id);
        const file=core.Resource.fullPath(item);
        f.hash=await readFile(core,await fs.realpath(path.dirname(file)),path.basename(file),4294967294,path.join(dir,f.path));
        const fresh=await window.notesAPI.permittedResource(f.id,note);
        if(!fresh||fresh.share_id!==item.share_id||fresh.updated_time!==item.updated_time||fresh.blob_updated_time!==item.blob_updated_time)fail('An attachment changed during export.');
      }
      let total=0;
      for(const n of pkg.notes){
        unlocked();
        const row=sources.get(n.id),view=fmt.render(markdown(row),n.path,paths);
        if(row.user_created_time || row.created_time)n.createdAt=row.user_created_time || row.created_time;
        if(row.user_updated_time || row.updated_time)n.editedAt=row.user_updated_time || row.updated_time;
        if(row.is_todo)n.task={due:row.todo_due || 0,completed:row.todo_completed || 0};
        total+=byteLength(row.body);
        if(total>256*1024*1024||byteLength(row.body)>64*1024*1024||byteLength(view.body)>64*1024*1024)
          fail('This collection is too large to restore. Export smaller collections.');
        view.external.forEach(id=>external.add(id));
        n.sourceHash=digest(core,row.body);n.hash=digest(core,view.body);
        await fs.mkdir(path.join(dir,path.dirname(n.path)),{recursive:true,mode:0o700});
        await write(n.path,view.body);await write('Source/'+n.id+'.txt',row.body);
      }
      pkg.external=[...external];
      fmt.validate(pkg);
      if(!backup&&external.size&&!ask(external.size+' links point outside this export and may need the original library. Save the package anyway?'))return false;
      const manifest=JSON.stringify(pkg,null,2);
      if(byteLength(manifest)>16*1024*1024)fail('This manifest is too large. Export smaller collections.');
      await write('LotsOfNotes.json',manifest);
      if((await planFor(scope,backup)).stamp!==stamp)fail('The selection changed. Start the export again.');
      await checkDestination();
      unlocked();
      const prefix=backup ? 'Snapshot '+new Date().toISOString().replace(/:/g,'-') : 'Portable Notes '+new Date().toISOString().slice(0,10);
      const dest=path.join(root,prefix+' '+lookupID().slice(0,8));
      await fs.rename(dir,dest);published=true;
      const name=path.basename(dest);
      return scope.library ? {name,notes:rows.length,files:pkg.files.length,sharedBooks,skipped,exclusions} : name;
    }finally{if(!published)await fs.rm(dir,{force:true,recursive:true})}
  }
  async function choosePortable(core){
    unlocked();
    const selected=await core.bridge.showOpenDialog({properties:['openDirectory'],title:'Choose the folder containing LotsOfNotes.json'});
    if(!selected?.length)return null;
    const dir=await core.fs.realpath(selected[0]);
    const read=(rel,limit=64*1024*1024,out)=>readFile(core,dir,rel,limit,out);
    const manifest=await read('LotsOfNotes.json',16*1024*1024);
    const pkg=JSON.parse(manifest.toString('utf8'));fmt.validate(pkg);
    let started=false;
    return {count:pkg.notes.length,files:pkg.files.length,external:pkg.external.length,restore:async()=>{
      if(started)fail('This import has already started. Check the destination before trying again.');
      unlocked();
      const map={}, source=new Map(), localFiles=new Map(),{path,fs}=core;
      const temp=await fs.mkdtemp(path.join(core.Setting.value('tempDir'),'portable-'));
      let destination;
      try{
        for(const item of [...pkg.books,...pkg.files,...pkg.notes])map[item.id]=lookupID();
        const allowed=new Set(Object.values(map));
        let total=0;
        for(const n of pkg.notes){
          const bytes=await read('Source/'+n.id+'.txt');
          total+=bytes.length;
          if(total>256*1024*1024)fail('Import smaller collections. This package has over 256 MiB of note text.');
          if(digest(core,bytes)!==n.sourceHash||digest(core,await read(n.path))!==n.hash)
            fail('The exported text changed. Import edited Markdown files separately or choose an intact export.');
          const body=fmt.restore(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),n.language,map);
          if(window.notesAPI.referenceIds({id:map[n.id],markup_language:n.language,body}).some(id=>!allowed.has(id)))
            fail('The package has an unresolved attachment reference. Choose a complete export.');
          source.set(n.id,body);
        }
        for(const f of pkg.files){
          const sub=path.join(temp,map[f.id]);await fs.mkdir(sub,{mode:0o700});
          const file=path.join(sub,f.title);
          if(await read(f.path,4294967294,file)!==f.hash)fail('An attachment does not match its checksum.');
          localFiles.set(f.id,file);
        }
        unlocked();started=true;
        const api=window.notesAPI;
        destination=await api.createNotebook('Imported notes '+new Date().toISOString().slice(0,10)+' '+lookupID().slice(0,6));
        async function check(id){
          unlocked();
          const folder=await core.Folder.load(id);
          if(!folder||folder.share_id||folder.deleted_time||folder.encryption_applied||window.LotsPrivacy.isProtected(id))fail('The destination changed during import.');
        }
        for(const b of pkg.books){
          const parent_id=map[b.parent]||destination;
          await check(parent_id);
          await core.Folder.save({id:map[b.id],parent_id,title:b.title},{isNew:true,userSideValidation:true});
        }
        for(const f of pkg.files){
          await check(destination);
          const item=await core.shim.createResourceFromPath(localFiles.get(f.id),{id:map[f.id],title:f.title},{resizeLargeImages:'never',userSideValidation:true});
          if(item?.id!==map[f.id])fail('Attachment import failed.');
        }
        for(const n of pkg.notes){
          const parent_id=map[n.books[0]],id=map[n.id];
          await check(parent_id);
          // Keep a fresh sync revision even when restoring historical dates.
          const now=Date.now(),created=n.createdAt||now;
          await core.Note.save({id,title:n.title,body:source.get(n.id),parent_id,markup_language:n.language,
            created_time:created,user_created_time:created,user_updated_time:n.editedAt||now,updated_time:now,
            ...(n.task?{is_todo:1,todo_due:n.task.due,todo_completed:n.task.completed}:{})},
            {isNew:true,autoTimestamp:false,userSideValidation:true});
          for(const b of n.books.slice(1))await api.organization.setMembership(id,map[b],true);
          for(const title of n.tags)await api.changeTag(id,{title},true);
        }
        return destination;
      }catch(e){
        if(destination)throw Error('Import stopped. A partial copy is in Imported notes. Check it before retrying. '+e.message);
        throw e;
      }finally{await fs.rm(temp,{recursive:true,force:true})}
    }};
  }
  window.LotsPortable=Object.freeze({portable,choosePortable});
})();

