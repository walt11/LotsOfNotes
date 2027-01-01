// Run from the project root with osascript -l JavaScript tests/desktop-browser.js.
// Exercise the real workspace, draft manager, controls and stylesheet in a
// headless WebKit view. The model is in memory and no Joplin profile opens.
ObjC.import('AppKit')
ObjC.import('WebKit')
ObjC.import('Foundation')
function run(){
 const a=$.NSApplication.sharedApplication, view=$.WebView.alloc.initWithFrame($.NSMakeRect(0,0,720,440))
 const win=$.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer($.NSMakeRect(0,0,720,440),1,2,false)
 win.setContentView(view)
 const execute=code=>ObjC.unwrap(view.stringByEvaluatingJavaScriptFromString(code))
 const read=p=>ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError('app/'+p,$.NSUTF8StringEncoding,null))
 const css=read('style.css').replace(/@import[^;]+;/g,'')+read('writing-settings.css')+read('move-tree.css')
 view.mainFrame.loadHTMLStringBaseURL('<!doctype html><style>'+css+'</style><body>Test</body>',$())
 function wait(ms){const start=Date.now();while(Date.now()-start<ms)$.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(.03))}
 const readyBy=Date.now()+15000
 while(execute('document.body?.textContent')!=='Test' && Date.now()<readyBy) wait(50)
 if(execute('document.body?.textContent')!=='Test') throw Error('WebKit did not load the test document')
 // Load the actual font catalog and CSS serializer before stubbing the mounted editor.
 execute(read('editor.js'))
 execute(`window.results=[];window.onerror=(msg,url,line)=>{results.push('err '+msg+' '+line)};
 console.warn=(...args)=>results.push(args.join(' '));
 const storage=new Map();
 Object.defineProperty(window,'localStorage',{value:{
   get length(){return storage.size},key(i){return [...storage.keys()][i]??null},
   setItem(k,v){storage.set(String(k),String(v))},getItem(k){return storage.get(String(k))??null},
   removeItem(k){storage.delete(String(k))}
 }});
 const F='1234abbcf', no=()=>{}, yes=()=>true,empty=()=>({}),stub=()=>({refresh:no,close:no,open:no,setStatus:no,clear:no});
 const notes=['one','two','three','four'].map((title,id)=>({id:'note'+id,title,body:title,markupLanguage:1,tags:[],notebookId:F,updatedAt:1000+id,createdAt:900,protected:id===3,readOnly:id===3||id===2,conflict:id===2}));
 window.notesAPI={conflictBase:async()=>null,ready:Promise.resolve(),snapshot:async()=>({sync:{configured:true},notebooks:[{id:F,title:'Fixture'}],notes}),viewAttachments:no,configureCache:no,saveNote:async(id,data)=>{results.push('saved '+id);return 1900},sync:async()=>results.push('synced')};
 window.LotsEditor={mount:(host,cb)=>{window.callbacks=cb;return {...stub(),focusTitle:()=>{window.titleFocused=document.querySelector('.ln-row.selected')?.dataset.noteId}}}};
 window.LotsPrivacy={canAccessNote:yes,canAccessFolder:yes,filterSnapshot:v=>v,rendered:no,isProtected:no,status:()=>({notes:[],folders:[]}),isNoteProtected:no};
 window.LotsTemplates={folderIds:async()=>[]};
 window.LotsInspector={mount:stub};
 window.LotsCovers={open:()=>({ready:Promise.resolve(),image:no,original:no})};window.LotsClipper={start:no};`)
 for (const script of ['tutorial.js','move-tree.js','saved-searches.js','organization.js','library-state.js','popovers.js','find-replace.js','conflict-compare.js','writing-settings.js','app.js']) {
    let code=read(script)
    if(script==='app.js') code=code.replace('  boot()','  window.testUI={modal,render,notify,backupAdvice,act,refresh,selectView,state,get prefs(){return prefs},findNote,openSavedSearch,starred,pinned};boot()')
    const error=execute('try{(0,eval)('+JSON.stringify(code)+');"ok"}catch(e){String(e)}')
    if(error!=='ok')throw Error(script+': '+error)
 }
 execute(read('../tests/desktop-library-browser.js'))
 const started = Date.now()
 while (execute('document.getElementById("lots-app")?.dataset.ready') !== 'true' && Date.now()-started < 3000) wait(40)
 execute(`(async()=>{
 const {act,modal,state,render,selectView}=testUI;
 const $=q=>document.querySelector(q), assert=(v,name)=>{if(!v)throw Error(name);results.push(name)}
 assert($('#lots-app').dataset.ready,'ready')
 let undone=false
 testUI.notify('Note moved',async()=>{undone=true})
 testUI.notify('Link copied')
 $('.ln-undo button').click()
 assert(undone && $('.ln-toast').textContent==='Link copied','filing undo independent of other notices')
 const advice=testUI.backupAdvice(new Error('Attachment unavailable. /private/library/secret'))
 assert(advice.includes('download') && !advice.includes('secret'),'backup advice avoids local paths')
 const tagCalls=[]
 window.notesAPI.changeTag=async id=>{
   tagCalls.push(id)
   if(tagCalls.length===2) throw Error('Temporary interruption')
 }
 await act('batch-tags')
 const tagForm=$('.ln-dialog')
 tagForm.elements.name.value='research'
 for(const box of tagForm.querySelectorAll('[name=ids]')) box.checked=true
 tagForm.requestSubmit()
 const settleTag=async predicate=>{
    for(let i=0;i<80&&!predicate();i++) await new Promise(resolve=>setTimeout(resolve,20))
    return predicate()
 }
 assert(await settleTag(()=>tagForm.querySelector('[type=submit]').textContent==='Retry remaining' && !tagForm.querySelector('[type=submit]').disabled),'batch shows retry')
 const expectedMessage=results.indexOf('[LotsOfNotes] Temporary interruption')
 assert(expectedMessage>=0,'batch reports the simulated failure')
 results.splice(expectedMessage,1)
 assert(tagForm.querySelector('[data-tag-result]').textContent.includes('Completed 1 · Failed 1'),'partial batch receipt')
 tagForm.requestSubmit()
 assert(await settleTag(()=>!tagForm.isConnected) && tagCalls.length===3 && tagCalls[2]===tagCalls[1],'retry skips completed notes')
 delete window.notesAPI.changeTag
 await act('settings')
 $('.ln-settings-panel [data-page=privacy]').click()
 const manage=$('[data-open=privacy-settings]')
 manage.focus();manage.click()
 const lockDialog=$('.ln-dialog'), inner=$('.ln-dialog [data-cancel]')
 const bounds=inner.getBoundingClientRect()
 assert($('.ln-settings-overlay').inert && lockDialog.contains(document.elementFromPoint(
    bounds.left+bounds.width/2,bounds.top+bounds.height/2)), 'access controls above settings')
 inner.click()
 assert(!$('.ln-settings-overlay').inert && document.activeElement===manage,'return to privacy controls')
 $('.ln-settings-panel [data-close]').click()
 assert(!$('.ln-settings-overlay') && !$('.ln-titlebar').inert,'release main workspace')
 selectView('book',F)
 assert($('[data-book-id]').getAttribute('aria-current')==='page','active notebook')
 assert(!$('.ln-sidebar').offsetWidth&&$('.ln-list').offsetWidth>=220,'drawer preserves name width')
 for(const q of ['[data-note-id=note0]','[data-book-id]']){
   if(q==='[data-book-id]')await act('sidebar')
   $(q).focus();render();assert(document.activeElement===$(q),'retained '+q)
 }
 assert($('.ln-sidebar').offsetWidth >= 220,'readable notebook drawer')
 $('[data-book-id]').click()
 assert(!$('.ln-sidebar').offsetWidth,'drawer closed on notebook selection')
 const root=$('#lots-app')
 root.style.setProperty('--sidebar-width','330px')
 root.style.setProperty('--list-width','490px')
 assert($('.ln-editorpane').getBoundingClientRect().width >= 360,'minimum editor width')
 await act('reset-layout')
 const handle=$('[data-resize=list]')
 handle.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))
 assert(+handle.getAttribute('aria-valuenow')===360 && $('.ln-editorpane').clientWidth===360,'clamped')
 act('search-spaces')
 assert($('#ln-space-matches').options.length===3,'accessible search')
 $('.ln-dialog [data-cancel]').click();
 let finish,count=0;
 modal('Import','<details><summary>Files</summary><input name="hidden"></details>','Import',()=>new Promise(done=>finish=done),{onStop:()=>count++})
 const submit=$('.ln-dialog [type=submit]');submit.focus();submit.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}))
 assert(document.activeElement===$('summary'),'focus disclosure')
 submit.click();$('.ln-dialog [data-cancel]').click();$('.ln-dialog [data-cancel]').click();
 assert(count===1 && !!$('.ln-dialog'),'request cancellation');finish();await Promise.resolve();
 assert(!$('.ln-dialog'),'dismiss after stopping')
 callbacks.onChange({id:'note0',title:'one',body:'new',markupLanguage:1})
 await act('sync')
 assert(results.slice(-2).join(',')==='saved note0,synced','draft before sync')
 const previousSuccessfulSync=state.lastSync
 state.pendingCount=1
 state.sync.failed=true
 state.sync.error='The server returned HTTP 503. Retry when it is available.'
 render()
 await act('sync-status')
 assert($('.ln-sync-info').textContent.includes('Saved on this Mac · Upload paused') &&
       $('.ln-sync-info').textContent.includes('503') && $('.ln-sync-info small').textContent.includes('Last successful sync') &&
       $('[data-sync-option=sync]').textContent==='Retry sync','recovery distinguishes upload and local commit')
 state.sync.running=true
 render()
 assert($('[data-sync-option=sync]').disabled && $('.ln-sync-info strong').textContent==='Sync in progress','live retry status')
 state.sync={configured:true}
 state.pendingCount=0
 render()
 assert(!$('.ln-sync-info').textContent.includes('503') && !$('[data-sync-option=sync]').disabled && previousSuccessfulSync===state.lastSync,'resolved sync display')
 $('.ln-dialog [type=submit]').click()

 window.LotsExport={portable:async spec=>spec.noteId?'Example.md':'Notebook'}
 await act('export-portable')
 assert($('.ln-toast').textContent.includes('Notebook'),'portable export status')
 window.notesAPI.renderMarkdown=html=>html;window.LotsEditor.previewFragment=html=>html
 window.LotsInspector.paragraphsOf=html=>[html]
 window.notesAPI.referenceIds=row=>row.id==='note2'?['resource']:[]
 window.notesAPI.permittedResource=async()=>({title:'Sample.pdf'})
 notes[2].conflictOriginalId='note1'
 notes[2].canManageConflict=true
 notes[2].body='<img src=none>'
 selectView('conflicts')
 await act('keep-both');await Promise.resolve();await Promise.resolve()
 const view=$('.ln-comparison')
 assert(view && view.textContent.includes('two') && !view.querySelector('img'),'safe comparison')
 assert(view.textContent.includes('Sample.pdf'),'file names')
 assert(view.querySelector('.ln-review-files').textContent.includes('Added') &&
        view.querySelectorAll('[data-change]').length===2,'separate file and text comparison')
 const first=$('[data-compare-index]').textContent
 $('[data-next-change]').click()
 assert(first!==$('[data-compare-index]').textContent && view.querySelector('.ln-active-change').textContent.includes('Removed'),'next paragraph change')

 const merge=$('.ln-dialog [name="merge-copy"]')
 assert(merge&&!merge.checked,'default keep both')
 merge.click()
 assert($('.ln-dialog [type=submit]').textContent==='Create merged copy','optional merged third copy')
 $('.ln-dialog [data-cancel]').click()
 notes[2].conflictOriginalId='note3'
 await act('keep-both')
 assert(!$('.ln-dialog [name="merge-copy"]'),'unavailable originals cannot be merged')
 assert($('.ln-comparison').textContent.includes('unavailable')&&!$('.ln-comparison').textContent.includes('four'),'protected original hidden')
 $('.ln-dialog [data-cancel]').click()
 await runDesktopLibraryRegression(testUI,assert)
 results.push('finished')
 })().catch(e=>results.push(String(e)+' '+e.stack))`)
 const deadline = Date.now()+6500
 while (execute('results.includes("finished")') !== 'true' && Date.now()<deadline) wait(40)
 const results=JSON.parse(execute('JSON.stringify(results)'))
 if (!results.includes('finished') || results.some(value=>/err|Error|warn/i.test(value))) throw Error(results.join(' · '))
 return 'PASS: '+results.slice(0,-1).join(', ')
}
