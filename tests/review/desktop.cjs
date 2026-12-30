(async()=>{const c = readStockModels();await localClient(c);
require('../app/portable-format.js');require('../app/portable.js');
window.LotsPrivacy={status:()=>({appLocked:false}),canAccessNote:()=>true,canAccessFolder:()=>true,isProtected:()=>false,isNoteProtected:()=>false};

const root = path.join(loaderDir,'UpNoteDemo'); fs.mkdirSync(root);
fs.writeFileSync(path.join(root,"Alpha.html"), '<div class="shine-editor"><h1>Alpha</h1><ul data-checked="false"><li>Buy tea</li></ul><ul><li data-checked="true"><input type="checkbox" checked>Buy coffee</li></ul><a href="Beta.html#chapter">Backlink</a></div>');
fs.writeFileSync(path.join(root,"Beta.html"), '<div class="shine-editor"><h1>Beta</h1><h3 id="chapter">Section</h3><p>Target</p></div>');
c.testBridge.showOpenDialog=async()=>[root];
const plan = await window.LotsUpNote.chooseExport();
await window.LotsUpNote.importExport(plan.token);
const snap=await window.notesAPI.snapshot();
console.log('Import probe',snap.notes.map(n=>n.body),plan.warnings);
const api=window.notesAPI;
const folder=await api.createNotebook("Example");
const key=await api.createNote(folder,"Original","Body",2);
const initial=(await api.snapshot()).notes.find(n=>n.id===key);
const disk = new Storage();
const {drafts, errors} = harness(disk,api.saveNote);
drafts.edit({...initial,origin:{book:folder,shared:false},body:"Last few words"},initial.updatedAt);
await c.Note.batchDelete([key],{toTrash:false});
const state=await api.snapshot();
drafts.reconcileOnRefresh(state.notes);
const book=id=>state.notebooks.find(n=>n.id===id); window.LotsPrivacy={canAccessNote:()=>true};
/* recovery filter */
console.log('Mac recovery',errors,'journal records',drafts.all().length,'offered',accessibleDrafts().length);
try { console.log('Mac accepted test address', serverAddress("http://sync.example.test")); }
catch (_) { console.log("Mac rejected off-device HTTP"); }
})().catch(e=>{console.error(e); process.exitCode=1;}).finally(()=>{
  fs.rmSync(loaderDir,{recursive:true,force:true});fs.rmSync(remote,{recursive:true,force:true});
});
// Check one unreadable entry alongside a valid journal entry in fake storage.
{
  const testStorage = new Storage();
  const prefix = "lots.draft.v1.primary.";
  testStorage.setItem(prefix + "valid", JSON.stringify({
    id: "valid", title: "Saved", body: "Synthetic text", expectedUpdatedAt: 100, markupLanguage: 2
  }));
  testStorage.setItem(prefix + "corrupt", "{");
  try {
    const journal = harness(testStorage, async () => 200);
    console.log("Recovered valid drafts beside a damaged entry", journal.drafts.all().length);
  } catch (error) {
    console.log("Journal initialization rejected", error.code);
  }
}
