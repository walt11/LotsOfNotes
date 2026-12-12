'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const readIndex = require('../scripts/runtime/upnote-index');

exports.verifyRecovery = async (core, api) => {
  const home = path.join(core.Setting.value('profileDir'), 'test-upnote-home');
  const library = path.join(home,'Library/Application Support/UpNote');
  const root = path.join(home,'TestMigration_2026-12-11_16-00-00'), space = path.join(root,'Study');
  for (const dir of [library,path.join(space,'Files'),path.join(space,'notebooks/Already Filed')])
    await fs.mkdir(dir,{recursive:true});
  const file = path.join(library,'upnote.sqlite3');
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE workspaces(id,name,locked,deleted); CREATE TABLE notebooks(id,title,parent,space,locked,deleted,inactive);" +
          "CREATE TABLE lists(id,content,deleted); CREATE TABLE notes(id,title,space,createdAt,updatedAt,html,deleted,trashed);" +
          "INSERT INTO workspaces VALUES('defaultWorkspace','Study',0,0),('hidden','Other',1,0)");
  function book(id,title,parent,ids,locked=0) {
    db.prepare('INSERT INTO notebooks VALUES(?,?,?,NULL,?,0,0)').run(id,title,parent,locked);
    db.prepare('INSERT INTO lists VALUES(?,?,0)').run('notebooks_'+id,JSON.stringify(ids));
  }
  book('b1','School',null,[]);
  book('b2','Lab','b1',['n1','n3','n4','n5','n7','n8']);
  book('b3','Drafts',null,['n1','n2','n6','n9']);
  book('b4','Secret',null,[],1);
  book('b5','Private child','b4',['n4']);
  const stamp = '2026-12-11 15:00:00', time = Date.parse(stamp.replace(' ','T'));
  const head = '---\ndate: '+stamp+'\ncreated: '+stamp+'\n---\n\n';
  const note = (id,title,body) => db.prepare('INSERT INTO notes VALUES(?,?,NULL,?,?,?,0,0)').run(
    'n'+id,title,time,time,'<h2>'+title+'</h2><p>'+body+'</p>');
  note(1,'Course','<table><tr><th>Topic</th></tr><tr><td>&amp;nbsp;first</td></tr></table>'); note(2,'Course','second'); note(3,'History','then');
  note(4,'Protected','private'); note(5,'Existing','entry'); note(6,'Same','copy');
  note(7,'Same','copy'); note(8,'Uncertain','copy'); note(9,'Uncertain','copy');
  note(10,'No folder','loose');
  db.exec("INSERT INTO notes VALUES('hidden','Secret','hidden',0,0,'protected',0,0)");
  // A stale cross-space link can keep a note referenced from a locked space.
  db.exec("INSERT INTO notebooks VALUES('cross-private','Secret parent',NULL,'hidden',0,0,0);" +
          "INSERT INTO lists VALUES('notebooks_cross-private','[\"cross-note\"]',0);" +
          "INSERT INTO notes VALUES('cross-note','Protected membership',NULL,1,1,'protected',0,0)");
  db.close();
  const dbBytes = await fs.readFile(file);
  const md = (name,title,text) => fs.writeFile(path.join(space,name+'.md'),head+'## '+title+'\n\n'+text+'\n');
  await md('Course','Course','| Topic |\n| --- |\n| first |');
  await md('Course 2','Course','second');
  await md('Protected','Protected','private');
  await md('Same','Same','copy');
  await md('Same 2','Same','copy');
  await md('Uncertain','Uncertain','copy');
  await md('Existing','Existing','entry');
  await md('No folder','No folder','loose\n\n[Course](Course.md)\n\n[PDF](Files/lab.pdf)\n\n- [x] Done'+
    '\n\n[Unverified](upnote://x-callback-url/openNote?noteId=unknown11)'+
    '\n\n[Duplicate](upnote://x-callback-url/openNote?noteId=n6)');
  await fs.writeFile(path.join(space,'Files/lab.pdf'),'fixture');
  await fs.writeFile(path.join(space,'History.html'),'<div class="shine-editor"><h2>History</h2><p>then</p></div>');
  await fs.symlink('../../Existing.md',path.join(space,'notebooks/Already Filed/Existing.md'));
  const bridge=core.testBridge, up=window.LotsUpNote;
  bridge.showOpenDialog = async()=>[root];
  let reads = 0;
  bridge.readUpNoteIndex = async()=>{reads++; return readIndex(home);};
  const start=(await api.snapshot()).notes.length;
  const original=await up.chooseExport();
  assert.equal(original.notes,9);
  assert.equal(reads,0,'No native library access before explicit recovery');
  const index=await readIndex(home);
  assert.equal(index.notes.length,9);
  assert.doesNotMatch(JSON.stringify(index),/Secret|Private child|Protected/);
  const result=await up.recoverNotebooks(original.token);
  assert.equal(result.notes,7);
  assert.deepEqual(result.review.filter(row=>row.unfiled).map(row=>row.path),['Study/No folder.md']);
  assert.equal(result.skippedSources.length,0);
  const course=result.review.find(row=>row.path==='Study/Course.md');
  assert.deepEqual(course.exportPath,['Study']);
  assert.deepEqual(course.destinations,[['Study','Drafts'],['Study','School','Lab']]);
  assert.deepEqual(result.recovery,{restored:5,retained:1,unfiled:1,excluded:['Study/Protected.md','Study/Uncertain.md']});
  assert.equal(result.multipleMemberships,1);
  assert.equal(result.attachments,1);
  assert.equal((await api.snapshot()).notes.length,start);
  const compare=filename=>up.compareExport(result.token,result.review.findIndex(n=>n.path==='Study/'+filename));
  assert.deepEqual((await compare('Course.md')).memberships,['Study / Drafts','Study / School / Lab']);
  assert.deepEqual((await compare('Course 2.md')).memberships,['Study / Drafts']);
  assert.deepEqual((await compare('Existing.md')).memberships,['Study / Already Filed']);
  const body=(await compare('No folder.md')).converted;
  assert.equal((body.match(/:\/[0-9a-f]{32}/g)||[]).length,2);
  assert.match(body,/type="checkbox" checked/);
  assert.doesNotMatch(body,/created:/);
  assert.equal(result.unresolvedLinks,2);
  assert.doesNotMatch(body,/upnote:\/\//);
  assert.match(body,/Unverified/);
  assert.match(body,/Duplicate/);
  await assert.rejects(up.importExport(original.token),/preview/);
  const imported=await up.importExport(result.token);
  assert.equal(imported.created,7);
  assert.equal(imported.attachments,1);
  const loose=(await api.snapshot()).notes.find(n=>n.title==='No folder');
  assert.match((await core.Note.load(loose.id)).user_data,/unknown11/);
  const again=await up.recoverNotebooks((await up.chooseExport()).token);
  assert.equal(again.newNotes,0);
  assert.equal(again.changedNotes,0);
  up.cancelExport(again.token);
  await assert.rejects(up.importExport(again.token),/preview/);
  assert.deepEqual(await fs.readFile(file),dbBytes);
  const delayed=await up.chooseExport();
  let release;
  bridge.readUpNoteIndex=()=>new Promise(resolve=>{release=resolve;});
  const pending=up.recoverNotebooks(delayed.token);
  up.cancelExport(delayed.token);
  release(index);
  assert.equal(await pending,null);
  // Unrecognized membership entries could hide a protected reference.
  const brokenDb = new DatabaseSync(file);
  brokenDb.prepare('UPDATE lists SET content=? WHERE id=?')
    .run(JSON.stringify([{id:'n4'}]),'notebooks_b5');
  brokenDb.close();
  await assert.rejects(readIndex(home), /incomplete/);
  await verifyPlacementRepair(core,api);
  await verifyMarkdownResume(core,api);
  delete bridge.readUpNoteIndex;
  delete bridge.showOpenDialog;
  console.log('PASS: read-only UpNote notebook recovery, Markdown, nested paths, multiple memberships, locked, ambiguous, duplicate, unfiled, canceled and repeated imports.');
};

