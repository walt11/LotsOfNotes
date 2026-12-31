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
        retrySave.hidden = true;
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
            retrySave.hidden = true;
        }, error=>{
            if (!latest()) return;
            saveFailure=error;
            saveStatus.textContent=error.message||String(error);
            retrySave.hidden = false;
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
        mediaRange:(id,note,size,offset,length)=>send('mediaRange',{id,note,size,offset,length}),
        mediaPosition:(id,seconds)=>send('mediaPosition',seconds===undefined?{id}:{id,seconds}),
        audio:payload=>send('audio',payload),
        voice:action=>send('voice',{action}),
        pip:window.Device && (()=>send('pip')),
        saveAttachmentLabel:'Save to Files…',
        saveAttachment:(id,note,framing='')=>send('saveAttachment',{id,note,framing}),
        attachmentInfo:(id,note)=>send('metadata',{id,note}),
        async previewAttachment(id,note,page,side) {
            const source = generation;
            const result = await send('preview',{id,note,page,side});
            const size = result?.xpsSize;
            if (!size) return result;
            return {...result,xps:{size,async read(offset,length) {
                if (source !== generation || note !== noteID) throw Error('Note changed');
                return send('xpsRange',{id,note,size,offset,length});
            }}};
        },
        downloadAttachment:(id,note)=>send('download',{id,note})
    };
    function markdown(body) {return renderer.parse(body);}
    const editor = window.LotsEditor.mount(host,{
        compactToolbar:true,
        linkOnPaste:true,
        renderMarkdown:markdown,
        onChange:changed,
        onAttach:kind=>tell('attach',{imagesOnly:kind==='image'}),
        editPhoto:(id,framing)=>send('editPhoto',{id,framing}),
        onProtectSource:()=>send('protectSource'),
        playVideo:url=>tell('video',{url}),
        saveOption:(key,value)=>tell('writerOption',{key,value}),
        templates:()=>send('templates',{}),
        suggest:(prefix,term)=>send('suggest',{prefix,term}),
        preference:(key,value)=>tell('preference',{key,value}),
        addTag:title=>send('addTag',{title}),
        newLinkedNote:title=>send('newLinkedNote',{title}),
        copyHeading:link=>tell('copyHeading',{link}),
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
    const retrySave=document.createElement('button');
    retrySave.className='lon-retry-save';
    retrySave.textContent='Retry save';
    retrySave.hidden=true;
    retrySave.onclick=()=>{
        if (pendingWrites.size || !saveFailure || !lastObserved) return;
        retrySave.hidden=true;
        changed(lastObserved);
    };
    host.querySelector('.lon-foot').append(saveStatus,retrySave);
    host.addEventListener('click',event=>{
        if (event.target.closest('[data-lon-attachment-ui]')) return;
        const target=event.target.closest('[data-lon-href]');
        if (!target || !article.contains(target) || event.metaKey || event.ctrlKey) return;
        const href=target.dataset.lonHref;
        // The shared editor presents actions for editable web and email links.
        if (target.isContentEditable && /^(?:https?:\/\/|mailto:)/i.test(href) && !target.querySelector('[data-lon-image]')) return;
        // The shared editor validates the provider and sends a dedicated playback action.
        if (target.textContent.startsWith('▶ ') && /^https:\/\/(?:www\.)?(?:youtube\.com|m\.youtube\.com|youtube-nocookie\.com|youtu\.be|vimeo\.com|geo\.dailymotion\.com)\//i.test(href)) return;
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
        if (!selection?.isCollapsed || !node || !article.contains(node)) return;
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
        if (!revealFrame && noteID && document.activeElement === article && getSelection()?.isCollapsed)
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
    // Native handles and long-press selection own scrolling. A transient
    // collapsed range during a drag is not a request to reveal the caret.
    document.addEventListener('selectionchange', () => {
        if (!getSelection()?.isCollapsed) cancelReveal();
    });
    article.addEventListener('keyup', event => {
        if (/^(Arrow|Home|End|Page)/.test(event.key) && !event.shiftKey) queueReveal();
    });
    // Let WebKit start scrolling on toolbar buttons. Intercept only a
    // completed tap so it keeps the text selection and keyboard in place.
    let toolTouch;
    function touchedTool(event) {
        return event.target.closest('.lon-tools button:enabled,.lon-block-options:enabled,.lon-format-menu button:enabled,[data-lon-table-tools] button:enabled,[data-lon-table-menu] button:enabled');
    }
    host.addEventListener('touchstart', event => {
        toolTouch = null;
        if (event.target.closest('.lon-av-player,.lon-recording')) return;
        if (event.touches.length !== 1) return;
        // A tap on any part of an attachment can focus its editable parent.
        // Consume completed taps even on blank space. Only replay controls,
        // leaving scrolling and the drag handle's pointer events alone.
        const checkbox = event.target.closest('.lon-rich input[type=checkbox]:enabled');
        const inline = checkbox || event.target.closest('[data-lon-attachment-ui]');
        // The first formatting tap can arrive while WebKit is moving focus
        // from the title. Keep that tap in the same keyboard session.
        if (!inline && !article.contains(document.activeElement) &&
            !document.activeElement?.matches('.lon-title')) return;
        const button = inline ? checkbox || event.target.closest(
            'button:enabled:not(.lon-file-grip),[role="button"].lon-file-view'
        ) : touchedTool(event);
        if (!inline && !button) return;
        const {clientX:x,clientY:y} = event.touches[0];
        toolTouch = {button,x,y,generation};
        if (button?.closest('[data-lon-table-tools]')) event.preventDefault();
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
        if (tap.button && tap.generation===generation && Math.hypot(x-tap.x,y-tap.y)<=10 &&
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
    page.addEventListener('scroll',rememberPosition,{passive:true});
    const mobileSearch=window.LotsFindReplace.navigatorFor(host.querySelector('.lon-rich'));
    // Keep zoom outside the editable tree. At reduced scales the page can use
    // the whole viewport even when the writing preference is Comfortable.
    const paper = page.querySelector('.lon-page');
    let noteScale=1, pinch=null;
    function applyZoom(value,anchor) {
        const next=Math.max(0.1,Math.min(3,value));
        const y=anchor?.y ?? page.clientHeight/2;
        const x=anchor?.x ?? page.clientWidth/2;
        const top=(page.scrollTop+y)/noteScale, left=(page.scrollLeft+x)/noteScale;
        noteScale=next;
        if (next===1) paper.classList.remove('lon-fold-tables');
        paper.style.zoom=next===1?'':String(next);
        paper.style.maxWidth=next<1?'none':'';
        // Tables can fill the expanded canvas. Photos still size against the
        // original writing column, including the indentation of nested sections.
        paper.style.setProperty('--zoom-extra',next<1 ? ((1/next-1)*100)+'vw' : '');
        paper.style.width=next>1?(next*100)+'%':'';
        page.scrollTop=top*next-y;
        page.scrollLeft=left*next-x;
    }
    function zoom({action,session,scale,x,y}) {
        if (!noteID || session!==generation) return;
        if (action==='start') {
            const rect=page.getBoundingClientRect();
            pinch=y>=rect.top && y<=rect.bottom ? {value:noteScale,x:x-rect.left,y:y-rect.top} : null;
            return;
        }
        if (action==='pinch') {
            if (pinch && Number.isFinite(scale)) applyZoom(pinch.value*scale,pinch);
            return;
        }
        pinch=null;
        if (action==='fit') {
            const tables=[...article.querySelectorAll('table')].filter(t=>t.clientWidth>0);
            if (!tables.length) return;
            // Measure after layout so section padding and the outer margins count.
            const shrink=()=>{
                for (let i=0;i<5;i++) {
                    const ratio=tables.reduce((r,t)=>Math.min(r,t.clientWidth/Math.max(1,t.scrollWidth)),1);
                    if (ratio>=0.999 || noteScale<=0.1) break;
                    applyZoom(noteScale*ratio*0.995);
                }
            };
            applyZoom(1);
            shrink();
            // Whole words are too small to read in a very wide table. Fold them instead.
            if (noteScale<0.45) {
                applyZoom(1);
                paper.classList.add('lon-fold-tables');
                shrink();
            }
            for(const t of tables) t.scrollLeft=0;
            page.scrollLeft=0;
        } else if (action==='reset') applyZoom(1);
        else if (action==='out' || action==='in') applyZoom(noteScale*(action==='out'?0.8:1.25));
    }
    window.phoneWriter = {
        zoom,
        find({query,step,session}) {
            return session===generation ? mobileSearch.find(query,step) : '';
        },
        keyboardDidSettle: fitKeyboard,
        open(note) {
            mobileSearch.clear();
            cancelReveal();
            cancelAnimationFrame(positionFrame); positionFrame=0;
            resetWrites();
            trackPosition=note.trackPosition===true;
            if (noteID!==note.id && noteScale!==1) applyZoom(1);
            pinch=null;
            generation=note.generation;noteID=note.id;
            editor.open(note,{readOnly:note.readOnly,readOnlyLabel:note.readOnlyLabel,readOnlyReason:note.readOnlyReason});
            lastSaved=lastObserved=editor.snapshot();saveFailure=null;
            if(trackPosition && note.position && !note.anchor) requestAnimationFrame(()=>{
                if(generation===note.generation && noteID===note.id && getSelection()?.isCollapsed) restorePosition(note.position);
            });
            if(note.anchor) requestAnimationFrame(()=>{
                if (generation===note.generation) window.LotsEditor.revealHeading(article.querySelector('[data-lon-anchor="'+CSS.escape(note.anchor)+'"]'));
            });
        },
        clear() {
            mobileSearch.clear();
            cancelReveal();
            if (noteScale!==1) applyZoom(1);
            pinch=null;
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
        async flush() {
            const active=generation;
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
            const font = values.font || 'Arial';
            const root=document.getElementById('lots-app');
            root.dataset.night=String(!!values.isDark);
            root.dataset.skin=values.skin || 'classic';
            root.dataset.typeface=font.toLowerCase();
            const style=document.documentElement.style;
            style.setProperty('--writing-size',Math.max(12,Math.min(72,Number(values.size)||14))+'px');
            if (/^#[0-9a-f]{6}$/i.test(values.accent)) {
                style.setProperty('--accent',values.accent);
                style.setProperty('--active','color-mix(in srgb, var(--paper), var(--accent) 15%)');
                style.setProperty('--hover','color-mix(in srgb, var(--paper), var(--accent) 8%)');
            }
            style.setProperty('--writing-font',font==='Arial'?'Arial,sans-serif':font==='Serif'?'Georgia,serif':font==='Monospaced'?'ui-monospace,monospace':
                font !== 'System' && window.LotsFonts.valid(font) ?
                    window.LotsFonts.css(font) : '-apple-system,sans-serif');
            style.setProperty('--writing-leading',String(Math.max(1,Math.min(2.5,Number(values.leading)||1))));
            const paragraph = Number.isFinite(values.paragraph) ? values.paragraph : 0.5;
            style.setProperty('--writing-paragraph',Math.max(0,Math.min(1.2,paragraph))+'em');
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
            for(const chip of target.querySelectorAll('[data-lon-image]')){const img=owner.createElement('img');img.setAttribute('src',chip.dataset.lonImage);img.alt=chip.dataset.lonAlt||'';if(chip.dataset.lonFraming)img.dataset.lonFraming=chip.dataset.lonFraming;if(chip.dataset.lonInk)img.dataset.lonInk=chip.dataset.lonInk;chip.replaceWith(img);}
            for(const el of target.querySelectorAll('input[type=checkbox]')) el.disabled=true;
            return target.innerHTML;}
    };
    // Paste, links and external images are sanitized by the shared rich editor.
    send('ready').catch(()=>{});
})();
