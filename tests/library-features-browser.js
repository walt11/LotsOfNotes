// Executed by mac_smoke.py in a fresh, disposable profile.
async function verifyLibraryFeatures() {
  const api=window.notesAPI;
  const all=selector=>[...document.querySelectorAll(selector)];
  const first=selector=>document.querySelector(selector);
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const assert=(test,message)=>{if (!test) throw Error(message);};
  async function wait(predicate,message) {
    for(let attempt=0;attempt<120;attempt++) {
      if(await predicate()) return;
      await pause(80);
    }
    throw Error(message);
  }
  async function click(selector) {
    await wait(()=>all(selector).some(el=>el.getClientRects().length && !el.disabled),'No available '+selector);
    all(selector).find(el=>el.getClientRects().length && !el.disabled).click();
    await pause(80);
  }
  const action=name=>click('[data-action="'+name+'"]');
  const home=await api.createNotebook('Inbox');
  const a=await api.createNote(home,'Forest','<p>Fir trees</p>',2);
  const b=await api.createNote(home,'Water','<p>Reed beds</p>',2);
  await api.changeTag(a,{title:'outdoors'},true);
  await api.organization.preference('published.'+a,'1'); // disposable metadata only
  window.dispatchEvent(new Event('focus'));
  await click('.ln-bookrow [data-book-id="'+home+'"]');
  const rows=()=>all('.ln-row[data-note-id]');
  await wait(()=>rows().length===2,'Expected two new notes');
  const [source,target]=rows(), transfer=new DataTransfer();
  source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:transfer}));
  target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));
  await wait(()=>rows()[0]?.dataset.noteId===target.dataset.noteId,'Manual drag');
  await click('.ln-row[data-note-id="'+a+'"]');
  await action('note-menu');await action('organize-note');await action('combine-notes');
  await click('.ln-merge-rows input:not(:checked)');
  const preview=()=>first('.ln-merge-rows + details pre').textContent;
  const old=preview();
  assert(old.includes('Fir trees') && old.includes('Reed beds'),'Merge preview missing bodies');
  await click('.ln-merge-rows > div:last-child button:first-child');
  assert(preview()!==old,'Reordering did not update merge preview');
  await click('.ln-dialog [data-cancel]');
  async function batch(mode) {
    await action('library-menu');
    await action('batch-tags');
    const form=first('.ln-dialog');
    form.elements.mode.value=mode;
    if(mode==='add') form.elements.name.value='research';
    else form.elements.old.value='research';
    if(mode==='remove') {
      form.elements.mode.value='delete';
      form.elements.mode.dispatchEvent(new Event('change'));
      assert(!form.querySelector('[name=ids]') && form.querySelector('[data-tag-rows] h3'),'Bulk deletion must show groups without checkboxes');
      form.elements.mode.value=mode;
      form.elements.mode.dispatchEvent(new Event('change'));
      assert([...form.querySelectorAll('[name=ids]')].map(el=>el.value).sort().join() === [a,b].sort().join(),'Remove must only show matching notes');
    }
    for(const box of form.querySelectorAll('[name=ids]')) box.checked=[a,b].includes(box.value);
    form.requestSubmit();
    await wait(()=>!form.isConnected,'Batch tag '+mode);
  }
  await batch('add');
  const notes=async()=> (await api.snapshot()).notes.filter(n=>[a,b].includes(n.id));
  assert((await notes()).every(n=>n.tags.includes('research')),'Batch tag assignment');
  for (const [query,count] of [['is:uncategorized',2],['is:today',2],['tag:outdoors tag:research',1],['is:published',1],['is:untagged',0],['',2]]) {
    const search=first('[data-action=search]');
    search.value=query; search.dispatchEvent(new Event('input',{bubbles:true}));
    await pause(250);
    await wait(()=>rows().length===count,'Filter '+query);
  }
  await batch('remove');
  const updated=await notes();
  assert(updated.every(n=>!n.tags.includes('research')) && updated.find(n=>n.id===a).tags.includes('outdoors'),'Unrelated tags changed');
  await action('new-smart');
  first('#ln-search-name').value='Outdoor notes';
  first('#ln-saved-query').value='tag:outdoors';
  first('.ln-dialog').requestSubmit();
  await wait(()=>all('[data-saved-search]').some(b=>b.textContent.includes('Outdoor notes')),'Smart notebook missing');
  await wait(()=>rows().length===1,'Incorrect smart notebook membership');
  const shortcut=all('[data-saved-search]').find(b=>b.textContent.includes('Outdoor notes'));
  assert(shortcut.querySelector('small')?.textContent===String(rows().length),'Smart notebook count differs from results');
  await click('.ln-row[data-note-id="'+a+'"]');
  await action('note-menu');await action('sync-activity');
  assert(first('.ln-dialog').textContent.includes('Last edit'),'Missing sync activity');
  await click('.ln-dialog [type=submit]');
  const comparison=window.LotsConflict.changesView({title:'Old',body:'<p>Example</p>'},{title:'New',body:'<p>After</p>'},'Saved');
  assert(comparison.textContent.includes('Example') && comparison.textContent.includes('After') && !comparison.querySelector('p p'),'Comparison omitted edits');
  return 'PASS: smart notebooks, activity, version comparison, drag ordering, merge preview and reordering, batch tags and five search filters.';
}
