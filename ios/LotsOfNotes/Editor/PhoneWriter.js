(() => {
    'use strict';
    const host = document.getElementById('lots-app');
    let noteID = '', generation = '', autoDownload = true;
    const send = (name, payload={}) => window.webkit.messageHandlers.lotsWriter.postMessage({name,noteID,generation,payload});
    const tell = (name,payload) => {
        const source = generation;
        send(name,payload).catch(error => {
            if (source===generation && noteID) editor.setStatus(error.message || String(error));
        });
    };
    const pendingWrites = new Set();
    let lastObserved, lastSaved, saveFailure, revision = 0;
    function resetWrites() {
        revision++;
        pendingWrites.clear();
        lastObserved = lastSaved = saveFailure = null;
        saveStatus.textContent = '';
    }
    function changed(snapshot) {
        lastObserved = snapshot;
        const active = generation, id = noteID, sent = ++revision;
        const latest = () => revision===sent && generation===active && noteID===id;
        const write = send('change',{...snapshot,revision:sent}).then(()=>{
            if (!latest()) return;
            lastSaved=snapshot;
            saveFailure=null;
            saveStatus.textContent='';
        }, error=>{
            if (!latest()) return;
            saveFailure=error;
            saveStatus.textContent=error.message||String(error);
        });
        pendingWrites.add(write);
        write.finally(()=>pendingWrites.delete(write));
    }
    window.LotsPrivacy = {canAccessNote: id => id === noteID};
    window.LotsAccount = {attachmentDownloadMode: () => autoDownload ? 'note' : 'click'};
    const renderer = window.marked;
    renderer.setOptions({gfm:true,breaks:true,mangle:false,headerIds:false});
    for (const block of [true,false]) {
        const pattern = block ? /^\$\$[ \t]*\n([\s\S]+?)\n\$\$[ \t]*(?:\n|$)/ : /^\$([^\s$](?:\\.|[^$\n])*?)\$(?!\d)/;
        renderer.use({extensions:[{name:block?'blockMath':'inlineMath',level:block?'block':'inline',
            start(src) {return src.indexOf(block?'$$':'$');},
            tokenizer(src) {const m=pattern.exec(src);if(m) return {type:block?'blockMath':'inlineMath',raw:m[0],tex:m[1]};},
            renderer(token) {const el=document.createElement(block?'div':'span');el.dataset.lonFormula=token.tex;if(block) el.dataset.lonDisplay='block';return el.outerHTML;}
        }]});
    }
    window.notesAPI = {
        formulaMarkup:(tex,block)=>window.LotsFormula.markup(window.katex,tex,block),
        attachmentInfo:(id,note)=>send('metadata',{id,note}),
        previewAttachment:(id,note,page,side)=>send('preview',{id,note,page,side}),
        downloadAttachment:(id,note)=>send('download',{id,note})
    };
    function markdown(body) {return renderer.parse(body);}
    const editor = window.LotsEditor.mount(host,{
        compactToolbar:true,
        linkOnPaste:true,
        renderMarkdown:markdown,
        onChange:changed,
        onAttach:()=>tell('attach'),
        onProtectSource:()=>send('protectSource'),
        pickNote:()=>send('pickNote'),
        onOpenReference:(id,anchor='')=>tell('reference',{id,anchor}),
        onOpenResource:id=>tell('openResource',{id}),
        onOpenExternal:url=>tell('external',{url})
    });
    // Local writes own their status. An attachment warning or a sync failure
    // can coexist with a failed save and must survive a successful retry.
    const saveStatus=document.createElement('span');
    saveStatus.className='lon-status lon-save-status';
    saveStatus.setAttribute('role','alert');
    host.querySelector('.lon-foot').append(saveStatus);
    host.addEventListener('click',event=>{
        if (event.target.closest('[data-lon-attachment-ui]')) return;
        const target=event.target.closest('[data-lon-href]');
        if (!target || !host.contains(target) || event.metaKey || event.ctrlKey) return;
        const href=target.dataset.lonHref;
        event.preventDefault();event.stopImmediatePropagation();
        if (/^:\/[a-f\d]{32}(?:#[\w.-]+)?$/i.test(href)) {
            const [id,anchor='']=href.slice(2).split('#');tell('reference',{id,anchor});
        }
        else if (href.startsWith('#')) window.LotsEditor.revealHeading(host.querySelector('[data-lon-anchor="'+CSS.escape(href.slice(1))+'"]'));
        else tell('external',{url:href});
    },true);
    document.addEventListener('keydown', event => {
        if (!noteID || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey) return;
        const key = event.key.toLowerCase();
        if (event.metaKey && key === 'f') {
            event.preventDefault();
            tell('keyboard', {action: event.shiftKey ? 'focus' : 'find'});
        } else if (key === 'escape') {
            // The table menu stays mounted for the lifetime of the editor.
            // Only a visible popup should consume Escape before Find or Focus.
            if ([...host.querySelectorAll('[role="dialog"],[role="menu"]')].some(panel =>
                !panel.hidden && panel.getClientRects().length)) return;
            tell('keyboard', {action: 'escape'});
        }
    });
    const article=host.querySelector('.lon-rich');
    const page = host.querySelector('.lon-page-scroll');
    // WKWebView itself stays fixed. Only the inner note pane can scroll past
    // the toolbar, and WebKit can lay it out after the tap has placed the caret.
    const viewport = window.visualViewport;
    let revealFrame = 0;
    function cancelReveal() {
        cancelAnimationFrame(revealFrame);
        revealFrame = 0;
    }
    function caretLine() {
        const selection = getSelection();
        const node = selection?.focusNode, offset = selection?.focusOffset;
        if (!node || !article.contains(node)) return;
        const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
        if (!element.isContentEditable) return;

        // Measure without touching the live selection, IME composition or undo.
        const range = document.createRange();
        range.setStart(node, offset);
        range.collapse(true);
        const rect = range.getBoundingClientRect();
        if (rect.height) return rect;

        // A collapsed range at a BR, the end of a paragraph or a trailing
        // attachment can have no box. Prefer the nearest line in that block.
        const end = node.nodeType === Node.TEXT_NODE ? node.length : node.childNodes.length;
        if (end) {
            const before = offset === end;
            if (before) range.setStart(node, offset - 1);
            else range.setEnd(node, offset + 1);
            const lines = range.getClientRects();
            const line = lines[before ? lines.length - 1 : 0];
            if (line?.height) return line;
        }
        const block = element.closest('p,div,li,td,th,pre,summary,h1,h2,h3,h4,h5,h6') || article;
        const top = block.getBoundingClientRect().top;
        return {top, bottom:top + (parseFloat(getComputedStyle(block).lineHeight) || 22)};
    }
    function revealCaret() {
        revealFrame = 0;
        if (!noteID || document.activeElement !== article || !article.isContentEditable) return;
        const line = caretLine();
        if (!line) return;
        const pane = page.getBoundingClientRect();
        const top = Math.max(pane.top, viewport?.offsetTop || 0);
        const bottom = Math.min(pane.bottom, (viewport?.offsetTop || 0) + (viewport?.height || innerHeight));
        if (bottom <= top) return;
        const gap = Math.min(18, Math.max(0, (bottom - top - (line.bottom - line.top)) / 2));
        if (line.bottom > bottom - gap) page.scrollTop += Math.ceil(line.bottom - bottom + gap);
        else if (line.top < top + gap) page.scrollTop -= Math.ceil(top + gap - line.top);
    }
    function queueReveal() {
        if (!revealFrame && noteID && document.activeElement === article)
            revealFrame = requestAnimationFrame(revealCaret);
    }
    function fitKeyboard() {
        // The native safe area often already resized the web view. Cap the
        // editor only if the visible viewport ends above its layout viewport.
        const bottom = viewport && Math.abs(viewport.scale - 1) < 0.01
            ? Math.ceil(viewport.offsetTop + viewport.height) : 0;
        host.style.maxHeight = bottom > 0 && bottom < document.documentElement.clientHeight ? bottom + 'px' : '';
        queueReveal();
    }
    new ResizeObserver(queueReveal).observe(page);
    window.addEventListener('resize', fitKeyboard);
    viewport?.addEventListener('resize', fitKeyboard);
    viewport?.addEventListener('scroll', fitKeyboard);
    article.addEventListener('focus', fitKeyboard);
    article.addEventListener('input', queueReveal);
    document.addEventListener('selectionchange', queueReveal);
    // Let WebKit start scrolling on toolbar buttons. Intercept only a
    // completed tap so it keeps the text selection and keyboard in place.
    let toolTouch;
    function touchedTool(event) {
        return event.target.closest('.lon-tools button:enabled,.lon-format-menu button:enabled,[data-lon-table-tools] button:enabled,[data-lon-table-menu] button:enabled');
    }
    host.addEventListener('touchstart', event => {
        toolTouch = null;
        if (event.touches.length !== 1 || !article.contains(document.activeElement)) return;
        const button = touchedTool(event);
        if (!button) return;
        const {clientX:x,clientY:y} = event.touches[0];
        toolTouch = {button,x,y,generation};
        if (button.closest('[data-lon-table-tools]')) event.preventDefault();
    }, {passive:false});
    host.addEventListener('touchmove', event => {
        if (!toolTouch) return;
        const {clientX:x,clientY:y} = event.touches[0];
        if (Math.hypot(x-toolTouch.x,y-toolTouch.y)>10) toolTouch=null;
    }, {passive:true});
    host.addEventListener('touchcancel', () => { toolTouch=null; });
    host.addEventListener('touchend', event => {
        const tap=toolTouch;
        toolTouch=null;
        if (!tap || event.touches.length || !event.cancelable) return;
        event.preventDefault();
        const {clientX:x,clientY:y} = event.changedTouches[0];
        if (tap.generation===generation && Math.hypot(x-tap.x,y-tap.y)<=10 &&
            tap.button.contains(document.elementFromPoint(x,y))) tap.button.click();
    }, {passive:false});
    // A change between iPad split view and a stack can remount the editor.
    // Keep only numeric DOM coordinates. Never send the selected text.
    let trackPosition=false, positionFrame=0;
    function rememberPosition() {
        if (!trackPosition || !noteID || positionFrame) return;
        positionFrame=requestAnimationFrame(()=>{
            positionFrame=0;
            if (!trackPosition || !noteID) return;
            const sel=getSelection(), path=[];
            let cursor=sel?.focusNode;
            if (!cursor || !article.contains(cursor) || cursor.parentElement?.closest('[data-lon-attachment-ui]')) return;
            while (cursor!==article && path.length<64) {
                path.unshift(Array.prototype.indexOf.call(cursor.parentNode.childNodes,cursor));
                cursor=cursor.parentNode;
            }
            if (cursor===article) send('position',{path,offset:sel.focusOffset,top:Math.round(page.scrollTop)}).catch(()=>{});
        });
    }
    function restorePosition(position) {
        let cursor=article;
        for (const index of position.path) {
            cursor=cursor.childNodes[index];
            if (!cursor) return;
        }
        if (cursor.parentElement?.closest('details:not([open]),[contenteditable="false"]')) return;
        const max=cursor.nodeType===Node.TEXT_NODE ? cursor.length : cursor.childNodes.length;
        if (position.offset<0 || position.offset>max || !article.isContentEditable) return;
        getSelection().collapse(cursor,position.offset);
        page.scrollTop=position.top;
    }
    document.addEventListener('selectionchange',rememberPosition);
    // The system's selection menu is built natively. Tell it which styles are
    // already on, never the selected text.
    let selectionState='null';
    function reportSelection() {
        const format=noteID ? editor.selectedFormat() : null, state=JSON.stringify(format);
        if (state===selectionState) return;
        selectionState=state;
        send('selection',{format}).catch(()=>{});
    }
    document.addEventListener('selectionchange',reportSelection);
    page.addEventListener('scroll',rememberPosition,{passive:true});
    // Reopening a note returns to where it was left.
    let scrollTimer=0, sentTop=0, resting;
    function sendScroll() {
        clearTimeout(scrollTimer); scrollTimer=0;
        const top=Math.round(page.scrollTop);
        if (!noteID || top===sentTop) return;
        sentTop=top;
        send('scroll',{top}).catch(()=>{});
    }
    page.addEventListener('scroll',()=>{ clearTimeout(scrollTimer); scrollTimer=setTimeout(sendScroll,250); },{passive:true});
    window.phoneWriter = {
        keyboardDidSettle: fitKeyboard,
        open(note) {
            cancelReveal();
            cancelAnimationFrame(positionFrame); positionFrame=0;
            resetWrites();
            clearTimeout(scrollTimer); scrollTimer=0; resting=null;
            selectionState='null';
            trackPosition=note.trackPosition===true;
            generation=note.generation;noteID=note.id;
            editor.open(note,{readOnly:note.readOnly,readOnlyLabel:note.readOnlyLabel,readOnlyReason:note.readOnlyReason});
            lastSaved=lastObserved=editor.snapshot();saveFailure=null;
            sentTop=note.top||0;
            if(note.top && !note.position && !note.anchor && !note.focus && !note.matches?.length) {
                page.scrollTop=note.top;
                requestAnimationFrame(()=>{ if(generation===note.generation) page.scrollTop=note.top; });
            }
            if(trackPosition && note.position && !note.anchor) requestAnimationFrame(()=>{
                if(generation===note.generation && noteID===note.id) restorePosition(note.position);
            });
            if(note.matches?.length && !note.anchor) editor.showMatches(note.matches);
            if(note.focus && !note.position && !note.anchor && !note.title && !note.readOnly) this.focus(note.focus);
            if(note.anchor) requestAnimationFrame(()=>{
                if (generation===note.generation) window.LotsEditor.revealHeading(article.querySelector('[data-lon-anchor="'+CSS.escape(note.anchor)+'"]'));
            });
        },
        format(action, value, expected) {
            if (!noteID || generation!==expected) return;
            editor.formatSelection(action,value);
            reportSelection();
        },
        showMatches(words, expected) {
            if (noteID && generation===expected) editor.showMatches(words);
        },
        // A new note is ready to type in. A checklist starts in its first item.
        focus(target) {
            if(!noteID) return;
            if(target!=='checklist') { editor.focusTitle(); return; }
            editor.focusBody();
            const row=article.querySelector('li');
            if(row) { const range=document.createRange(); range.selectNodeContents(row); range.collapse(false);
                getSelection().removeAllRanges(); getSelection().addRange(range); }
        },
        clear() {
            cancelReveal();
            noteID=''; generation=''; resetWrites();
            editor.clear(); window.dispatchEvent(new Event('lots-privacy-change'));
        },
        restoreInsertion(expected) {
            if (noteID && expected===generation && article.isContentEditable) editor.restoreSelection();
        },
        insert(file) {
            if(file.noteID===noteID && (!file.generation || file.generation===generation)) editor.insertAttachment(file);
        },
        status(text) {editor.setStatus(text);},
        pause() {
            const typing=document.activeElement;
            resting=host.contains(typing) && typing.matches('.lon-rich,textarea,input') ? {typing,generation} : null;
            return this.flush();
        },
        wasTyping(expected) {
            const waiting=resting?.generation===expected && generation===expected && !host.contains(document.activeElement);
            if (!waiting) resting=null;
            return waiting;
        },
        resume(expected) {
            const {typing}=resting || {};
            resting=null;
            if (!typing || generation!==expected || !typing.isConnected) return;
            if (typing===article) { if (article.isContentEditable) editor.restoreSelection(); }
            else typing.focus({preventScroll:true});
        },
        async flush() {
            const active=generation;
            sendScroll();
            // Resign the keyboard while its input context is still alive so
            // committed IME text reaches the same native write path.
            if (host.contains(document.activeElement)) document.activeElement.blur();
            // Autofill and keyboard suggestions can finalize a title on blur
            // without a final input event. Capture the live value once.
            const final=editor.snapshot();
            if (final && lastObserved && (final.title!==lastObserved.title || final.body!==lastObserved.body ||
                final.markupLanguage!==lastObserved.markupLanguage)) changed(final);
            while (pendingWrites.size) {
                await Promise.all([...pendingWrites]);
                if (active!==generation) throw Error('The editor changed notes while saving.');
            }
            if (saveFailure) throw saveFailure;
            if (lastSaved!==lastObserved) throw Error("Pending local edits");
        },
        preferences(values) {
            host.dataset.theme = (values.theme || "").toLowerCase();
            const style=document.documentElement.style;
            style.setProperty('--writing-size',Math.max(12,Math.min(72,Number(values.size)||16))+'px');
            for (const name of ['paper','header','ink','dim','muted','rule']) {
                const color=values.colors?.[name];
                if (/^#[0-9a-f]{6}$/i.test(color)) style.setProperty('--'+name,color);
                else style.removeProperty('--'+name);
            }
            const face={serif:'ui-serif,Georgia,serif',rounded:'ui-rounded,-apple-system,sans-serif'}[values.typeface];
            if (face) style.setProperty('--ui-font',face); else style.removeProperty('--ui-font');
            if (/^#[0-9a-f]{6}$/i.test(values.accent)) {
                style.setProperty('--accent',values.accent);
                style.setProperty('--active','color-mix(in srgb, var(--paper), var(--accent) 15%)');
                style.setProperty('--hover','color-mix(in srgb, var(--paper), var(--accent) 8%)');
            }
            style.setProperty('--writing-font',values.font==='Serif'?'Georgia,serif':values.font==='Monospaced'?'ui-monospace,monospace':'var(--ui-font,-apple-system,sans-serif)');
            style.setProperty('--writing-leading',String(Math.max(1,Math.min(2.5,values.leading))));
            style.setProperty('--writing-max',values.width==='Comfortable'?'680px':'none');
            autoDownload=values.auto!==false;window.dispatchEvent(new Event('lots-download-preference'));
        },
        revisionText(value) {
            const rendered=window.LotsEditor.previewFragment(value.format===1?markdown(value.body):value.body);
            return window.LotsInspector.paragraphsOf(rendered).join('\n\n');
        },
        outline() {return Array.from(article.querySelectorAll('h1,h2,h3,h4,h5,h6')).map(el=>el.textContent);},
        info() {
            const inspector=window.LotsInspector;
            return {outline:this.outline(),words:inspector.wordCount(inspector.paragraphsOf(article))};
        },
        jump(index) {window.LotsEditor.revealHeading(article.querySelectorAll('h1,h2,h3,h4,h5,h6')[index]);},
        exportHTML() {
            const snap=editor.snapshot();if(!snap) return '';
            const original=snap.markupLanguage===2?snap.body:markdown(snap.body);
            const owner=document.implementation.createHTMLDocument(''),target=owner.createElement('div');
            target.append(owner.importNode(window.LotsEditor.previewFragment(original),true));
            for(const link of target.querySelectorAll('[data-lon-href]')) link.setAttribute('href',link.dataset.lonHref);
            for(const chip of target.querySelectorAll('[data-lon-image]')){const img=owner.createElement('img');img.setAttribute('src',chip.dataset.lonImage);img.alt=chip.dataset.lonAlt||'';chip.replaceWith(img);}
            for(const el of target.querySelectorAll('input[type=checkbox]')) el.disabled=true;
            return target.innerHTML;}
    };
    // Paste, links and external images are sanitized by the shared rich editor.
    send('ready',{palettes:editor.palettes}).catch(()=>{});
})();
