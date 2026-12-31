// A view of local Joplin resources. Only the presentation choice belongs to the note.
(() => {
  'use strict';
  const modes = ['text','thumbnail','small','medium','large'];
  const layouts = new Map([['row','File row'],['preview','Preview'],
    ['compact','Compact Link'],['full','Full Filename']]);
  const reference = /^:\/([a-f0-9]{32})$/i;
  const selector = '[data-lon-image],[data-lon-href]';
  const widgetSelector = '[data-lon-attachment-ui]';
  const maxViews = 8;
  const maxJobs = 3;
  const transferStates = new Set(['missing','downloading','download-error','encrypted']);
  function element(tag, name, text) {
    const el = document.createElement(tag);
    if (name) el.className = name;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function control(text, label) {
    const b = element('button', '', text);
    b.type = 'button'; b.title = label; b.setAttribute('aria-label', label);
    return b;
  }
  // Clockwise quarter turns, then left/top/right/bottom in millionths of
  // the oriented image. Never derive a new crop from an already cropped bitmap.
  function framing(value) {
    if (typeof value !== 'string' || !/^[0-3](,\d{1,7}){4}$/.test(value)) return null;
    const [turns,...edges] = value.split(',').map(Number);
    const [l,t,r,b] = edges.map(n=>n/1000000);
    return l < r && t < b && r <= 1 && b <= 1 ? {turns,l,t,r,b} : null;
  }
  function encode({turns,l,t,r,b}) {
    const value = [turns,...[l,t,r,b].map(x=>Math.round(x*1000000))].join(',');
    return value === '0,0,0,1000000,1000000' ? '' : value;
  }
  // Strokes live in the original photo's coordinate system. Each placement
  // can have its own ink, independent of crop, rotation and device scale.
  const inkColors=['#f43e41','#ffcc00','#3fbb61','#2681ff','#ffffff','#111111'];
  function strokes(value) {
    if (typeof value!=='string' || value.length>65536) return null;
    try {
      const rows=JSON.parse(value);
      return Array.isArray(rows) && rows.length<=256 && rows.every(row=>
        Array.isArray(row) && row.length>=4 && row.length%2===0 && row[0]<inkColors.length &&
        [3,7,14].includes(row[1]) && row.every(n=>Number.isInteger(n) && n>=0 && n<=10000)) ? rows : null;
    } catch { return null; }
  }
  function drawInk(ctx,rows,width,height) {
    ctx.lineJoin='round'; ctx.lineCap='round';
    for (const [color,weight,...xy] of rows) {
      ctx.strokeStyle=inkColors[color];
      ctx.lineWidth=Math.max(1,weight*Math.max(width,height)/1000);
      ctx.beginPath();
      ctx.moveTo(xy[0]*width/10000,xy[1]*height/10000);
      if (xy.length===2) ctx.lineTo(xy[0]*width/10000+.01,xy[1]*height/10000);
      for (let i=2;i<xy.length;i+=2) ctx.lineTo(xy[i]*width/10000,xy[i+1]*height/10000);
      ctx.stroke();
    }
  }
  function markupDialog(record,image) {
    return new Promise(resolve=>{
      const box=framing(record.frame) || {turns:0,l:0,t:0,r:1,b:1};
      const rows=strokes(record.ink) || [];
      const dialog=element('dialog','lon-crop lon-markup');
      dialog.setAttribute('aria-label',record.drawing?'Drawing':'Mark up photo');
      const header=element('div'), stage=element('div','lon-crop-stage'), tools=element('div','lon-ink-tools');
      const canvas=framedCanvas(image,box), ctx=canvas.getContext('2d');
      const w=image.naturalWidth || image.width, h=image.naturalHeight || image.height;
      canvas.style.width='min(calc(94vw - 48px),772px,calc((90dvh - 205px) * '+canvas.width/canvas.height+'))';
      canvas.setAttribute('aria-label','Draw on the photo');
      let stroke=null, color=0, weight=7, frame=0;
      const finish=value=>{
        cancelAnimationFrame(frame);
        record.cancelCrop=null;
        dialog.close();dialog.remove();resolve(value);
      };
      record.cancelCrop=()=>finish(null);
      dialog.oncancel=e=>{e.preventDefault();finish(null);};
      const button=(title,action)=>{
        const b=control(title,title);
        b.onclick=action;
        return b;
      };
      const save=button('Save',()=>finish(rows.length?JSON.stringify(rows):''));
      const undo=button('Undo stroke',()=>{rows.pop();redraw();});
      const clear=button('Clear',()=>{rows.length=0;redraw();});
      const hint=element('strong','','Markup');
      header.append(button('Cancel',record.cancelCrop),hint,save);
      for (const [i,name] of ['Red','Yellow','Green','Blue','White','Black'].entries()) {
        const b=button(name,()=>{
          color=i;
          for (const other of tools.querySelectorAll('.lon-pen')) other.setAttribute('aria-pressed',String(other===b));
        });
        b.className='lon-pen'; b.style.setProperty('--pen',inkColors[i]);
        b.setAttribute('aria-pressed',String(i===color));
        tools.append(b);
      }
      const size=element('select');
      size.setAttribute('aria-label','Pen thickness');
      for (const [i,name] of ['Fine','Medium','Thick'].entries()) size.add(new Option(name,[3,7,14][i]));
      size.value=String(weight);size.onchange=()=>{weight=Number(size.value);};
      tools.append(size,undo,clear);
      function redraw() {
        frame=0;
        ctx.clearRect(0,0,w,h);
        ctx.drawImage(image,0,0);
        drawInk(ctx,rows,w,h);
        const encoded=rows.length?JSON.stringify(rows):'';
        const full=encoded.length>65536;
        hint.textContent=full?'Undo to fit':record.drawing?'Drawing':'Markup';
        save.disabled=full || encoded===record.ink;
        undo.disabled=clear.disabled=!rows.length;
      }
      function addPoint(e) {
        if (!stroke || stroke.id!==e.pointerId) return;
        const rect=canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const p=new DOMPoint((e.clientX-rect.left)*canvas.width/rect.width,
          (e.clientY-rect.top)*canvas.height/rect.height).matrixTransform(ctx.getTransform().inverse());
        const cap=n=>Math.round(Math.max(0,Math.min(1,n))*10000);
        const x=cap(p.x/w),y=cap(p.y/h), row=stroke.row;
        if (row.length>=10002 || (row.length>2 && Math.abs(row.at(-2)-x)+Math.abs(row.at(-1)-y)<6)) return;
        row.push(x,y);
        if (!frame) frame=requestAnimationFrame(redraw);
      }
      canvas.onpointerdown=e=>{
        if (stroke || e.button!==0 || rows.length>=256 || JSON.stringify(rows).length>65536) return;
        e.preventDefault();
        if (e.isTrusted) canvas.setPointerCapture(e.pointerId);
        stroke={id:e.pointerId,row:[color,weight]};
        rows.push(stroke.row);addPoint(e);
      };
      canvas.onpointermove=addPoint;
      canvas.onpointerup=e=>{
        if (stroke?.id!==e.pointerId) return;
        addPoint(e);stroke=null;cancelAnimationFrame(frame);redraw();
      };
      canvas.onpointercancel=canvas.onlostpointercapture=e=>{
        if (stroke?.id===e.pointerId) {stroke=null;rows.pop();redraw();}
      };
      stage.append(canvas);
      dialog.append(header,stage,tools);
      (record.chip.closest('#lots-app') || document.body).append(dialog);
      dialog.showModal();redraw();
    });
  }
  async function createDrawing(record) {
    const paper=element('canvas');
    paper.width=1600; paper.height=1200;
    const context=paper.getContext('2d');
    context.fillStyle='#fff';
    context.fillRect(0,0,paper.width,paper.height);
    const ink=await markupDialog(record,paper);
    if (!ink) return null;
    drawInk(context,strokes(ink),paper.width,paper.height);
    const blob=await new Promise(resolve=>paper.toBlob(resolve,'image/png'));
    if (!blob) throw Error('Drawing could not be saved.');
    return new File([blob],'Drawing.png',{type:'image/png'});
  }
  function framedCanvas(image, {turns,l=0,t=0,r=1,b=1}, ink) {
    const width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
    const w = turns%2 ? height : width, h = turns%2 ? width : height;
    const x = Math.min(w-1,Math.round(w*l)), y = Math.min(h-1,Math.round(h*t));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(w*r)-x);
    canvas.height = Math.max(1,Math.round(h*b)-y);
    const ctx = canvas.getContext('2d');
    ctx.translate(([0,w,w,0])[turns]-x,([0,0,h,h])[turns]-y);
    ctx.rotate(turns*Math.PI/2);
    ctx.drawImage(image,0,0);
    if (ink) drawInk(ctx,strokes(ink)||[],width,height);
    return canvas;
  }
  function cropDialog(record,image) {
    return new Promise(resolve=>{
      const initial = framing(record.frame) || {turns:0,l:0,t:0,r:1,b:1};
      let box = {...initial}, drag;
      const dialog = element('dialog','lon-crop');
      dialog.setAttribute('aria-label','Crop and rotate photo');
      const header = element('div'), stage = element('div','lon-crop-stage');
      const surface = element('div','lon-crop-surface'), selection = element('div','lon-crop-selection');
      const toolbar = element('div');
      function finish(value) {
        record.cancelCrop = null;
        dialog.close();
        dialog.remove();
        resolve(value);
      }
      record.cancelCrop = ()=>finish(null);
      dialog.oncancel = e=>{ e.preventDefault(); finish(null); };
      function button(title,fn) {
        const btn = control(title,title);
        btn.onclick = fn;
        return btn;
      }
      const save = button('Save',()=>finish(encode(box)));
      header.append(button('Cancel',record.cancelCrop),element('strong','','Crop & Rotate'),save);
      function position() {
        const {l,t,r,b} = box;
        Object.assign(selection.style,{left:l*100+'%',top:t*100+'%',width:(r-l)*100+'%',height:(b-t)*100+'%'});
        save.disabled = encode(box) === encode(initial);
      }
      function render() {
        drag = null;
        const canvas = framedCanvas(image,{turns:box.turns});
        canvas.style.width = 'min(calc(94vw - 48px),772px,' + (canvas.width/canvas.height*65) + 'dvh,calc((90dvh - 160px) * ' + (canvas.width/canvas.height) + '))';
        surface.replaceChildren(canvas,selection);
        position();
      }
      function rotate(count) {
        for (let i=0;i<count;i++) {
          const {l,t,r,b,turns} = box;
          box = {l:1-b,t:l,r:1-t,b:r,turns:(turns+1)%4};
        }
        render();
      }
      toolbar.append(button('Rotate left',()=>rotate(3)),button('Reset',()=>{
        box = {turns:0,l:0,t:0,r:1,b:1}; render();
      }),button('Rotate right',()=>rotate(1)));
      const clamp = (n,min,max)=>Math.min(max,Math.max(min,n));
      function adjust(start,corner,dx,dy) {
        const {l,t,r,b} = start;
        if (!corner) {
          dx = clamp(dx,-l,1-r); dy = clamp(dy,-t,1-b);
          Object.assign(box,{l:l+dx,r:r+dx,t:t+dy,b:b+dy});
        } else {
          if (corner.includes('l')) box.l = clamp(l+dx,0,r-Math.min(.05,r-l));
          else box.r = clamp(r+dx,l+Math.min(.05,r-l),1);
          if (corner.includes('t')) box.t = clamp(t+dy,0,b-Math.min(.05,b-t));
          else box.b = clamp(b+dy,t+Math.min(.05,b-t),1);
        }
        position();
      }
      for (const corner of ['tl','tr','bl','br']) {
        const handle = element('span','lon-crop-handle');
        handle.dataset.corner = corner;
        handle.tabIndex = 0;
        handle.setAttribute('aria-label',(corner[0]==='t'?'Top':'Bottom')+(corner[1]==='l'?' left':' right')+' crop corner, use arrow keys');
        selection.append(handle);
      }
      selection.tabIndex = 0;
      selection.setAttribute('aria-label','Move crop with arrow keys');
      selection.onkeydown = e=>{
        const delta = {ArrowLeft:[-.01,0],ArrowRight:[.01,0],ArrowUp:[0,-.01],ArrowDown:[0,.01]}[e.key];
        if (delta) { e.preventDefault(); adjust({...box},e.target.dataset.corner,...delta); }
      };
      selection.onpointerdown = e=>{
        if (drag || e.button !== 0) return;
        selection.setPointerCapture(e.pointerId);
        drag = {id:e.pointerId,corner:e.target.dataset.corner,x:e.clientX,y:e.clientY,start:{...box}};
      };
      selection.onpointermove = e=>{
        if (drag?.id !== e.pointerId) return;
        const bounds = surface.getBoundingClientRect();
        adjust(drag.start,drag.corner,(e.clientX-drag.x)/bounds.width,(e.clientY-drag.y)/bounds.height);
      };
      selection.onlostpointercapture = ()=>{ drag = null; };
      stage.append(surface);
      dialog.append(header,stage,toolbar);
      render();
      (record.chip.closest("#lots-app") || document.body).append(dialog);
      dialog.showModal();
    });
  }
  function source(chip) {return reference.exec(chip.dataset.lonImage || chip.dataset.lonHref || '')?.[1].toLowerCase();}
  function attachmentLabel(chip, info) {
    // Keep short, intentional captions on previews. A screenshot transcript
    // belongs in its description, and a plain file always shows its filename.
    const image = chip.hasAttribute('data-lon-image');
    const caption = image ? chip.dataset.lonAlt : Array.from(chip.childNodes)
      .filter(n => !n.matches?.(widgetSelector)).map(n => n.textContent).join('').trim();
    const name = info.title?.trim() || (image ? 'Image' : 'Attachment');
    const long = caption && (caption.length > 96 || /[\r\n]/.test(caption));
    return {name,label:(!image && !long && caption) || name,
      description:caption && caption !== name && (long || image) ? caption : ''};
  }
  function paged(info) {return info.kind === 'pdf' || info.kind === 'xps';}
  function description(info) {
    const type = paged(info) ? info.kind.toUpperCase() : info.kind === 'image' ? 'Image' : info.kind === 'text' ? 'Text file' : 'File';
    const size = Number(info.size);
    if (!Number.isFinite(size) || size <= 0) return type;
    if (size < 1024) return type + ' · ' + size + ' B';
    return type + ' · ' + (size < 1048576 ? Math.round(size / 1024) + ' KB' : (size / 1048576).toFixed(1).replace(/\.0$/,'') + ' MB');
  }
  function mount(visual, options) {
    let current = '', stamp = 0, order = 0, refreshQueued = false;
    const records = new Map(), transfers = new Map(), failedDownloads = new Set();
    const jobs = {local:[], download:[]};
    const activeJobs = {local:0, download:0};
    const note = () => options.getNote?.();
    const allowed = n => !!n?.id && !n.privacyLocked && !!window.LotsPrivacy?.canAccessNote(n.id, n.notebookId);
    const infoFor = options.attachmentInfo || ((id, n) => window.notesAPI.attachmentInfo(id, n));
    const pageFor = options.previewAttachment || ((id, n, page, size) => window.notesAPI.previewAttachment(id, n, page, size));
    const downloadFor = options.downloadAttachment || ((id, n) => window.notesAPI.downloadAttachment(id, n));
    const saveOriginal = options.saveAttachment || window.notesAPI?.saveAttachment;
    const downloadMode = options.attachmentDownloadMode || (() => window.LotsAccount?.attachmentDownloadMode?.() || 'note');
    function openNoteDownloads() {
      return downloadMode() === 'note' && !document.hidden && !visual.closest('[inert],[hidden]');
    }
    function needsInfo(r) { return r.visible || openNoteDownloads(); }
    function live(r) {
      const n = note();
      return records.get(r.chip) === r && r.stamp === stamp && n?.id === r.noteId &&
        allowed(n) && visual.contains(r.chip) && source(r.chip) === r.id;
    }
    function editable() {
      const n = note();
      return allowed(n) && !n.readOnly && !n.trashed && !!options.canEdit?.();
    }
    function defaultMode(r) {
      const prefs = options.displayPreferences?.();
      if (r.info.kind==='pdf' && prefs?.pdf==='Title') return 'text';
      if (r.info.kind==='image' && prefs?.image && prefs.image!=='Original') return prefs.image.toLowerCase();
      return ['image','xps','pdf'].includes(r.info.kind) ? 'medium' : 'text';
    }
    function displayStyle(r) {
      return (!editable() ? r.sessionStyle : undefined) ?? r.chip.dataset.lonAttachmentStyle;
    }
    function mediaLink(r) {
      return displayStyle(r)==='compact' && !!window.LotsMedia?.type(r.info);
    }
    function audioButton(r) {
      return displayStyle(r)==='audio-button' && window.LotsMedia?.type(r.info).startsWith('audio/');
    }
    function layoutFor(r) {
      if (r.media || r.info.kind === 'image') return '';
      const layout = displayStyle(r);
      // Old notes stored only the size. Keep text links compact and honor
      // existing preview sizes without rewriting the saved attachment.
      if (r.info.kind === 'xps' && r.sessionMode && r.sessionMode !== 'text') return 'preview';
      if (layouts.has(layout)) return layout;
      const mode = (!editable() && r.sessionMode) || r.chip.dataset.lonAttachmentMode || defaultMode(r);
      return mode === 'text' ? 'compact' : 'preview';
    }
    function modeFor(r) {
      const stored = r.chip.dataset.lonAttachmentMode;
      if (r.sessionMode && (!editable() || r.info.kind === 'xps'))
        return r.sessionMode === 'original' ? defaultMode(r) : r.sessionMode;
      const layout = layoutFor(r);
      if (layout === 'compact' || layout === 'full') return 'text';
      if (layout === 'row') return 'thumbnail';
      if (layout === 'preview' && (!modes.includes(stored) || stored === 'text'))
        return defaultMode(r) === 'text' || stored === 'text' ? 'small' : defaultMode(r);
      return modes.includes(stored) ? stored : defaultMode(r);
    }
    function renderable(r) {
      return !r.previewFailed && !cacheState(r) && r.info.state === 'ready' &&
        r.info.local !== false && r.info.canPreview === true && r.info.previewSupported !== false &&
        ['image','xps','pdf','text'].includes(r.info.kind);
    }
    // Only the selected picture has an overlay. Keep transient controls inside
    // the attachment UI so copy, history and saved markup never include them.
    let active = null;
    function dismiss() {
      if (!active) return;
      const {more, panel, listeners} = active;
      active = null;
      listeners.abort();
      panel?.remove();
      more.setAttribute('aria-expanded','false');
      more.closest('.lon-file')?.removeAttribute('data-actions');
    }
    function reveal(r) {
      if (active?.record === r) return;
      dismiss();
      const listeners = new AbortController();
      active = {record:r, more:r.more, listeners};
      r.widget.dataset.actions = '';
      if (r.photo) {
        // A tall photo may start above the visible part of the note.
        const frame = r.view.getBoundingClientRect();
        const top = visual.closest('.lon-page-scroll')?.getBoundingClientRect().top || 0;
        r.grip.style.top = r.more.style.top = Math.max(0, Math.min(frame.height-44, Math.max(0,top-frame.top)+4))+'px';
      }
      const capture = {capture:true, signal:listeners.signal};
      const outside = e => { if (!r.widget.contains(e.target)) dismiss(); };
      document.addEventListener('pointerdown', outside, capture);
      document.addEventListener('focusin', outside, capture);
      document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        e.preventDefault(); e.stopPropagation();
        dismiss();
        (r.photo ? r.view : r.more).focus({preventScroll:true});
      }, capture);
      window.addEventListener('resize', dismiss, capture);
      document.addEventListener('scroll', e => {
        if (!active?.panel?.contains(e.target)) dismiss();
      }, capture);
    }
    function showActions(r, point, moving = false) {
      if (!live(r)) return;
      if (active?.record === r && active.panel) { dismiss(); return; }
      const caret = options.attachmentCaret?.();
      reveal(r);
      const panel = element('span','lon-file-actions');
      active.panel = panel;
      panel.setAttribute('popover','manual');
      panel.setAttribute('role','group');
      panel.setAttribute('aria-label','Attachment actions');
      r.widget.append(panel);
      r.more.setAttribute('aria-expanded','true');
      function item(label, handler, style) {
        const b = control(label,label);
        if (style) b.className = style;
        b.onclick = e => {
          e.stopPropagation();
          if (active?.panel === panel && live(r)) handler();
        };
        panel.append(b);
        return b;
      }
      item(window.LotsMedia?.type(r.info) ? 'Open original…' : r.info.kind === 'xps' ? 'Open original externally…' : r.frame || r.ink ? 'Open original' : r.info.kind === 'image' ? 'Open image' : 'Open attachment', () => { dismiss(); acquire(r,true); });
      if (r.info.kind === 'image' && r.chip.dataset.lonImage && editable() && options.editPhoto) {
        async function edit(reset,markup=false) {
          dismiss();
          if (!live(r) || !editable() || r.editing) return;
          r.editing = true;
          try {
            if (!reset && cacheState(r)) await acquire(r,false);
            if (!live(r) || !editable() || (!reset && cacheState(r))) return;
            await options.editPhoto(r.chip,r.id,async () => {
              if (reset) return '';
              if (!markup && r.info.canEditPhoto && options.nativePhoto) return options.nativePhoto(r.id,r.frame);
              const visibility = document.visibilityState;
              const result = await pageFor(r.id,r.noteId,1,1500);
              if (!result?.dataUrl?.startsWith('data:image/png;base64,')) throw Error('Photo unavailable.');
              const image = new Image();
              image.src = result.dataUrl;
              await image.decode();
              return live(r) && editable() && visibility === document.visibilityState ?
                (markup ? markupDialog(r,image) : cropDialog(r,image)) : null;
            },markup);
          } catch (error) { if (live(r)) options.report?.(error); }
          finally { r.editing = false; }
        }
        item('Crop & Rotate…',()=>edit(false));
        item('Markup…',()=>edit(false,true));
        if (r.ink) item('Remove markup',()=>edit(true,true));
        if (r.frame) item(r.ink?'Reset crop and rotation':'Revert to original',()=>edit(true));
      }
      function saveAs(label,frame) {
        item(label, async () => {
          dismiss();
          if (!live(r) || r.saving) return;
          r.saving = true;
          try {
            if (cacheState(r)) await acquire(r,false);
            if (live(r) && !cacheState(r)) await saveOriginal(r.id,r.noteId,frame);
          } catch (error) { if (live(r)) options.report?.(error); }
          finally { r.saving = false; }
        });
      }
      if (saveOriginal) {
        if (r.frame) saveAs(r.ink?'Save crop without markup…':'Save edited copy…',r.frame);
        saveAs(r.frame || r.ink ? 'Save original…' : window.notesAPI?.saveAttachmentLabel || 'Save attachment as…','');
      }
      if (r.info.kind !== 'image') {
        const filename = element('span','lon-file-filename',r.name);
        panel.prepend(filename);
        const media=window.LotsMedia?.type(r.info);
        const mediaChoices=[['','Player'],['compact','Text link']];
        if (media?.startsWith('audio/')) mediaChoices.splice(1,0,['audio-button','Compact']);
        panel.append(element('span','lon-file-section',editable() ? 'Display style' : 'Display style for this view'));
        for (const [style,label] of media ? mediaChoices : layouts) {
          if (style === 'preview' && !renderable(r) && !r.info.previewSupported) continue;
          const b = item(label, () => {
            dismiss();
            // Choosing Preview explicitly leaves Thumbnail. File row also
            // renders a thumbnail, but can have a larger saved size to keep.
            const size = style === 'preview' && r.chip.dataset.lonAttachmentMode === 'thumbnail'
              ? 'medium' : '';
            r.expandedMedia=false;
            if (editable() && options.setStyle) {
              r.sessionMode = '';
              r.sessionStyle = undefined;
              options.setStyle(r.chip,style,size);
            } else {
              r.sessionMode = size;
              r.sessionStyle = style;
            }
            updateMode(r);
          });
          b.dataset.layout = media && !style ? 'player' : style;
          const chosen=media ? (audioButton(r)?'audio-button':mediaLink(r)?'compact':'') : layoutFor(r);
          b.setAttribute('aria-pressed',String(style === chosen));
        }
      }
      if ((r.info.kind === 'image' || layoutFor(r) === 'preview') && r.verified && renderable(r)) {
        panel.append(element('span','lon-file-section',(r.info.kind === 'image' ? 'Image size' : 'Preview size') + (editable() ? '' : ' for this view')));
        for (const option of r.select.options) {
          if (option.value === 'text' && r.info.kind !== 'image') continue;
          const b = item(option.value === 'text' ? 'Text link' : option.textContent, () => {
            dismiss();
            r.select.value = option.value;
            r.select.dispatchEvent(new Event('change',{bubbles:true}));
          });
          b.dataset.size = option.value;
          b.setAttribute('aria-pressed',String(option.selected));
        }
      }
      function chooseDestination() {
        panel.replaceChildren(element('span','lon-file-section','Move attachment to'));
        const cancel = item('Cancel', () => {
          dismiss();
          (r.photo ? r.view : r.more).focus({preventScroll:true});
        });
        function choice(label, node, place) {
          item(label, () => {
            if (!editable() || !visual.contains(node)) return dismiss();
            const range = document.createRange();
            place(range);
            dismiss();
            for (let section = node.nodeType === 1 ? node : node.parentElement;
                 section && section !== visual; section = section.parentElement) {
              if (section.matches('details')) section.open = true;
            }
            options.moveAttachment(r.chip,range);
            r.chip.scrollIntoView({block:'nearest'});
          });
        }
        if (caret && visual.contains(caret.endContainer)) {
          const node = caret.endContainer;
          const host = node.nodeType === 1 ? node : node.parentElement;
          if (!host.closest('summary,pre,code,a,[contenteditable=false],.lon-formula,[data-lon-href],[data-lon-image]') &&
              !host.matches('table,thead,tbody,tr,ul,ol')) {
            choice('At cursor', node, range => range.setStart(node,caret.endOffset));
          }
        }
        choice('Start of note', visual, range => range.setStart(visual,0));
        choice('End of note', visual, range => {
          range.selectNodeContents(visual); range.collapse(false);
        });
        for (const node of visual.querySelectorAll('details > summary,h1,h2,h3,h4,h5,h6')) {
          if (node.closest('[contenteditable=false],.lon-file,pre,code')) continue;
          const title = node.textContent.trim().slice(0,100) || 'Untitled';
          if (node.matches('summary')) {
            const body = node.parentElement.querySelector(':scope > summary + div:last-child') || node.parentElement;
            choice('Inside · '+title,body,range => { range.selectNodeContents(body); range.collapse(false); });
          } else choice('After · '+title,node,range => range.setStartAfter(node));
        }
        panel.setAttribute('aria-label','Move attachment to');
        position();
        cancel.focus({preventScroll:true});
      }
      if (editable() && options.moveAttachment) item('Move attachment…',chooseDestination,'lon-file-move');
      if (editable() && options.removeAttachment) item('Delete attachment…', () => {
        panel.replaceChildren(element('span','lon-file-question','Remove this attachment from this note? Other copies will stay in place.'));
        const cancel = item('Cancel',dismiss);
        item('Delete attachment', () => {
          dismiss();
          if (editable()) options.removeAttachment(r.chip);
        }, 'lon-file-delete');
        cancel.focus({preventScroll:true});
      }, 'lon-file-delete');
      panel.showPopover();
      if (moving) return chooseDestination();
      position();
      panel.querySelector('button').focus({preventScroll:true});
      function position() {
        const rect = r.more.getBoundingClientRect();
        const x = point?.x ?? rect.right, y = point?.y ?? rect.bottom;
        const viewport = window.visualViewport;
        const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
        const width = viewport?.width || innerWidth, height = viewport?.height || innerHeight;
        panel.style.maxHeight = Math.max(44,height-16)+'px';
        panel.style.left = Math.max(left+8, Math.min(x-panel.offsetWidth,left+width-panel.offsetWidth-8))+'px';
        panel.style.top = Math.max(top+8, Math.min(y+4,top+height-panel.offsetHeight-8))+'px';
      }
    }
    // Keep the move entirely inside this editor. No file bytes, HTML or
    // resource references are placed on the system drag board.
    let drag;
    function destination(x,y) {
      const hit = document.elementFromPoint(x,y);
      if (!hit || !visual.contains(hit) || hit.closest('pre,code,.lon-formula')) return;
      const section = hit.closest('summary')?.parentElement;
      const other = hit.closest('[data-lon-image],[data-lon-href]');
      const range = document.createRange();
      if (section?.matches('details')) {
        const body = section.querySelector(':scope > summary + div:last-child') || section;
        range.selectNodeContents(body); range.collapse(false);
        return {range,section,box:hit.closest('summary').getBoundingClientRect()};
      }
      if (other) {
        if (other === drag.record.chip) return;
        const box = other.getBoundingClientRect();
        const after = y > box.top+box.height/2;
        if (after) range.setStartAfter(other); else range.setStartBefore(other);
        range.collapse(true);
        return {range,box:{left:box.left,width:box.width,bottom:after ? box.bottom : box.top}};
      }
      const caret = document.caretRangeFromPoint?.(x,y);
      if (!caret || !visual.contains(caret.startContainer)) return;
      const node = caret.startContainer;
      const parent = node.nodeType === 1 ? node : node.parentElement;
      if (parent.closest('summary,pre,code,a,[contenteditable=false],.lon-formula,[data-lon-href],[data-lon-image]') ||
          parent.matches('table,thead,tbody,tr,ul,ol')) return;
      const rect = caret.getBoundingClientRect();
      return rect.height ? {range:caret,caret:rect} : {range:caret,box:hit.getBoundingClientRect()};
    }
    function startDrag(r,event,stopHold) {
      if (!editable() || !options.moveAttachment || !live(r) || !event.isPrimary || event.button !== 0) return;
      const handle = event.target.closest('.lon-file-grip');
      if (!handle && (event.pointerType !== 'mouse' || event.target.closest('button,select,.lon-file-actions,.lon-av-player'))) return;
      if (handle || event.pointerType === 'mouse') event.preventDefault();
      drag?.cancel();
      const controller = new AbortController(), opts = {capture:true,signal:controller.signal};
      const scroll = visual.closest('.lon-page-scroll');
      let marker, frame, x = event.clientX, y = event.clientY;
      const opened = new Set();
      function finish(target) {
        controller.abort();
        cancelAnimationFrame(frame);
        marker?.remove();
        delete r.widget.dataset.moving;
        drag = null;
        for (const section of opened) {
          if (!target || !section.contains(target.range.startContainer)) section.open = false;
        }
        if (target && live(r) && editable()) options.moveAttachment(r.chip,target.range);
      }
      drag = {record:r,cancel:()=>finish(null)};
      function draw() {
        if (!live(r) || !editable()) return finish(null);
        const bounds = scroll?.getBoundingClientRect();
        if (bounds && x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom) {
          if (y < bounds.top+36) scroll.scrollTop -= 9;
          else if (y > bounds.bottom-36) scroll.scrollTop += 9;
        }
        const target = destination(x,y);
        marker.hidden = !target;
        if (target) {
          const {section,box,caret} = target;
          if (section && !section.open) {opened.add(section); section.open = true;}
          Object.assign(marker.style, {left:(caret || box).left+'px',top:(caret ? caret.top : box.bottom-2)+'px',
              width:(caret ? 3 : box.width)+'px',height:(caret ? caret.height : 3)+'px'});
        }
        frame = requestAnimationFrame(draw);
      }
      document.addEventListener('pointermove', e => {
        if (e.pointerId !== event.pointerId) return;
        x = e.clientX; y = e.clientY;
        if (marker || Math.hypot(x-event.clientX,y-event.clientY)<6) return;
        stopHold(); dismiss();
        marker = element('div','lon-file-drop');
        marker.setAttribute('aria-hidden','true');
        document.body.append(marker);
        r.widget.dataset.moving = '';
        draw();
      },opts);
      document.addEventListener('pointerup', e => {
        if (e.pointerId !== event.pointerId) return;
        const target = marker && destination(e.clientX,e.clientY);
        if (target?.section) target.section.open = true;
        finish(target);
      },opts);
      document.addEventListener('pointercancel',e => {
        if (e.pointerId === event.pointerId) finish(null);
      },opts);
      document.addEventListener('keydown', e => { if (e.key === 'Escape') finish(null); },opts);
      window.addEventListener('blur',drag.cancel,opts);
    }
    function wireActions(r) {
      const {widget, view, more} = r;
      more.onclick = () => showActions(r);
      widget.addEventListener('dragstart',e => e.preventDefault());
      widget.addEventListener('pointerdown', e => startDrag(r,e,() => {
        cancel(); suppressUntil = Date.now()+900;
      }));
      let hold, start, suppressUntil = 0;
      r.grip.onclick = event => {
        if (event.detail && Date.now() < suppressUntil) return;
        showActions(r,undefined,true);
      };
      function cancel() { clearTimeout(hold); start = null; }
      widget.addEventListener('pointerdown', e => {
        cancel();
        if (!e.isPrimary || e.button !== 0 || e.target.closest('button,select,.lon-file-actions,.lon-av-player')) return;
        suppressUntil = 0;
        start = {x:e.clientX,y:e.clientY};
        hold = setTimeout(() => {
          if (!start || !live(r)) return;
          if (drag?.record === r) drag.cancel();
          suppressUntil = Date.now()+900;
          showActions(r,start);
          cancel();
        },500);
      });
      widget.addEventListener('pointermove', e => {
        if (start && Math.hypot(start.x-e.clientX,start.y-e.clientY)>10) cancel();
      });
      // WebKit can omit pointerup when the editor cancels the tap to keep
      // the keyboard closed. Never leave the hold timer armed after touchend.
      for (const type of ['pointercancel','pointerup','pointerleave','touchend','touchcancel'])
        widget.addEventListener(type,cancel,{passive:true});
      widget.addEventListener('contextmenu', e => {
        if (e.target.closest('select,.lon-file-actions')) return;
        e.preventDefault(); e.stopPropagation(); cancel();
        if (active?.record !== r || !active.panel) showActions(r,{x:e.clientX,y:e.clientY});
      });
      view.addEventListener('click', e => {
        if (!r.photo || !live(r) || e.target.closest('button') || Date.now()<suppressUntil) return;
        if (active?.record === r) dismiss();
        else reveal(r);
      });
      view.addEventListener('keydown', e => {
        if (r.photo && ['Enter',' '].includes(e.key)) {
          e.preventDefault(); showActions(r);
        }
      });
    }
    // Measure only the display button. Its contents never enter the note.
    function fitName(r) {
      const button = r.open, name = r.displayName;
      if (!name) return;
      button.textContent = name;
      const fits = () => button.scrollWidth <= button.clientWidth && button.scrollHeight <= button.clientHeight + 1;
      if (layoutFor(r) === 'full' || !button.clientWidth || fits()) return;
      const parts = Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(name),s=>s.segment);
      let lo = 0, hi = parts.length - 1;
      const shorten = length => {
        const tail = Math.min(length,Math.max(4,Math.floor(length * .46)));
        return parts.slice(0,length-tail).join('')+'…'+parts.slice(parts.length-tail).join('');
      };
      while (lo < hi) {
        const mid = Math.ceil((lo+hi)/2);
        button.textContent = shorten(mid);
        if (fits()) lo = mid;
        else hi = mid-1;
      }
      button.textContent = shorten(lo);
    }
    function photoSizing(r) {
      const bar = element('span','lon-photo-sizes');
      for (const [name,percent] of [['Small',50],['Medium',75],['Large',100]]) {
        const b = control(name,'Set image width to '+percent+'%');
        b.onpointerdown = e=>e.preventDefault();
        b.onclick = e=>{
          e.stopPropagation();
          if (live(r) && editable()) {
            options.setPhotoWidth(r.chip,percent);
            updateMode(r);
          }
        };
        bar.append(b);
      }
      const handle = control('↘','Resize image');
      handle.className='lon-photo-resize';
      handle.title='Drag to resize. Arrow keys adjust width.';
      handle.setAttribute('role','slider');
      handle.setAttribute('aria-valuemin','10');
      handle.setAttribute('aria-valuemax','100');
      const reading = element('span','lon-photo-width');
      reading.setAttribute('aria-hidden','true');
      let drag;
      handle.onpointerdown = e=>{
        if (drag || !editable() || !live(r) || e.button!==0) return;
        // Match the pointer's screen coordinates even when the note is zoomed.
        const initial=r.chip.getBoundingClientRect().width;
        // offsetWidth rounds to whole pixels. Keep the authored percentage as
        // the baseline to avoid a jump on narrow, zoomed WebKit layouts.
        const percent=r.chip.style.width.endsWith('%') ? parseFloat(r.chip.style.width) : 0;
        // Measure the actual column for a photo that starts at its natural
        // size. A parent span may be inline and have a clientWidth of zero.
        let width;
        if (percent) width=initial*100/percent;
        else {
          const savedWidth = r.chip.style.width;
          displayPhotoWidth(r,100);
          width=r.chip.getBoundingClientRect().width;
          displayPhotoWidth(r,0);
          r.chip.style.width=savedWidth;
        }
        if (!width || !Number.isFinite(width)) return;
        e.preventDefault(); e.stopPropagation();
        handle.setPointerCapture(e.pointerId);
        r.widget.dataset.resizing='';
        reading.textContent=Math.round(initial*100/width)+'%';
        drag = {id:e.pointerId,start:e.clientX,width,initial,
          sign:getComputedStyle(r.chip).direction==='rtl'?-1:1};
      };
      handle.onpointermove = e=>{
        if (!drag || e.pointerId!==drag.id) return;
        drag.percent=Math.max(10,Math.min(100,Math.round(100*(drag.initial+drag.sign*(e.clientX-drag.start))/drag.width)));
        displayPhotoWidth(r,drag.percent);
        reading.textContent=drag.percent+'%';
      };
      handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = e=>{
        if (!drag || e.pointerId!==drag.id) return;
        const percent=drag.percent;
        drag=null;
        delete r.widget.dataset.resizing;
        if (!live(r)) return;
        if (percent && e.type==='pointerup' && editable()) options.setPhotoWidth(r.chip,percent);
        updateMode(r);
      };
      handle.onkeydown = e=>{
        if (!['ArrowLeft','ArrowRight'].includes(e.key) || !editable() || !live(r)) return;
        e.preventDefault(); e.stopPropagation();
        const current=Number(r.chip.dataset.lonPercent) || Math.round(r.chip.offsetWidth*100/r.chip.parentElement.clientWidth);
        options.setPhotoWidth(r.chip,Math.min(100,Math.max(10,current+(e.key==='ArrowLeft'?-5:5))));
        updateMode(r);
      };
      r.widget.append(bar,reading,handle);
      r.sizes=bar; r.resize=handle;
    }
    function displayPhotoWidth(r,percent) {
      const enabled = percent>=10 && percent<=100;
      r.chip.style.width = enabled ? percent+'%' : '';
      r.chip.style.setProperty('--photo-fraction',enabled ? String(percent/100) : '');
      r.widget.toggleAttribute('data-percent',enabled);
      if (r.resize) {
        if (enabled) r.resize.setAttribute('aria-valuenow',String(percent));
        else r.resize.removeAttribute('aria-valuenow');
        r.resize.setAttribute('aria-valuetext',enabled ? percent+'%' : 'Original size');
      }
      if (r.sizes) for (const [i,button] of [...r.sizes.children].entries())
        button.setAttribute('aria-pressed',String(percent===[50,75,100][i]));
    }
    function updatePicker(r) {
      // No disabled or hidden menu for VoiceOver to discover on a plain file.
      const preview = r.verified && renderable(r);
      const image = r.info.kind === 'image';
      const photo = image && r.mode !== 'text';
      if (active?.record === r && (photo !== r.photo || !r.visible)) dismiss();
      r.photo = photo;
      if (image && r.chip.dataset.lonImage && options.setPhotoWidth) {
        if (!r.sizes && photo && editable()) photoSizing(r);
        if (r.sizes) r.sizes.hidden = r.resize.hidden = !photo || !editable() || !preview;
        // Existing attachments with a named size use the original capped
        // layout until the writer explicitly resizes that image.
        const fallback = !r.chip.dataset.lonAttachmentMode && {small:50,medium:75,large:100}[r.mode];
        const percent = Number(r.chip.dataset.lonPercent || fallback);
        displayPhotoWidth(r,photo && !r.sessionMode && !r.original && r.mode!=='thumbnail' ? percent : 0);
      }
      r.widget.toggleAttribute('data-photo',photo);
      r.widget.toggleAttribute('data-pdf',r.info.kind==='pdf');
      r.header.hidden = photo;
      if (image) r.open.removeAttribute('title');
      const actionsHost = photo ? r.widget : r.header;
      if (r.grip.parentNode !== actionsHost) actionsHost.prepend(r.grip);
      r.grip.hidden = !editable() || !options.moveAttachment;
      if (r.more.parentNode !== actionsHost) actionsHost.append(r.more);
      const layout = layoutFor(r);
      if (layout) r.widget.dataset.layout = layout;
      else delete r.widget.dataset.layout;
      r.meta.hidden = image || layout === 'compact';
      r.more.hidden = false;
      if (photo) {
        r.view.tabIndex = 0;
        r.view.setAttribute('role','button');
        r.view.setAttribute('aria-label',(r.chip.dataset.lonAlt || 'Image') + ', show image actions');
      } else {
        r.view.removeAttribute('role'); r.view.removeAttribute('tabindex'); r.view.removeAttribute('aria-label');
      }
      // Some importers append a size to the original link caption. Keep it in
      // the saved note, but show the size only once on the card.
      const caption = r.label.replace(/\s*\([\d.,]+\s*[KMGT]?i?B\)$/i,'');
      r.displayName = image ? 'Image' : layout === 'preview' && preview && !r.chip.dataset.lonAttachmentStyle
        ? caption || r.name : r.name;
      const ext = r.name.match(/\.([a-z0-9]{1,5})$/i)?.[1];
      r.badge.textContent = ext?.toUpperCase() || 'FILE';
      r.badge.hidden = layout !== 'compact' && !(layout === 'row' && r.view.hidden);
      fitName(r);
      if (r.open.title) r.open.setAttribute('aria-label',r.open.title);
      r.select.hidden = true;
      if (!preview) r.select.remove();
      else if (!r.select.parentNode) r.open.after(r.select);
      if (r.disclose) {
        if (preview && r.mode !== 'text') {
          if (!r.disclose.parentNode) r.widget.append(r.disclose,r.details);
        } else {
          r.disclose.remove(); r.details.remove();
          r.disclose.setAttribute('aria-expanded','false');
          r.details.hidden = true; r.details.textContent = '';
        }
      }
    }
    function run(category) {
      // A slow network must not occupy local disk/preview slots. Both queues
      // use the same cap and authorization checks before starting a job.
      const queue = jobs[category];
      while (activeJobs[category] < maxJobs && queue.length) {
        const {record,work} = queue.shift();
        if (!live(record)) continue;
        activeJobs[category]++;
        Promise.resolve().then(work).catch(() => {}).finally(() => {activeJobs[category]--; run(category);});
      }
    }
    function enqueue(r, work, category = 'local') {jobs[category].push({record:r,work}); run(category);}
    function canAuto(r) {
      if (r.infoPending || r.info?.state !== 'missing' || r.downloadError ||
          failedDownloads.has(r.id) || transfers.has(r.id) || !live(r)) return false;
      if (openNoteDownloads()) return true;
      return downloadMode() === 'visible' && r.inViewport && r.visible && !document.hidden &&
        !r.chip.closest('[inert],[hidden]') && ((window.LotsMedia?.type(r.info) && !mediaLink(r)) || (r.info.previewSupported === true && modeFor(r) !== 'text'));
    }
    function cancelAuto(r) {
      r.autoTicket = null;
      for (let i=jobs.download.length-1; i>=0; i--) if (jobs.download[i].record===r) jobs.download.splice(i,1);
    }
    function considerAuto(r) {
      if (!canAuto(r)) {
        if (r.autoTicket) cancelAuto(r);
        return;
      }
      if (r.autoTicket) return;
      const ticket = {};
      r.autoTicket = ticket;
      enqueue(r, async () => {
        if (r.autoTicket !== ticket) return;
        r.autoTicket = null;
        if (canAuto(r)) await acquire(r, false);
      }, 'download');
    }
    function release(r, keepLayout = false) {
      if (r.view) {
        if (!keepLayout) r.view.style.minHeight = '';
        else if (r.loaded) {
          const height = r.view.getBoundingClientRect().height;
          if (height > 32) r.view.style.minHeight = Math.ceil(height)+'px';
        }
      }
      r.serial++; r.pending = false; r.loaded = false;
      r.view?.replaceChildren();
      r.view?.removeAttribute('aria-busy');
    }
    function buttonNote(r, message, action, label) {
      r.view.replaceChildren();
      if (message) r.view.append(element('span', 'lon-file-message', message));
      if (!action) return;
      const b = control(label, label + ' for ' + r.label);
      b.className = 'lon-file-retry'; b.onclick = action; r.view.append(b);
    }
    function pageState(r) {
      const paging = layoutFor(r) === 'preview' && ['small','medium','large'].includes(r.mode) &&
        r.verified && paged(r.info) && r.total > 1 && !cacheState(r);
      r.nav.hidden = !paging;
      r.prev.disabled = !paging || r.page <= 1;
      r.next.disabled = !paging || r.page >= r.total;
      r.counter.textContent = r.total ? r.page + ' / ' + r.total : 'Page ' + r.page;
      r.counter.setAttribute('aria-label', r.total ? 'Page '+r.page+' of '+r.total : 'Page '+r.page);
    }
    function cacheState(r) {
      if (transfers.has(r.id)) return 'downloading';
      if (r.info?.state === 'encrypted') return 'encrypted';
      if (r.downloadError) return 'download-error';
      if (r.info?.state === 'missing' && failedDownloads.has(r.id)) return 'download-error';
      return transferStates.has(r.info?.state) ? r.info.state : '';
    }
    function transferStatus(r) {
      const state = cacheState(r);
      const message = {missing:'Not on this device', downloading:'Downloading…',
        'download-error':r.downloadError || 'The download did not finish.',
        encrypted:'Unlock end-to-end encryption to open this file.'};
      const label = {missing:'Download', downloading:'Downloading…', 'download-error':'Retry download', encrypted:'Check again'};
      r.transfer.hidden = !state;
      r.transfer.setAttribute('aria-busy', String(state === 'downloading'));
      r.transferStatus.textContent = message[state] || '';
      r.download.hidden = state === 'downloading';
      r.download.textContent = label[state] || '';
      r.download.setAttribute('aria-label', (label[state] || 'Download')+' '+r.label);
      r.open.disabled = state === 'encrypted';
      const verb = (r.media || (!state && mediaLink(r))) ? 'Play ' : r.info.kind === 'xps' ? 'Preview inline ' :
        state && state !== 'encrypted' ? 'Download and open ' : 'Open ';
      if (!state && r.info.kind === 'xps' && (r.previewFailed || r.info.state !== 'ready')) {
        r.transfer.hidden = false;
        r.download.hidden = true;
        r.transferStatus.textContent = r.info.state === 'too-large'
          ? 'This XPS exceeds the 64 MiB inline preview limit.'
          : 'Could not preview this XPS. Select the filename to retry.';
      }
      r.open.title = verb + (r.info.title || r.label);
      r.open.setAttribute('aria-label', verb + r.label);
      if (state !== 'downloading' || !r.visible || transfers.has(r.id)) {
        clearTimeout(r.poll); r.poll = 0;
      } else if (!r.poll) {
        // Another explicit Open/Download may already be in progress. This
        // observes its local state; it never requests the resource itself.
        r.poll = setTimeout(() => {r.poll = 0; if (live(r) && r.visible) resolveInfo(r, true);}, 1000);
      }
      return state;
    }
    function previewXPS(r) {
      if (!live(r)) return;
      // A click is a temporary display choice, even in a read-only note.
      // Download completion calls updateMode without opening the original.
      r.sessionMode = r.mode === 'large' ? 'medium' : 'large';
      r.deferred = false;
      if (cacheState(r)) return acquire(r,false);
      if (r.previewFailed || r.info.state !== 'ready') {
        r.page = 1;
        resolveInfo(r,true);
      } else updateMode(r);
    }
    function openFile(r) {
      return Promise.resolve().then(() => live(r) && options.onOpen?.(r.id, r.noteId))
        .catch(error => {if (live(r)) options.report?.(error);});
    }
    function peers(r) {
      return [...records.values()].filter(peer => peer.id === r.id && peer.noteId === r.noteId && peer.widget && live(peer));
    }
    async function acquire(r, openAfter) {
      if (!live(r)) return;
      if (r.info.state === 'encrypted') {resolveInfo(r, true); return;}
      const existing = transfers.get(r.id);
      if (existing) {
        if (openAfter) existing.toOpen = r;
        // Save and preview callers must wait for the shared transfer and
        // metadata refresh, including downloads started by another reference.
        return existing.done;
      }
      if (!cacheState(r)) {if (openAfter) await openFile(r); return;}
      const task = {toOpen:openAfter ? r : null};
      transfers.set(r.id, task);
      task.done = performDownload(r, task);
      return task.done;
    }
    async function performDownload(r, task) {
      for (const peer of peers(r)) {
        peer.infoEpoch++; peer.downloadError = ''; updateMode(peer);
      }
      let info;
      try {
        info = await downloadFor(r.id, r.noteId);
        if (transfers.get(r.id) !== task) return;
        if (!info) throw new Error('The attachment is unavailable.');
        if (transferStates.has(info.state) && info.state !== 'encrypted')
          throw new Error('The download did not finish.');
      } catch (error) {
        if (transfers.get(r.id) !== task) return;
        failedDownloads.add(r.id);
        for (const peer of peers(r)) peer.downloadError = error?.message || 'The download failed.';
      } finally {
        if (transfers.get(r.id) === task) {
          transfers.delete(r.id);
          for (const peer of peers(r)) {
            peer.infoEpoch++;
            if (info && !peer.downloadError) setInfo(peer, info);
            else updateMode(peer);
          }
        }
      }
      if (task.toOpen && live(task.toOpen) && !cacheState(task.toOpen)) await openFile(task.toOpen);
    }
    function unavailable(r) {
      // This is a display fallback. Leave the synced link and authored mode alone.
      r.previewFailed = true;
      r.verified = false;
      release(r);
      updateMode(r);
    }
    function makeRoom(r) {
      const loaded = [...records.values()].filter(item => item !== r && item.loaded);
      if (loaded.length < maxViews) return;
      const oldest = loaded.sort((a,b) => Number(a.visible) - Number(b.visible) || a.used - b.used)[0];
      release(oldest, true); oldest.deferred = true;
      buttonNote(oldest, '', () => {oldest.deferred = false; request(oldest);}, 'Show preview');
    }
    function sizePicture(r, img) {
      const aspect = img.naturalWidth / img.naturalHeight;
      if (!(aspect > 0) || !Number.isFinite(aspect)) return;
      img.style.setProperty('--lon-file-aspect', String(aspect));
      if (!r.original) return;
      const desired = r.originalWidth || (r.originalHeight ? r.originalHeight * aspect : img.naturalWidth);
      const width = r.originalHeight ? Math.min(desired, r.originalHeight * aspect) : desired;
      img.style.width = 'min(100%, '+width+'px)';
      const originalBounds = r.originalWidth || r.originalHeight;
      r.widget.style.width = Math.max(145, originalBounds ? width+2 : Math.min(430,width+2))+'px';
    }
    function request(r, targetPage) {
      if (!live(r) || !r.visible || !r.info || !r.widget || !renderable(r) ||
          r.pending || (r.loaded && !targetPage) || r.deferred) return;
      // A file saved as text must pass the same decoder before offering sizes.
      // Probe only local, visible files, at the smallest supported resolution.
      const probe = r.mode === 'text';
      if (probe && r.verified) return;
      const serial = ++r.serial, page = probe ? 1 : targetPage || r.page;
      const turning = !!targetPage && r.loaded;
      const failed = () => {
        if (!turning) return unavailable(r);
        pageState(r);
        r.counter.textContent = r.page+' / '+r.total+' · Page '+page+' failed. Retry with arrow.';
        r.counter.setAttribute('aria-label',r.counter.textContent);
      };
      r.pending = true;
      if (!probe) {
        r.view.setAttribute('aria-busy','true');
        if (turning) {
          r.prev.disabled = r.next.disabled = true;
          r.counter.textContent = 'Loading page '+page+'…';
        } else r.view.replaceChildren(element('span','lon-file-message','Loading preview…'));
      }
      enqueue(r, async () => {
        const valid = () => live(r) && r.visible && serial === r.serial && renderable(r);
        if (!valid()) return;
        try {
          const resolution = {text:128, thumbnail:256, small:512, medium:896, large:1500}[r.mode];
          let result = await pageFor(r.id, r.noteId, page, resolution);
          if (!valid()) return;
          if (result && transferStates.has(result.state)) {setInfo(r, result); return;}
          if (!result || result.canPreview === false || (result.state && result.state !== 'ready')) {
            failed(); return;
          }
          if (r.info.kind === 'xps' && result.xps) {
            result = await window.LotsXPS.render(result.xps,page,resolution,valid);
            if (!valid()) return;
          }
          let preview;
          if (r.info.kind === 'text' && typeof result.text === 'string' && result.text.length) {
            if (!probe) preview = element('pre', 'lon-file-text', result.text);
          } else if (['pdf','xps','image'].includes(r.info.kind) && typeof result.dataUrl === 'string' &&
                     result.dataUrl.startsWith('data:image/png;base64,')) {
            const img = element('img','lon-file-picture');
            img.draggable = false;
            img.alt = paged(r.info) ? r.label + ', page ' + page : (r.chip.dataset.lonAlt || r.label);
            img.src = result.dataUrl;
            await img.decode();
            if (!valid()) return;
            if (!img.naturalWidth || !img.naturalHeight) {failed(); return;}
            if ((r.frame || r.ink) && r.info.kind === 'image') {
              img.src = framedCanvas(img,framing(r.frame)||{turns:0},r.ink).toDataURL();
              await img.decode();
              if (!valid()) return;
            }
            preview = img;
          } else {failed(); return;}
          r.verified = true;
          updatePicker(r);
          if (probe) return;
          if (!turning) makeRoom(r);
          r.view.replaceChildren(preview);
          if (preview.localName === 'img') sizePicture(r,preview);
          r.view.style.minHeight = '';
          r.total = Math.max(1, Number(result.pageCount) || 1);
          r.page = Math.min(r.total, Math.max(1, Number(result.page) || page));
          r.used = ++order; r.loaded = true;
          pageState(r);
        } catch {
          if (valid()) failed();
        } finally {
          if (serial === r.serial) {r.pending = false; r.view?.removeAttribute('aria-busy');}
        }
      });
    }
    function navigate(r, page) {
      if (!live(r) || r.nav.hidden || r.mode === 'text' || !paged(r.info) || !r.total) return;
      const next = Math.min(r.total, Math.max(1, page));
      if (next === r.page) return;
      r.deferred = false; request(r,next);
    }
    function removePlayer(r) {
      r.media?.destroy();
      r.media=null;
      r.collapseMedia?.remove();
      r.collapseMedia=null;
      r.widget?.removeAttribute('data-media');
    }
    function updatePlayer(r) {
      const link=mediaLink(r);
      if (!link) r.expandedMedia=false;
      const show=(!link || r.expandedMedia) && r.info.local && !cacheState(r) &&
        window.LotsMedia?.type(r.info) && window.notesAPI?.mediaRange;
      if (!show || (!!r.collapseMedia !== link && r.media)) removePlayer(r);
      if (!show || r.media) return;
      r.media=window.LotsMedia.mount(r.widget,r.info,r.noteId,()=>live(r));
      r.widget.setAttribute('data-media','');
      if (link) {
        const close=control('Hide player','Hide player');
        close.className='lon-hide-player';
        r.collapseMedia=close;
        close.onclick=e=>{
          e.stopPropagation();
          r.expandedMedia=false;
          updateMode(r);
        };
        r.widget.append(close);
      }
    }
    function updateMode(r) {
      if (!r.widget || !live(r)) return;
      updatePlayer(r);
      // Keep the same playback session when switching between player sizes.
      r.widget.toggleAttribute('data-audio-button',!!r.media && audioButton(r));
      const mode = renderable(r) ? modeFor(r) : 'text';
      const image = r.info.kind === 'image';
      const original = image && mode !== 'text' && (!editable() && r.sessionMode
        ? r.sessionMode === 'original' : !modes.includes(r.chip.dataset.lonAttachmentMode) && (r.chip.dataset.lonWidth || r.chip.dataset.lonHeight || (options.displayPreferences?.().image || 'Original')==='Original'));
      const size = value => /^\d{1,4}$/.test(value || '') ? Number(value) : 0;
      const width = original ? size(r.chip.dataset.lonWidth) : 0;
      const height = original ? size(r.chip.dataset.lonHeight) : 0;
      if (mode !== r.mode || original !== r.original || width !== r.originalWidth || height !== r.originalHeight) {
        release(r); r.mode = mode; r.deferred = false;
        r.original = original;
        r.originalWidth = width; r.originalHeight = height;
        r.widget.style.width = width ? Math.max(145, width + 2)+'px' : '';
        r.widget.dataset.presentation = mode;
      }
      // Restoring authored dimensions clears the override across devices.
      let originalOption = r.select.querySelector('option[value="original"]');
      if (image && !originalOption) {
        originalOption = element('option', '', 'Original');
        originalOption.value = 'original';
        r.select.prepend(originalOption);
      } else if (!image) originalOption?.remove();
      r.select.value = original ? 'original' : mode;
      r.select.title = editable() ? 'Attachment display' : 'Attachment display for this view';
      const state = transferStatus(r);
      r.view.hidden = mode === 'text' || !!state; r.meta.hidden = mode === 'text'; pageState(r);
      updatePicker(r);
      request(r);
      considerAuto(r);
    }
    function build(r) {
      if (r.widget) return;
      // The original image/link text and rich children are left exactly where
      // they were. The serializer and clipboard omit this one presentation span.
      Object.assign(r,attachmentLabel(r.chip,r.info));
      const widget = element('span','lon-file');
      widget.dataset.lonAttachmentUi = '';
      widget.contentEditable = 'false';
      widget.setAttribute('role','group'); widget.setAttribute('aria-label','Attachment: '+r.label);
      const grip = control('⠿','Drag attachment');
      grip.className = 'lon-file-grip';
      const more = control('•••','Attachment actions');
      more.className = 'lon-file-more';
      more.setAttribute('aria-expanded','false');
      const header = element('span','lon-file-header');
      const open = control(r.label, 'Open '+r.label);
      open.className = 'lon-file-open'; open.dataset.attachmentAction = 'open';
      open.addEventListener('click', e => {
        e.preventDefault();
        if (r.media) r.media.play();
        else if (window.LotsMedia?.type(r.info)) {
          const play=()=>{
            if (!live(r) || cacheState(r)) return;
            r.expandedMedia=mediaLink(r);
            updateMode(r);
            r.media?.play();
          };
          if (cacheState(r)) acquire(r,false).then(play);
          else play();
        }
        else if (r.info.kind === 'xps') previewXPS(r);
        else acquire(r,true);
      });
      const select = element('select','lon-file-mode');
      select.setAttribute('aria-label','Preview size or text link for '+r.name);
      if (r.description) {
        const disclose = control('Description','Show description of '+r.name);
        disclose.className = 'lon-file-disclosure';
        disclose.setAttribute('aria-expanded','false');
        const details = element('span','lon-file-description');
        details.hidden = true;
        disclose.onclick = () => {
          if (!live(r) || !r.verified) return;
          details.hidden = !details.hidden;
          disclose.setAttribute('aria-expanded',String(!details.hidden));
          disclose.setAttribute('aria-label',(details.hidden ? 'Show' : 'Hide')+' description of '+r.name);
          details.textContent = details.hidden ? '' : r.description;
        };
        Object.assign(r,{disclose,details});
      }
      for (const value of modes) {
        const o = element('option', '', value[0].toUpperCase()+value.slice(1));
        o.value = value; select.append(o);
      }
      select.addEventListener('change', () => {
        if (!live(r) || !r.verified || !renderable(r)) return;
        const value = select.value;
        if (!modes.includes(value) && !(value === 'original' && r.info.kind === 'image')) return;
        if (editable()) {
          r.sessionMode = '';
          try {options.setMode(r.chip, value);}
          catch (error) {options.report?.(error);}
        } else r.sessionMode = value;
        updateMode(r);
      });
      const meta = element('span','lon-file-meta');
      meta.title = r.info.title || r.label;
      const transfer = element('span','lon-file-transfer'), transferStatus = element('span','lon-file-status');
      transferStatus.setAttribute('role','status');
      const download = control('Download','Download '+r.label);
      download.className = 'lon-file-download'; download.dataset.attachmentAction = 'download';
      download.onclick = () => acquire(r, false);
      transfer.append(transferStatus, download);
      const view = element('span','lon-file-view');
      const nav = element('span','lon-file-nav');
      const format = r.info.kind === 'xps' ? 'XPS' : 'PDF';
      nav.setAttribute('role','group'); nav.setAttribute('aria-label',format+' pages');
      const prev = control('‹','Previous '+format+' page'), next = control('›','Next '+format+' page');
      const counter = element('span','lon-file-count');
      counter.setAttribute('aria-live','polite');
      prev.onclick = () => navigate(r,r.page-1); next.onclick = () => navigate(r,r.page+1);
      const badge = element('span','lon-file-badge');
      badge.hidden = true;
      badge.setAttribute('aria-hidden','true');
      nav.append(prev,counter,next); header.append(badge,open); widget.append(header,meta,transfer,view,more,nav);
      for (const type of ['click','dblclick','input','change']) widget.addEventListener(type, e => e.stopPropagation());
      widget.addEventListener('keydown', e => {
        if (!live(r)) return;
        if (!nav.hidden && e.target !== select && !e.metaKey && !e.ctrlKey && !e.altKey && paged(r.info) &&
            ['ArrowLeft','ArrowRight'].includes(e.key)) {
          e.preventDefault(); navigate(r, r.page + (e.key === 'ArrowLeft' ? -1 : 1));
        }
        // Keep editing and notebook navigation shortcuts away from file controls.
        if (['Enter',' ','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) e.stopPropagation();
      });
      // Keep the hidden source label and its controls in one atomic file.
      // Otherwise Return can split the anchor itself and duplicate its link.
      r.attrs = {role:r.chip.getAttribute('role'), tab:r.chip.getAttribute('tabindex'),
        editable:r.chip.getAttribute('contenteditable')};
      r.chip.contentEditable = 'false';
      r.chip.setAttribute('role','presentation'); r.chip.removeAttribute('tabindex');
      r.chip.append(widget);
      options.onBuild?.();
      Object.assign(r, {widget,badge,select,view,nav,prev,next,counter,meta,open,transfer,transferStatus,download,header,more,grip});
      r.nameObserver = new ResizeObserver(() => fitName(r));
      r.nameObserver.observe(open);
      wireActions(r);
    }
    function setInfo(r, info) {
      if (r.info && (r.previewFailed || r.info.state !== info.state || r.info.kind !== info.kind ||
          r.info.size !== info.size || r.info.local !== info.local || r.info.canPreview !== info.canPreview || r.info.previewSupported !== info.previewSupported)) {
        release(r);
        r.verified = r.previewFailed = false;
        r.page = 1; r.total = 0;
      }
      if (!transferStates.has(info.state)) {r.downloadError = ''; failedDownloads.delete(r.id);}
      if (r.media && (r.info.size!==info.size || r.info.mime!==info.mime || r.info.title!==info.title))
        removePlayer(r);
      r.info = info;
      build(r);
      r.name = info.title?.trim() || r.name;
      r.meta.textContent = description(info);
      updateMode(r);
    }
    function resolveInfo(r, force = false) {
      if (r.infoPending) {if (force) r.recheck = true; return;}
      if (!force && r.checked) return;
      r.infoPending = true;
      enqueue(r, async () => {
        try {
          if (!live(r) || !needsInfo(r)) return;
          const epoch = r.infoEpoch, info = await infoFor(r.id, r.noteId);
          if (!live(r) || epoch !== r.infoEpoch) return;
          r.checked = true;
          // Joplin uses :/id for both notes and resources. A note link remains
          // an ordinary note link until an authorized resource record exists.
          if (!info) {
            if (r.widget) forget(r);
            return;
          }
          setInfo(r,info);
        } catch {
          if (live(r) && r.widget) {
            if (r.info.state === 'downloading') {
              r.downloadError = 'Could not check the download. Try again.';
              updateMode(r);
            } else unavailable(r);
          }
        } finally {
          r.infoPending = false;
          if (r.recheck && live(r)) {
            r.recheck = false; r.checked = false;
            if (needsInfo(r)) resolveInfo(r, true);
          } else if (live(r)) considerAuto(r);
        }
      });
    }
    const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
      for (const entry of entries) {
        const r = records.get(entry.target);
        if (!r || !live(r)) continue;
        r.visible = entry.isIntersecting;
        if (!r.visible) {
          if (active?.record === r) dismiss();
          clearTimeout(r.poll); r.poll = 0;
          release(r, true); r.deferred = false; considerAuto(r);
        } else if (r.info) {
          updateMode(r);
          if (cacheState(r) && !transfers.has(r.id)) resolveInfo(r, true);
        } else resolveInfo(r);
      }
    }, {root:visual.closest('.lon-page-scroll'), rootMargin:'100px'}) : null;
    // Preview-only downloads use the actual viewport, independently of bitmap preloading.
    const inWindow = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
      for (const entry of entries) {
        const r = records.get(entry.target);
        if (!r) continue;
        r.inViewport = entry.isIntersecting && entry.intersectionRatio > 0;
        considerAuto(r);
      }
    }, {root:null,rootMargin:'0px'}) : null;
    function forget(r) {
      r.cancelCrop?.();
      if (drag?.record === r) drag.cancel();
      if (active?.record === r) dismiss();
      observer?.unobserve(r.chip);
      inWindow?.unobserve(r.chip);
      cancelAuto(r);
      clearTimeout(r.poll);
      r.nameObserver?.disconnect();
      removePlayer(r);
      release(r); r.widget?.remove();
      if (r.attrs) {
        for (const [name,value] of [['role',r.attrs.role],['tabindex',r.attrs.tab],['contenteditable',r.attrs.editable]]) {
          if (value === null) r.chip.removeAttribute(name);
          else r.chip.setAttribute(name,value);
        }
      }
      records.delete(r.chip);
    }
    function clear() {
      stamp++; current = ''; jobs.local.length = 0; jobs.download.length = 0; transfers.clear(); failedDownloads.clear();
      for (const r of records.values()) forget(r);
      observer?.disconnect(); inWindow?.disconnect();
    }
    function photoFrame(chip) {
      return chip.dataset.lonImage && framing(chip.dataset.lonFraming) ? chip.dataset.lonFraming : '';
    }
    function refresh(recheck = false) {
      const n = note();
      if (!allowed(n) || !visual.isConnected) {clear(); return;}
      if (n.id !== current) {clear(); current = n.id;}
      for (const r of records.values()) {
        if (!visual.contains(r.chip) || source(r.chip) !== r.id || photoFrame(r.chip) !== r.frame || (r.chip.dataset.lonInk||'')!==r.ink || (r.widget && !r.chip.contains(r.widget))) forget(r);
      }
      for (const chip of visual.querySelectorAll(selector)) {
        const id = source(chip);
        if (!id || chip.closest(widgetSelector)) continue;
        const old = records.get(chip);
        if (old) {
          if (old.info) {
            if (recheck && needsInfo(old) && (cacheState(old) || old.previewFailed || !renderable(old)) && !transfers.has(old.id)) resolveInfo(old, true);
            updateMode(old);
          }
          else if (recheck) {
            old.checked = false;
            if (needsInfo(old)) resolveInfo(old, true);
          }
          continue;
        }
        // Undo/Redo can resurrect a clone of previously hydrated view markup.
        const clones = chip.querySelectorAll(':scope > [data-lon-attachment-ui]');
        for (const ui of clones) ui.remove();
        if (clones.length && chip.getAttribute('role') === 'presentation') {
          chip.setAttribute('role',chip.hasAttribute('data-lon-image') ? 'button' : 'link');
          if (chip.hasAttribute('data-lon-href')) chip.removeAttribute('contenteditable');
          chip.tabIndex = 0;
        }
        const r = {chip,id,ink:chip.dataset.lonInk||'',frame:photoFrame(chip),noteId:n.id,stamp,serial:0,infoEpoch:0,page:1,total:0,visible:!observer,checked:false};
        records.set(chip,r);
        inWindow?.observe(chip);
        if (observer) observer.observe(chip);
        if (needsInfo(r)) resolveInfo(r);
      }
    }
    const changes = new MutationObserver(mutations => {
      if (refreshQueued || !mutations.some(m => !m.target.closest?.(widgetSelector) &&
        (m.type === 'attributes' || [...m.addedNodes,...m.removedNodes].some(n =>
          n.nodeType === 1 && (n.matches(selector) || n.querySelector(selector)))))) return;
      refreshQueued = true;
      queueMicrotask(() => {refreshQueued = false; refresh();});
    });
    changes.observe(visual,{subtree:true,childList:true,attributes:true,
      attributeFilter:['data-lon-ink','data-lon-percent','data-lon-framing','data-lon-image','data-lon-href','data-lon-attachment-mode','data-lon-attachment-style']});
    window.addEventListener('lots-privacy-change', clear);
    function reevaluate() {
      for (const r of records.values()) {
        if (!r.checked && needsInfo(r)) resolveInfo(r);
        else considerAuto(r);
      }
    }
    window.addEventListener('lots-download-preference', reevaluate);
    document.addEventListener('visibilitychange', reevaluate);
    function retryAfterConnection() {
      if (!current || !allowed(note())) return;
      failedDownloads.clear();
      for (const r of records.values()) r.downloadError = '';
      refresh(true);
    }
    window.addEventListener('online', retryAfterConnection);
    window.addEventListener('lots-sync-state', event => {
      if (event.detail === false) retryAfterConnection();
    });
    return Object.freeze({refresh,clear});
  }
  window.LotsAttachments = Object.freeze({mount,framing,framedCanvas,strokes,createDrawing});
})();
