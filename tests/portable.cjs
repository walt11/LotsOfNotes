'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
require('../app/portable-format.js');
module.exports=async (core,api,withReadOnlyShare)=>{
  require('../app/portable.js');
  const old=window.LotsPrivacy, bridge=core.testBridge, previous=bridge.showOpenDialog;
  const dir=await fs.mkdtemp(path.join(core.Setting.value('tempDir'),'portable-check-'));
  const allow=()=>true,blocked=()=>false;
  window.LotsPrivacy={status:()=>({appLocked:false}),canAccessNote:allow,canAccessFolder:allow,isProtected:blocked,isNoteProtected:blocked};
  window.confirm=allow;
  try {
    const outside='e'.repeat(32);
    const movie='1'.repeat(32),still='2'.repeat(32);
    const alternate='<video><source src=":/'+movie+'"><img src=":/'+outside+'"></video>';
    const html=alternate+'<pre>'+alternate.replace(movie,outside)+'</pre><source src=":/'+outside+'">'+
      '<a data-lon-image=":/'+still+'" href=":/'+outside+'">Image</a>';
    assert.deepEqual(api.referenceIds({id:'3'.repeat(32),markup_language:2,body:html}),[movie,still]);
    const apostrophe=globalThis.LotsPortableFormat.render("<a href=':/"+movie+"'>Movie</a>",'Notes/1.md',{[movie]:"Assets/Bob's.mp4"});
    assert.equal(apostrophe.body,"<a href='../Assets/Bob%27s.mp4'>Movie</a>");
    assert.equal(globalThis.LotsPortableFormat.restore('[elsewhere](:/'+outside+')',1,{}),'[elsewhere](#outside-'+outside+')');
    const root=await api.createNotebook('Trip 🚆'), sub=await api.createNotebook('Plans',root);
    const target=await api.createNote(root,'First (copy)','## Example',1);
    const asset=path.join(dir,'test.txt');await fs.writeFile(asset,'Full resolution');
    const resource=await core.Shim.createResourceFromPath(asset,{title:'test.txt'},{resizeLargeImages:'never',userSideValidation:true});
    const body='[label](:/'+target+'#Example) [asset](:/'+resource.id+')'+'\n\n'+String.fromCharCode(96)+'[literal](:/'+target+')'+String.fromCharCode(96);
    const n=await api.createNote(sub,'First (copy)',body,1);
    await api.organization.setMembership(n,root,true);
    await api.changeTag(n,{title:'travel'},true);
    await api.organization.preference('pin.'+n,'1');
    await api.organization.preference('star.'+target,'1');
    await api.organization.cover(root,'book-blue');
    await api.organization.arrange(root,[target,n]);
    await api.organization.sort('book:'+sub,'title:asc');
    await core.Note.save({id:n,is_todo:1,todo_due:1700100000000,todo_completed:0,
      user_created_time:1700000000000,user_updated_time:1700010000000},{autoTimestamp:false});
    await core.Note.save({id:target,is_todo:1,todo_completed:1700200000000});
    bridge.showOpenDialog=async()=>[dir];
    const backup = await window.LotsExport.chooseBackupFolder();
    const otherRoot=await api.createNotebook('Second notebook');
    const otherNote=await api.createNote(otherRoot,'Second','New content',1);
    const secretBook=await api.createNotebook('Excluded notebook');
    const secretChild=await api.createNotebook('Excluded child',secretBook);
    const secret=await api.createNote(secretChild,'Do not export','Sensitive text',1);
    const privateNote=await api.createNote(otherRoot,'Locked','Locked body',1);
    // Keep unrelated fixtures out of this test even if temporarily readable.
    window.LotsPrivacy.isNoteProtected=id=>![n,target,otherNote,secret].includes(id);
    window.LotsPrivacy.isProtected=id=>id===secretBook;
    const removed=path.join(dir,'Deleted destination');
    await fs.mkdir(removed);
    await fs.rmdir(removed);
    for (const scope of ['library',root]) {
      await assert.rejects(window.LotsExport.backup(scope,{...backup,folder:removed}),error=>
        error.code==='BACKUP_MISSING' && error.message.includes('Deleted destination') &&
        !error.message.includes(dir) && error.message.includes('select a new folder'));
    }
    await assert.rejects(fs.stat(removed),{code:'ENOENT'});
    const all=await window.LotsExport.backup('library',backup);
    const manifest=JSON.parse(await fs.readFile(path.join(dir,all.name,'LotsOfNotes.json'),'utf8'));
    assert.equal(all.notes,3);
    assert.equal(all.files,1);
    assert.ok(all.skipped>=2);
    assert.equal(Object.values(all.exclusions).reduce((a,b)=>a+b,0),all.skipped);
    assert.deepEqual(new Set(manifest.notes.map(r=>r.id)),new Set([target,n,otherNote]));
    assert.ok(!manifest.books.some(r=>[secretBook,secretChild].includes(r.id)));
    assert.ok(!JSON.stringify(manifest).includes(privateNote));
    window.LotsPrivacy.status=()=>({appLocked:true});
    await assert.rejects(window.LotsExport.backup('library',backup),/Unlock/);
    window.LotsPrivacy.status=()=>({appLocked:false});
    window.LotsPrivacy.isNoteProtected=blocked;
    window.LotsPrivacy.isProtected=blocked;
    bridge.showOpenDialog=async()=>[path.join(dir,all.name)];
    const allPlan=await window.LotsExport.choosePortable();
    assert.equal(allPlan.count,3);
    const originalCount=(await api.snapshot()).notes.length;
    await allPlan.verify();
    assert.equal((await api.snapshot()).notes.length,originalCount);
    const recovered=await allPlan.restore();
    const restored=await api.snapshot();
    const roots=restored.notebooks.filter(b=>b.parentId===recovered);
    const restoredOther=roots.find(b=>b.title==='Second notebook');
    assert.ok(restoredOther && roots.some(b=>b.title==='Trip 🚆'));
    assert.ok(restored.notes.some(r=>r.notebookId===restoredOther.id && r.body==='New content' && r.id!==otherNote));
    assert.ok(restored.notes.some(r=>r.id===otherNote));
    await assert.rejects(window.LotsExport.backup('library',{...backup,device:-1}),/destination changed/);
    console.log('PASS: Scheduled library snapshot, protected descendants, excluded notes, changed device and separate recovery.');
    bridge.showOpenDialog=async()=>[dir];
    const encrypted=await window.LotsExport.backup(root,{...backup,sealed:'mock-sealed'});
    const encryptedDir=path.join(dir,encrypted);
    assert.equal((await fs.readFile(path.join(encryptedDir,'LotsOfNotes.json'))).subarray(0,8).toString(),'LONENC01');
    bridge.showOpenDialog=async()=>[encryptedDir];
    await assert.rejects(window.LotsExport.choosePortable(async()=>'wrong'),/Wrong password/);
    const unlocked=await window.LotsExport.choosePortable(async()=>'synthetic password');
    assert.equal(await unlocked.verify(),true);
    unlocked.dispose();
    bridge.showOpenDialog=async()=>[dir];
    const snapshot = await window.LotsExport.backup(root,backup);
    assert.match(snapshot,/^Snapshot /);
    assert.equal(JSON.parse(await fs.readFile(path.join(dir,snapshot,'LotsOfNotes.json'),'utf8')).notes.length,2);
    const originalSave=core.Note.save;
    const initial=await api.snapshot();
    bridge.showOpenDialog=async()=>[path.join(dir,snapshot)];
    const interrupted=await window.LotsExport.choosePortable();
    let writes=0;
    core.Note.save=async function(...args){
      if(++writes===2)throw Error('Simulated storage error');
      return originalSave.apply(this,args);
    };
    try {await assert.rejects(interrupted.restore(),/rolled back.*Simulated storage error/);}
    finally {core.Note.save=originalSave;bridge.showOpenDialog=async()=>[dir]}
    const end=await api.snapshot();
    assert.deepEqual(new Set(end.notes.map(r=>r.id)),new Set(initial.notes.map(r=>r.id)));
    assert.deepEqual(new Set(end.notebooks.map(r=>r.id)),new Set(initial.notebooks.map(r=>r.id)));
    const archive=path.join(dir,'Archived snapshots');
    await fs.writeFile(archive,'unrelated');
    let report;
    const savedName=await window.LotsExport.backup(root,{...backup,keep:1,history:[snapshot]},r=>{report=r});
    assert.equal(report.archivePending,true);
    await fs.stat(path.join(dir,savedName,'LotsOfNotes.json'));
    assert.equal(await fs.readFile(archive,'utf8'),'unrelated');
    await fs.unlink(archive);
    const incompleteRoot=await api.createNotebook('Broken links');
    const broken=await api.createNote(incompleteRoot,'Broken','[missing](:/'+outside+')',1);
    const spaceID=await api.organization.createSpace('Backup grouping');
    await api.organization.assignNotebook(incompleteRoot,spaceID);
    // This headless Joplin fixture has no HTML renderer. Limit this
    // library snapshot to the Markdown notes under test.
    window.LotsPrivacy.isNoteProtected=id=>![broken,n,target].includes(id);
    const grouped=await window.LotsExport.backup('library',backup);
    window.LotsPrivacy.isNoteProtected=blocked;
    const groupedData=JSON.parse(await fs.readFile(path.join(dir,grouped.name,'LotsOfNotes.json'),'utf8'));
    const group=groupedData.books.find(b=>b.title==='Backup grouping');
    assert.ok(group && groupedData.books.find(b=>b.id===incompleteRoot).parent===group.id);
    assert.ok(groupedData.missingFiles>=1 && groupedData.notes.some(r=>r.title==='Broken'));
    const incomplete=await window.LotsExport.backup(incompleteRoot,{...backup,keep:1,history:[snapshot]},r=>{report=r});
    assert.equal(report.missing,1);
    await fs.stat(path.join(dir,snapshot,'LotsOfNotes.json'));
    bridge.showOpenDialog=async()=>[path.join(dir,incomplete)];
    const partial=await window.LotsExport.choosePortable();
    assert.equal(partial.missing,1);
    await partial.verify();
    bridge.showOpenDialog=async()=>[dir];
    console.log('PASS: verification without changes, interrupted restore rollback, unavailable link and archive collision.');
    const latest=await window.LotsExport.backup(root,{...backup,keep:1,attachments:false,history:[snapshot]});
    assert.equal(JSON.parse(await fs.readFile(path.join(dir,latest,'LotsOfNotes.json'),'utf8')).files.length,0);
    assert.ok((await fs.stat(path.join(dir,'Archived snapshots',snapshot))).isDirectory());
    await assert.rejects(window.LotsExport.backup(root,{...backup,inode:0}),/destination changed/);
    const location=path.join(dir,await window.LotsExport.portable({notebookId:root}));
    const json=JSON.parse(await fs.readFile(path.join(location,'LotsOfNotes.json'),'utf8'));
    const legacy=structuredClone(json);
    for(const page of legacy.notes){delete page.task;delete page.createdAt;delete page.editedAt;}
    assert.ok(globalThis.LotsPortableFormat.validate(legacy));
    legacy.notes[0].task={due:-1,completed:0};
    assert.throws(()=>globalThis.LotsPortableFormat.validate(legacy),/invalid/);
    const md=await fs.readFile(path.join(location,json.notes.find(a=>a.id===n).path),'utf8');
    assert.match(md,/\.\.\/First.*\.md#Example/);
    assert.match(md,/\.\.\/.*Assets\/.*test.txt/);
    assert.ok(md.includes('[literal](:/'+target+')'));
    if(process.env.LOTS_PORTABLE_FIXTURE)await fs.cp(location,process.env.LOTS_PORTABLE_FIXTURE,{recursive:true,force:false,errorOnExist:true});
    bridge.showOpenDialog=async()=>[process.env.LOTS_PORTABLE_INPUT||location];
    if(!process.env.LOTS_PORTABLE_INPUT){
      for(const choice of [n,json.files[0].id]){
        const plan=await window.LotsExport.choosePortable();
        assert.ok(plan.choices.some(item=>item.id===choice));
        const partialRoot=await plan.restore(choice);
        const view=await api.snapshot();
        const parents=new Set([partialRoot]);
        for(const id of parents)for(const b of view.notebooks)if(b.parentId===id)parents.add(b.id);
        const subset=view.notes.filter(note=>parents.has(note.notebookId));
        assert.equal(subset.length,1);
        assert.notEqual(subset[0].id,n);
        assert.ok(!subset[0].body.includes(':/'+json.files[0].id));
        if(choice===n)assert.ok(subset[0].body.includes('#outside-'+target));
        else assert.match(subset[0].body,/Open attachment/);
      }
    }
    const importPlan=await window.LotsExport.choosePortable();
    assert.equal(importPlan.count,2);
    const imported=await importPlan.restore();
    const snap=await api.snapshot(),org=window.LotsOrganization.index(snap);
    const parent=snap.notebooks.find(b=>b.parentId===imported), child=snap.notebooks.find(b=>b.parentId===parent.id);
    const copy=snap.notes.find(b=>b.notebookId===child.id),dest=snap.notes.find(b=>b.notebookId===parent.id);
    assert.ok(copy.body.includes(':/'+dest.id+'#Example'));
    assert.deepEqual(copy.tags,['travel']);
    assert.equal(org.entries.get('pin.'+copy.id)?.v,'1');
    assert.equal(org.entries.get('star.'+dest.id)?.v,'1');
    assert.equal(org.entries.get('cover.'+parent.id)?.v,'book-blue');
    assert.equal(org.entries.get('order.'+parent.id)?.v,dest.id+','+copy.id);
    assert.equal(org.entries.get('sort.book:'+child.id)?.v,'title:asc');
    const saved=await core.Note.load(copy.id),done=await core.Note.load(dest.id);
    assert.ok(copy.nativeTask && !dest.nativeTask && done.is_todo);
    assert.equal(saved.todo_due,1700100000000);
    assert.equal(done.todo_completed,1700200000000);
    assert.equal(saved.user_created_time,1700000000000);
    assert.equal(saved.user_updated_time,1700010000000);
    assert.ok(saved.updated_time>saved.user_updated_time);
    assert.equal(org.notebookIds(copy).length,2);
    const fileID=copy.body.match(/\[asset\]\(:\/([a-f0-9]{32})/)[1];
    assert.notEqual(fileID,resource.id);
    assert.equal(await fs.readFile(core.Resource.fullPath(await core.Resource.load(fileID)),'utf8'),'Full resolution');
    bridge.showOpenDialog=async()=>[location];
    await fs.writeFile(path.join(location,json.files[0].path),'Different');
    await assert.rejects((await window.LotsExport.choosePortable()).verify(),/checksum/);
    await assert.rejects((await window.LotsExport.choosePortable()).restore(),/checksum/);
    assert.equal((await api.snapshot()).notes.length,snap.notes.length);
    const original=json.notes[0].path;json.notes[0].path='../outside';
    await fs.writeFile(path.join(location,'LotsOfNotes.json'),JSON.stringify(json));
    await assert.rejects(window.LotsExport.choosePortable(),/invalid/);
    json.notes[0].path=original;
    console.log('PASS: portable Markdown nested files, titles, literal text, memberships, tags, internal links, original binary, hashes, unsafe path.');
    // Convert the disposable nested fixture into a share, including its file.
    const shareId='a'.repeat(32);
    for(const id of [root,sub])await core.Folder.save({id,share_id:shareId});
    for(const id of [target,n])await core.Note.save({id,share_id:shareId});
    await core.Resource.save({id:resource.id,share_id:shareId});
    window.LotsPrivacy.isNoteProtected=id=>![n,target,otherNote].includes(id);
    await assert.rejects(window.LotsExport.portable({notebookId:root}),/private selection/);
    const full=await withReadOnlyShare(shareId,async()=>{
      assert.ok((await api.snapshot()).notes.find(note=>note.id===n).readOnly);
      return window.LotsExport.backup('library',backup);
    });
    assert.equal(full.sharedBooks,2);
    assert.equal(full.notes,3);
    const sharedSnapshot=await window.LotsExport.backup(root,backup);
    for(const name of [full.name,sharedSnapshot]){
      const folder=path.join(dir,name);
      const data=JSON.parse(await fs.readFile(path.join(folder,'LotsOfNotes.json'),'utf8'));
      assert.ok(!JSON.stringify(data).includes(shareId));
      assert.ok(data.books.some(b=>b.id===sub && b.parent===root));
      assert.ok(data.notes.some(note=>note.id===n));
      assert.equal(await fs.readFile(path.join(folder,data.files.find(f=>f.id===resource.id).path),'utf8'),'Full resolution');
    }
    bridge.showOpenDialog=async()=>[path.join(dir,sharedSnapshot)];
    const recoveredShare=await (await window.LotsExport.choosePortable()).restore();
    const after=await api.snapshot();
    const privateRoot=after.notebooks.find(b=>b.parentId===recoveredShare);
    const privateChild=after.notebooks.find(b=>b.parentId===privateRoot.id);
    assert.ok(!privateRoot.shared && !privateChild.shared);
    const recoveredNote=after.notes.find(note=>note.notebookId===privateChild.id);
    assert.ok(!recoveredNote.shareId && recoveredNote.id!==n);
    const recoveredFile=await core.Resource.load(recoveredNote.body.match(/\[asset\]\(:\/([a-f0-9]{32})/)[1]);
    assert.ok(!recoveredFile.share_id && recoveredFile.id!==resource.id);
    assert.equal(await fs.readFile(core.Resource.fullPath(recoveredFile),'utf8'),'Full resolution');
    assert.equal((await core.Note.load(n)).share_id,shareId);
    // Sharing can change between the first snapshot and publication.
    const before=await fs.readdir(dir);
    let reads=0;
    window.notesAPI={...api,snapshot:async()=>{
      const view=await api.snapshot();
      if(++reads===2){
        for(const b of view.notebooks)if(b.shareId===shareId)b.shareId='b'.repeat(32);
        for(const note of view.notes)if(note.shareId===shareId)note.shareId='b'.repeat(32);
      }
      return view;
    }};
    try { await assert.rejects(window.LotsExport.backup('library',backup),/selection changed/); }
    finally { window.notesAPI=api; }
    assert.deepEqual(await fs.readdir(dir),before);
    await core.Note.save({id:n,share_id:''});
    const pending=await window.LotsExport.backup('library',backup);
    assert.equal(pending.notes,2);
    window.LotsPrivacy.isProtected=id=>id===root;
    assert.equal((await window.LotsExport.backup('library',backup)).notes,1);
    await core.Resource.save({id:resource.id,share_id:''});
    await core.Note.save({id:target,share_id:''});
    for(const id of [root,sub])await core.Folder.save({id,share_id:''});
    console.log('PASS: read-only library and shared branch backups, mid-backup share changes, private restore, original attachment, protected and mismatched shares.');
  } finally {
    window.LotsPrivacy=old;
    bridge.showOpenDialog=previous;delete window.confirm;
    await fs.rm(dir,{recursive:true,force:true});
  }
};
