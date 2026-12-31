// Run from the project root using osascript -l JavaScript tests/settings-browser.js.
// These WebKit views are local test documents. No preferences or accounts are opened.
ObjC.import('AppKit');
ObjC.import('WebKit');
ObjC.import('Foundation');
function run() {
  const app=$.NSApplication.sharedApplication;
  const read = name => ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError((name==='vendor/marked.min.js'?'ios/LotsOfNotes/Editor/Vendor/marked.min.js':'app/'+name),$.NSUTF8StringEncoding,null));
  function check(html,files,tests) {
    const rect=$.NSMakeRect(0,0,720,480);
    const view=$.WebView.alloc.initWithFrame(rect), win=$.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(rect,1,2,false);
    win.setContentView(view);
    const run=code=>ObjC.unwrap(view.stringByEvaluatingJavaScriptFromString(code));
    const tick=()=>$.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(.04));
    view.mainFrame.loadHTMLStringBaseURL(html,$());
    const start=Date.now();
    while (run('!!document.getElementById("lots-app")')!=='true' && Date.now()-start<2000) tick();
    run(`window.errors=[];window.onerror=m=>errors.push(m);
      window.writerBridge={receive:handler=>window.receiveNote=handler,send:()=>{throw Error('Unexpected note edit')}};
      window.lotsAccountRuntime={settings:{value:key=>key==='sync.interval'?300:''},
           syncInfo:{getEncryptionEnabled:()=>false},share:{enabled:false}};
      window.notesAPI={ready:Promise.resolve()};`);
    for(const file of files) {
      const status=run('try{(0,eval)('+JSON.stringify(read(file))+');"ok"}catch(e){String(e)}');
      if(status!=='ok')throw Error(file+': '+status);
    }
    run(`window.output=[];window.q=s=>document.querySelector(s);
      window.assert=(ok,msg)=>{if(!ok)throw Error(msg);output.push(msg)};
      (`+tests.toString()+`)().catch(e=>errors.push(String(e))).finally(()=>window.done=true)`);
    while (run('window.done')!=='true' && Date.now()-start<4500) tick();
    if (run('window.done')!=='true' || run('errors.length')!=='0') throw Error(run('JSON.stringify({errors,output})'));
    return run('output.join(", ")');
  }
  const styles = names=>names.map(n=>'<style>'+read(n+'.css').replace(/@import[^;]+;/g,'')+'</style>').join('');
  const settings=check('<!doctype html>'+styles(['editor','style','account','writing-settings'])+
      '<main id="lots-app"><button id="invoker">Settings</button></main>',
      ['account.js','editor.js','writing-settings.js'],async function(){
    const root=q('#lots-app'), trigger=q('#invoker');trigger.focus();
    let prefs, updates=0;
    const values={get:()=>prefs,save:v=>prefs=v,hasDraft:()=>false,onAccountChange:()=>updates++};
    let requests = [];
    values.updates=()=>new Promise((resolve,reject)=>requests.push({resolve,reject}));
    const settings=LotsWritingSettings.mount(root,values);
    settings.open();
    const panel=q('.ln-settings-panel'), page=name=>q('[data-page="'+name+'"]').click();
    const change=(key,value)=>{
      const input=q('[data-pref="'+key+'"]');input.value=value;
      input.dispatchEvent(new Event('input',{bubbles:true}));
    };
    const settle=()=>new Promise(r=>setTimeout(r,30));
    assert(trigger.inert && root.dataset.measure==='automatic','default Focus measure');
    assert(q('#ln-writing-font').value==='Arial' && root.style.getPropertyValue('--writing-size')==='14px' &&
      root.style.getPropertyValue('--writing-leading')==='1' && root.style.getPropertyValue('--writing-paragraph')==='0.5em','writing defaults');
    LotsFonts.set(['Courier New','Zapfino','Courier New','.Hidden']);
    window.dispatchEvent(new Event('lots-fonts-ready'));
    assert(q('#ln-writing-font').options.length===7,'enabled families and presets');
    change('font','Courier New');
    assert(prefs.font==='Courier New' && root.style.getPropertyValue('--writing-font').includes('Courier New'),'custom writing family');
    page('updates');
    requests[0].reject(Error('offline'));
    await settle();
    assert(!q('[data-check]').disabled && q('[data-check]').textContent==='Retry','updates recover after initial failure');
    q('[data-check]').click();
    page('writing');page('updates');
    requests[2].resolve({enabled:true,version:'1',build:1,message:'Up to date'});
    await settle();
    requests[1].reject(Error('old request'));
    await settle();
    assert(q('[data-update-status]').textContent==='Up to date','stale update error ignored');
    page('writing');
    change('lineLength','3');
    assert(root.style.getPropertyValue('--writing-max')==='600px','custom width');
    change('lineLength','17');change('font','serif');page('appearance');change('appearance','dark');change('theme','sage');
    assert(root.dataset.measure==='custom'&&root.dataset.appearance==='dark'&&root.dataset.theme==='sage','explicit full width and theme');
    const surfaces=new Set();
    for(const skin of ['journal','studio','terminal','editorial','blueprint']){
      change('skin',skin);
      const sample=q('.ln-skin-sample');
      assert(prefs.skin===skin && root.dataset.skin===skin && sample.offsetHeight,'theme '+skin);
      surfaces.add(getComputedStyle(sample).backgroundColor);
    }
    assert(surfaces.size===5,'distinct dark surfaces');
    for (const tree of ['minimal','premium','explorer','native','color']) {
      change('tree',tree);
      assert(prefs.tree===tree && root.dataset.tree===tree && root.dataset.skin==='blueprint','tree '+tree);
    }
    page('backups');
    assert(q('[data-open="library-backups"]').offsetHeight && q('[data-open="backup-now"]').hidden,
      'automatic backups start off until configured');
    page('sync');await settle();
    const password=q('input[type=password]');
    assert(password && panel===q('.ln-settings-panel') && q('[data-section=sync]')===null,'inline sync form');
    password.value='temporary input';page('sharing');await settle();
    assert(!password.value&&!password.isConnected&&updates===1,'clear password on category change');
    assert(q('.la-body .la-primary') && q('.la-body .la-primary').offsetHeight,'disconnected account route');
    q('.la-body .la-primary').click();await settle();
    assert(q('[aria-current=page]').dataset.page==='sync','return from Sharing to Sync');
    page('import');q('[data-close]').click();
    assert(!trigger.inert&&!panel.isConnected,'settings dismissed');
    settings.open();
    assert(q('[aria-current=page]').dataset.page==='import','last category retained');
    page('appearance');
    const shift=q('[data-pref=horizontalScroll]');
    shift.value='true';shift.dispatchEvent(new Event('input',{bubbles:true}));
    q('[data-reset-appearance]').click();
    assert(prefs.horizontalScroll && prefs.skin==='classic','appearance reset must preserve scrolling');
    q('[data-undo-reset]').click();
    assert(prefs.skin==='blueprint' && prefs.tree==='color','undo appearance');
    page('recovery');q('[data-route=backups]').click();
    assert(q('[aria-current=page]').dataset.page==='backups','recovery links to backups');
    page('writing');q('[data-reset]').click();
    assert(prefs.autoWidth&&prefs.font==='Arial'&&prefs.size===14&&prefs.leading===1&&prefs.paragraph===0.5&&prefs.theme==='sage'&&prefs.skin==='blueprint'&&prefs.tree==='color','reset leaves appearance alone');
    // Change each writing and appearance preference through the real control,
    // discard the panel and reconstruct it from the saved preferences.
    for(const original of Array.from(root.querySelectorAll('[data-pref]'))) {
      const key=original.dataset.pref;
      const field=original.type==='checkbox'?'checked':'value';
      const input=()=>q('[data-pref="'+key+'"]');
      const choices=original.options ? Array.from(original.options,o=>o.value) :
        field==='checked' ? [true,false] : [original.min,original.max];
      for(const value of choices){
        input()[field]=value;
        input().dispatchEvent(new Event('input',{bubbles:true}));
        assert(String(prefs[key])===String(value),'save '+key+' '+value);
        q('[data-close]').click();
        settings.open();
        assert(input()[field]===value,'reopen '+key+' '+value);
      }
    }
    page('sync');await settle();
    window.dispatchEvent(new Event('lots-privacy-change'));
    assert(!q('.ln-settings-panel')&&!q('input[type=password]'),'privacy cleanup');
  });
  const detached=read('detached.html');
  const files=Array.from(detached.matchAll(/<script src="([^"]+)"/g),match=>match[1]);
  const markup=detached.replace(/<script[^>]*><\/script>/g,'').replace(/<meta http-equiv[^>]*>/g,'')
    .replace(/<link rel="stylesheet" href="([^"]+)\.css">/g,(_,file)=>styles([file]));
  const secondary=check(markup,files,async function(){
    const writing={font:'serif',lineLength:3,size:18,theme:'plum',appearance:'dark'};
    receiveNote({id:'a'.repeat(32),title:'Travel journal',body:'<p>Plan 🎯 • Budget</p>',markupLanguage:2,writing});
    const rich=q('.lon-rich');
    assert(q('.lon-title').value==='Travel journal' && rich.textContent.includes('Budget'),'detached note');
    assert(getComputedStyle(rich).fontFamily.includes('Georgia') && rich.offsetWidth===576,'detached type and measure');
    assert(document.body.dataset.appearance==='dark'&&document.body.dataset.theme==='plum','detached colors');
    assert(q('.lon-words').textContent==='2 words','shared word segmentation');
    const more=q('[data-writer-action=more]');
    more.click();
    assert(q('.lon-format-menu')&&!q('[data-writer-action=internal-link]')?.offsetWidth &&
        !q('[data-writer-action=attach]')?.offsetWidth&&!q('[data-writer-action=formula]')?.offsetWidth,'unsupported actions omitted');
    receiveNote({action:'writing-settings',writing:{...writing,font:'mono',appearance:'light'}});
    assert(getComputedStyle(rich).fontFamily.includes('mono')&&document.body.dataset.appearance==='light'&&rich.textContent.includes('Budget'),'live preference changes');
    more.click();
    const saved=[];
    writerBridge.send=snapshot=>saved.push(snapshot.body);
    Object.defineProperty(navigator,'clipboard',{value:{readText:async()=>'**Fresh paste**'},configurable:true});
    rich.focus();
    getSelection().collapse(rich.querySelector('p'),1);
    receiveNote({action:'writer:paste-markdown'});
    for(let i=0;i<60&&!saved.at(-1)?.includes('Fresh paste');i++) await new Promise(resolve=>setTimeout(resolve,50));
    assert(saved.at(-1)?.includes('Fresh paste') && rich.querySelector('strong')?.textContent==='Fresh paste' &&
           rich.textContent.split('Budget').length===2,'detached paste parses new Markdown');
    receiveNote({action:'writer:h3'});
    assert(rich.querySelector('h3'),'detached Format menu routed to editor');
  });
  return 'PASS '+settings+', '+secondary;
}
