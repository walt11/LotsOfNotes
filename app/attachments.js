// A view of local Joplin resources. Only the presentation choice belongs to the note.
(() => {
  'use strict';
  const modes = ['text','thumbnail','small','medium','large'];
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
  function description(info) {
    const type = info.kind === 'pdf' ? 'PDF' : info.kind === 'image' ? 'Image' : info.kind === 'text' ? 'Text file' : 'File';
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
      return ['image','pdf'].includes(r.info.kind) ? 'medium' : 'text';
    }
    function modeFor(r) {
      const stored = r.chip.dataset.lonAttachmentMode;
      if (!editable() && r.sessionMode)
        return r.sessionMode === 'original' ? defaultMode(r) : r.sessionMode;
      return modes.includes(stored) ? stored : defaultMode(r);
    }
    function renderable(r) {
      return !r.previewFailed && !cacheState(r) && r.info.state === 'ready' &&
        r.info.local !== false && r.info.canPreview === true && r.info.previewSupported !== false &&
        ['image','pdf','text'].includes(r.info.kind);
    }
    function updatePicker(r) {
      // No disabled or hidden menu for VoiceOver to discover on a plain file.
      const preview = r.verified && renderable(r);
      const label = preview && r.mode !== 'text' ? r.label : r.name;
      if (r.open.textContent !== label) r.open.textContent = label;
      if (r.open.title) r.open.setAttribute('aria-label',r.open.title);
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
        !r.chip.closest('[inert],[hidden]') && r.info.previewSupported === true && modeFor(r) !== 'text';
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
      const pdf = r.verified && r.info.kind === 'pdf' && r.mode !== 'text' && !cacheState(r);
      r.nav.hidden = !pdf;
      r.prev.disabled = !pdf || r.page <= 1;
      r.next.disabled = !pdf || r.page >= r.total;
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
      const verb = state && state !== 'encrypted' ? 'Download and open ' : 'Open ';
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
        return;
      }
      if (!cacheState(r)) {if (openAfter) await openFile(r); return;}
      const task = {toOpen:openAfter ? r : null};
      transfers.set(r.id, task);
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
    function request(r) {
      if (!live(r) || !r.visible || !r.info || !r.widget || !renderable(r) ||
          r.pending || r.loaded || r.deferred) return;
      // A file saved as text must pass the same decoder before offering sizes.
      // Probe only local, visible files, at the smallest supported resolution.
      const probe = r.mode === 'text';
      if (probe && r.verified) return;
      const serial = ++r.serial, page = probe ? 1 : r.page;
      r.pending = true;
      if (!probe) {
        r.view.setAttribute('aria-busy','true');
        r.view.replaceChildren(element('span','lon-file-message','Loading preview…'));
      }
      enqueue(r, async () => {
        const valid = () => live(r) && r.visible && serial === r.serial && renderable(r);
        if (!valid()) return;
        try {
          const resolution = {text:128, thumbnail:256, small:512, medium:896, large:1500}[r.mode];
          const result = await pageFor(r.id, r.noteId, page, resolution);
          if (!valid()) return;
          if (result && transferStates.has(result.state)) {setInfo(r, result); return;}
          if (!result || result.canPreview === false || (result.state && result.state !== 'ready')) {
            unavailable(r); return;
          }
          let preview;
          if (r.info.kind === 'text' && typeof result.text === 'string' && result.text.length) {
            if (!probe) preview = element('pre', 'lon-file-text', result.text);
          } else if (['pdf','image'].includes(r.info.kind) && typeof result.dataUrl === 'string' &&
                     result.dataUrl.startsWith('data:image/png;base64,')) {
            const img = element('img','lon-file-picture');
            img.draggable = false;
            img.alt = r.info.kind === 'pdf' ? r.label + ', page ' + page : (r.chip.dataset.lonAlt || r.label);
            img.src = result.dataUrl;
            await img.decode();
            if (!valid()) return;
            if (!img.naturalWidth || !img.naturalHeight) {unavailable(r); return;}
            preview = img;
          } else {unavailable(r); return;}
          r.verified = true;
          updatePicker(r);
          if (probe) return;
          makeRoom(r);
          r.view.replaceChildren(preview);
          if (preview.localName === 'img') sizePicture(r,preview);
          r.view.style.minHeight = '';
          r.total = Math.max(1, Number(result.pageCount) || 1);
          r.page = Math.min(r.total, Math.max(1, Number(result.page) || page));
          r.used = ++order; r.loaded = true;
          pageState(r);
        } catch {
          if (valid()) unavailable(r);
        } finally {
          if (serial === r.serial) {r.pending = false; r.view?.removeAttribute('aria-busy');}
        }
      });
    }
    function navigate(r, page) {
      if (!live(r) || r.mode === 'text' || r.info.kind !== 'pdf' || !r.total) return;
      const next = Math.min(r.total, Math.max(1, page));
      if (next === r.page) return;
      r.page = next; r.deferred = false; release(r, true); pageState(r); request(r);
    }
    function updateMode(r) {
      if (!r.widget || !live(r)) return;
      const mode = renderable(r) ? modeFor(r) : 'text';
      const image = r.info.kind === 'image';
      const original = image && mode !== 'text' && (!editable() && r.sessionMode
        ? r.sessionMode === 'original' : !modes.includes(r.chip.dataset.lonAttachmentMode));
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
      const header = element('span','lon-file-header');
      const open = control(r.label, 'Open '+r.label);
      open.className = 'lon-file-open'; open.dataset.attachmentAction = 'open';
      open.addEventListener('click', () => acquire(r, true));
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
      nav.setAttribute('role','group'); nav.setAttribute('aria-label','PDF pages');
      const prev = control('‹','Previous PDF page'), next = control('›','Next PDF page');
      const counter = element('span','lon-file-count');
      counter.setAttribute('aria-live','polite');
      prev.onclick = () => navigate(r,r.page-1); next.onclick = () => navigate(r,r.page+1);
      nav.append(prev,counter,next); header.append(open); widget.append(header,meta,transfer,view,nav);
      for (const type of ['click','dblclick','input','change']) widget.addEventListener(type, e => e.stopPropagation());
      widget.addEventListener('keydown', e => {
        if (!live(r)) return;
        if (e.target !== select && !e.metaKey && !e.ctrlKey && !e.altKey && r.info.kind === 'pdf' &&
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
      Object.assign(r, {widget,select,view,nav,prev,next,counter,meta,open,transfer,transferStatus,download});
    }
    function setInfo(r, info) {
      if (r.info && (r.previewFailed || r.info.state !== info.state || r.info.kind !== info.kind ||
          r.info.size !== info.size || r.info.local !== info.local || r.info.canPreview !== info.canPreview || r.info.previewSupported !== info.previewSupported)) {
        release(r);
        r.verified = r.previewFailed = false;
        r.page = 1; r.total = 0;
      }
      if (!transferStates.has(info.state)) {r.downloadError = ''; failedDownloads.delete(r.id);}
      r.info = info;
      build(r);
      r.name = info.title?.trim() || r.name;
      r.meta.textContent = (info.title && info.title !== r.label ? info.title+' · ' : '') + description(info);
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
      observer?.unobserve(r.chip);
      inWindow?.unobserve(r.chip);
      cancelAuto(r);
      clearTimeout(r.poll);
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
    function refresh(recheck = false) {
      const n = note();
      if (!allowed(n) || !visual.isConnected) {clear(); return;}
      if (n.id !== current) {clear(); current = n.id;}
      for (const r of records.values()) {
        if (!visual.contains(r.chip) || source(r.chip) !== r.id || (r.widget && !r.chip.contains(r.widget))) forget(r);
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
        const r = {chip,id,noteId:n.id,stamp,serial:0,infoEpoch:0,page:1,total:0,visible:!observer,checked:false};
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
      attributeFilter:['data-lon-image','data-lon-href','data-lon-attachment-mode']});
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
  window.LotsAttachments = Object.freeze({mount});
})();
