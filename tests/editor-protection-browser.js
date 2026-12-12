// Synthetic local notes. Run in native WebKit with ios/Tests/EditorWebKitChecks.js.
async function runEditorProtectionRegression() {
    const host = document.createElement('section');
    Object.assign(host.style,{position:'fixed',inset:'10px',zIndex:30});
    document.getElementById('lots-app').append(host);
    const assert=(v,msg)=>{if(!v)throw Error(msg);};
    const tick=()=>new Promise(r=>setTimeout(r,30));
    const id='6'.repeat(32), file='7'.repeat(32), picture='8'.repeat(32);
    let backedUp='',blocked=true,stageCalls=0,resolve;
    const editor=LotsEditor.mount(host,{
        onChange:()=>{},
        onProtectSource:async (note,body)=>{
            if(blocked) throw Error('Offline');
            if(note===id) backedUp=body;
        },
        pickDroppedAttachment:async (note,f)=>{
            ++stageCalls;
            assert(note===id && f.size>0,'File lost while staging');
            if(f.name==='cancel.pdf') return null;
            if(f.name==='pending.pdf') return new Promise(r=>{resolve=r;});
            return {id:f.type==='image/png'?picture:file,title:f.name,isImage:f.type==='image/png'};
        },
        attachmentInfo:async ()=>null,previewAttachment:async ()=>null
    });
    const rich=host.querySelector('.lon-rich');
    const open=(body,readOnly=false)=>editor.open({id,body,title:'Fixture',markupLanguage:2},{readOnly});
    function position() {
        rich.focus();
        const range=document.createRange();
        range.selectNodeContents(rich.querySelector('p'));range.collapse(false);
        getSelection().removeAllRanges();getSelection().addRange(range);
    }
    function attach(eventType,name) {
        const data={files:[new File(['fixture'],name,{type:name.endsWith('.pdf')?'application/pdf':'image/png'})]};
        const event=new Event(eventType,{bubbles:true,cancelable:true});
        Object.defineProperty(event,eventType==='paste'?'clipboardData':'dataTransfer',{value:data});
        rich.dispatchEvent(event);
        assert(event.defaultPrevented,'Unexpected default file handling');
    }
    try {
        const media='<p>Start</p><img src="https://example.invalid/remote.png" alt="Image">'+
            '<audio controls src=":/'+file+'"></audio><video><source src="https://example.invalid/video.mp4"></video>'+
            '<a href="lotsofnotes://notebook/'+id+'">Notebook</a>';
        open(media);await tick();
        assert(!rich.querySelector('img[src],audio,video,source'),'Remote media became active');
        position();document.execCommand('insertText',false,'!');await tick();
        const saved=editor.snapshot().body;
        assert(saved.includes('Start!') && saved.includes('https://example.invalid/remote.png') &&
            saved.includes('href=":/'+file+'"') && saved.includes('https://example.invalid/video.mp4') &&
            saved.includes('lotsofnotes://notebook/'+id),'Editing stripped unrelated references: '+saved);
        open(saved);await tick();
        assert(editor.snapshot().body===saved && !rich.querySelector('img[src],audio,video'),'Media reopen');
        open('<p>First</p><details><summary>A</summary><div><details><summary>B</summary><div><h2 id="part">Title</h2></div></details></div></details>');
        LotsEditor.revealHeading(rich.querySelector('[data-lon-anchor="part"]'));await tick();
        assert(rich.querySelectorAll('details[open]').length===2,'Nested heading jump');
        position();document.execCommand('insertText',false,'!');await tick();
        assert(!editor.snapshot().body.includes('details open'),'Navigation persisted section state');

        const unsupported='<p>Text</p><iframe src="about:blank"></iframe>';
        open(unsupported);await tick();
        const button=host.querySelector('.lon-notice button');
        assert(button && !rich.isContentEditable && !rich.querySelector('iframe'),'Unsafe conversion enabled');
        button.click();await tick();
        assert(!rich.isContentEditable && !button.disabled,'Failed backup enabled editing or disabled retry');
        blocked=false;button.click();await tick();
        assert(backedUp===unsupported && rich.isContentEditable,'Source not preserved before rich edit');

        const plugin='<p>Imported</p><div class="joplin-editable"><pre class="joplin-source" hidden data-joplin-language="mermaid">graph TD</pre><p>Preview</p></div>';
        open(plugin);await tick();
        assert(!rich.isContentEditable && !rich.textContent.includes('graph TD') &&
            editor.snapshot().body===plugin,'A plugin could silently lose its editable source');
        host.querySelector('.lon-notice button').click();await tick();
        assert(backedUp===plugin && rich.isContentEditable,'Missing plugin source backup');
        open('<p>Text</p><pre><button class="hljs-copy-button">Copy</button>let x = 1</pre>');
        assert(rich.isContentEditable && !rich.textContent.includes('Copy'),'Code control mistaken for plugin source');

        const start='<p>Text</p>';
        // Native rich paste can unwrap standalone spans and split MathML
        // into separate paragraphs. Check persisted data, not only the view.
        for (const [content,block] of [
            ['<img src=":/'+picture+'" alt="Map" data-lon-attachment-mode="small">',false],
            ['<a href="https://example.org/"><img src=":/'+picture+'" alt="Map"></a>',false],
            ['<span class="joplin-editable"><span class="joplin-source" hidden data-joplin-language="katex">x^2</span></span>',false],
            ['<div class="joplin-editable"><pre class="joplin-source" hidden data-joplin-language="katex">x^2</pre></div>',true]
        ]) {
            open(start);rich.focus();getSelection().collapse(rich.firstChild.firstChild,2);
            const paste=new Event('paste',{bubbles:true,cancelable:true});
            Object.defineProperty(paste,'clipboardData',{value:{getData:type=>type==='text/html'?content:''}});
            rich.dispatchEvent(paste);
            const result=editor.snapshot().body;
            assert(!result.includes('data-lon-insert-object') && !result.includes('Object') &&
                rich.querySelectorAll('p').length===(block?2:1),'Rich paste changed the paragraph structure');
            if (content.includes('img')) {
                assert(result.includes(':/'+picture) && result.includes('alt="Map"'),'Rich paste dropped image');
                if (content.includes('small')) assert(result.includes('data-lon-attachment-mode="small"'),'Rich paste dropped image size');
                else assert(result.includes('href="https://example.org/"'),'Rich paste dropped image link');
            } else assert(result.includes('x^2') && rich.querySelectorAll('math msup').length===1,'Rich paste dropped formula');
            assert(editor.undo() && editor.snapshot().body===start,'Rich paste undo');
            assert(editor.redo() && editor.snapshot().body===result,'Rich paste redo');
        }
        open(start);await tick();position();attach('paste','Clipboard.png');await tick();
        assert(editor.snapshot().body.includes(':/'+picture),'Clipboard PNG missing');
        document.execCommand('undo');await tick();
        assert(!editor.snapshot().body.includes(picture),'Clipboard Undo did not remove image');
        open(start);await tick();position();attach('drop','Finder.pdf');await tick();
        assert(editor.snapshot().body.includes(':/'+file),'Finder PDF missing');
        open(start);await tick();position();attach('drop','cancel.pdf');await tick();
        assert(editor.snapshot().body===start,'Cancelled file changed note');
        attach('drop','pending.pdf');await tick();open(start,true);
        resolve({id:file,title:'Late file'});await tick();
        attach('paste','Clipboard.png');attach('drop','Finder.pdf');await tick();
        assert(stageCalls===4 && editor.snapshot().body===start,'Read-only note accepted file');
        for(const block of [true,false]) for(const tex of ['x^2','x+\\$','\\badcommand']) {
            const stored=LotsFormula.node(document,{tex,block},'store',new Set());
            const text=LotsMarkdown.fromHTML(stored.outerHTML).trim();
            assert(text===(block?'$$\n'+tex+'\n$$':'$'+tex+'$'),'Stored formula altered: '+text);
        }
    } finally { editor.clear(); host.remove(); }
}
