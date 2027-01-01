import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {strict as assert} from 'node:assert'
// From the repository root, open about:blank in WebView Shell on a disposable
// LotsNotesAPI35 emulator, then run ANDROID_SERIAL=emulator-5554 node android/tests/editor-webview.mjs.
// No APK installation, account or library connection.
const serial = process.env.ANDROID_SERIAL || ''
assert.match(serial, /^emulator-\d+$/, 'Select a disposable emulator with ANDROID_SERIAL')
const adb=(...a)=>execFileSync((process.env.ANDROID_HOME || process.env.HOME+'/Library/Android/sdk')+'/platform-tools/adb',['-s',serial,...a],{encoding:'utf8',timeout:12000}).trim()
assert.match(adb('emu','avd','name'),/^LotsNotesAPI35\b/)
const pid=adb('shell','pidof','org.chromium.webview_shell')
assert.match(pid,/^\d+$/)
const port=adb('forward','tcp:0','localabstract:webview_devtools_remote_'+pid)
let socket,seq=0
async function js(expression) {
 return new Promise((resolve,reject)=>{
  const id=++seq
  const timer=setTimeout(()=>reject(Error('timeout')),90000)
  socket.onmessage=e=>{
   const m=JSON.parse(e.data)
   if(id!==m.id)return
   clearTimeout(timer)
   if(m.result?.exceptionDetails)reject(Error(m.result.exceptionDetails.exception?.description||m.result.exceptionDetails.text))
   else if(m.error)reject(Error(m.error.message))
   else resolve(m.result.result?.value)
  }
  socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true,userGesture:true,awaitPromise:true}}))
 })
}
try{
 const pages=await(await fetch('http://127.0.0.1:'+port+'/json')).json()
 const target=pages.find(p=>p.url==='about:blank')
 assert.ok(target && pages.length===1, 'Start a fresh WebView Shell at about:blank')
 socket=new WebSocket(target.webSocketDebuggerUrl)
 await new Promise((ok,err)=>{socket.onopen=ok;socket.onerror=err})
 assert.ok(await js("!document.body.childNodes.length && !window.LotsEditor"), 'Restart the test shell to get a blank page')
 console.log(await js('navigator.userAgent'))
 const code=readFileSync('ios/Tests/EditorWebKitChecks.js','utf8')
 const files=code.split('const files = [')[1].split('];')[0].match(/'[^']+'/g).map(f=>f.slice(1,-1))
 const css=['app/editor.css','app/find-replace.css','app/attachments.css','app/table-editor.css','ios/LotsOfNotes/Editor/PhoneWriter.css'].map(f=>readFileSync(f,'utf8')).join('\n')
 await js(`document.head.innerHTML='<meta name="viewport" content="width=device-width,initial-scale=1"><style></style>';document.querySelector('style').textContent=${JSON.stringify(css)};document.body.innerHTML='<main id="lots-app"></main>';window.webkit={messageHandlers:{lotsWriter:{postMessage(){return Promise.resolve(null)}}}};true`)
 for(const f of [...files,'tests/checklist-return-browser.js']) await js(readFileSync(f,'utf8')+'\n;true')
 for(const file of ['android/web/widgets.js','android/tests/widget-browser.js']) await js(readFileSync(file,'utf8')+'\n;true')
 // The app resizes above the keyboard. This shell lets it cover the page, and
 // menus close when their button is covered. Keep the keyboard down.
 await js("document.addEventListener('focusin',e=>{if('inputMode' in e.target)e.target.inputMode='none'},true);true")
 console.log(await js('checkWidgetTasks()'))
 for(const name of ['EditorBehavior','SectionMarkdown','ChecklistReturnBrowser','TableEditBrowser','EditorUndo','LinkEditing','VisualWriter','CodeBlockBrowser']) {
  try{console.log(name,await js('run'+name+'Regression('+(name==='EditorUndo')+')')||'PASS')}
  catch(e){console.error(name,e.message.slice(0,300));process.exitCode=1}
 }
 // Exercise the APK's actual scripts with a memory-only bridge. No package
 // installation or application data is needed for this test.
 const asset = name => execFileSync('unzip',['-p','.build/android/LotsOfNotes.apk','assets/'+name],{encoding:'utf8',maxBuffer:8*1024*1024})
 const html = asset('index.html')
 const shell = html.split('<body>')[1]?.split('</body>')[0]
 assert.ok(shell?.includes('id="lots-app"'))
 await js(`window.frameTest=document.createElement('iframe');document.body.append(frameTest);
    frameTest.contentDocument.body.innerHTML=${JSON.stringify(shell)};
    window.injectTest=source=>{const d=frameTest.contentDocument,s=d.createElement('script');s.textContent=source;d.head.append(s);return true};
    injectTest(\`window.saved={id:'settings'};
      window.records=new Map([['settings',saved]]);
      window.StoragePort={read:after=>JSON.stringify([...records.keys()].sort().filter(k=>k>after).map(k=>records.get(k))),commit:json=>{
        for(const [key,value] of JSON.parse(json)) {
            if(value==null) records.delete(key);
            else records.set(key,JSON.parse(value));
        }
        window.saved=records.get('settings');
        return true;
      }};
      window.Device={call(id,action){
        if(action==='ready')window.didStart=true;
        queueMicrotask(()=>mobile.reply(id,action==='fontFamilies'?['monospace','cursive','serif','sans-serif-condensed']:action==='tasks'?{}:true,null));
      }};\`)`)
 for(const [,file] of html.matchAll(/<script defer src="([^"]+)"/g))await js('injectTest('+JSON.stringify(asset(file))+')')
 const result = await js(`(async()=>{
    const w=frameTest.contentWindow,d=w.document;
    for(let i=0;i<40&&!w.didStart;i++)await new Promise(r=>setTimeout(r,25));
    if(!w.didStart)throw Error('Test startup: '+d.querySelector('#sheet').textContent.slice(0,160));
    w.settings();
    const picker=()=>d.querySelector('select[aria-label=Font]');
    if(!picker() || picker().options.length<7)throw Error('Android settings font catalog');
    if(picker().value!=='Arial'||d.querySelector('.sampleWriting').style.fontSize!=='14px'||
       d.querySelector('.sampleWriting').style.lineHeight!=='1'||d.querySelector('.sampleWriting').lastElementChild.style.marginTop!=='0.5em')
       throw Error('Android writing defaults');
    picker().value='sans-serif-condensed';
    picker().dispatchEvent(new w.Event('change',{bubbles:true}));
    await new Promise(r=>setTimeout(r,100));
    if(w.saved.font!=='sans-serif-condensed'||!w.getComputedStyle(d.querySelector('.sampleWriting')).fontFamily.includes(w.saved.font))
        throw Error('Android writing sample and preference');
    d.querySelector('#sheet').close();
    w.settings();
    if(picker().value!==w.saved.font)throw Error('Android reopened font preference');
    const root=d.documentElement;
    const fields={'Theme':'skin','Notebook tree':'tree','Brightness':'brightness','Accent':'accent',
        'Font':'font','Text size':'size','Line spacing':'leading','Paragraph spacing':'paragraph','Line width':'width','Keep downloaded files':'retention',
        'Typewriter mode':'typewriter','Read first':'readFirst','Download attachments on open':'auto',
        'Wi-Fi only for attachments':'wifiOnly','Background sync':'backgroundSync'};
    let checked=0;
    for(const [label,key] of Object.entries(fields)){
        const control=()=>[...d.querySelectorAll('#sheet [aria-label]')].find(e=>e.getAttribute('aria-label')===label);
        const values=control().options?[...control().options].map(o=>o.value):[true,false];
        for(const value of values){
            const el=control(), field=el.options?'value':'checked';
            el[field]=value;
            el.dispatchEvent(new w.Event('change',{bubbles:true}));
            await new Promise(r=>setTimeout(r,5));
            if(String(w.saved[key])!==String(value))throw Error(label+' did not save '+value);
            const preview=d.querySelector('.sampleWriting').style;
            if((key==='skin'||key==='tree') && root.dataset[key]!==value)throw Error(label+' stale style');
            if(key==='brightness' && value!=='System' && root.classList.contains('night')!==(value==='Dark'))throw Error('Brightness');
            if(key==='accent') {
                // Dark paper needs a lighter shade of the same color.
                const blue=root.style.getPropertyValue('--blue'), night=root.classList.contains('night');
                if(night ? blue===value || value!=='#1462ae' && !blue.includes(value) : blue!==value)throw Error('Accent '+value+' '+blue);
            }
            if(key==='size' && preview.fontSize!==value+'px')throw Error('Size');
            if(key==='leading' && preview.lineHeight!==value)throw Error('Spacing');
            if(key==='paragraph' && d.querySelector('.sampleWriting').lastElementChild.style.marginTop!==value+'em')throw Error('Paragraph spacing');
            if(key==='width' && preview.width!==(value==='Full'?'100%':'85%'))throw Error('Width');
            d.querySelector('#sheet').close();
            w.settings();
            if(control()[field]!==value)throw Error(label+' did not reopen '+value);
            checked++;
        }
    }
    const previous=w.saved;
    const restore=[...d.querySelectorAll('#sheet button')].find(el=>el.textContent==='Restore writing defaults');
    restore.click();
    await new Promise(r=>setTimeout(r,60));
    if(w.saved.font!=='Arial'||w.saved.size!==14||w.saved.leading!==1||w.saved.paragraph!==0.5||
       w.saved.skin!==previous.skin||picker().value!=='Arial')throw Error('Writing reset failed');
    d.querySelector('.undoDefaults button').click();
    await new Promise(r=>setTimeout(r,60));
    if(['font','size','leading','paragraph','width'].some(k=>w.saved[k]!==previous[k]))throw Error('Undo writing reset');
    d.querySelector('#sheet').close();
    injectTest('window.fixture={lib,Library,make}');
    const {lib,Library,make}=w.fixture;
    const parent=await lib.notebook('Fieldwork'), book=await lib.notebook('Hills',parent.id);
    const a=await lib.note(book.id,'Ridge','<p>Café</p>'), b=await lib.note(book.id,'Later','<p>Other</p>');
    await lib.tag(a.id,'ideas');
    await w.setOrg('pin.'+a.id,'1');
    await w.setOrg('star.'+b.id,'1');
    await w.go(book.id);
    const list=()=>Array.from(d.querySelectorAll('#library .entry'));
    if(list().length!==2||!list()[0].querySelector('.notePin')||!list()[0].textContent.includes('Ridge'))
        throw Error('Pinned order in notebook');
    await w.go('quick');
    if(list().length!==1||!list()[0].textContent.includes('Later')||list()[0].querySelector('.notePin'))
        throw Error('Quick Access filtering or unexpected pin');
    await w.go('all','tag:ideas cafe');
    if(list().length!==1||!list()[0].textContent.includes('Ridge'))throw Error('Combined search');
    const reopened=new Library();
    await reopened.init();
    if(reopened.get(a.id).body!==a.body || reopened.ancestors(reopened.get(a.id)).length!==3 ||
        reopened.tags(a.id)[0]?.title!=='ideas'||reopened.org['pin.'+a.id]!=='1'||reopened.org['star.'+b.id]!=='1' ||
        reopened.prefs.width!==w.saved.width)throw Error('Fresh library lost a saved change');
    const INK='[[0,3,100,100,200,200]]';
    const image=make(4,'Scan.png',{mime:'image/png',file_extension:'png'},'','c'.repeat(32));
    await lib.save(image);
    const photo=await lib.note(book.id,'Photo','<p><img src=":/'+image.id+'" alt="Scan" data-lon-framing="1,0,0,500000,500000" data-lon-ink="'+INK+'" data-lon-percent="40"></p>');
    const {sections}=w.mergeSections([photo,a]);
    for(const part of ['src=":/'+image.id+'"','alt="Scan"','data-lon-framing="1,0,0,500000,500000"','data-lon-ink="'+INK+'"','data-lon-percent="40"'])
      if(!sections[0].includes(part))throw Error('Merging notes dropped '+part+' '+sections[0]);
    await w.openNote(a);
    const paper=d.querySelector('#lots-app .lon-page'), area=paper.parentElement;
    const gesture=(type,distance)=>{
        const event=new w.Event(type,{bubbles:true,cancelable:true});
        const y=area.getBoundingClientRect().top;
        Object.defineProperty(event,'touches',{value:distance ? [{clientX:10,clientY:y},{clientX:10+distance,clientY:y}] : []});
        paper.dispatchEvent(event);
    };
    gesture('touchstart',100);
    gesture('touchmove',75);
    gesture('touchend',0);
    if(Number(paper.style.zoom)!==0.75 || d.querySelector('.lon-tools').style.zoom)
        throw Error('Android pinch did not zoom only the note');
    const nested=await lib.note(book.id,'List depth','<ul><li>Parent</li><li>Child</li></ul>');
    await w.openNote(nested);
    const rich=d.querySelector('#lots-app .lon-rich');
    rich.focus();
    w.getSelection().collapse(rich.querySelector('li:last-child').firstChild,2);
    d.dispatchEvent(new w.Event('selectionchange'));
    const indent=d.querySelector('.lon-tools .lon-list-indent'),outdent=d.querySelector('.lon-tools .lon-list-outdent');
    if(indent.hidden||indent.disabled||!outdent.disabled)throw Error('Android list toolbar');
    indent.click();
    await w.flush();
    if(!lib.get(nested.id).body.includes('<ul><li>Child</li></ul>') || outdent.disabled)
        throw Error('Android nested item save');
    outdent.click();
    await w.flush();
    if(rich.querySelector('li ul') || !outdent.disabled)throw Error('Android outdent');
    const team={...make(2,'Team',{share_id:'team',is_shared:'1'}),writableShare:true};
    const denied=make(2,'Read only',{share_id:'denied',is_shared:'1'});
    await lib.save(team,denied);
    const clickMenu=async label=>{
        const btn=[...d.querySelectorAll('#sheet button')].find(btn=>btn.textContent===label);
        if(!btn)throw Error('Missing '+label+' in '+d.querySelector('#sheet').textContent.slice(0,220));
        btn.click();
        await new Promise(r=>setTimeout(r,70));
    };
    w.actions(lib.get(book.id));
    await clickMenu('Move to notebook');
    if(!d.querySelector('#sheet [data-destination=""]') || d.querySelector('#sheet [data-destination="'+book.id+'"]'))
        throw Error('Move notebook top level or cycle guard');
    await clickMenu('Done');
    w.actions(lib.get(nested.id));
    await clickMenu('Move to notebook');
    if(d.querySelector('#sheet').textContent.includes('Read only'))throw Error('Read-only move offered');
    if(d.querySelector('#sheet [data-destination="'+book.id+'"]'))throw Error('Move tree started expanded');
    d.querySelector('#sheet [aria-label="Expand Fieldwork"]').click();
    if(!d.querySelector('#sheet [data-destination="'+book.id+'"]:disabled'))throw Error('Current parent not marked');
    d.querySelector('#sheet [aria-label="Collapse Fieldwork"]').click();
    const search=d.querySelector('#sheet .lm-tree input');
    search.value='Hills';search.dispatchEvent(new w.Event('input'));
    if(!d.querySelector('#sheet .lm-book').textContent.includes('Fieldwork › Hills'))throw Error('Nested path search');
    search.value='';search.dispatchEvent(new w.Event('input'));
    await clickMenu('Team · Shared');
    if(!d.querySelector('#sheet').textContent.includes('attachments'))throw Error('Missing access confirmation');
    await clickMenu('Done');
    if(lib.get(nested.id).f.parent_id!==book.id)throw Error('Cancelled move committed');
    injectTest("prefs.connected=true;prefs.upload=true;verifyTarget=async()=>{};server.grants=async()=>new Set(['team']);scheduleSync=()=>window.moveScheduled=true");
    w.actions(lib.get(nested.id));
    await clickMenu('Move to notebook');
    await clickMenu('Team · Shared');
    await clickMenu('Move note');
    if(!w.moveScheduled || lib.get(nested.id).f.share_id!=='team')throw Error('Shared move or upload scheduling');
    const afterMove=new Library();
    await afterMove.init();
    if(afterMove.get(nested.id).f.parent_id!==team.id)throw Error('Move did not persist');
    frameTest.remove();
    return 'PASS Android shared move, cancellation, reopening, list depth, settings font selection, preview and reopening (memory bridge), '+checked+' preference choices, restore and undo, nested notebooks, a merge that keeps photo edits, pins, Quick Access, combined search and library reload';
 })()`)
 console.log(result)
}finally{socket?.close();adb('forward','--remove','tcp:'+port)}