// Exercise repair after a *completed* flat import, separately from the initial
// recovered-import fixture. Both use the actual Joplin models and sync journal.
async function verifyPlacementRepair(core,api) {
  const root=path.join(core.Setting.value('profileDir'),'RepairStudy_2026-12-11_16-00-00');
  const space=path.join(root,'Repair study');
  await fs.mkdir(space,{recursive:true});
  const titles=['Bridge','Target','Edited','Moved','Secondary','Changed'];
  const head='---\ndate: 2026-12-11 15:00:00\ncreated: 2026-12-11 15:00:00\n---\n\n';
  const stamp=Date.parse('2026-12-11T15:00:00');
  const notes=titles.map((title,i)=>({id:String(i+1).repeat(32),title,space:'Repair study',
    books:title==='Target'?['a','b']:['a'],created:stamp,updated:stamp,html:'<h2>'+title+'</h2><p>body</p>'}));
  const index={notes,books:['a','b'].map((id,i)=>({id,space:'Repair study',title:i?'Notes B':'Notes A'}))};
  const put=(title,body)=>fs.writeFile(path.join(space,title+'.md'),head+'## '+title+'\n\n'+body);
  for (const title of titles) await put(title,'body'+(title==='Bridge' || title==='Edited' ?
    ' [Second](upnote://x-callback-url/openNote?noteId='+notes[1].id+'#section)' :
    title==='Target'?' [Back](upnote://x-callback-url/openNote?noteId='+notes[0].id+')':''));
  const imp=window.LotsUpNote;
  core.testBridge.showOpenDialog=async()=>[root];
  core.testBridge.readUpNoteIndex=async()=>index;
  const flat=await imp.chooseExport();
  const stopped=await imp.importExport(flat.token,()=>imp.cancelExport(flat.token));
  assert.equal(stopped.stopped,true);
  assert.equal(stopped.created,1,'A stop request must take effect at the next note boundary');
  const rest=await imp.importExport((await imp.chooseExport()).token);
  assert.equal(rest.created,titles.length-1);
  const snap=await api.snapshot(), source=snap.notebooks.find(f=>f.title==='Repair study');
  const rows=Object.fromEntries(snap.notes.filter(n=>n.notebookId===source.id).map(n=>[n.title,n]));
  const userFolder=await api.createNotebook('My placement');
  await api.saveNote(rows.Moved.id,{notebookId:userFolder});
  await api.organization.setMembership(rows.Secondary.id,userFolder,true);
  await api.saveNote(rows.Edited.id,{title:'My edit',body:'<p>My own changes</p>'});
  await api.changeTag(rows.Edited.id,{title:'KeepTag'},true);
  await put('Changed','Export changed');
  // Also support a marker written by build 17 before separate memberships.
  const original=await core.Note.load(rows.Bridge.id), meta=JSON.parse(original.user_data);
  const marker=meta['net.lotsofnotes.mac-desktop'].upNoteImport.v;
  delete marker.memberships;
  delete marker.sourceDigest;
  await core.Note.save({id:original.id,user_data:JSON.stringify(meta)},{userSideValidation:true});
  const recover=async()=>imp.recoverNotebooks((await imp.chooseExport()).token);
  let preview=await recover();
  assert.equal(preview.newNotes,0);
  assert.equal(preview.repairableNotes,3);
  assert.equal(preview.review.filter(row=>row.repair && row.pending).length,3);
  assert.deepEqual(preview.review.filter(row=>row.skipped).map(row=>row.path),['Repair study/Changed.md']);
  assert.equal(preview.manualNotes,2);
  assert.equal(preview.changedNotes,1);
  assert.equal(preview.linkRepairs,2);
  assert.equal(preview.unresolvedLinks,0);
  const compare=await imp.compareExport(preview.token,preview.review.findIndex(n=>n.path.endsWith('Bridge.md')));
  assert.ok(compare.converted.includes('href=":/'+rows.Target.id+'#section"'));
  const repaired=await imp.importExport(preview.token);
  assert.equal(repaired.repaired,3);
  assert.equal(repaired.created,0);
  assert.equal((await core.Note.load(rows.Bridge.id)).body,original.body,'Placement-only must not change the body');
  const placed=await api.snapshot(), org=window.LotsOrganization.index(placed);
  const find=name=>placed.notes.find(n=>n.id===rows[name].id);
  assert.deepEqual(org.notebookIds(find('Target')).map(id=>placed.notebooks.find(f=>f.id===id).title).sort(),['Notes A','Notes B']);
  assert.equal(find('Edited').body,'<p>My own changes</p>');
  assert.equal(find('Edited').title,'My edit');
  assert.ok(find('Edited').tags.includes('KeepTag'));
  assert.equal(find('Moved').notebookId,userFolder);
  assert.equal(find('Secondary').notebookId,source.id);
  assert.ok(org.notebookIds(find('Secondary')).includes(userFolder));
  assert.equal(find('Changed').notebookId,source.id);
  const next=await recover();
  assert.equal(next.repairableNotes,0);
  assert.equal(next.undoableNotes,3);
  assert.equal(next.linkRepairs,2);
  const relink=await imp.importExport(next.token,null,{repairLinks:true});
  assert.equal(relink.relinked,2);
  assert.ok((await core.Note.load(rows.Target.id)).body.includes('href=":/'+rows.Bridge.id+'"'));
  assert.equal((await core.Note.load(original.id)).body,compare.converted);
  assert.equal((await recover()).linkRepairs,0);
  await api.saveNote(rows.Edited.id,{notebookId:userFolder});
  const undo=await recover();
  assert.equal(undo.undoableNotes,2,'Later moves must survive placement undo');
  const undone=await imp.importExport(undo.token,null,{undoRepairs:true});
  assert.equal(undone.reverted,2);
  assert.equal((await core.Note.load(rows.Edited.id)).parent_id,userFolder);
  assert.equal((await core.Note.load(rows.Target.id)).parent_id,source.id);
  assert.equal((await core.Note.load(original.id)).body,compare.converted);
  preview=await recover();
  await api.saveNote(original.id,{notebookId:userFolder});
  await assert.rejects(imp.importExport(preview.token),/changed/);
  assert.equal((await core.Note.load(original.id)).parent_id,userFolder);
  console.log('PASS: stopped import, existing flat imports, legacy receipts, manual placement, multi-membership, tag and body preservation, callback links, undo and stale preview.');
}

