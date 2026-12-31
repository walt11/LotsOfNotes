// The real rich editor's trailing attachment, selection and undo behavior in Chromium/WebKit.
async function runAttachmentTailBrowserRegression() {
    const assert = (condition,message)=>{if(!condition)throw Error(message);};
    function rangeAt(node,offset) {
        const range=document.createRange(); range.setStart(node,offset);range.collapse(true);
        const sel=getSelection();sel.removeAllRanges();sel.addRange(range);
    }
    const host=document.createElement('section');
    Object.assign(host.style,{position:'fixed',inset:'10px',zIndex:30});
    document.getElementById('lots-app').append(host);
    const changes=[], id='d'.repeat(32), file='e'.repeat(32);
    const invoiceId='8'.repeat(32);
    const invoice='PayPro Global Invoice 42667093 (2026-May-22).pdf';
    const imageId = 'c'.repeat(32), photoId = 'b'.repeat(32);
    const xpsId = '7'.repeat(32);
    // Split the first fixed page across two ZIP entries, as print spoolers can.
    const xps = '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' +
        'wYWdlUEsFBgAAAAAGAAYAaAEAAK8FAAAAAA==';
    function xpsSource(encoded) {
        const bytes=atob(encoded);
        return {size:bytes.length,read:(offset,length)=>btoa(bytes.slice(offset,offset+length))};
    }
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4FBzsmtHKsHnVNB5lVwAo2gUykfRi6QAAAABJRU5ErkJggg==';
    const originalObserver=window.IntersectionObserver;
    window.IntersectionObserver=class {
        constructor(cb) {this.cb=cb;}
        observe(target){queueMicrotask(()=>this.cb([{target,isIntersecting:true,intersectionRatio:1}]));}
        disconnect(){} unobserve(){}
    };
    let editor, externalOpens=0, failTurn=false;
    try {
        editor=window.LotsEditor.mount(host,{onOpenResource:()=>externalOpens++,onChange:value=>changes.push(value),
            renderMarkdown:()=>'<p><a href=":/'+file+'">File</a></p>',
            attachmentInfo:async rid=>rid===invoiceId ?
                {id:rid,state:'ready',local:true,canPreview:true,kind:'pdf',title:invoice,size:28570} : rid===xpsId ?
                {id:xpsId,state:'ready',kind:'xps',title:'Plan.xps',local:true,canPreview:true} : rid===photoId ?
                {id:photoId,state:'ready',kind:'image',title:'IMG_3221.png',local:true,canPreview:true} : rid===imageId ?
                {id:imageId,state:'missing',kind:'image',title:'screenshot.png',previewSupported:true} : rid===file?{id:file,state:'missing',kind:'pdf',title:'Doc.pdf',previewSupported:true}:null,
            previewAttachment:async (rid,_,page)=>failTurn && page===2 ? {state:'unsupported'} : rid===xpsId ? {state:'ready',xps:xpsSource(xps)} : rid===invoiceId ? {state:'ready',pageCount:1,page:1,dataUrl:png} : rid===photoId ? {state:'ready',dataUrl:png} : null});
    } finally {window.IntersectionObserver=originalObserver;}
    const rich=host.querySelector('.lon-rich');
    async function open(markup,format=2,readOnly=false) {
        changes.length=0;
        editor.open({id,body:markup,title:'Attachment note',markupLanguage:format},{readOnly});
        await new Promise(resolve=>setTimeout(resolve,20));
    }
    const tail=()=>rich.querySelector(':scope > [data-lon-writing-tail="empty"]');
    function checkWritingTarget(before) {
        const target=tail();
        assert(target && target === rich.lastElementChild,'Missing final writing line');
        assert(editor.snapshot().body===before && changes.length===0,'Opening or rendering created a phantom edit');
        assert(target.getBoundingClientRect().width>20,'Typing target is too narrow to tap');
        target.dispatchEvent(new MouseEvent('pointerdown',{button:0,bubbles:true,cancelable:true}));
        assert(target.contains(getSelection().anchorNode),'Click did not place the caret below the attachment');
        rich.dispatchEvent(new Event('input',{bubbles:true}));
        assert(changes.length===0 && editor.snapshot().body===before,'Focusing the empty writing line changed the note');
        return target;
    }
    function typed(text) {assert(document.execCommand('insertText',false,text),'Typing was rejected');}
    try {
        const doc='<p><a data-lon-attachment-mode="thumbnail" href=":/'+invoiceId+'">'+invoice+' (27.9 kB)</a></p>';
        const get = selector => rich.querySelector('.lon-file '+selector);
        async function showDoc(body,locked=false) {
            await open(body,2,locked);
            for(let i=0;i<150&&!get('.lon-file-mode');i++)await new Promise(resolve=>setTimeout(resolve,10));
            assert(get('.lon-file-mode'),'PDF not ready');
        }
        function choose(style){
            get('.lon-file-more').click();
            assert(get('.lon-file-filename')?.textContent===invoice,'Missing original filename in menu');
            const labels=Array.from(rich.querySelectorAll('.lon-file-actions button[data-layout]'),b=>b.textContent);
            assert(labels.join('|')==='File row|Preview|Compact Link|Full Filename','Unexpected styles '+labels);
            get('button[data-layout="'+style+'"]').click();
        }
        await showDoc(doc);
        assert(rich.querySelector('.lon-file').dataset.layout==='preview' && !changes.length,'Legacy preview changed');
        // A prevented WebKit tap may finish without pointerup.
        const pageImage=get('.lon-file-picture');
        pageImage.dispatchEvent(new PointerEvent('pointerdown',{pointerType:'touch',button:0,isPrimary:true,bubbles:true}));
        pageImage.dispatchEvent(new Event('touchend',{bubbles:true}));
        await new Promise(resolve=>setTimeout(resolve,550));
        assert(!get('.lon-file-actions') && !changes.length,'Tap opened a delayed actions menu');
        const short=get('.lon-file-open').textContent;
        assert(short.startsWith('P') && short.includes('…') && short.endsWith('.pdf'),'Thumbnail not shortened: '+short);
        assert(!get('.lon-file-meta').textContent.includes('Invoice') && get('.lon-file-nav').hidden,'Repeated filename or unnecessary pager');
        for(const style of ['row','compact','full','preview']){
            choose(style);
            const saved=editor.snapshot().body;
            assert(saved.includes('data-lon-attachment-style="'+style+'"') && saved.includes(invoice+' (27.9 kB)') &&
                !saved.includes('lon-file') && !saved.includes('…'),'Style did not preserve original link: '+saved);
            await showDoc(saved);
            const widget=rich.querySelector('.lon-file');
            assert(widget.dataset.layout===style && get('.lon-file-mode').hidden,'Style lost on reopen: '+style);
            assert(get('.lon-file-view').hidden===['compact','full'].includes(style),'Wrong preview visibility: '+style);
            assert(widget.scrollWidth<=widget.clientWidth+1,'Card overflow: '+style);
            const grip=get('.lon-file-grip').getBoundingClientRect();
            const name=get('.lon-file-open').getBoundingClientRect();
            const menu=get('.lon-file-more').getBoundingClientRect();
            const track=(style==='preview' ? get('.lon-file-header') : widget).getBoundingClientRect();
            assert(grip.width>0 && grip.right<=name.left+1 && name.right<=menu.left+1 &&
                Math.abs(grip.top+grip.height/2-track.top-track.height/2)<2,'Misaligned handle: '+style);
            if(style==='row')assert(grip.right<=get('.lon-file-view').getBoundingClientRect().left,'Handle covers thumbnail');
            if(style==='full')assert(get('.lon-file-open').textContent===invoice,'Full filename lost');
        }
        await showDoc(doc.replace('thumbnail','text'));
        assert(rich.querySelector('.lon-file').dataset.layout==='compact' && !changes.length,'Legacy text link changed');
        await showDoc(doc,true);
        choose('compact');
        assert(rich.querySelector('.lon-file').dataset.layout==='compact' && !changes.length && editor.snapshot().body===doc,'Read-only layout changed source');
        const photo = '<img src=":/' + photoId + '" alt="On the trail">';
        // Zoom changes display geometry. It must never rewrite a nested image's saved width.
        const nestedPhoto='<details open><summary>Photos</summary><div><p>'+
            photo.replace('<img ','<img data-lon-attachment-mode="small" data-lon-percent="50" ')+'</p></div></details>';
        await open(nestedPhoto);
        const nestedChip=rich.querySelector('details [data-lon-image]');
        for(let i=0;i<100 && nestedChip?.style.width!=='50%';i++)
            await new Promise(resolve=>setTimeout(resolve,10));
        const handle=nestedChip?.querySelector('.lon-photo-resize');
        assert(handle && nestedChip.dataset.lonPercent==='50','Nested photo did not load');
        const page=host.querySelector('.lon-page');
        page.style.zoom='1.5';
        assert(editor.snapshot().body===nestedPhoto && !changes.length,'Zoom changed the saved note');
        const span=nestedChip.getBoundingClientRect().width;
        const layout=[span,nestedChip.offsetWidth,nestedChip.parentElement.clientWidth,nestedChip.style.width];
        handle.setPointerCapture=()=>{};
        const drag={pointerId:1,button:0,clientX:0,preventDefault(){},stopPropagation(){}};
        handle.onpointerdown(drag);
        handle.onpointermove({...drag,clientX:span*0.26});
        assert(nestedChip.querySelector('.lon-photo-width').textContent==='63%' &&
          editor.snapshot().body===nestedPhoto, 'Custom drag did not preview without saving');
        handle.onpointercancel({...drag,type:'pointercancel'});
        assert(nestedChip.style.width==='50%' && !changes.length,'Canceled drag changed the image');
        handle.onpointerdown(drag);
        handle.onpointermove({...drag,clientX:span/2});
        handle.onpointerup({...drag,type:'pointerup'});
        delete handle.setPointerCapture;
        page.style.removeProperty('zoom');
        assert(editor.snapshot().body.includes('data-lon-percent="75"'),'Zoomed resize lost its percentage '+layout+' to '+nestedChip.dataset.lonPercent);
        const pair = '<p>Before' + photo + 'Between' + photo + 'After</p>';
        await open(pair);
        async function photoAction(label) {
            for (let n=0;n<150;n++) {
                const first=rich.querySelector('.lon-file');
                if (first?.querySelector('img')) {
                    first.querySelector('img').click();
                    first.querySelector('.lon-file-more').click();
                    const action=first.querySelector('[aria-label="'+label+'"]');
                    assert(action,'Missing photo action '+label);
                    action.click();
                    return;
                }
                await new Promise(resolve=>setTimeout(resolve,15));
            }
            throw Error('Missing framed image');
        }
        await photoAction('Markup…');
        for (let n=0;n<100 && !document.querySelector('dialog.lon-markup');n++)
            await new Promise(resolve=>setTimeout(resolve,10));
        const markup=document.querySelector('dialog.lon-markup');
        assert(markup?.open,'Photo markup missing');
        const ink=markup.querySelector('canvas'), area=ink.getBoundingClientRect();
        assert(area.width>0 && area.height>0,'Photo markup canvas empty');
        const draw=()=>{
            for (const [type,f] of [['pointerdown',0.1],['pointermove',0.5],['pointerup',0.9]])
                ink.dispatchEvent(new PointerEvent(type,{button:0,pointerId:5,clientX:area.left+area.width*f,clientY:area.top+area.height*f}));
        };
        draw();
        markup.querySelector('[aria-label="Undo stroke"]').click();
        assert(markup.querySelector('[aria-label="Save"]').disabled,'Markup undo left a change');
        draw();
        // Switching apps for a moment must not throw away an unfinished drawing.
        Object.defineProperty(document,'hidden',{configurable:true,value:true});
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
        assert(markup.isConnected && markup.open,'Leaving the app discarded photo markup');
        markup.querySelector('[aria-label="Save"]').click();
        await new Promise(resolve=>setTimeout(resolve,25));
        const marked=editor.snapshot().body;
        assert(marked.split('data-lon-ink').length===2 && marked.split(photoId).length===3 &&
          !marked.includes('data:image'),'Placement-specific photo drawing');
        await open(marked);
        await photoAction('Remove markup');
        await new Promise(resolve=>setTimeout(resolve,25));
        assert(editor.snapshot().body===pair,'Remove markup did not restore the originals');
        assert(editor.undo() && editor.snapshot().body===marked,'Undo did not restore ink');
        await open(pair);
        await photoAction('Crop & Rotate…');
        for (let n=0;n<100 && !document.querySelector('dialog.lon-crop');n++)
            await new Promise(resolve=>setTimeout(resolve,10));
        const crop=document.querySelector('dialog.lon-crop');
        assert(crop?.open && crop.getClientRects().length && crop.querySelector('canvas').clientWidth>0,'Photo crop dialog unavailable');
        crop.querySelector('[aria-label="Rotate right"]').click();
        crop.querySelector('[data-corner="tl"]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
        crop.querySelector('[aria-label="Save"]').click();
        await new Promise(resolve=>setTimeout(resolve,20));
        const framed=editor.snapshot().body;
        assert(framed.split(photoId).length===3 && framed.split('data-lon-framing').length===2 &&
            framed.includes('1,10000,0,1000000,1000000') && !framed.includes('data:image'),'Incorrect photo metadata');
        await open(framed);
        await photoAction('Revert to original');
        await new Promise(resolve=>setTimeout(resolve,20));
        assert(editor.snapshot().body===pair,'Revert changed original photo markup');
        assert(editor.undo() && editor.snapshot().body===framed,'Undo did not restore the crop');
        await open(pair);
        const card = rich.querySelector('.lon-file');
        const find = selector => card.querySelector(selector);
        for (let n=0; n<100 && !find('img'); ++n) await new Promise(resolve=>setTimeout(resolve,10));
        assert(find('img') && !find('.lon-file-header').getClientRects().length &&
            !find('.lon-file-meta').getClientRects().length && !find('.lon-file-more').getClientRects().length,
            'Unexpected photo filename, metadata or permanent controls');
        find('img').click();
        assert(find('.lon-file-more').getClientRects().length,'Tap did not reveal photo actions');
        find('.lon-file-more').click();
        assert(find('[data-size=small]')?.getClientRects().length && !changes.length,'Image sizing menu failed');
        find('[data-size=small]').click();
        assert(editor.snapshot().body.includes('data-lon-percent="50"'),'Small photo width not saved');
        find('img')?.click();
        find('.lon-photo-sizes button:nth-child(2)').click();
        assert(editor.snapshot().body.includes('data-lon-percent="75"'),'Medium photo width not saved');
        find('.lon-photo-resize').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));
        assert(editor.snapshot().body.includes('data-lon-percent="80"'),'Photo handle did not resize');
        find('.lon-photo-sizes button:first-child').click();
        const resized=editor.snapshot().body;
        assert(resized.includes('data-lon-attachment-mode="small"') && !resized.includes('lon-file') &&
            resized.includes('On the trail'),'Image size or description lost');
        const context = node => node.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}));
        card.dispatchEvent(new PointerEvent('pointerdown',{isPrimary:true,pointerType:'touch',bubbles:true}));
        await new Promise(resolve=>setTimeout(resolve,550));
        assert(find('.lon-file-actions'),'Holding the photo did not open its menu');
        find('.lon-file-delete').click();
        find('.lon-file-actions button').click();
        assert(editor.snapshot().body===resized && !find('.lon-file-actions'),'Cancel changed attachment');
        context(card);
        find('.lon-file-delete').click();
        find('.lon-file-delete').click();
        const removed = editor.snapshot().body;
        assert(removed.split(photoId).length===2 && removed.includes('BeforeBetween') && !removed.includes('attachment-mode'),
            'Deletion affected the wrong attachment or surrounding text');
        assert(editor.undo() && editor.snapshot().body===resized,'Undo did not restore photo and size');
        const moveBody = '<details><summary>Trip</summary><div>Plan</div></details><p>Before' +
            photo.replace(' alt=', ' data-lon-attachment-mode="small" alt=') + 'After</p>';
        await open(moveBody);
        rich.querySelector('.lon-file-grip').click();
        rich.querySelector('.lon-file-actions button').click();
        assert(editor.snapshot().body===moveBody,'Cancelling a move changed the note');
        rich.querySelector('.lon-file-more').click();
        rich.querySelector('.lon-file-move').click();
        Array.from(rich.querySelectorAll('.lon-file-actions button')).find(b=>b.textContent==='Inside · Trip').click();
        assert(rich.querySelector('details[open] > div [data-lon-image]') &&
            editor.snapshot().body.split(photoId).length===2,'Section menu failed to move one photo');
        assert(editor.undo() && editor.snapshot().body===moveBody,'Menu move could not be undone');
        await open(moveBody);
        const grip = rich.querySelector('.lon-file-grip');
        const heading = rich.querySelector('summary');
        const pointer = (target,type,x,y,kind='touch') =>
            target.dispatchEvent(new PointerEvent(type,{pointerId:7,isPrimary:true,pointerType:kind,
                clientX:x,clientY:y,bubbles:true,cancelable:true}));
        const dest = heading.getBoundingClientRect(), x=dest.left+10, y=dest.top+5;
        rich.querySelector('.lon-file-view').click();
        assert(grip && !grip.hidden,'Missing touch drag handle');
        pointer(grip,'pointerdown',x,y+80);
        pointer(grip,'pointermove',x,y);
        assert(heading.parentNode.open,'Hovering over section did not open it');
        pointer(grip,'pointerup',x,y);
        const moved = editor.snapshot().body;
        assert(rich.querySelector('details > div [data-lon-image]') && moved.includes('BeforeAfter') &&
            moved.includes('On the trail') && moved.includes('attachment-mode="small"') && moved.split(photoId).length===2,
            'Moving photo into section lost attachment or text');
        assert(editor.undo() && editor.snapshot().body===moveBody,'Undo did not restore drag');
        await open(moveBody);
        const preview = rich.querySelector('.lon-file-view');
        pointer(preview,'pointerdown',x,y+80,'mouse');
        pointer(preview,'pointermove',x,y,'mouse');
        pointer(preview,'pointercancel',x,y,'mouse');
        assert(!rich.querySelector('details').open && editor.snapshot().body===moveBody,'Cancelled drag changed note');
        pointer(preview,'pointerdown',x,y+80,'mouse');
        pointer(preview,'pointermove',x,y,'mouse');
        pointer(preview,'pointerup',x,y,'mouse');
        assert(rich.querySelector('details > div [data-lon-image]'),'Mouse drag into section failed');
        const paragraph = rich.querySelector(':scope > p');
        const line = paragraph.getBoundingClientRect();
        pointer(preview,'pointerdown',x,y,'mouse');
        pointer(preview,'pointermove',line.left+10,line.top+8,'mouse');
        pointer(preview,'pointerup',line.left+10,line.top+8,'mouse');
        assert(paragraph.querySelector('[data-lon-image]') && !rich.querySelector('details [data-lon-image]'),
            'Could not move photo back out to normal text');
        assert(editor.undo() && rich.querySelector('details [data-lon-image]'),'Undo of move out failed');
        // Two compressed fixed pages with different aspect ratios and colors.
        const xpsBody = '<p><a href=":/'+xpsId+'">Plan.xps</a></p>';
        await window.LotsXPS.render(xpsSource(xps),1,896);
        await open(xpsBody);
        async function checkPage(page,channel) {
            for (let i=0;i<200;i++) {
                const img = rich.querySelector('.lon-file-picture');
                if (img && rich.querySelector('.lon-file-count')?.textContent===page+' / 2') {
                    const ctx=document.createElement('canvas').getContext('2d');
                    ctx.drawImage(img,0,0);
                    assert(ctx.getImageData(1,1,1,1).data[channel]===255 &&
                        ctx.getImageData(1,1,1,1).data[1]===0,'XPS page color incorrect');
                    assert((img.naturalWidth>img.naturalHeight)===(page===1),'Wrong XPS page geometry');
                    return;
                }
                await new Promise(resolve=>setTimeout(resolve,10));
            }
            throw Error('Missing XPS page '+page);
        }
        await checkPage(1,0);
        const first = rich.querySelector('.lon-file-picture');
        failTurn=true;
        rich.querySelector('[aria-label="Next XPS page"]').click();
        for (let i=0;i<100 && !rich.querySelector('.lon-file-count').textContent.includes('failed');i++)
            await new Promise(resolve=>setTimeout(resolve,10));
        assert(rich.querySelector('.lon-file-picture')===first && rich.querySelector('.lon-file-count').textContent.includes('failed'),
            'An unavailable XPS page removed the last working page');
        failTurn=false;
        rich.querySelector('[aria-label="Next XPS page"]').click();
        await checkPage(2,2);
        assert(editor.snapshot().body===xpsBody && !changes.length,'Paging edited note');
        get('.lon-file-more').click();
        get('button[data-layout="row"]').click();
        await checkPage(2,2);
        assert(get('.lon-file-nav').hidden && !get('.lon-file-nav').getClientRects().length &&
          get('[aria-label="Previous XPS page"]').disabled,'File row still has paging');
        get('.lon-file-more').click();
        get('button[data-layout="preview"]').click();
        await checkPage(2,2);
        assert(!get('.lon-file-nav').hidden && !get('[aria-label="Previous XPS page"]').disabled,'Preview paging not restored');
        for(const size of ['thumbnail','small','medium','large']){
            get('.lon-file-more').click();
            get('button[data-size="'+size+'"]').click();
            await checkPage(2,2);
            const thumbnail=size==='thumbnail';
            assert(get('.lon-file-nav').hidden===thumbnail &&
                get('[aria-label="Previous XPS page"]').disabled===thumbnail,'Wrong XPS paging for '+size);
        }
        // Preview must exit a saved thumbnail, even if the layout was already Preview.
        const thumbXPS=xpsBody.replace('<a ', '<a data-lon-attachment-mode="thumbnail" data-lon-attachment-style="preview" ');
        for (const locked of [false,true]) {
            await open(thumbXPS,2,locked);
            await checkPage(1,0);
            assert(get('.lon-file-nav').hidden,'Saved thumbnail shows paging');
            get('.lon-file-more').click();
            get('button[data-layout="preview"]').click();
            await checkPage(1,0);
            const next=get('[aria-label="Next XPS page"]');
            assert(next.getClientRects().length && !next.disabled,'Choosing Preview retained a hidden thumbnail pager');
            next.click();
            await checkPage(2,2);
            get('[aria-label="Previous XPS page"]').click();
            await checkPage(1,0);
            const saved=editor.snapshot().body;
            if(locked)assert(!changes.length && saved===thumbXPS,'Read-only preview changed the attachment');
            else {
                await open(saved);
                await checkPage(1,0);
                assert(!get('.lon-file-nav').hidden,'Preview lost paging on reopen');
            }
        }
        const linkedXPS = xpsBody.replace('<a ', '<a data-lon-attachment-mode="text" ');
        await open(linkedXPS,2,true);
        rich.querySelector('.lon-file-open').click();
        await checkPage(1,0);
        assert(!externalOpens && !changes.length && editor.snapshot().body===linkedXPS,
            'Clicking a text-only XPS launched externally or edited the note');
        rich.querySelector('.lon-file-more').click();
        rich.querySelector('[aria-label="Open original externally…"]').click();
        await new Promise(resolve=>setTimeout(resolve,10));
        assert(externalOpens===1,'Original XPS is unavailable through explicit external action');
        for (const value of ['UEsDBA==',xps]) {
            let rejected=false;
            try {await window.LotsXPS.render(xpsSource(value),3,128);} catch {rejected=true;}
            assert(rejected,'Bad archive or page accepted');
        }
        await open(pair,2,true);
        context(rich.querySelector('.lon-file'));
        assert(!rich.querySelector('.lon-file-delete') && !changes.length,'Read-only deletion exposed');
        await open('<p>Start<a href=":/'+file+'">File</a>End</p>');
        rich.querySelector('.lon-file-more').click();
        rich.querySelector('.lon-file-delete').click();
        rich.querySelector('.lon-file-delete').click();
        assert(editor.snapshot().body==='<p>StartEnd</p>','File deletion failed');
        const alt = 'Screenshot transcript\n' + 'Recognized words '.repeat(60);
        const source = '<p><img src=":/' + imageId + '" alt="' + alt + '" data-lon-attachment-mode="text"></p>';
        await open(source);
        const image = rich.querySelector('[data-lon-image]');
        assert(image.querySelector('.lon-file-open')?.textContent === 'Image', 'Photo filename visible in text mode');
        assert(!image.textContent.includes('Recognized words') && image.dataset.lonAlt === alt, 'Transcript became the link label');
        const afterImage = checkWritingTarget(source);
        rangeAt(afterImage, 0);
        typed('After screenshot.');
        assert(changes.at(-1)?.body.includes('alt="' + alt + '"'), 'An edit discarded the image description');
        for (const [markup,format] of [
            ['<p>Before</p><p><img src=":/'+file+'" alt="An image"></p>',2],
            ['<p><a href=":/'+file+'">Document</a></p>',2],
            ['[File](:/'+file+')',1],
            ['<a href=":/'+file+'" data-lon-attachment-mode="text">Small link</a>',2]
        ]) {
            await open(markup,format);
            const target=checkWritingTarget(markup);
            const chip=rich.querySelector('[data-lon-image],[data-lon-href]');
            const currentTarget=chip.querySelector('button') || chip;
            currentTarget.focus();
            currentTarget.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));
            assert(target.contains(getSelection().anchorNode),'Down arrow from the file did not reach the writing line');
            typed('After the file.');
            assert(changes.at(-1)?.body.includes('After the file.') && !changes.at(-1).body.includes('data-lon-writing-tail'),'Typing below the file did not save canonically');
            assert(!chip.textContent.includes('After the file.'),'Typing went inside the attachment');
            assert(document.execCommand('undo') && !rich.textContent.includes('After the file.'),'Native undo failed after a file');
            assert(document.execCommand('redo') && rich.textContent.includes('After the file.'),'Native redo failed after a file');
            const p=rich.lastElementChild;rangeAt(p,p.childNodes.length);
            document.execCommand('insertParagraph');
            typed('Next paragraph');
            assert(rich.lastElementChild.textContent.includes('Next paragraph') && !rich.lastElementChild.textContent.includes('After the file.'),
                'Return after normal text should create the next paragraph');
        }
        // A caret immediately BEFORE the last file must still split the paragraph.
        for (const [tag, attr, eventType] of [['a','href','keydown'],['img','src','beforeinput']]) {
            const ref=':/'+file;
            const item=name=>tag==='a' ? '<a href="'+ref+'">'+name+'</a>' : '<img src="'+ref+'" alt="'+name+'">';
            await open('<p>'+item('First')+item('Second')+'</p>');
            const paragraph=rich.firstElementChild;
            assert(tail() && paragraph.childNodes.length===2,'Missing adjacent attachments');
            const [first,second]=[...paragraph.children].map(node=>node.getBoundingClientRect());
            if (second.left > first.right && second.top < first.bottom) {
                rich.focus();rangeAt(paragraph,2);
                paragraph.dispatchEvent(new MouseEvent('pointerdown',{button:0,bubbles:true,cancelable:true,
                    clientX:(first.right+second.left)/2,clientY:(first.top+first.bottom)/2}));
                assert(getSelection().focusNode===paragraph && getSelection().focusOffset===1,
                    'Click between rendered files did not set the caret');
            } else {
                // Very narrow viewports can put the second file on its own line.
                rich.focus();rangeAt(paragraph,1);
            }
            const event=eventType==='keydown'
                ? new KeyboardEvent(eventType,{key:'Enter',bubbles:true,cancelable:true})
                : new InputEvent(eventType,{inputType:'insertParagraph',bubbles:true,cancelable:true});
            // Synthetic keyboard events need their browser default action supplied.
            if (rich.dispatchEvent(event)) document.execCommand('insertParagraph');
            const saved=document.createElement('div');
            saved.innerHTML=editor.snapshot().body;
            const files=saved.querySelectorAll(tag);
            assert(files.length===2 && files[0].nextSibling?.nodeName==='BR' && files[0].nextSibling.nextSibling===files[1] &&
                (files[0].textContent || files[0].alt)==='First' && (files[1].textContent || files[1].alt)==='Second' &&
                Array.from(files).every(f=>f.getAttribute(attr)===ref),'Return between adjacent '+tag+' attachments did not split the line');
            assert(changes.at(-1)?.body===saved.innerHTML,'Line break was not saved');
            assert(!tail()?.contains(getSelection().anchorNode),'Caret jumped below both attachments');
            assert(document.execCommand('undo') && rich.firstElementChild.childNodes.length===2,'Undo did not rejoin attachments');
            assert(document.execCommand('redo') && editor.snapshot().body===saved.innerHTML,'Redo did not restore the break');
            await open(saved.innerHTML);
            assert(rich.firstElementChild.children[1]?.nodeName==='BR','Attachment break missing after reopen');
        }
        const existing='<p><img src=":/'+file+'"></p><p>Already here</p>';
        await open(existing); assert(!tail(),'An attachment before existing text should not create an extra line');
        await open('<p><img src=":/'+file+'"></p><p><br></p>');assert(!tail(),'A real trailing empty paragraph was duplicated');
        await open('<p><a href=":/'+'a'.repeat(32)+'">Note</a></p>');assert(!tail(),'Internal note link gained attachment UI');
        await open('<p><img src=":/'+file+'"></p>',2,true);assert(!tail(),'Read-only note exposed a typing line');
        await open('<p>Start</p>');
        rich.focus();rangeAt(rich.firstElementChild,1);
        editor.insertAttachment({id:file,title:'Inserted PDF',isImage:false});
        assert(tail()?.contains(getSelection().anchorNode),'Inserting the final file did not place the caret below it');
        typed('New text');
        assert(changes.at(-1)?.body.includes('New text') && !changes.at(-1).body.includes('data-lon-writing-tail'),'The inserted attachment captured typed text');
        return 'Final images, PDF previews and text attachments support click, Down arrow and normal typing, including insertion and native undo/redo. Empty typing lines do not modify saved notes.';
    } finally {editor.clear();host.remove();}
}

