// From repository root: osascript -l JavaScript ios/Tests/EditorWebKitChecks.js
// Use native WebKit on macOS for the phone's shared JS, DOM and editing history.
ObjC.import('AppKit');
ObjC.import('WebKit');
ObjC.import('Foundation');

function run() {
    const app = $.NSApplication.sharedApplication;
    const view = $.WebView.alloc.initWithFrame($.NSMakeRect(0,0,390,720));
    const win = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer($.NSMakeRect(0,0,390,720),1,2,false);
    win.setContentView(view);
    const execute = code => ObjC.unwrap(view.stringByEvaluatingJavaScriptFromString(code));
    const tick = () => $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(.03));
    view.mainFrame.loadHTMLStringBaseURL('<!doctype html><main id="lots-app"></main>',$());
    const start = Date.now();
    while (execute('!!document.getElementById("lots-app")') !== 'true' && Date.now()-start < 3000) tick();
    for (const file of ['app/editor.css','app/find-replace.css','app/attachments.css','app/table-editor.css','ios/LotsOfNotes/Editor/PhoneWriter.css']) {
        const text = ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(file,$.NSUTF8StringEncoding,null));
        execute('(()=>{const style=document.createElement("style");style.textContent='+JSON.stringify(text)+';document.head.append(style);})()');
    }
    execute(`window.events=[]; window.webkit={messageHandlers:{lotsWriter:{postMessage(message){
        window.events.push(message);
        return Promise.resolve(null);
    }}}};`);
    const files = ['ios/LotsOfNotes/Editor/Vendor/marked.min.js','ios/LotsOfNotes/Editor/Vendor/katex.min.js',
        'app/markdown.js','tests/section-markdown-browser.js','tests/editor-behavior-browser.js','app/popovers.js','app/inspector.js','app/formula.js','app/xps.js','app/vendor/amr-core.min.js','app/media.js','app/attachments.js','app/table-editor.js',
        'app/vendor/highlight.min.js','app/code-syntax.js','app/find-replace.js','app/editor.js',
        'ios/LotsOfNotes/Editor/PhoneWriter.js','tests/table-edit-browser.js','tests/attachment-tail-browser.js','tests/code-block-browser.js','tests/text-color-browser.js','tests/editor-protection-browser.js',
        'tests/link-editing-browser.js','tests/editor-undo-browser.js','tests/visual-writer-browser.js'];
    for (const file of files) {
        const source = $.NSString.stringWithContentsOfFileEncodingError(file,$.NSUTF8StringEncoding,null);
        if (!source) throw Error('File unavailable: '+file);
        execute(ObjC.unwrap(source));
    }
    execute(`(async()=>{
        const assert=(v,message)=>{if(!v)throw Error(message)};
        const id='1'.repeat(32), markup='## A field note\\n\\n**Bold** $x^2$.\\n\\n- [x] Done\\n\\n|A|B|\\n|-|-|\\n|X|Y|';
        phoneWriter.open({id,title:'Field note',body:markup,markupLanguage:1,readOnly:false,generation:'check'});
        await new Promise(done=>setTimeout(done,10));
        const rich=document.querySelector('.lon-rich'),title=document.querySelector('.lon-title');
        assert(rich.isContentEditable && rich.querySelector('h2')?.textContent==='A field note' &&
            rich.querySelector('strong') && rich.querySelector('math') && rich.querySelector('table') && rich.querySelector('input[type=checkbox]'),
            'Phone Markdown render or writable state');
        const tools = document.querySelector('.lon-tools');
        const picker = tools.querySelector('.lon-style');
        const compactStyle = getComputedStyle(picker.parentElement, '::before');
        assert(compactStyle.textAlign==='center' && compactStyle.paddingLeft===compactStyle.paddingRight &&
            compactStyle.alignItems==='center', 'Off-center phone paragraph style');
        const buttons = Array.from(tools.querySelectorAll('button'), b=>b.dataset.writerAction);
        assert(buttons.slice(0,4).join(',')==='bullets,numbers,checklist,attach','List and attachment grouping');
        assert(tools.querySelector('.lon-attach').getBoundingClientRect().right <= 320,'Paperclip must fit without scrolling');
        for (const action of ['undo','redo']) {
            const icon = tools.querySelector('[data-writer-action="'+action+'"] svg');
            assert(icon?.getBoundingClientRect().width===20 && icon.querySelector('path').getTotalLength()>35 &&
                getComputedStyle(icon).stroke!=='none' && icon.parentElement.getBoundingClientRect().right<=innerWidth,
                'Invisible or clipped '+action+' icon');
        }
        const footer = document.querySelector('.lon-foot');
        assert(!footer.offsetHeight && !footer.querySelector('.lon-aa,.lon-words') && tools.offsetHeight>0,'Remove idle status row');
        phoneWriter.status('Could not save');
        assert(footer.offsetHeight>0 && footer.textContent.includes('Could not save'),'Save warnings must remain visible');
        phoneWriter.status('');
        assert(!footer.offsetHeight,'Warning row did not collapse');
        const clip = tools.querySelector('.lon-attach svg');
        assert(clip?.getBoundingClientRect().width===20 && clip.querySelector('path').getTotalLength()>45 &&
            getComputedStyle(clip).stroke!=='none','Paperclip must have a visible stroke');
        tools.querySelector('.lon-attach').click();
        assert(events.at(-1).name==='attach','Paperclip must open Insert');
        title.value='Renamed';title.dispatchEvent(new Event('input'));
        assert(events.at(-1).payload.body===markup && events.at(-1).payload.markupLanguage===1,'Title changed the original');
        for(const [action,expected] of [['undo','Field note'],['redo','Renamed']]) {
            const control=tools.querySelector('[data-writer-action="'+action+'"]');
            assert(control && !control.disabled && control.getBoundingClientRect().width>0,'Missing phone '+action);
            control.click();
            const saved=events.filter(event=>event.name==='change').at(-1);
            assert(saved.noteID===id && saved.generation==='check' && saved.payload.title===expected &&
                saved.payload.markupLanguage===1 && saved.payload.body===markup,'Phone '+action+' failed to save title');
        }
        rich.focus();const range=document.createRange();range.selectNodeContents(rich);range.collapse(false);
        getSelection().removeAllRanges();getSelection().addRange(range);document.execCommand('insertText',false,'Extra text.');
        const write=events.at(-1);
        assert(write.noteID===id && write.generation==='check' && write.payload.markupLanguage===2 && write.payload.body.includes('Extra text.'),'First rich body write');
        tools.querySelector('[data-writer-action="undo"]').click();
        assert(events.at(-1).payload.markupLanguage===1 && events.at(-1).payload.body===markup &&
            !rich.textContent.includes('Extra text.') && rich.querySelector('math'), 'Mobile Markdown undo');
        tools.querySelector('[data-writer-action="redo"]').click();
        assert(events.at(-1).payload.markupLanguage===2 && events.at(-1).payload.body===write.payload.body,
            'Mobile Markdown redo');
        assert(phoneWriter.outline().length===1 && phoneWriter.exportHTML().includes('Extra text.'),'Outline or export');
        await phoneWriter.flush();
        for (const body of ['<ul class="joplin-checklist"><li>Keep</li><li><br></li></ul>',
                          '<p><input type="checkbox">Keep</p><p><input type="checkbox" checked>z</p>']) {
            const note={id,title:'Delete task',body,markupLanguage:2,readOnly:false,generation:'deletion'};
            phoneWriter.open(note);
            rich.focus();
            const task=rich.querySelectorAll('li')[1];
            if (task.textContent) {
                getSelection().setPosition(task.lastChild,1);
                document.execCommand('delete');
                assert(task.querySelector('input')?.checked && !task.textContent.trim(),'Task lost its marker after deleting its label');
            }
            {
                getSelection().setPosition(task,1);
                const deletion=new InputEvent('beforeinput',{inputType:'deleteContentBackward',cancelable:true,bubbles:true});
                rich.dispatchEvent(deletion);
                assert(deletion.defaultPrevented,'Blank task delete was not handled');
            }
            assert(rich.querySelectorAll('input').length===1 && rich.lastElementChild.matches('p,div'),'Visible marker after deletion');
            document.execCommand('insertText',false,'Outside');
            await phoneWriter.flush();
            const saved=events.filter(m=>m.name==='change').at(-1);
            assert(saved.generation==='deletion' && saved.payload.body.includes('Outside'),'Task delete did not reach the native save bridge');
            phoneWriter.open({...note,body:saved.payload.body});
            assert(rich.querySelectorAll('input').length===1 && rich.querySelector('li').textContent==='Keep' &&
                rich.lastElementChild.textContent==='Outside','Marker returned after reopening the note');
        }
        for (const kind of ['note','notebook']) {
            const url='lotsofnotes://'+kind+'/'+'b'.repeat(32);
            const cleanNote={id,title:'App links',body:'<p>Start </p>',markupLanguage:2,readOnly:false,generation:'links'};
            phoneWriter.open(cleanNote);
            rich.focus();getSelection().setPosition(rich.firstChild,1);
            const paste=new Event('paste',{bubbles:true,cancelable:true});
            Object.defineProperty(paste,'clipboardData',{value:{getData:type=>type==='text/plain'?url:''}});
            rich.dispatchEvent(paste);
            await phoneWriter.flush();
            const saved = events.filter(m=>m.name==='change').at(-1).payload.body;
            assert(saved.includes('href="'+url+'"'),'App link not saved as a link');
            phoneWriter.open({...cleanNote,body:saved});
            const a=rich.querySelector('[data-lon-href]');
            assert(a && a.dataset.lonHref===url,'App link did not survive reopening');
            a.click();
            assert(events.at(-1).name==='external' && events.at(-1).payload.url===url,'Tap must pass the app link to the native router');
            phoneWriter.open({...cleanNote,body:'<p><a href="'+url+'?bad=1">bad</a></p>'});
            assert(!rich.querySelector('[data-lon-href]'),'Unexpected app URL arguments accepted');
        }
        phoneWriter.open({id,title:'Web links',body:'<p><a href="https://example.org/">Visit</a></p>',markupLanguage:2,readOnly:false,generation:'web-link'});
        const priorOpens=events.filter(e=>e.name==='external').length;
        rich.querySelector('a').click();
        const editLink = [...document.querySelectorAll('.lon-link-actions button')].find(b=>b.textContent==='Edit link');
        assert(editLink && events.filter(e=>e.name==='external').length===priorOpens,'Phone tap skipped link actions');
        editLink.click();
        const linkForm=document.querySelector('.lon-link-dialog');
        linkForm.querySelectorAll('input')[1].value='www.example.net';
        linkForm.requestSubmit();
        await phoneWriter.flush();
        const edited=events.filter(e=>e.name==='change' && e.generation==='web-link').at(-1)?.payload.body;
        assert(edited?.includes('href="https://www.example.net/"') && edited.includes('Visit'),'Edit missing on phone save bridge');
        const fenced = '~~~py\\n# Fenced example\\nprint(42)\\n~~~';
        phoneWriter.open({id,title:'Code',body:fenced,markupLanguage:1,readOnly:false,generation:'code'});
        await new Promise(done=>setTimeout(done,20));
        const snippet = rich.querySelector('pre code');
        assert(snippet?.classList.contains('language-py') && CSS.highlights.get('lots-code-number')?.size &&
            !events.some(e=>e.name==='change' && e.generation==='code'), 'Opening fenced Markdown changed source or missed syntax');
        rich.focus();getSelection().collapse(snippet.firstChild,2);
        document.dispatchEvent(new Event('selectionchange'));
        const language = footer.querySelector('.lon-code-language');
        assert(language.value==='python' && language.offsetHeight && footer.scrollWidth<=footer.clientWidth,
            'Phone language menu lost the Markdown hint or clipped the footer');
        phoneWriter.open({id,title:'Depth',body:'<ol><li>First</li><li><input type="checkbox" checked>Second</li><li>Third</li></ol><p>End</p>',
            markupLanguage:2,readOnly:false,generation:'depth'});
        const deeper=tools.querySelector('[aria-label="Indent"]'), shallower=tools.querySelector('[aria-label="Outdent"]');
        rich.focus();
        const rows=rich.querySelectorAll('li');
        getSelection().setBaseAndExtent(rows[2].firstChild,3,rows[1].lastChild.firstChild || rows[1].lastChild,1);
        await new Promise(done=>setTimeout(done,50));
        assert(!deeper.hidden && !deeper.disabled && shallower.disabled,'List depth selection');
        const tapDepth=button=>{
            const rect=button.getBoundingClientRect();
            const points=[{clientX:rect.left+22,clientY:rect.top+22}];
            for (const type of ['touchstart','touchend']) {
                const event=new Event(type,{bubbles:true,cancelable:true});
                Object.defineProperties(event,{touches:{value:type==='touchend'?[]:points},changedTouches:{value:points}});
                button.dispatchEvent(event);
            }
        };
        tapDepth(deeper);
        assert(rich.querySelectorAll('li > ol > li').length===2 && rich.querySelector('li > ol input:checked') &&
            getSelection().anchorNode===rows[2].firstChild && document.activeElement===rich,'Touch indent lost tasks, selection or focus');
        tapDepth(shallower);
        assert(!rich.querySelector('li ol') && rich.querySelectorAll('ol > li').length===3,'Touch outdent');
        tools.querySelector('.lon-undo').click();
        assert(rich.querySelectorAll('li > ol > li').length===2,'Undo list depth');
        tools.querySelector('.lon-redo').click();
        assert(!rich.querySelector('li ol') && rich.querySelector('input:checked'),'Redo list depth');
        title.focus();
        assert(deeper.hidden && shallower.hidden,'List controls stayed in the title');
        phoneWriter.open({id,title:'Formatting',body:'<p>Select these words</p>',markupLanguage:2,readOnly:false,generation:'format'});
        const selected=document.createRange();
        selected.setStart(rich.firstChild.firstChild,7);selected.setEnd(rich.firstChild.firstChild,12);
        rich.focus();getSelection().removeAllRanges();getSelection().addRange(selected);
        assert(buttons.includes('ink') && buttons.indexOf('ink')===buttons.indexOf('highlight')+1,'Adjacent text and highlight colors');
        const menuButton=kind=>tools.querySelector('[data-writer-action="'+kind+'"]');
        const checklist=menuButton('checklist'), rect=checklist.getBoundingClientRect();
        function touch(type,dx) {
            const event = new Event(type,{bubbles:true,cancelable:true});
            const points = [{clientX:rect.left+22+dx,clientY:rect.top+22}];
            Object.defineProperties(event,{touches:{value:type==='touchend'?[]:points},changedTouches:{value:points}});
            checklist.dispatchEvent(event);
            return event.defaultPrevented;
        }
        assert(!touch('touchstart',0),'A toolbar button prevented native horizontal scrolling');
        touch('touchmove',-80);
        assert(!touch('touchend',-80) && !rich.querySelector('input') && getSelection().toString()==='these',
            'A swipe applied a checklist or lost the selection');
        async function toggle(kind) {
            const button=menuButton(kind);
            button.scrollIntoView({inline:'nearest'});
            button.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerType:'touch'}));
            button.click();
            await new Promise(done=>setTimeout(done,40));
        }
        await toggle('more');
        const more=document.querySelector('.lon-format-menu[data-kind="more"]');
        assert(more?.offsetHeight && !more.querySelector('[data-writer-action="ink"]'),'More menu contents');
        assert(document.activeElement===rich && getSelection().toString()==='these','More stole focus or lost selection');
        await toggle('more');
        await toggle('ink');
        const ink=document.querySelector('.lon-format-menu[data-kind="ink"]');
        assert(ink?.offsetHeight && document.activeElement===rich,'Color menu stole focus');
        ink.querySelector('[data-color="#c6504b"]').click();
        const painted=rich.querySelector('font,[style*="color"]');
        assert(painted?.textContent==='these' && phoneWriter.exportHTML().includes('color'),'Color did not apply to the selected words');
        await toggle('ink');
        const reset=document.querySelector('.lon-palette [data-color="inherit"]');
        assert(reset?.textContent==='Default','Missing Default text color');
        reset.click();
        assert(!phoneWriter.exportHTML().includes('198, 80, 75') && rich.textContent==='Select these words','Default left the red text color');
        // The offscreen macOS WebView does not service animation frames.
        const oldFrame=window.requestAnimationFrame, oldCancel=window.cancelAnimationFrame;
        window.requestAnimationFrame=fn=>setTimeout(fn,10);
        window.cancelAnimationFrame=id=>clearTimeout(id);
        const splitNote={id,body:'<p>Resize this note</p>',title:'Split view',markupLanguage:2,readOnly:false,trackPosition:true,generation:'wide'};
        phoneWriter.open(splitNote);
        rich.focus();getSelection().collapse(rich.querySelector('p').firstChild,7);
        document.dispatchEvent(new Event('selectionchange'));
        await new Promise(r=>setTimeout(r,50));
        const position=events.filter(e=>e.name==='position' && e.generation==='wide').pop()?.payload;
        assert(position && position.offset===7 && !JSON.stringify(position).includes('Resize'),'Missing or unsafe caret bookmark');
        phoneWriter.open({...splitNote,position,generation:'narrow'});
        await new Promise(r=>setTimeout(r,50));
        assert(getSelection().focusNode===rich.querySelector('p').firstChild && getSelection().focusOffset===7,'Caret lost when remounting');
        phoneWriter.open({...splitNote,position,anchor:'inside',generation:'link',body:'<details><summary>A</summary><div><details><summary>B</summary><div><h2 id="inside">Heading</h2></div></details></div></details>'});
        await new Promise(r=>setTimeout(r,50));
        assert(rich.querySelectorAll('details[open]').length===2,'Cross-note heading link did not override stored cursor position');
        window.requestAnimationFrame=oldFrame;window.cancelAnimationFrame=oldCancel;
        const insertNote={id,title:'Picker',body:'<p>Plan 🎯 • Budget</p>',markupLanguage:2,readOnly:false,generation:'picker'};
        phoneWriter.open(insertNote);
        assert(phoneWriter.info().words===2 && phoneWriter.info().outline.length===0,'Phone details must match Mac word segmentation');
        const textNode=rich.querySelector('p').firstChild;
        rich.focus();getSelection().setBaseAndExtent(textNode,0,textNode,4);
        const attach=tools.querySelector('.lon-attach');
        assert(attach.getAttribute('aria-haspopup')==='dialog','Missing Insert dialog announcement');
        attach.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerType:'touch'}));
        attach.click();
        assert(events.at(-1).name==='attach' && events.at(-1).generation==='picker','Insert request lost its note');
        rich.blur();getSelection().removeAllRanges();
        phoneWriter.restoreInsertion('another-note');
        assert(!getSelection().rangeCount,'An older picker changed the current selection');
        phoneWriter.restoreInsertion('picker');
        assert(getSelection().toString()==='Plan','Cancelling Insert lost the text selection');
        phoneWriter.open({...insertNote,generation:'trash',readOnly:true,readOnlyLabel:'Trash',readOnlyReason:'Restore this note.'});
        phoneWriter.restoreInsertion('picker');
        assert(!tools.offsetHeight && !rich.isContentEditable &&
            !!document.querySelector('[aria-label="Trash. Restore this note."]'),'Trash did not show a reason or hid the wrong controls');
        // The native bridge may send independent warnings and replies out of order.
        const native=window.webkit.messageHandlers.lotsWriter;
        const post=native.postMessage;
        const writes=[];
        native.postMessage=msg=>msg.name==='change' ? new Promise((ok,fail)=>writes.push({ok,fail,msg})) : post(msg);
        const sample={id,body:'<p>Field test</p>',title:'Before',markupLanguage:2,readOnly:false,generation:'saves'};
        phoneWriter.open(sample);
        const editTitle=value=>{title.value=value;title.dispatchEvent(new Event('input',{bubbles:true}));return writes.at(-1)};
        const first=editTitle('Fail');
        first.fail(new Error('First write rejected'));
        let failed=false;
        try { await phoneWriter.flush() } catch { failed=true }
        assert(failed && footer.textContent.includes('First write rejected') && footer.offsetHeight>0,'Missing inline save warning');
        phoneWriter.status('File unavailable');
        const delayed=editTitle('Second');
        const current=editTitle('Third');
        assert(current.msg.payload.revision>delayed.msg.payload.revision && current.msg.noteID===id,'Each save needs an ordered revision');
        current.ok(null);await Promise.resolve();
        delayed.fail(new Error('Older rejection'));
        await phoneWriter.flush();
        assert(footer.querySelector('.lon-status:not(.lon-save-status)').textContent==='File unavailable' &&
            !footer.querySelector('.lon-save-status').textContent,'Recovered save erased a file warning or kept a stale error');
        phoneWriter.status('');
        assert(!footer.offsetHeight,'Successful retry left an idle warning strip');
        const olderSuccess=editTitle('Fourth'), newestError=editTitle('Fifth');
        newestError.fail(new Error('Newest rejection'));await Promise.resolve();olderSuccess.ok(null);
        try { await phoneWriter.flush() } catch {}
        assert(footer.querySelector('.lon-save-status').textContent==='Newest rejection','Out-of-order success cleared a newer warning');
        assert(!footer.querySelector('.lon-retry-save').hidden,'Retry must be available after a failed save');
        footer.querySelector('.lon-retry-save').click();
        const retry=writes.at(-1);
        assert(retry!==newestError && retry.msg.payload.title==='Fifth' && retry.msg.payload.revision>newestError.msg.payload.revision,
            'Retry sent an older edit or did not issue a new revision');
        retry.ok(null);
        await phoneWriter.flush();
        assert(!footer.offsetHeight,'Save warning remained after manual retry');
        const oldNote=editTitle('Sixth');
        phoneWriter.open({...sample,id:'c'.repeat(32),generation:'different'});
        oldNote.fail(new Error('Other note'));await Promise.resolve();
        await phoneWriter.flush();
        assert(!footer.offsetHeight,'Save warnings leaked across notes');
        native.postMessage=post;
        const beforeTheme=rich.innerHTML;
        const surfaces=new Set();
        for(const skin of ['journal','studio','terminal','editorial','blueprint']){
            for(const isDark of [true,false]){
                phoneWriter.preferences({skin,isDark,size:16,leading:1.55,font:'System',accent:'#1462AE'});
                surfaces.add(getComputedStyle(document.querySelector('.lon-editor')).backgroundColor);
                assert(beforeTheme===rich.innerHTML,'Theme changed document contents');
            }
        }
        assert(surfaces.size===10,'Missing light or dark theme surfaces '+Array.from(surfaces));
        phoneWriter.preferences({});
        const defaultStyle=getComputedStyle(rich);
        assert(defaultStyle.fontFamily.includes('Arial') && defaultStyle.fontSize==='14px' &&
            defaultStyle.lineHeight==='14px' && defaultStyle.getPropertyValue('--writing-paragraph').trim()==='0.5em','Default phone typography');
        phoneWriter.preferences({size:16,leading:1.5,font:'Courier New',paragraph:0});
        assert(getComputedStyle(rich).getPropertyValue('--writing-paragraph').trim()==='0em','Zero paragraph spacing');
        assert(getComputedStyle(rich).fontFamily.includes('Courier New'),'Custom family ignored');
        phoneWriter.preferences({size:44,leading:1.3,font:'System',accent:'#864A92'});
        assert(getComputedStyle(rich).fontSize==='44px' && document.documentElement.style.getPropertyValue('--accent')==='#864A92',
            'Writer ignored Dynamic Type or accent');
        phoneWriter.preferences({size:16,leading:1.55,font:'System',accent:'#1462AE'});
        phoneWriter.clear();
        // Detached fixture editors use their own public synthetic notes.
        window.LotsPrivacy={canAccessNote:()=>true};
        await runLinkEditingRegression();
        await runVisualWriterRegression();
        await runTextColorRegression(true);
        await runTextColorRegression(false);
        await runEditorProtectionRegression();
        await runEditorUndoRegression(true);
        await runSectionMarkdownRegression();
        await runEditorBehaviorRegression();
        await runTableEditBrowserRegression(false);
        await runAttachmentTailBrowserRegression();
        await runMediaRegression();
        await runCodeBlockBrowserRegression(false);
        // Sync can replace the open note while a memo is recorded. Keep recording, then attach to the new text.
        {
            const calls=[], api=window.notesAPI, memo='7'.repeat(32);
            window.notesAPI={...api,voice:async action=>{calls.push(action);return action==='finish'?{id:memo,title:'Memo.m4a',isImage:false}:true;}};
            const host=document.createElement('section');
            document.getElementById('lots-app').append(host);
            const writer=window.LotsEditor.mount(host,{onChange(){}});
            const note={id:'6'.repeat(32),title:'Memo',markupLanguage:2,body:'<p>Before</p>'};
            const wait=()=>new Promise(done=>setTimeout(done,20));
            const record=async()=>{writer.open(note); writer.focusBody(); writer.menuFormat('voice'); await wait();
                assert(host.querySelector('.lon-recording'),'Recording did not start');};
            await record();
            writer.open({...note,body:'<p>Edited elsewhere</p>'});
            await wait();
            assert(host.querySelector('.lon-recording') && !calls.includes('cancel'),'A synced edit discarded the recording');
            host.querySelector('.lon-recording button').click();
            await wait();
            const saved=writer.snapshot().body;
            assert(saved.includes('Edited elsewhere') && saved.includes(memo),'The recording was not attached to the synced note');
            await record();
            writer.open({...note,id:'5'.repeat(32)});
            assert(!host.querySelector('.lon-recording') && calls.at(-1)==='cancel','A recording followed the writer to another note');
            await record();
            writer.open(note,{readOnly:true});
            assert(!host.querySelector('.lon-recording') && calls.at(-1)==='cancel','A recording continued in a read-only note');
            writer.clear(); host.remove(); window.notesAPI=api;
        }
        phoneWriter.open({id:'e'.repeat(32),title:'Wide table',body:'<details open><summary>Test</summary><div><table><tr>'+
            '<td>1234567890</td>'.repeat(15)+'</tr></table></div></details>',markupLanguage:2,readOnly:true,generation:'zoom'});
        const wide=rich.querySelector('table'), originalWidth=wide.clientWidth, originalHTML=wide.outerHTML;
        const photo=document.createElement('span');
        photo.dataset.lonImage='test';
        photo.style.cssText='width:50%;--photo-fraction:0.5';
        photo.innerHTML='<span class="lon-file" data-photo data-percent data-lon-attachment-ui></span>';
        wide.before(photo);
        const photoWidth=photo.getBoundingClientRect().width;
        const frameWidth=rich.querySelector('details').offsetWidth;
        phoneWriter.zoom({session:'zoom',action:'in'});
        assert(Math.abs(rich.querySelector('details').offsetWidth*1.25-frameWidth)<2 &&
            Math.abs(photo.getBoundingClientRect().width-photoWidth*1.25)<2,'Zoom in changed section width or photo scale');
        phoneWriter.zoom({session:'zoom',action:'reset'});
        phoneWriter.zoom({session:'zoom',action:'out'});
        assert(photoWidth>0 && Math.abs(photo.getBoundingClientRect().width-photoWidth*0.8)<2,'Nested photo zoom failed');
        assert(wide.scrollWidth>originalWidth,'Expected overflowing table');
        phoneWriter.zoom({session:'zoom',action:'fit'});
        assert(wide.clientWidth>originalWidth && wide.clientWidth+1>=wide.scrollWidth,'Fit tables failed');
        phoneWriter.zoom({session:'zoom',action:'reset'});
        assert(wide.clientWidth===originalWidth && wide.outerHTML===originalHTML,'Zoom changed the table');
        phoneWriter.open({id:'e'.repeat(32),title:'Words',body:'<table><tr>'+['Kitchen','Width','Depth','Height','Window','Lighting'].map(w=>'<td>'+w+'</td>').join('')+
            '</tr></table><table><tr><td>Link</td><td>https://example.invalid/'+'x'.repeat(200)+'</td></tr></table><ul class="joplin-checklist"><li><input type="checkbox">One</li><li><input type="checkbox">Two</li></ul>',markupLanguage:2,readOnly:true,generation:'words'});
        phoneWriter.preferences({});
        const [words,link]=rich.querySelectorAll('table');
        const line=parseFloat(getComputedStyle(rich).lineHeight);
        for (const cell of words.querySelectorAll('td')) assert(cell.offsetHeight<line*2+10,'Table split the word '+cell.textContent);
        assert(link.scrollWidth<=innerWidth,'Long link stretched the table to '+link.scrollWidth);
        phoneWriter.zoom({session:'words',action:'fit'});
        assert(words.clientWidth+1>=words.scrollWidth && [...words.querySelectorAll('td')].every(cell=>cell.offsetHeight<line*2+10),'Fit split words in a small table');
        phoneWriter.zoom({session:'words',action:'reset'});
        const boxes=[...rich.querySelectorAll('input[type=checkbox]')].map(box=>box.getBoundingClientRect());
        assert(boxes[1].top>=boxes[0].bottom+2,'Task boxes touch '+boxes.map(b=>b.top+'-'+b.bottom));
        phoneWriter.clear();
        window.testResult='PASS: table zoom, syntax highlighting, scrollable toolbar, contrast, narrow toolbars, title sizing, read-only state, table scrolling, undo and redo, iPad caret, clipboard and drop, media, source backup, locked conversions, nested headings, default color, list grouping, compact toolbar, paperclip action, warning visibility, app links, collapsible section layout, Markdown export, phone Markdown/rich editing, formulas, tables, checkbox deletion and reopen, title-only integrity, bridge save and flush, outline/export, file and code exits.';
    })().catch(error=>window.testResult='FAIL: '+String(error.message||error)+' '+String(error.stack||''));`);
    const until = Date.now()+60000;
    while (!execute('window.testResult||""') && Date.now()<until) tick();
    const result = execute('window.testResult||""');
    if (!result?.startsWith('PASS:')) throw Error(result || 'WebKit test timed out');
    return result;
}
