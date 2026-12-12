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
    const imageId = 'c'.repeat(32);
    const originalObserver=window.IntersectionObserver;
    window.IntersectionObserver=class {
        constructor(cb) {this.cb=cb;}
        observe(target){queueMicrotask(()=>this.cb([{target,isIntersecting:true,intersectionRatio:1}]));}
        disconnect(){} unobserve(){}
    };
    let editor;
    try {
        editor=window.LotsEditor.mount(host,{onChange:value=>changes.push(value),
            renderMarkdown:()=>'<p><a href=":/'+file+'">File</a></p>',
            attachmentInfo:async rid=>rid===imageId ?
                {id:imageId,state:'missing',kind:'image',title:'screenshot.png',previewSupported:true} : rid===file?{id:file,state:'missing',kind:'pdf',title:'Doc.pdf',previewSupported:true}:null,
            previewAttachment:async()=>null});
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
        const alt = 'Screenshot transcript\n' + 'Recognized words '.repeat(60);
        const source = '<p><img src=":/' + imageId + '" alt="' + alt + '" data-lon-attachment-mode="text"></p>';
        await open(source);
        const image = rich.querySelector('[data-lon-image]');
        assert(image.querySelector('.lon-file-open')?.textContent === 'screenshot.png', 'Image filename missing in text mode');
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