async function verifyMarkdownResume(core,api) {
  const up=window.LotsUpNote, store=new Map(), previous=window.localStorage;
  window.localStorage={getItem:key=>store.get(key),setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)};
  const docs=['A','B','C'].map(title=>({title,body:'MD '+title})), folder=await api.createNotebook('Resumable');
  const save=core.Note.save;
  try {
    core.Note.save=async function(row,...args) {
      const result=await save.call(this,row,...args);
      if (row.title==='B') throw new Error('Lost acknowledgement after database write');
      return result;
    };
    try {
      await assert.rejects(up.importMarkdown(docs,folder,''),/Lost acknowledgement/);
    } finally { core.Note.save=save; }
    assert.equal(store.size,1);
    assert.doesNotMatch([...store.values()][0],/MD A/);
    const retry=await up.importMarkdown([...docs].reverse(),folder,'');
    assert.deepEqual([retry.skipped,retry.imported,store.size],[2,1,0]);
    const rows=(await api.snapshot()).notes.filter(n=>n.notebookId===folder);
    assert.deepEqual(rows.map(n=>n.title).sort(),['A','B','C']);
    let stop=false;
    const stopped=await up.importMarkdown(docs,folder,'',{stop:()=>stop,onProgress:()=>{stop=true;}});
    assert.deepEqual([stopped.stopped,stopped.imported],[true,1]);
    assert.equal((await up.importMarkdown(docs,folder,'')).imported,2);
    assert.equal(store.size,0);
    console.log('PASS: Markdown receipts preserve committed rows across stop, lost acknowledgement and retry with files in a different order.');
  } finally {
    if (previous) window.localStorage=previous;
    else delete window.localStorage;
  }
}