// A generated tone, no user files, input device or external network.
async function runMediaRegression() {
    const assert=(v,msg)=>{if (!v) throw Error(msg);};
    async function until(predicate) {
        for (let n=0;n<160;n++) {
            if (predicate()) return;
            await new Promise(resolve=>setTimeout(resolve,50));
        }
        throw Error('Timed out waiting for '+predicate);
    }
    const host=document.createElement('section');
    Object.assign(host.style,{position:'fixed',inset:'10px',zIndex:30});
    document.getElementById('lots-app').append(host);
    const original=window.notesAPI, id='d'.repeat(32), file='f'.repeat(32);
    const tone=new Uint8Array(44+32000);
    const view=new DataView(tone.buffer);
    for(const [offset,label] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])
        Array.from(label).forEach((c,i)=>tone[offset+i]=c.charCodeAt(0));
    [32036,16,65537,8000,16000,1048578,32000].forEach((v,i)=>view.setUint32([4,16,20,24,28,32,40][i],v,true));
    for(let i=0;i<16000;i++) view.setInt16(44+2*i,Math.sin(i*0.3)*1200,true);
    const amr=new Uint8Array(6+100*13);
    amr.set([35,33,65,77,82,10]);
    for(let n=6;n<amr.length;n+=13) amr[n]=4;
    let position=0.5, mode='audio', changes=0, reads=0, editor;
    try {
        window.notesAPI={...original,audio:null,mediaPosition:async(_,value)=>position=value??position,
            mediaRange:async(r,n,size,offset,length)=>{
                reads++;
                const bytes=mode==='amr'?amr:tone;
                assert(n===id && r===file && size===bytes.length,'Wrong media reference');
                return bytes.slice(offset,offset+length);
            }};
        editor=window.LotsEditor.mount(host,{onChange:()=>changes++,attachmentInfo:async rid=>({
            id:rid,title:mode==='amr'?'Memo.AMR':mode==='audio'?'Tone.wav':'Clip.mp4',
            size:mode==='amr'?amr.length:mode==='audio'?tone.length:20000000,
            mime:mode==='amr'?'application/octet-stream':mode==='audio'?'audio/wav':'video/mp4',kind:'file',local:true,state:'unsupported'}),
            previewAttachment:async()=>null});
        const q=s=>host.querySelector(s);
        const note={id,title:'Media',markupLanguage:2,body:'<p><a href=":/'+file+'">Attachment</a></p>'};
        editor.open(note,{readOnly:false});
        await until(()=>q('audio')?.duration>1 && q('canvas:not([hidden])'));
        const player=q('audio');
        await until(()=>Math.abs(player.currentTime-.5)<.1);
        q('[title="Playback speed"]').click();
        assert(player.playbackRate===1.25,'Speed control failed');
        const seek=q('[title="Playback position"]');
        seek.value=1;seek.dispatchEvent(new Event('input',{bubbles:true}));
        await until(()=>Math.abs(player.currentTime-1)<.1);
        q('[title="Repeat options"]').click();
        q('[title="Repeat entire file"]').click();
        assert(player.loop,'Whole-file repeat did not start');
        q('[title="Set start at current position"]').click();
        q('[title="Set end at current position"]').click();
        assert(!player.loop,'Accepted an empty range');
        seek.value=1.7;seek.dispatchEvent(new Event('input',{bubbles:true}));
        await until(()=>Math.abs(player.currentTime-1.7)<.1);
        q('[title="Set end at current position"]').click();
        await until(()=>player.loop && Math.abs(player.currentTime-1)<.1);
        q('[title="Back 10 seconds"]').click();
        assert(!player.loop,'Seeking outside passage did not release repeat');
        await until(()=>player.currentTime===0);
        q('[title="Forward 10 seconds"]').click();
        await until(()=>Math.abs(player.currentTime-player.duration)<.1);
        const volume=q('[title="Volume"]');
        volume.value=.4;
        volume.dispatchEvent(new Event('input',{bubbles:true}));
        q('[title="Mute"]').click();
        assert(player.muted,'Mute failed');
        q('[title="Unmute"]').click();
        assert(!player.muted && +volume.value===.4,'Volume restore failed');
        assert(!changes && !editor.snapshot().body.includes('lon-av-player'),'Media controls changed note content');
        function style(label) {
            q('.lon-file-more').click();
            if (mode==='video') assert(!q('[title="Compact"]'),'Audio button offered for video');
            const choice=q('[title="'+label+'"]');
            assert(choice,'Missing media display choice '+label);
            choice.click();
        }
        style('Text link');
        assert(!q('.lon-av-player') && !player.getAttribute('src'),'Text link retained its audio player');
        const body=editor.snapshot().body;
        assert(body.includes('data-lon-attachment-style="compact"'),'Missing saved media style '+body);
        const before=reads;
        editor.open({...note,body},{readOnly:false});
        await until(()=>q('.lon-file[data-layout="compact"]'));
        assert(!q('audio') && reads===before,'Reopened link loaded audio');
        const priorChanges=changes;
        q('.lon-file-open').click();
        await until(()=>q('audio')?.duration>1);
        q('.lon-hide-player').click();
        assert(!q('audio') && !q('.lon-hide-player') && changes===priorChanges && editor.snapshot().body===body,'Temporary play rewrote note');
        style('Player');
        await until(()=>q('audio'));
        assert(!editor.snapshot().body.includes('data-lon-attachment-style'),'Player choice did not persist');
        const same=q('audio');
        style('Compact');
        const compactBody=editor.snapshot().body;
        assert(compactBody.includes('data-lon-attachment-style="audio-button"') && q('audio')===same,'Compact interrupted audio or did not persist');
        editor.open({...note,body:compactBody},{readOnly:false});
        await until(()=>q('.lon-file[data-audio-button] audio')?.duration>1);
        const shown=sel=>q(sel)?.getBoundingClientRect().width>0;
        assert(shown('.lon-play') && shown('.lon-file-more') && shown('.lon-file-open') &&
            !shown('.lon-timeline') && !shown('.lon-screen') && !shown('.lon-file-grip') &&
            !shown('[title="Playback speed"]'),'Unexpected compact controls');
        const playRect=q('.lon-play').getBoundingClientRect(), nameRect=q('.lon-file-open').getBoundingClientRect();
        assert(q('.lon-file-open').textContent==='Tone.wav' && nameRect.left>=playRect.right &&
            nameRect.top<playRect.bottom && nameRect.bottom>playRect.top,'Compact filename missing or misplaced');
        assert(q('.lon-play').getAttribute('aria-label').includes('Tone.wav'),'Missing accessible file name');
        style('Player');
        assert(shown('.lon-timeline'),'Player controls did not return');
        mode='amr';
        editor.open(note,{readOnly:false});
        await until(()=>q('audio')?.duration>1);
        assert(Math.abs(q('audio').duration-2)<.05,'AMR duration');
        mode='video';
        editor.open(note,{readOnly:true});
        await until(()=>q('video'));
        assert(!player.getAttribute('src'),'Player was not released');
        assert(q('video').controls && q('video').playsInline && q('[title="Full screen"]'),'Missing video controls');
        const count=changes;
        style('Text link');
        assert(!q('video') && changes===count,'Read-only video link');
        style('Player');
        assert(q('video') && changes===count,'Read-only video player');
        window.dispatchEvent(new Event('lots-privacy-change'));
        assert(!q('video'),'Locked media was retained');
        return 'Inline audio, waveform, resume, speed, seeking, read-only video and privacy cleanup passed.';
    } finally { editor?.clear();host.remove();window.notesAPI=original; }
}
