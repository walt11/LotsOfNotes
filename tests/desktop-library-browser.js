// Loaded by desktop-browser.js in an isolated WebKit workspace.
async function runDesktopLibraryRegression(ui, assert) {
  const {act,findNote,openSavedSearch,selectView,refresh,state,prefs,starred,pinned} = ui;
  const $ = selector => document.querySelector(selector);
  const rows = () => [...document.querySelectorAll('.ln-row')];
  const selected = () => $('.ln-row.selected');
  const results = $('.ln-results');
  const input = $('[data-action="search"]');
  const query = value => {input.value = value; input.dispatchEvent(new Event('input',{bubbles:true}));};
  const ids = index => 'entry'+index;
  const books = ['Projects','Lake survey','Planning','Field guides','Inspection checklists']
      .map((title,i)=>({id:'b'+i,title,parentId:i?'b'+(i-1):''}));
  const notes = Array.from({length:172}, (_,i)=>({
    id:ids(i),title:'Sample '+i,body:'Records',markupLanguage:1,tags:[],
    notebookId:i===0?'b1':'b4',updatedAt:Date.now()-i*86400000,createdAt:Date.now()-i*86400000
  }));
  notes[0].title='Day one'; notes[0].body='Survey points';
  Object.assign(notes[1],{title:'Autumn shoreline inspection',readOnly:true});
  Object.assign(notes[2],{title:'Day one',body:'Records '.repeat(100)+'Survéy points',tags:['Olathe'],nativeTask:true});
  Object.assign(notes[3],{body:'[Photo](:/'+'a'.repeat(32)+')'});
  notes[4].conflict=true;
  const api=window.notesAPI;
  let queue=[ids(2)];
  api.snapshot=async()=>({notes,notebooks:books,sync:{configured:true}});
  api.pendingNoteIds=async()=>queue;
  api.referenceIds=n=>n.id===ids(3)?['a'.repeat(32)]:[];
  prefs.compactList=true;
  await act('reset-layout');
  await refresh();
  // New notes, Trash with Undo, and changes to several notes at once.
  async function checkListActions() {
    const settle = () => new Promise(done => setTimeout(done,20));
    const press = (el,key,more) => el.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...more}));
    const tap = (el,more) => el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,...more}));
    window.LotsEditor.previewFragment = html => { const t = document.createElement('template'); t.innerHTML = html; return t.content; };
    api.renderMarkdown = text => text;
    const count = notes.length, shown = [];
    const stored = id => notes.find(n => n.id === id);
    let failRestore = false;
    api.textFromHtml = html => new DOMParser().parseFromString(html,'text/html').body.textContent;
    api.createNote = async (notebookId,title,body) => {
      const id = 'made'+notes.length+shown.length;
      notes.push({id,title,body,markupLanguage:2,tags:[],notebookId,updatedAt:Date.now()+10000,createdAt:Date.now()});
      return id;
    };
    api.createNotebook = async title => { books.push({id:'inbox',title,parentId:''}); return 'inbox'; };
    api.changeTag = async (id,{title}) => { stored(id).tags.push(title); };
    api.trashNote = async id => { stored(id).trashed = true; };
    api.restoreNote = async id => { if (failRestore) throw Error('Restore the notebook first.'); stored(id).trashed = false; };
    api.discardNote = async (id,made) => {
      const n = stored(id);
      shown.push(id);
      if (n.title || n.body !== made.body || n.updatedAt !== made.updatedAt) return false;
      notes.splice(notes.indexOf(n),1);
      return true;
    };
    selectView('all');
    await act('new-note'); await settle();
    const blank = state.selected;
    assert(state.view==='all' && stored(blank).notebookId==='inbox','new note stays in All Notes');
    findNote(ids(2)); await settle();
    assert(!stored(blank) && !state.notes.some(n=>n.id===blank) && notes.length===count,'untouched note is discarded');
    await act('new-note');
    const written = state.selected;
    Object.assign(stored(written),{body:'<p>Café order</p><p>Two loaves</p>',updatedAt:Date.now()+20000});
    await refresh(); findNote(ids(2)); await settle();
    const row = () => $('[data-note-id='+written+']');
    assert(stored(written) && row().querySelector('strong').textContent==='Café order' &&
      row().querySelector('.excerpt').textContent==='Two loaves','written note keeps its first line as its name');
    query('cafe');
    assert(rows().length===1 && row().querySelector('strong mark').textContent==='Café','search words are marked');
    query('<p>');
    assert(!$('.ln-results mark'),'marks never match markup');
    selectView('tasks'); await act('new-note'); await settle();
    const task = state.selected;
    assert(state.view==='tasks' && selected()?.dataset.noteId===task && stored(task).body.includes('checkbox'),'To-do creates a checklist');
    selectView('all'); findNote(ids(2)); await settle();
    selectView('tag','Olathe'); await act('new-note');
    assert(state.view==='tag' && rows().length===2 && stored(state.selected).tags[0]==='Olathe','a tag view keeps its tag');
    selectView('all'); findNote(ids(2)); await settle();
    assert(notes.length===count+1,'untouched checklist and tagged notes are discarded');

    findNote(ids(5));
    const following = rows()[rows().indexOf(selected())+1].dataset.noteId;
    selected().focus(); press(selected(),'Backspace'); await settle();
    assert(stored(ids(5)).trashed && state.selected===following && document.activeElement===selected() &&
      $('.ln-toast').textContent.includes('moved to Trash'),'Delete moves a listed note to Trash');
    $('.ln-toast button').click(); await settle();
    assert(!stored(ids(5)).trashed && state.selected===ids(5) && $('.ln-toast').hidden,'Undo restores the note');
    findNote(ids(6)); selected().focus(); press(selected(),'Delete'); await settle();
    window.dispatchEvent(new CustomEvent('lots-menu-action',{detail:'undo'})); await settle();
    assert(!stored(ids(6)).trashed,'the Undo command restores the note');
    findNote(ids(1)); selected().focus(); press(selected(),'Delete'); await settle();
    assert(!stored(ids(1)).trashed,'a read-only note stays in place');

    const entry = i => $('[data-note-id='+ids(i)+']');
    const picks = () => rows().filter(r => r.classList.contains('picked')).map(r => r.dataset.noteId).join();
    const bar = $('.ln-picked');
    stored(ids(9)).readOnly = true;
    await refresh();
    findNote(ids(9)); tap(entry(10),{shiftKey:true});
    assert(picks()===ids(10),'a read-only anchor never extends a range back to the first row');
    tap(entry(10),{metaKey:true});
    assert(bar.hidden,'Command-click can clear the last picked note');
    findNote(ids(8));
    for (const key of ['ArrowDown','ArrowDown','ArrowDown','ArrowUp']) press(selected(),key,{shiftKey:true});
    assert(picks()===[8,10].map(ids).join(),'reversing Shift arrows shrinks a range across a read-only row');
    press(selected(),'End');
    assert(bar.hidden && state.selected===ids(171),'End releases a multi-selection');
    press(selected(),'ArrowUp',{shiftKey:true});
    press(selected(),'Home');
    assert(bar.hidden && state.selected===ids(1),'Home releases a multi-selection');
    $('.ln-list').style.width='205px';
    press(selected(),'a',{metaKey:true});
    const label = bar.querySelector('[role=status]');
    assert(label?.textContent==='170 notes selected' && label.scrollWidth<=label.clientWidth && bar.scrollWidth<=bar.clientWidth,
      'Select All from a read-only row shows the full count at minimum pane width');
    $('.ln-list').style.width='';
    delete stored(ids(9)).readOnly;
    await refresh();
    findNote(ids(8)); tap(entry(9),{metaKey:true});
    entry(10).focus(); press(entry(10),'Delete'); await settle();
    assert(stored(ids(10)).trashed && !stored(ids(8)).trashed && !stored(ids(9)).trashed,
      'Delete follows keyboard focus outside a previous selection');
    await act('undo-toast');
    findNote(ids(8)); tap(entry(9),{metaKey:true});
    await act('new-note');
    assert(bar.hidden,'creating a new note releases a previous multi-selection');
    findNote(ids(8)); await settle();

    const saves = [];
    api.saveNote = async (id,change) => {
      saves.push({id,...change});
      Object.assign(stored(id),{notebookId:change.notebookId,shareId:change.expectedDestinationShare});
      return stored(id).updatedAt;
    };
    const shared = {id:'family',title:'Household',parentId:'',shared:true,shareId:'s'};
    books.push(shared);
    Object.assign(stored(ids(8)),{notebookId:shared.id,shareId:'s'});
    await refresh();
    findNote(ids(8)); tap(entry(9),{metaKey:true});
    const submit = async () => { $('.ln-dialog [type=submit]').click(); await settle(); };
    await act('picked-move');
    const picker = $('#ln-to');
    assert(!picker.value && !picker.checkValidity() && picker.querySelector('[value=family]').textContent==='Shared · Personal / Household' &&
      picker.querySelector('[value=b2]').textContent.startsWith('Private · Personal / Projects / '),
      'mixed Move requires a destination and labels space, notebook path and sharing');
    picker.value=shared.id; await submit();
    assert(!saves.length && $('.ln-dialog').textContent.includes('read 1 note') &&
      document.activeElement===$('.ln-dialog [data-cancel]'),'moving a private note into a share requires explicit confirmation');
    $('.ln-dialog [data-cancel]').click();
    assert(stored(ids(9)).notebookId==='b4' && !saves.length,'cancel keeps the private note in place');
    const transfer = new DataTransfer();
    const drag = (el,type) => {
      const event = new Event(type,{bubbles:true,cancelable:true});
      Object.defineProperty(event,'dataTransfer',{value:transfer});
      el.dispatchEvent(event);
    };
    drag(entry(9),'dragstart');
    drag($('.ln-bookrow [data-book-id=family]'),'drop');
    assert(!saves.length && $('.ln-dialog [type=submit]')?.textContent==='Move and share',
      'dragging onto a shared notebook requires the same confirmation');
    shared.shareId='other';
    await refresh(); await submit();
    assert(!saves.length && $('.ln-toast').textContent.includes('sharing changed'),
      'Move is stopped if the destination changes shares during confirmation');
    shared.shareId='s';
    await refresh();
    await act('picked-move'); $('#ln-to').value=shared.id; await submit(); await submit();
    assert(saves.length===1 && saves[0].id===ids(9) && saves[0].expectedShare==='' &&
      saves[0].expectedDestinationShare==='s' && saves[0].expectedNotebookId==='b4',
      'a confirmed move sends only changed notes and the approved access conditions');
    findNote(ids(8)); await act('move'); $('#ln-to').value='b4'; await submit();
    assert(saves.length===1 && $('.ln-dialog').textContent.includes('remove access'),'leaving shared notebooks also requires confirmation');
    $('.ln-dialog [data-cancel]').click();
    books.pop();
    for (const i of [8,9]) Object.assign(stored(ids(i)),{notebookId:'b4',shareId:''});
    await refresh();
    findNote(ids(8));
    tap($('[data-note-id=entry10]'),{metaKey:true});
    assert(document.querySelectorAll('.ln-row.picked').length===2 && $('.ln-picked [role=status]').textContent==='2 notes selected','Command-click selects notes');
    tap($('[data-note-id=entry13]'),{shiftKey:true});
    assert(document.querySelectorAll('.ln-row.picked').length===5,'Shift-click selects a range');
    tap($('[data-note-id=entry1]'),{metaKey:true});
    assert(!$('[data-note-id=entry1]').classList.contains('picked'),'read-only notes cannot be selected together');
    await act('picked-tags');
    $('#ln-picked-tags').value='Field, #Summer';
    $('.ln-dialog [type=submit]').click(); await settle();
    assert([8,10,11,12,13].every(i=>stored(ids(i)).tags.join()==='Field,Summer') && !stored(ids(9)).tags.length,'tags reach every selected note');
    await act('picked-move');
    $('#ln-to').value='b2';
    $('.ln-dialog [type=submit]').click(); await settle();
    assert([8,10,11,12,13].every(i=>stored(ids(i)).notebookId==='b2') && stored(ids(9)).notebookId==='b4','move every selected note');
    await act('picked-trash');
    assert([8,10,11,12,13].every(i=>stored(ids(i)).trashed) && $('.ln-picked').hidden,'trash every selected note');
    failRestore = true;
    let blocked = '';
    try { await act('undo-toast'); } catch (error) { blocked = error.message; }
    assert(blocked.includes('notebook first') && stored(ids(8)).trashed,'a blocked Undo is reported');
    failRestore = false;
    for (const i of [8,10,11,12,13]) Object.assign(stored(ids(i)),{trashed:false,notebookId:'b4',tags:[]});
    await refresh();
    findNote(ids(8)); tap($('[data-note-id=entry9]'),{metaKey:true});
    press(document.body,'Escape');
    assert($('.ln-picked').hidden && state.selected,'Escape clears the selection');
    tap($('[data-note-id=entry9]'),{metaKey:true}); selectView('book','b4');
    assert($('.ln-picked').hidden,'changing view clears the selection');

    input.blur();
    press(document.body,'ƒ',{metaKey:true,altKey:true,code:'KeyF'});
    assert(document.activeElement===input,'Option-Command-F searches notes');
    input.blur();
    notes.splice(notes.indexOf(stored(written)),1);
    books.splice(books.findIndex(b=>b.id==='inbox'),1);
    await refresh();
  }
  function checkVisible(id) {
    const r=selected()?.getBoundingClientRect(), frame=results.getBoundingClientRect();
    return r && state.selected===id && selected().dataset.noteId===id &&
      document.querySelectorAll('.ln-row.selected').length===1 && r.bottom<=frame.bottom+1 && r.top>=frame.top-1;
  }
  for (const i of [139,140,171]) {
    findNote(ids(i));
    assert(checkVisible(ids(i)),'visible link at position '+(i+1));
  }
  await act('history-back');
  assert(checkVisible(ids(140)),'history reveals second page');
  await act('history-forward');
  assert(checkVisible(ids(171)),'history restores final note');
  const previous=state.selected;
  findNote('missing');
  assert(state.selected===previous && $('.ln-toast').textContent.includes('unavailable'),'missing link leaves selection');
  const first=notes.length;
  notes.push(...Array.from({length:575},(_,i)=>({...notes[8],id:ids(i+first),updatedAt:1000000-i})));
  await refresh();
  findNote(ids(notes.length-1));
  assert(checkVisible(ids(notes.length-1))&&rows().length<=280&&$('[data-action=earlier-notes]'),'distant target with bounded rendering');
  const key = (node,key)=>node.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
  key(selected(),'Home');
  assert(checkVisible(ids(0)) && selected()===document.activeElement && rows().length<=280,'Home across distant pages');
  key(selected(),'End');
  assert(checkVisible(ids(notes.length-1)) && selected()===document.activeElement && rows().length<=280,'End across distant pages');
  await act('earlier-notes');
  assert(rows().length>280 && selected().dataset.noteId===state.selected,'preceding page without losing selection');
  notes.splice(first);
  await refresh();
  starred.add(ids(1)); pinned.add(ids(1));
  selectView('book','b4');
  const row=$('[data-note-id=entry1]');
  assert(row.clientHeight===33&&row.querySelector('strong').clientWidth>=100&&row.querySelector('[aria-label="Read only"]'),'compact name before status');
  assert($('.ln-listfoot details').textContent.includes('Projects / Lake survey / Planning / Field guides / Inspection checklists'),'full notebook path');
  await act('sidebar');
  assert($('.ln-bookrow .selected .clip').clientWidth>=100,'nested notebook visible');
  $('[data-book-id=b4]').click();
  const savedScroll=950;
  results.scrollTop=savedScroll;
  const original=rows().find(el=>el.getBoundingClientRect().top>results.getBoundingClientRect().top+60);
  original.click();
  const before=state.selected;
  query('one survey');
  assert(rows().length===1&&state.selected===ids(2)&&$('.excerpt.match').textContent.includes('Survéy')&&$('.excerpt.match').clientHeight>0,'scope, text across fields and matched passage');
  await act('search-all');
  assert(rows().length===2 && state.view==='all','expand scope');
  await act('search-original');
  assert(rows().length===1 && state.view==='book','restore original scope');
  query('one survey olathe IS:TASK is:pending');
  assert(rows().length===1&&$('.ln-chips').querySelectorAll('button[data-action^="filter-"]').length===2,'tag and multi-filter chips');
  $('.ln-chips [data-action="filter-is:task"]').click();
  assert(!state.query.toLowerCase().includes('is:task')&&state.query.includes('is:pending'),'remove a chip');
  query('has:attachment');assert(rows().length===1&&state.selected===ids(3),'attachments filter');
  query('is:conflict');assert(rows().length===1&&state.selected===ids(4),'conflict filter');
  query('is:pinned is:starred');assert(rows().length===1&&state.selected===ids(1),'combined pin and Quick Access filters');
  notes[3].body='![IMG_4434.png](:/'+'a'.repeat(32)+')';
  query('img_4434.png');assert(rows().length===1&&state.selected===ids(3),'image filename search');
  query('No such note');
  assert(!rows().length && $('.ln-empty').textContent.includes('No results in Inspection checklists') &&
    !results.textContent.trim(),'one contextual empty state');
  $('.ln-empty [data-action=clear-search]').click();
  assert(state.selected===before&&state.view==='book'&&state.book==='b4'&&results.scrollTop===savedScroll,'clear restores selection and scroll');
  query('one survey');
  const saved=window.LotsSearches.put(prefs,'personal',null,'Survey','one survey','book:b4');
  selectView('all');
  openSavedSearch(saved.id);
  assert(state.view==='book'&&state.book==='b4'&&rows().length===1,'scoped shortcut');
  const legacy=window.LotsSearches.put(prefs,'personal',null,'Legacy','one survey');
  openSavedSearch(legacy.id);
  assert(state.view==='all'&&rows().length===2,'legacy shortcut searches entire space');
  const missing=window.LotsSearches.put(prefs,'personal',null,'Unknown','one survey','book:missing');
  assert(!openSavedSearch(missing.id)&&state.view==='all','missing scope rejected');
  ui.render();
  await act('sidebar');
  const unavailable = $('[data-saved-search="'+missing.id+'"]');
  unavailable.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}));
  $('.ln-menu [data-action=remove-search]').click();
  assert($('.ln-dialog p').textContent==='Unknown'&&state.view==='all','remove missing scope without opening it');
  $('.ln-dialog [data-cancel]').click();
  await act('sidebar');
  selectView('all');
  findNote(ids(2));
  selectView('shelf');
  const card = $('.ln-book-card[data-book-id=b4]');
  card.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}));
  assert(state.view==='book' && state.book==='b4' && $('.ln-menu [data-action=trash-book]'),'gallery menu when sidebar hidden');
  key($('.ln-menu button'),'Escape');
  findNote(ids(2));
  const membership = act('memberships');
  const search = $('.org-search');
  search.value='lake inspection';
  search.dispatchEvent(new Event('input'));
  assert(document.querySelectorAll('[data-membership]').length===1 &&
    $('[data-membership=b4] small').textContent.includes('Field guides'),'notebook picker follows the parent path');
  $('.org-done').click();
  await membership;
  api.organization = {preference:async()=>{throw Error('Catalog unavailable');}};
  let failed = false;
  try { await act('pin'); } catch { failed=true; }
  assert(failed && !pinned.has(ids(2)),'failed catalog change does not pin locally');
  api.organization.preference = async()=>{};
  await act('pin');
  query('is:pinned');
  assert(rows().length===2 && state.selected===ids(2),'pin appears in search');
  await act('pin');
  assert(rows().length===1 && state.selected===ids(1),'unpin selects visible note in filtered results');
  selectView('all');
  findNote(ids(2));
  await checkListActions();
  selectView('all');
  findNote(ids(2));
  const trigger = $('[data-action="note-menu"]');
  await act('note-menu',trigger);
  const stale = $('.ln-menu [data-action="trash-note"]');
  let trashed = false;
  api.trashNote=async()=>{trashed=true;};
  state.selected=ids(0);
  stale.click(); await Promise.resolve();
  assert(!trashed && !$('.ln-menu') && $('.ln-toast').textContent.includes('selection changed'),'stale menu cannot trash a different note');
  selectView('pending');
  queue=[]; notes[4].conflict=false; state.lastSync=null;
  await refresh();
  assert($('.ln-empty strong').textContent==='No pending changes','unconfirmed queue');
  state.lastSync=Date.now(); await refresh();
  assert($('.ln-empty strong').textContent==='All changes synced','confirmed queue');
  selectView('all');
  query('one survey');
  const id=state.selected;
  window.callbacks.onChange({id,title:'Day one',body:'New points',markupLanguage:1});
  await refresh();
  assert(state.selected===id&&rows().length===1&&!$('.ln-outside').hidden,'edited note retained outside results');
  notes.find(n=>n.id===id).privacyLocked=true;
  await refresh();
  assert(state.selected!==id&&$('.ln-outside').hidden,'lock removes retained note');
  await act('recover');
  assert(!$('#ln-draft'),'locked draft cannot be recovered from an old notebook');
  const former=notes.find(n=>n.id===id);
  former.privacyLocked=false;
  const originalFilter=window.LotsPrivacy.filterSnapshot;
  window.LotsPrivacy.filterSnapshot = snapshot=>({...snapshot,notes:snapshot.notes.filter(n=>n.id!==id)});
  await refresh();
  await act('recover');
  assert(!$('#ln-draft'),'hidden draft cannot be recovered after moving into locked notebook');
  window.LotsPrivacy.filterSnapshot=originalFilter;
  books.push({id:'shared',title:'Shared',shared:true,shareId:'s'});
  await refresh();
  await act('recover');
  assert($('#ln-draft') && !$('#ln-to option[value=shared]') && $('#ln-to').value===former.notebookId,
    'draft recovery limits destinations to same sharing scope');
  former.protected=true;
  await refresh();
  assert(!$('#ln-draft'),'recovery closes upon loss of access');
  former.protected=false;
  let attempts=0;
  api.saveNote=async (target,changes,revision)=>{
    if (!attempts++) throw Error('Temporary interruption');
    if (target!==id || revision!==former.updatedAt || changes.expectedShare!=='') throw Error('Unexpected retry');
    return revision+1;
  };
  await refresh();
  try { await window.lotsFlushDrafts(); } catch {}
  await act('recover');
  const retry=$('[data-retry-draft]');
  assert(!retry.hidden && $('[data-draft-message]').textContent==='Temporary interruption','temporary save failure offers retry');
  await retry.onclick();
  assert(attempts===2 && !$('#ln-draft'),'retry saves the original without a duplicate');

  // Force an autosave to complete during the snapshot started by closing
  // the tag editor. The stale read cannot win or drop the tag refresh.
  selectView('all');
  query('');
  const edited=notes.find(note=>note.id===state.selected);
  query('Day one');
  const popup=document.createElement('section');
  popup.className='lon-editor';
  popup.innerHTML='<div class="lon-rich" tabindex="0"></div><div data-lon-table-menu></div>';
  document.getElementById('lots-app').append(popup);
  let reached=false;
  popup.firstChild.onkeydown=event=>{event.preventDefault();reached=true;};
  key(popup.firstChild,'Escape');
  assert(reached && state.query==='Day one','workspace Escape swallowed the active table menu');
  popup.lastChild.hidden=true;
  key(popup.firstChild,'Escape');
  assert(!state.query,'hidden table menu blocked the workspace shortcut');
  popup.remove();
  findNote(edited.id);
  const changedBody=edited.body+' after save';
  window.callbacks.onChange({id:edited.id,title:edited.title,body:changedBody,markupLanguage:1});
  const originalSnapshot=api.snapshot;
  api.saveNote=async (target,change,revision)=>{
    assert(target===edited.id,'unexpected autosave target');
    edited.tags=['Fieldwork']; edited.body=change.body; edited.updatedAt=revision+1;
    return edited.updatedAt;
  };
  let reads=0;
  api.snapshot=async()=>{
    const before=await originalSnapshot();
    if (++reads!==1) return before;
    const frozen=before.notes.map(note=>({...note}));
    await window.lotsFlushDrafts();
    return {...before, notes:frozen};
  };
  await refresh();
  api.snapshot=originalSnapshot;
  assert(reads>=2 && $('[data-tag="Fieldwork"]') &&
    state.notes.find(note=>note.id===edited.id).body===changedBody,'autosave dropped a tag refresh or restored a stale body');
  await checkDesktopNotebookTree(ui,assert);
}

