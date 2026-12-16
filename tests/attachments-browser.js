// Disposable DOM, deterministic visibility, and synthetic resource services.
// Real resource authorization, decoding, and synchronization are tested separately.
async function runAttachmentsBrowserRegression() {
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const until = async (predicate, message) => {
    const deadline = Date.now() + 4500;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error(message);
      await new Promise(resolve => setTimeout(resolve, 12));
    }
  };
  const id = i => i.toString(16).padStart(32, '0');
  const visual = document.createElement('div');
  visual.className = 'lon-rich';
  document.getElementById('lots-app').append(visual);
  const widget = chip => chip.querySelector('[data-lon-attachment-ui]');
  function chip(i, label, image = false) {
    const a = document.createElement(image ? 'span' : 'a');
    a.setAttribute(image ? 'data-lon-image' : 'data-lon-href', ':/' + id(i));
    if (image) a.dataset.lonAlt = label;
    a.setAttribute('role', image ? 'button' : 'link');
    a.tabIndex = 0;
    const italic = document.createElement('em'); italic.textContent = label;
    a.append(italic); visual.append(a); return a;
  }
  const transcript = 'Screenshot description\n' + 'Recognized text from a screenshot. '.repeat(32);
  const pdf = chip(1, 'Mission packet'), picture = chip(2, transcript, true), binary = chip(3, 'Archive');
  picture.dataset.lonWidth = '92'; picture.dataset.lonHeight = '63';
  const noteLink = chip(4, 'Another note'), missing = chip(5, 'Field guide'), paste = chip(6, 'Pasted attachment');
  const remoteArchive = chip(7, 'Archived photos'), external = chip(8, 'Other transfer'), encrypted = chip(9, 'Encrypted guide');
  const remote = document.createElement('a'); remote.dataset.lonHref = 'https://example.invalid'; visual.append(remote);
  const info = (i, kind, title, state='ready') => ({id:id(i),kind,title,state,size:1536,previewSupported:kind!=='file',canPreview:state==='ready' && kind!=='file'});
  const metadata = new Map([
    [id(1),info(1,'pdf','packet.pdf')], [id(2),info(2,'image','map.png')],
    [id(3),info(3,'file','archive.bin','unsupported')], [id(5),info(5,'pdf','guide.pdf','missing')],
    [id(7),info(7,'file','photos.zip','missing')], [id(8),info(8,'pdf','other.pdf','downloading')],
    [id(9),info(9,'pdf','locked.pdf','encrypted')]
  ]);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4FBzsmtHKsHnVNB5lVwAo2gUykfRi6QAAAABJRU5ErkJggg==';
  const portrait = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAUCAIAAAA7jDsBAAAAFUlEQVR4nGMQMgnDgxhGpUelqSUNAGspeeHZj04qAAAAAElFTkSuQmCC';
  const reads = [], previews = [], writes = [], opened = [], saved = [], downloads = [], waiters = new Map();
  let selected = {id:id(300), notebookId:id(350)}, delayed = null, sensor, strictSensor, downloadMode = 'click';
  const realObserver = window.IntersectionObserver;
  const priorHidden = Object.getOwnPropertyDescriptor(document,'hidden');
  let visibilityControlled = false;
  function documentHidden(value) {
    visibilityControlled = true;
    Object.defineProperty(document,'hidden',{configurable:true,value});
    document.dispatchEvent(new Event('visibilitychange'));
  }
  const visibleAll = class {
    constructor(fn, config) {this.fn=fn; if (config.rootMargin==='0px') strictSensor=this; else sensor=this;}
    show(node, visible) {this.fn([{target:node, isIntersecting:visible, intersectionRatio:visible?1:0}]);}
    observe(node) {queueMicrotask(() => this.show(node,!node.dataset.testOffscreen));}
    unobserve() {}
    disconnect() {}
  };
  let controller;
  try {
    window.IntersectionObserver = visibleAll;
    controller = window.LotsAttachments.mount(visual, {
      getNote:() => selected, canEdit:() => !selected.readOnly, attachmentDownloadMode:() => downloadMode,
      setMode:(node,mode) => {
        writes.push(mode);
        if (mode==='original') delete node.dataset.lonAttachmentMode;
        else node.dataset.lonAttachmentMode=mode;
      },
      onOpen:(rid,nid) => opened.push([rid,nid]),
      saveAttachment:(rid,nid) => saved.push([rid,nid]),
      downloadAttachment:(rid,nid) => {
        downloads.push([rid,nid]);
        return new Promise((resolve,reject) => waiters.set(rid,{resolve,reject}));
      },
      attachmentInfo:async rid => {reads.push(rid); return metadata.get(rid) || null;},
      previewAttachment:async (rid,nid,page,maxSide) => {
        previews.push({rid,nid,page,maxSide});
        if (delayed && delayed.rid === rid && delayed.page === page)
          await new Promise(resolve => {delayed.resolve=resolve;});
        const details = metadata.get(rid);
        if (rid === id(73)) return {state:'unsupported',canPreview:false};
        if (rid === id(74)) return {state:'ready',dataUrl:'data:image/png;base64,AAAA'};
        if (rid === id(75)) throw Error('Cannot render');
        if (details.kind==='text') return {...details,text:'Local text preview'};
        return {...details,dataUrl:details.kind==='pdf'?portrait:png,page,pageCount:details.kind==='pdf'?3:1};
      }
    });
  } finally {
    window.IntersectionObserver = realObserver;
  }
  const change = (node, mode) => {
    const select = widget(node).querySelector('select'); select.value=mode;
    select.dispatchEvent(new Event('change',{bubbles:true}));
  };
  try {
    controller.refresh();
    await until(() => widget(pdf)?.querySelector('img') && widget(picture)?.querySelector('img') && widget(binary) && widget(missing),
      'Expected local file widgets to resolve');
    assert(!writes.length && !widget(noteLink) && !widget(remote) && !widget(paste), 'Hydration changed the note or turned a note link into a file');
    assert(widget(pdf).dataset.presentation === 'medium', 'PDF did not default to medium');
    await until(() => widget(picture).querySelector('img')?.style.width.includes('63px'), 'Authored dimensions and source aspect were not applied');
    const pictureCard = widget(picture);
    assert(pictureCard.querySelector('.lon-file-header').hidden, 'Image header should be hidden');
    assert(!pictureCard.textContent.includes('Recognized text') &&
      !pictureCard.querySelector('.lon-file-meta').textContent.includes('map.png'), 'Image card repeated its description or filename');
    assert(pictureCard.querySelector('img').alt === transcript && picture.dataset.lonAlt === transcript,
      'The original image description must remain available for accessibility and saving');
    const disclosure = pictureCard.querySelector('.lon-file-disclosure');
    disclosure.click();
    assert(pictureCard.querySelector('.lon-file-description').textContent===transcript &&
      pictureCard.querySelector('.lon-file-header').hidden, 'Description revealed the filename');
    disclosure.click();
    assert(!pictureCard.textContent.includes('Recognized text'), 'Closed description remained visible');
    assert(widget(pdf).querySelector('.lon-file-open').textContent === 'Mission packet', 'Authored link text was replaced');
    const authored = widget(picture).querySelector('img').getBoundingClientRect();
    assert(Math.abs(authored.width-63)<1 && Math.abs(authored.height-63)<1, 'The authored 92 × 63 bounds did not contain the original square image');
    change(picture,'large');
    await until(() => pictureCard.querySelector('img'), 'Resized image missing');
    assert(!widget(pdf).querySelector('option[value="original"]'), 'PDF offered an image-only command');
    selected.readOnly = true;
    const beforeRestore=writes.length;
    change(picture,'original');
    await until(() => pictureCard.querySelector('img')?.style.width.includes('63px'), 'Read-only Original did not use authored bounds');
    assert(picture.dataset.lonAttachmentMode==='large' && writes.length===beforeRestore,'Read-only Original wrote to the note');
    selected.readOnly = false; controller.refresh();
    assert(pictureCard.querySelector('select').value==='large','Temporary size replaced the saved setting');
    change(picture,'original');
    await until(() => pictureCard.querySelector('img')?.style.width.includes('63px'), 'Restoring original size lost authored bounds');
    assert(!picture.hasAttribute('data-lon-attachment-mode') && writes.at(-1)==='original','Restoring original size retained an override');
    assert(widget(binary).dataset.presentation === 'text', 'Unknown files should start as links');
    widget(binary).querySelector('.lon-file-more').click();
    const saveLabel = window.notesAPI?.saveAttachmentLabel || 'Save attachment as…';
    const saveAction = widget(binary).querySelector('[aria-label="' + saveLabel + '"]');
    assert(saveAction, 'Missing attachment action: ' + saveLabel);
    saveAction.click();
    assert(saved.length===1 && saved[0][0]===id(3) && saved[0][1]===selected.id && !opened.length,
      'Saving an unpreviewable original should preserve its note and resource IDs without opening it');
    widget(binary).querySelector('button[data-attachment-action="open"]').click();
    await until(() => opened.length === 1, 'Opening the attachment did not invoke its native action');
    assert(opened[0][0] === id(3) && opened[0][1] === selected.id, 'Open received a stale resource or note');
    assert(!widget(binary).querySelector('select') && widget(binary).querySelector('.lon-file-view').hidden,
      'Unsupported file offered display modes');
    assert(widget(binary).querySelector('.lon-file-open').textContent==='archive.bin',
      'Unsupported file did not show the actual filename');
    assert(!previews.some(p => p.rid===id(3)), 'Unsupported file went through the decoder');
    change(pdf,'thumbnail');
    await until(() => widget(pdf).querySelector('img') && previews.some(p => p.rid===id(1) && p.maxSide===256), 'Thumbnail did not use a small raster');
    assert(pdf.firstElementChild.localName === 'em' && pdf.firstElementChild.textContent==='Mission packet', 'The original rich attachment label was modified');
    const next = widget(pdf).querySelector('[aria-label="Next PDF page"]');
    assert(next.disabled && widget(pdf).querySelector('.lon-file-nav').hidden,'Thumbnail PDF showed page controls');
    change(pdf,'small');
    await until(()=>widget(pdf).querySelector('img') && !next.disabled,'Small PDF did not restore page controls');
    next.click();
    await until(() => widget(pdf)?.querySelector('.lon-file-count')?.textContent === '2 / 3', 'The PDF page did not advance');
    widget(pdf).querySelector('[aria-label="Previous PDF page"]').click();
    await until(() => widget(pdf)?.querySelector('.lon-file-count')?.textContent === '1 / 3', 'The PDF page did not go back');
    change(pdf, 'text');
    assert(!widget(pdf).querySelector('img') && widget(pdf).querySelector('.lon-file-view').hidden, 'Text mode retained PDF image bytes');
    assert(widget(pdf).querySelector('[data-attachment-action="open"]').title.includes('packet.pdf'), 'Text mode lost the original filename/Open action');
    selected.readOnly = true;
    const changes = writes.length; change(pdf, 'large');
    await until(() => widget(pdf)?.querySelector('img'), 'Read-only user could not preview a PDF saved as text');
    assert(writes.length===changes && pdf.dataset.lonAttachmentMode==='text', 'Read-only display change mutated note state');
    selected.readOnly = false; controller.refresh();
    assert(widget(pdf).dataset.presentation==='text', 'Session-only display leaked into the writable note');
    const download = node => widget(node).querySelector('[data-attachment-action="download"]');
    const status = node => widget(node).querySelector('.lon-file-status').textContent;
    const open = node => widget(node).querySelector('[data-attachment-action="open"]');
    await until(() => widget(remoteArchive) && widget(external) && widget(encrypted), 'Remote attachments lacked metadata');
    assert(widget(remoteArchive).dataset.presentation==='text' && !download(remoteArchive).hidden &&
      !widget(remoteArchive).querySelector('.lon-file-transfer').hidden, 'Missing binary needs Download even in Text mode');
    assert(download(remoteArchive).textContent==='Download' && open(remoteArchive).title==='Download and open photos.zip',
      'Missing file did not explain its Download/Open actions');
    assert([missing, remoteArchive, encrypted, external].every(node=>!widget(node).querySelector('select')),
      'Offloaded or locked files offered preview sizes before decoding');
    sensor.show(missing,false);sensor.show(missing,true);
    controller.refresh(true);
    assert(downloads.length===0 && !previews.some(p => [id(5),id(7),id(8),id(9)].includes(p.rid)),
      'Browsing, scrolling or changing presentation fetched remote bytes');
    metadata.set(id(8),info(8,'pdf','other.pdf'));
    await until(() => widget(external).querySelector('img'), 'Did not observe a transfer started elsewhere');
    assert(!downloads.length, 'Joining an existing preview caused a new user download');
    assert(download(encrypted).textContent==='Check again' && open(encrypted).disabled, 'Encrypted resource offered an unsafe Open');
    metadata.set(id(9),info(9,'pdf','locked.pdf')); download(encrypted).click();
    await until(() => widget(encrypted).querySelector('img'), 'Could not refresh after local decryption');
    assert(!downloads.length, 'Rechecking local encryption unnecessarily requested a blob');

    const duplicate = chip(5,'Second copy of field guide');
    await until(() => widget(duplicate), 'Second missing resource reference did not render');
    download(missing).click();
    assert(status(missing)==='Downloading…' && status(duplicate)==='Downloading…', 'Download state was not shared between references');
    open(duplicate).click();
    assert(downloads.length===1 && downloads[0][1]===selected.id, 'Duplicate clicks requested the attachment twice');
    waiters.get(id(5)).reject(new Error('Network offline. Connect and try again.'));
    await until(() => status(missing).includes('offline') && download(missing).textContent==='Retry download', 'Offline error did not preserve a retry action');
    assert(opened.length===1, 'Failed download opened a file');
    download(missing).click();
    // An explicit save while a different reference is downloading must join that transfer.
    widget(duplicate).querySelector('.lon-file-more').click();
    widget(duplicate).querySelector('[aria-label="' + saveLabel + '"]').click();
    await Promise.resolve();
    assert(saved.length === 1, 'Save should wait for the original file');
    const readyGuide = info(5,'pdf','guide.pdf');
    metadata.set(id(5),readyGuide);waiters.get(id(5)).resolve(readyGuide);
    await until(() => widget(missing).querySelector('img') && widget(duplicate).querySelector('img'), 'Download did not refresh both PDF previews');
    assert(saved.length === 2 && saved[1][0] === id(5) && saved[1][1] === selected.id,
      'Save requested during an existing download was dropped');
    assert(widget(missing).querySelector('select') && widget(duplicate).querySelector('select'),
      'Downloaded PDF did not regain display controls');
    assert(downloads.length===2 && opened.length===1 && widget(missing).querySelector('.lon-file-transfer').hidden,
      'Download-only retrieval caused an extra Open or stale status');
    selected.readOnly=true;
    open(remoteArchive).click();
    const localArchive={...info(7,'file','photos.zip','unsupported'),local:true};
    metadata.set(id(7),localArchive);waiters.get(id(7)).resolve(localArchive);
    await until(() => opened.length===2, 'Text-mode filename did not download and open');
    assert(opened[1][0]===id(7) && opened[1][1]===selected.id, 'The downloaded file opened from a different note');
    selected.readOnly=false;
    metadata.set(id(6), info(6,'text',' pasted.txt')); controller.refresh(true);
    await until(() => widget(paste), 'Save-time recheck missed a newly authorized pasted attachment');
    const unchanged = writes.length;
    const bad = [];
    for (const i of [72,73,74,75,76]) {
      metadata.set(id(i),info(i,i===74?'image':'pdf','test-'+i, i===72?'too-large':'ready'));
      const node=chip(i,'test-'+i,i===74);
      node.dataset.lonAttachmentMode=i===75||i===76?'text':'large';
      bad.push(node);
    }
    controller.refresh();
    await until(()=>bad.slice(0,4).every(n=>widget(n)?.dataset.presentation==='text') &&
      previews.some(p=>p.rid===id(75)) && widget(bad[4])?.querySelector('select') && widget(paste).querySelector('select'),
      'Text fallback or a valid text-mode file did not resolve');
    assert(bad.slice(0,4).every(n=>!widget(n).querySelector('select,img') && widget(n).querySelector('.lon-file-nav').hidden &&
      widget(n).querySelector('.lon-file-view').hidden && !open(n).disabled), 'Unrenderable attachment retained a size menu, bitmap or pages');
    assert(!previews.some(p=>p.rid===id(72)) && writes.length===unchanged && bad[0].dataset.lonAttachmentMode==='large',
      'Display fallback wrote note metadata or read an oversized file');
    assert(!widget(bad[4]).querySelector('img'), 'Text choice exposed the test render');
    for(const node of bad) node.remove();
    sensor.show(picture,false);
    assert(!widget(picture).querySelector('img'), 'Scrolling offscreen retained decoded image bytes');
    sensor.show(picture,true);
    await until(() => widget(picture)?.querySelector('img'), 'Scrolling back did not restore the image');
    const resurrected = picture.cloneNode(true);
    visual.append(resurrected); picture.remove();
    await until(() => widget(resurrected)?.querySelector('img') && !widget(picture), 'Undo/paste clone kept stale UI');
    assert(resurrected.querySelectorAll('[data-lon-attachment-ui]').length===1, 'Undo or paste duplicated a widget');
    delayed={rid:id(1),page:2};
    change(pdf,'medium');
    await until(() => widget(pdf)?.querySelector('img'), 'Could not reopen PDF');
    widget(pdf).querySelector('[aria-label="Next PDF page"]').click();
    await until(() => typeof delayed.resolve === 'function', 'Delayed page request did not start');
    metadata.set(id(71),info(71,'file','stale.zip','missing'));
    const stale=chip(71,'Never open stale file');
    await until(() => widget(stale), 'Stale-selection test did not bind the missing file');
    open(stale).click();
    selected.privacyLocked = true; controller.refresh(); delayed.resolve(); delayed=null;
    waiters.get(id(71)).resolve({...info(71,'file','stale.zip','unsupported'),local:true});
    await new Promise(resolve => setTimeout(resolve, 18));
    assert(!visual.querySelector('[data-lon-attachment-ui]') && opened.length===2,
      'A late response restored page data or opened an attachment after the note locked');

    selected={id:id(400),notebookId:id(350)}; visual.replaceChildren();
    for (let n=10;n<22;n++) {metadata.set(id(n),info(n,'image','image-'+n+'.png'));chip(n,'Image '+n,true);}
    controller.refresh();
    await until(() => visual.querySelectorAll('.lon-file-retry').length>=4, 'Preview retention limit was not applied');
    assert(visual.querySelectorAll('.lon-file-picture').length<=8, 'Too many page bitmaps were retained');
    assert(!reads.includes('https://example.invalid'), 'The viewer attempted to resolve a remote URL');
    // Measure the actual decoded bitmap in a short writing viewport, not its surrounding card.
    controller.clear(); visual.replaceChildren();
    visual.style.cssText='position:fixed;top:7px;left:8px;width:min(880px,94vw);height:180px;overflow:auto;background:white;';
    const originalPicture = chip(2,'Small original',true), portraitPage = chip(1,'Portrait PDF');
    controller.refresh();
    const rendered = async node => {
      await until(() => widget(node)?.querySelector('img')?.style.getPropertyValue('--lon-file-aspect'),
        'Decoded image dimensions were unavailable');
      return widget(node).querySelector('img').getBoundingClientRect();
    };
    const natural = await rendered(originalPicture);
    assert(Math.abs(natural.width-2)<1 && Math.abs(natural.height-2)<1, 'Default image view enlarged a 2-pixel original');
    const pixelWidths = [];
    for (const [node,aspect] of [[originalPicture,1],[portraitPage,.5]]) {
      const widths = [];
      for (const mode of ['thumbnail','small','medium','large']) {
        change(node,mode);
        const pixels = await rendered(node);
        const frame = widget(node).querySelector('.lon-file-view').getBoundingClientRect();
        assert(Math.abs(pixels.width/pixels.height-aspect)<.015, mode+' distorted the preview aspect');
        if (widths.length) assert(pixels.width>widths.at(-1)+12, mode+' did not enlarge the visible bitmap');
        if (mode==='medium' || mode==='large') assert(Math.abs(frame.width-pixels.width)<2, mode+' left blank space beside the bitmap');
        if (mode==='large' && node===portraitPage)
          assert(pixels.height>visual.clientHeight*2 && visual.scrollHeight>pixels.height,'Large portrait PDF did not scroll with the note');
        widths.push(Math.round(pixels.width));
      }
      pixelWidths.push(widths.join('/'));
    }
    visual.style.width='340px';
    change(portraitPage,'medium');
    const inNarrowNote = await rendered(portraitPage);
    change(portraitPage,'large');
    const largeInNarrowNote = await rendered(portraitPage);
    assert(largeInNarrowNote.width>inNarrowNote.width+20 &&
      largeInNarrowNote.width<=visual.clientWidth, 'A narrow note did not distinguish Medium from Large');
    // The opt-in uses actual viewport intersections, independently of the
    // larger area used to pre-render local cached pages.
    controller.clear(); visual.replaceChildren();
    const baseline = downloads.length, autoNodes = [];
    for (let i=80;i<85;i++) {
      metadata.set(id(i),info(i,'pdf','report-'+i+'.pdf','missing'));
      autoNodes.push(chip(i,'Report '+i));
    }
    for (const [i,kind,eligible] of [[85,'pdf',true],[86,'file',false],[87,'image',false],[88,'text',true],[89,'pdf',true]]) {
      metadata.set(id(i), {...info(i,kind,'extra-'+i,'missing'),previewSupported:eligible});
      const target=chip(i,'Extra '+i);
      if (i===86) target.dataset.lonAttachmentMode='medium';
      if (i===87) metadata.get(id(i)).size=100*1024*1024;
      if (i===89) target.hidden=true;
      autoNodes.push(target);
    }
    metadata.set(id(92),info(92,'pdf','unlock.pdf','encrypted'));
    const newlyUnlocked = chip(92,'Locked before account settings');
    controller.refresh();
    await until(() => autoNodes.every(widget) && widget(newlyUnlocked), 'Opt-in fixtures did not acquire metadata');
    strictSensor.show(autoNodes[5],false);
    assert(!downloads.slice(baseline).length,'Viewing a note downloaded a file in manual mode');
    const preference = value => {
      downloadMode=value;
      window.dispatchEvent(new Event('lots-download-preference'));
    };
    documentHidden(true); preference('visible');
    await new Promise(resolve=>setTimeout(resolve,35));
    assert(downloads.length===baseline,'A backgrounded document started automatic downloads');
    visual.setAttribute('inert',''); documentHidden(false);
    await new Promise(resolve=>setTimeout(resolve,35));
    assert(downloads.length===baseline,'An inert editor behind account settings began fetching');
    metadata.set(id(92),info(92,'pdf','unlock.pdf'));
    visual.removeAttribute('inert'); controller.refresh(true);
    await until(() => widget(newlyUnlocked).querySelector('img'), 'Closing settings did not discover newly decrypted local bytes');
    await until(() => downloads.length===baseline+3, 'Strictly visible previews did not enter the bounded transfer queue');
    const started=downloads.slice(baseline).map(x=>x[0]), eligibleIds=autoNodes.slice(0,5).map((_,i)=>id(80+i));
    assert(started.every(value=>eligibleIds.includes(value)), 'Automatic fetch included a hidden, unsupported, unpreviewed or oversized file');
    preference('click');
    const failedId=started[0];
    waiters.get(failedId).reject(new Error('Offline during automatic download'));
    for (const rid of started.slice(1)) {
      const entry={...metadata.get(rid),state:'ready',canPreview:true,local:true};
      metadata.set(rid,entry); waiters.get(rid).resolve(entry);
    }
    await until(() => status(autoNodes[eligibleIds.indexOf(failedId)]).includes('Offline'), 'Automatic error did not become manually retryable');
    await new Promise(resolve=>setTimeout(resolve,35));
    assert(downloads.length===baseline+3,'Turning automatic downloads off did not cancel queued network work');
    const remaining=eligibleIds.filter(k=>!started.includes(k));
    strictSensor.show(autoNodes[eligibleIds.indexOf(remaining[1])],false);
    preference('visible'); controller.refresh(true);
    await until(() => downloads.some(([value]) => value===remaining[0]),'Re-enabling did not fetch the remaining visible preview');
    assert(downloads.filter(([value])=>value===failedId).length===1,'A failed automatic download retried in the background');
    assert(!downloads.some(([value])=>value===remaining[1] || value===id(85)),'A near but out-of-view file downloaded');
    strictSensor.show(autoNodes[5],true);
    await until(() => downloads.some(([value])=>value===id(85)), 'A preview scrolling into the actual viewport did not fetch');
    assert(!downloads.some(([value])=>[id(86),id(87),id(88),id(89)].includes(value)), 'Binary, oversized, Text-mode or hidden attachment was fetched automatically');
    // Filling all three slots, then switching notes, must discard the queued fourth item.
    for(const [i,n] of [[90,'Added 90'],[91,'Added 91']]) {
      metadata.set(id(i),info(i,'image',n,'missing'));chip(i,n,true);
    }
    controller.refresh();
    await until(() => downloads.some(([value])=>value===id(90)), 'Third automatic slot was not filled');
    assert(!downloads.some(([value])=>value===id(91)), 'Automatic jobs exceeded the three-slot budget');
    selected={id:id(500), notebookId:id(350)};controller.clear();visual.replaceChildren();
    for (const rid of [remaining[0],id(85),id(90)]) waiters.get(rid).resolve({...metadata.get(rid),state:'ready',local:true,canPreview:true});
    await new Promise(resolve=>setTimeout(resolve,35));
    assert(!downloads.some(([value])=>value===id(91)) && !visual.querySelector('img'),
      'Stale automatic work ran after the selected note changed');
    const noteBaseline = downloads.length;
    preference('note');
    const offscreen = chip(101,'Archive beyond the first screen');
    const sameFile = chip(101,'Same archive linked twice');
    const late = chip(102,'Receipt waiting for sync');
    const linkedNote = chip(103,'Related note');
    for (const target of [offscreen,sameFile,late,linkedNote]) target.dataset.testOffscreen = 'true';
    offscreen.dataset.lonAttachmentMode = 'text';
    metadata.set(id(101),info(101,'file','archive.zip','missing'));
    controller.refresh();
    await until(() => downloads.length === noteBaseline+1, 'An offscreen filename did not download on note open');
    assert(downloads.at(-1)[0] === id(101) && !previews.some(p=>p.rid===id(101)), 'Offscreen fetch rendered a preview or fetched a non-resource');
    waiters.get(id(101)).reject(new Error('Offline'));
    await until(() => status(offscreen).includes('Offline'), 'Offline state was not displayed');
    metadata.set(id(102),info(102,'file','receipt.zip','missing'));
    window.dispatchEvent(new CustomEvent('lots-sync-state',{detail:false}));
    await until(() => downloads.length >= noteBaseline+3, 'Sync did not retry the download and discover new metadata');
    assert(downloads.slice(noteBaseline).filter(([rid])=>rid===id(101)).length === 2 &&
      downloads.slice(noteBaseline).filter(([rid])=>rid===id(102)).length === 1, 'Repeated references started duplicate transfers');
    for (const n of [101,102]) {
      const local = {...metadata.get(id(n)),state:'unsupported',local:true};
      metadata.set(id(n),local);waiters.get(id(n)).resolve(local);
    }
    await until(() => [offscreen,sameFile,late].every(node=>widget(node)?.querySelector('.lon-file-transfer')?.hidden),
      'Note-open downloads did not complete across repeated references');
    assert(!widget(linkedNote),'An ordinary note link became an attachment');
    return 'Note-open, manual and viewport downloads, queue cancellation, offline retry, cached file opening, paging, privacy and retention passed. Actual widths in Thumbnail/Small/Medium/Large were '+
      pixelWidths[0]+' px for a 2-pixel image and '+pixelWidths[1]+' px for a portrait PDF.';
  } finally {
    controller?.clear(); visual.remove();
    if (visibilityControlled) {
      if (priorHidden) Object.defineProperty(document,'hidden',priorHidden);
      else delete document.hidden;
    }
  }
}
