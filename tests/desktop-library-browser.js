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
  const row=$('.ln-row[data-note-id=entry1]');
  assert(rows()[0]===row && row.querySelector('strong .ln-i-pinned') && !row.querySelector('.ln-i-starred') &&
    !results.querySelector('.ln-list-group'),'pinned shortcut leads one continuous notebook list');
  assert(row.clientHeight===29&&row.querySelector('strong').clientWidth>=100&&row.querySelector('[aria-label="Read only"]'),'compact name before status');
  assert($('.ln-listfoot details').textContent.includes('Projects / Lake survey / Planning / Field guides / Inspection checklists'),'full notebook path');
  await act('sidebar');
  const fold = i => $('.ln-bookrow [data-section="b'+i+'"]');
  const branch = i => $('.ln-bookrow [data-book-id="b'+i+'"]');
  assert(fold(0).getAttribute('aria-expanded')==='false' && !branch(1),'new tree starts folded');
  for(let i=0;i<4;i++){
    fold(i).click();
    assert(branch(i+1) && !branch(i+2),'one level per disclosure '+i);
  }
  fold(1).click();
  fold(1).click();
  assert(branch(2) && !branch(3),'closing a parent forgets deeper disclosures');
  fold(2).click();
  fold(3).click();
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

  // A background check that starts while a new note is loading must not leave the
  // earlier note open with its title selected for typing.
  const createNote=api.createNote;
  findNote(ids(5)); selectView('book','b4'); window.titleFocused='';
  api.createNote=async(notebookId,title)=>{
    notes.push({id:'fresh',title,body:'',markupLanguage:1,tags:[],notebookId,updatedAt:1,createdAt:1});
    return 'fresh';
  };
  let overtaken, calls=0;
  api.snapshot=async()=>{
    if(++calls===1) overtaken=refresh();
    await new Promise(done=>setTimeout(done,calls===1?5:40));
    return originalSnapshot();
  };
  await act('new-note'); await overtaken;
  assert(calls===2 && state.selected==='fresh' && window.titleFocused==='fresh','an overtaken refresh lost the new note: '+[calls,state.selected,window.titleFocused]);
  // Opening another note in the meantime still wins.
  calls=0; findNote(ids(5));
  const late=refresh('fresh'); findNote(ids(6)); await late; await overtaken;
  assert(state.selected===ids(6),'a late refresh replaced the note opened by the user');
  Object.assign(api,{snapshot:originalSnapshot,createNote});
  selectView('book','b2');
  await act('move-book');
  const parentPicker = $('.lm-tree');
  parentPicker.querySelector('[aria-label="Expand Projects"]').click();
  assert(parentPicker.querySelector('[data-destination=b1]:disabled') &&
      !parentPicker.querySelector('[data-destination=b2]') &&
      !parentPicker.querySelector('[data-destination=b3]'),'current parent and cycle guards');
  parentPicker.querySelector('[data-destination=""]').click();
  assert(!$('.ln-dialog [type=submit]').disabled,'returning a notebook to the top level');
  const filter=parentPicker.querySelector('input');
  filter.value='Unknown'; filter.dispatchEvent(new Event('input'));
  assert($('.ln-dialog [type=submit]').disabled && parentPicker.textContent.includes('No matches'),
      'search cannot submit a hidden previous destination');
  $('.ln-dialog [data-cancel]').click();
  books.push({id:'team',title:'Team',shareId:'share1',shared:true});
  await refresh();
  findNote(ids(5));
  const priorSave=api.saveNote, moves=[];
  api.saveNote=async (...args)=>moves.push(args);
  async function chooseTeam() {
    await act('move');
    const picker=$('.lm-tree');
    assert(picker && picker.textContent.includes('Team · Shared'),'writable shared destination');
    const branch=picker.querySelector('[aria-label="Expand Projects"]');
    assert(branch && !picker.querySelector('[data-destination=b1]'),'move branches start collapsed');
    branch.click();
    assert(picker.querySelector('[data-destination=b1]') && !picker.querySelector('[data-destination=b2]'),'one level at a time');
    const search=picker.querySelector('input');
    search.value='Inspection'; search.dispatchEvent(new Event('input'));
    assert(picker.querySelector('[data-destination=b4]')?.textContent.includes('Projects'),'search through collapsed paths');
    search.value=''; search.dispatchEvent(new Event('input'));
    assert(picker.querySelector('[data-destination=b1]') && !picker.querySelector('[data-destination=b2]'),'search preserves disclosure');
    picker.querySelector('[data-destination=team]').click();
    $('.ln-dialog [type=submit]').click();
    await new Promise(done=>setTimeout(done,30));
    assert($('.ln-dialog').textContent.includes('attachments') && !moves.length,'review before sharing attachments');
  }
  await chooseTeam();
  $('.ln-dialog [data-cancel]').click();
  await chooseTeam();
  $('.ln-dialog [type=submit]').click();
  await new Promise(done=>setTimeout(done,70));
  assert(moves.length===1 && moves[0][1].moveShare==='share1' && moves[0][1].expectedShare==='',
      'only the confirmed move crosses the boundary');
  api.saveNote=priorSave;
}