// Rebuild the catalog on refresh to check that manual ordering persists
// through a round trip to alphabetical sorting.
async function checkDesktopNotebookTree({act,refresh,selectView,state,prefs},assert) {
  const api=window.notesAPI;
  const $ = selector => document.querySelector(selector);
  const tick = () => new Promise(done => setTimeout(done,10));
  const id = i => i.toString(16).padStart(32,'0');
  const books = ['Archive','Projects','Travel','Birch','Cedar','Maple']
    .map((title,i)=>({id:id(i),title,parentId:i<3?'':id(1)}));
  for (let i=6;i<=13;i++) books.push({
    id:id(i),title:i===13?'Shoreline inspection checklists':'Stage '+i, parentId:id(i===6?3:i-1)
  });
  const notes = [0,13].map((i,j)=>({
    id:id(30+j),notebookId:id(i),title:'Summer report '+j,body:'Field notes',tags:[],markupLanguage:1,
    updatedAt:1000-j,createdAt:1000-j
  }));
  const catalog={catalog:{v:1,t:1}}, writes=[];
  api.snapshot=async()=>({notes,sync:{configured:true},notebooks:[
    ...books,{id:id(20),title:'Catalog',organization:{...catalog}}
  ]});
  api.organization.reorderNotebooks=async (space,parent,previous,ordered)=>{
    writes.push({space,parent,previous,ordered});
    catalog['tree.'+space+'.'+(parent||'root')]={v:ordered.join(','),t:writes.length+1};
  };
  const row = i => $('.ln-bookrow [data-book-id="'+id(i)+'"]');
  prefs.colors = {...prefs.colors,[id(13)]:'teal'};
  const fold = i => $('.ln-bookrow [data-section="'+id(i)+'"]');
  const action = name => $('[data-action="'+name+'"]');
  const press = (el,key,altKey=false) => {
    el.focus();
    el.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,cancelable:true,key,altKey}));
  };
  const type = (field,value) => { field.value=value; field.dispatchEvent(new Event('input',{bubbles:true})); };
  const drawer = async () => { if (!$('.ln-sidebar').offsetWidth) await act('sidebar'); };
  const choose = async (name,i) => {
    await drawer();
    const target = i===undefined ? action('tree-menu') : row(i);
    if (!target) throw Error('No notebook command trigger for '+name);
    target.scrollIntoView({block:'nearest'});
    if (i===undefined) target.click();
    else press(target,'ContextMenu');
    const item=$('.ln-menu [data-action="'+name+'"]');
    if (!item) throw Error('Notebook menu missing '+name);
    item.click();
    await tick();
  };
  await refresh();
  selectView('all');
  await choose('collapse-books');
  assert(fold(1)?.getAttribute('aria-expanded')==='false' && !row(3) && row(2),'collapse notebooks preserves roots');
  press(row(1),'ArrowRight');
  assert(fold(1).getAttribute('aria-expanded')==='true' && row(3) && !row(6) && document.activeElement===row(1),
    'Right expands only the focused notebook');
  press(row(1),'ArrowRight');
  assert(document.activeElement===row(3),'Right descends into the first child');
  press(row(3),'ArrowDown');
  assert(document.activeElement===row(4),'Down skips hidden notebooks');
  press(row(4),'ArrowUp');
  assert(document.activeElement===row(3),'Up visits the previous visible notebook');
  press(row(3),'ArrowLeft');
  assert(document.activeElement===row(1),'Left returns to the parent');
  press(row(1),'ArrowLeft');
  assert(!row(3) && document.activeElement===row(1),'Left collapses the selected branch');
  action('filter-books').click();
  const filter=()=>action('tree-filter');
  assert(filter()?.getAttribute('aria-label') && document.activeElement===filter(),'notebook filter receives focus');
  type(filter(),'CHECKLISTS   shoreline');
  assert(row(13)?.querySelectorAll('mark').length===2 && row(13).querySelector('.ln-cover')?.offsetWidth>=18,
    'multiple notebook words match in any order and keep the cover');
  type(filter(),'shoreline');
  assert(row(1) && row(3) && row(13) && !row(4) && !row(0) && !state.query &&
      document.activeElement===filter() && filter().value==='shoreline','notebook filter keeps only matches and ancestors');
  press(filter(),'ArrowDown');
  assert(document.activeElement===row(13),'Down from the filter skips ancestor rows');
  fold(3).click();
  assert(!row(13) && fold(3).getAttribute('aria-expanded')==='false','filtered results support disclosure');
  action('close-tree-filter').click();
  assert(!row(3) && row(0) && fold(1).getAttribute('aria-expanded')==='false','clearing the filter restores collapsed branches');
  action('filter-books').click();
  type(filter(),'not a notebook');
  assert($('.ln-tree [role=status]')?.textContent && !$('.ln-bookrow'),'empty filter results are announced');
  press(filter(),'Escape');
  assert(row(0) && !row(3) && !filter()?.value && document.activeElement===action('filter-books'),
    'Escape returns focus to the notebook filter button');
  await choose('expand-books');
  const label = row(13).querySelector('.clip');
  const parent = row(13).querySelector('.ln-tree-parent');
  const path = row(13).title || row(13).getAttribute('aria-label') || '';
  assert(label.clientWidth>=100 && path.includes('Projects') && path.includes(books[13].title) &&
    parent?.offsetHeight && parent.textContent.includes('Stage 12') &&
    fold(12).getAttribute('aria-label')?.includes('Stage 12') && fold(12).getAttribute('aria-expanded')==='true' &&
    $('.ln-side-scroll').scrollWidth<=$('.ln-side-scroll').clientWidth+1,'deep notebook names and disclosure remain accessible');
  const count=()=>row(13).querySelector('.count')?.offsetWidth>0;
  const counted=count();
  await choose('tree-counts');
  assert(count()!==counted,'toggle notebook counts');
  await choose('tree-counts');
  assert(count()===counted,'restore notebook counts');
  await choose('collapse-books');
  const search=action('search');
  search.focus();
  type(search,'summer');
  $('[data-note-id="'+notes[1].id+'"]').click();
  await tick();
  await drawer();
  const visible=$('.ln-side-scroll').getBoundingClientRect(), location=row(13)?.getBoundingClientRect();
  assert(row(13)?.classList.contains('ln-revealed') && state.view==='all' && state.selected===notes[1].id &&
    location.top>=visible.top-1 && location.bottom<=visible.bottom+1 &&
    search.value==='summer' && state.query==='summer' && document.querySelectorAll('.ln-row').length===2,
    'opening a result reveals its notebook without replacing the search');
  action('filter-books').click();
  type(filter(),'cedar');
  assert(state.query==='summer' && state.selected===notes[1].id && !row(13),
    'filtering notebook names leaves the active note and result list alone');
  press(filter(),'Enter');
  await tick();
  assert(state.view==='book' && state.book===id(4),'Enter opens the matching notebook');
  selectView('all');
  await choose('expand-books');
  await choose('tree-manual');
  const siblings = () => [...document.querySelectorAll('.ln-bookrow [data-book-id]')]
    .filter(node=>[3,4,5].some(i=>id(i)===node.dataset.bookId)).map(node=>node.dataset.bookId).join();
  const order = (...indexes)=>indexes.map(id).join();
  press(row(4),'ArrowUp',true);
  await tick();
  assert(siblings()===order(4,3,5) && document.activeElement===row(4) && writes[0]?.space==='personal' &&
    writes[0].parent===id(1) && writes[0].previous.join()===order(3,4,5),'Option-Up moves a notebook among its siblings and retains focus');
  press(row(4),'ArrowDown',true);
  await tick();
  assert(siblings()===order(3,4,5),'Option-Down restores sibling order');
  await choose('tree-up',5);
  assert(siblings()===order(3,5,4),'notebook menu moves up');
  await choose('tree-down',5);
  assert(siblings()===order(3,4,5),'notebook menu moves down');
  const drag=async (from,to,after=false) => {
    const dataTransfer=new DataTransfer();
    const source=row(from), target=row(to);
    function send(el,type) {
      const event=new Event(type,{bubbles:true,cancelable:true});
      const box=el.getBoundingClientRect();
      Object.defineProperties(event,{dataTransfer:{value:dataTransfer},clientY:{value:after?box.bottom-1:box.top+1}});
      el.dispatchEvent(event);
      return event.defaultPrevented;
    }
    send(source,'dragstart');
    const accepted=send(target,'dragover');
    const marker=after?'ln-insert-after':'ln-insert-before';
    if (target.classList.contains(marker)!==accepted) throw Error('Incorrect notebook drop marker');
    send(target,'drop');
    send(source,'dragend');
    if (target.classList.contains(marker)) throw Error('Notebook drop left a marker behind');
    await tick();
    return accepted;
  };
  const before=writes.length;
  assert(row(5).draggable && !await drag(5,0) && writes.length===before && siblings()===order(3,4,5),
    'dragging cannot move a notebook to a different parent');
  assert(!await drag(5,4,true) && writes.length===before,'dropping back in place does not write the catalog');
  assert(await drag(5,3) && siblings()===order(5,3,4) && writes.length===before+1,'sibling drag inserts above target');
  assert(await drag(5,3,true) && siblings()===order(3,5,4),'lower half of sibling drag inserts below target');
  await choose('tree-alpha');
  await refresh();
  const saved=writes.length;
  press(row(5),'ArrowUp',true);
  await tick();
  assert(siblings()===order(3,4,5) && !row(5).draggable && writes.length===saved,
    'alphabetical order disables both keyboard and drag reordering');
  await choose('tree-manual');
  await refresh();
  assert(siblings()===order(3,5,4),'manual order survives refresh and switching sort modes');
  await choose('new-subbook',3);
  assert($('#ln-parent')?.value===id(3),'new subnotebook defaults to the chosen parent');
  api.createNotebook=async(title,parentId)=>{ books.push({id:id(18),title,parentId}); return id(18); };
  $('#ln-name').value='New checklist';
  $('.ln-dialog [type=submit]').click();
  await tick();
  assert(books.at(-1).parentId===id(3) && row(18)?.getAttribute('aria-current')==='page','created child is visible and selected');
  await drawer();
  action('new-book').click();
  assert($('#ln-parent')?.value==='','new top-level notebook does not inherit the selection');
  $('.ln-dialog [data-cancel]').click();
}
