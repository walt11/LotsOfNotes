// Exports a readable snapshot of the current note. Joplin resources stay on
// this Mac and are included only when the source note actually refers to them.
(() => {
  'use strict';
  let core = window.lotsRuntime, busy = false;
  window.addEventListener('lots-runtime-ready', () => { core = core || window.lotsRuntime; }, {once:true});
  const localRef = /^:\/([0-9a-f]{32})$/i;
  const raster = /^image\/(?:png|jpeg|gif|webp|bmp|avif|tiff)$/i;
  const extensions = {md:'Markdown document', html:'HTML document', txt:'Plain text', pdf:'PDF document'};
  const pageStyle = `
.ln-export {color:#20242a;background:white;font:16px/1.55 -apple-system,BlinkMacSystemFont,"Helvetica Neue",sans-serif;overflow-wrap:anywhere;}
.ln-export h1,.ln-export h2,.ln-export h3 {line-height:1.22;break-after:avoid;}
.ln-export > h1 {margin:0 0 .8em;font-size:2em;}
.ln-export blockquote {border-left:3px solid #bec8d0;padding-left:1em;margin-left:0;}
.ln-export img {max-width:100%;height:auto;}
.ln-export table {border-collapse:collapse;max-width:100%;}
.ln-export th,.ln-export td {border:1px solid #ccd0d4;padding:.25em .55em;vertical-align:top;}
.ln-export pre {white-space:pre-wrap;padding:.65em;background:#f3f4f5;}
.ln-export a {color:#205f95;}
.ln-export .joplin-checklist {list-style:none;}
@media screen {body {max-width:780px;margin:2em auto;padding:0 1.3em;}}
@media print {hr[data-page-break]{break-after:page;border:none}.ln-export {font-size:11pt;} .ln-export a {text-decoration:none;} .ln-export img {break-inside:avoid;max-height:220mm;}}
`;
  function safeName(value) {
    const cleaned = String(value || '').replace(/[\\/:\x00-\x1f\x7f]/g, '-').trim().replace(/^\.+/, '').trim();
    let result = '', bytes = 0;
    for (const letter of cleaned) {
      const point = letter.codePointAt(0);
      bytes += point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4;
      if (bytes > 180 || result.length >= 92) break;
      result += letter;
    }
    return result.trim() || 'Untitled';
  }
  function checkPrivacy(note) {
    if (!note?.id || note.privacyLocked || !window.LotsPrivacy?.canAccessNote(note.id, note.notebookId))
      throw new Error('Unlock this note and its notebook before exporting.');
  }
  async function current(note) {
    checkPrivacy(note);
    await window.notesAPI.ready;
    if (!core) throw new Error('The local note library is unavailable.');
    const source = await core.Note.load(note.id);
    if (!source || source.encryption_applied || source.is_locked || source.parent_id !== note.notebookId ||
        ![1,2].includes(source.markup_language)) throw new Error('This note is unavailable for export.');
    checkPrivacy(note);
    return source;
  }
  function label(node, fallback) {
    // The editor uses a short image placeholder. Retain concise descriptions
    // in accessible exports, without turning imported OCR into a file label.
    const alt=(node.getAttribute('data-lon-alt') || '').trim();
    if (alt && alt.length<=100 && !/[\r\n]/.test(alt)) return alt;
    return (node.textContent || fallback).trim() || fallback;
  }
  function textWith(node, suffix) {
    node.replaceWith(document.createTextNode(label(node, 'Attachment') + suffix));
  }
  function plainText(root) {
    function walk(node) {
      if (node.nodeType === 3) return node.nodeValue;
      const tag = node.localName;
      if (tag === 'br') return '\n';
      if (tag === 'hr') return '\n────────\n';
      if (tag === 'input') return node.checked ? '[x] ' : '[ ] ';
      if (tag === 'pre') return '\n' + node.textContent + '\n';
      const children = Array.from(node.childNodes, walk).join('');
      if (tag === 'a') {
        const href = node.getAttribute('href');
        return /^(https?:|mailto:)/i.test(href || '') && children.trim() !== href ?
          children + ' (' + href + ')' : children;
      }
      if (tag === 'li') {
        let marker = '• ';
        if (node.parentElement?.localName === 'ol') {
          const list = node.parentElement;
          const start = Number(list.getAttribute('start') || 1);
          marker = (start + Array.from(list.children).indexOf(node)) + '. ';
        } else if (node.querySelector('input[type="checkbox"]')) marker = '';
        return marker + children.trim() + '\n';
      }
      if (tag === 'td' || tag === 'th') return children + (node.nextElementSibling ? '\t' : '');
      if (tag === 'tr') return children + '\n';
      if (['p','div','blockquote','ul','ol','table','h1','h2','h3','h4','h5','h6','details','summary','dt','dd'].includes(tag))
        return '\n' + children + '\n';
      return children;
    }
    return walk(root).replace(/^\n+|\n+$/g, '') + '\n';
  }
  async function documentFor(note, source, format) {
    const title = String(note.title || 'Untitled');
    const article = document.createElement('article');
    article.className = 'ln-export';
    const h1 = document.createElement('h1');
    h1.textContent = title;
    const body = source.markup_language === 1 ? await window.notesAPI.renderMarkdown(note.body) : note.body;
    article.append(h1, window.LotsEditor.previewFragment(body || ''));
    for (const chip of article.querySelectorAll('[data-lon-formula]')) {
      const spec = window.LotsFormula.fromNode(chip);
      if (format === 'txt') chip.replaceWith(document.createTextNode(spec.tex));
      else {
        try { chip.replaceWith(window.LotsFormula.node(document, spec, 'export')); }
        catch { chip.replaceWith(document.createTextNode(spec.tex)); }
      }
    }
    const cache = new Map();
    const references = new Set(Array.from((source.body || '').matchAll(/:\/([0-9a-f]{32})(?![0-9a-f])/gi),
      match => match[1].toLowerCase()));
    async function resource(id) {
      if (cache.has(id)) return cache.get(id);
      // An unsaved draft can name a resource that is not part of the saved note.
      // Never use a caller-provided ID to read arbitrary local attachments.
      const item = references.has(id.toLowerCase()) ? await window.notesAPI.permittedResource(id,note.id) : null;
      let result = {item, available:false, data:''};
      if (item && !item.encryption_applied && !item.deleted_time &&
          format !== 'txt' && (format === 'html' || raster.test(item.mime)) &&
          await core.Resource.isReady(item)) {
        checkPrivacy(note);
        try {
          const file = core.Resource.fullPath(item);
          const handle = await core.fs.open(file,core.fs.constants.O_RDONLY | core.fs.constants.O_NOFOLLOW | core.fs.constants.O_NONBLOCK);
          let bytes;
          try {
            const stat = await handle.stat();
            if (!stat.isFile() || stat.nlink !== 1) throw Error("Invalid resource");
            bytes = await handle.readFile();
          } finally { await handle.close(); }
          if (!await window.notesAPI.permittedResource(id,note.id)) throw Error('File access changed.');
          result = {item, available:true, data:bytes.toString('base64')};
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      cache.set(id, result);
      return result;
    }
    for (const node of article.querySelectorAll('[data-lon-href],[data-lon-image]')) {
      checkPrivacy(note);
      const image = node.hasAttribute('data-lon-image');
      const target = node.getAttribute(image ? 'data-lon-image' : 'data-lon-href');
      const id = localRef.exec(target || '')?.[1];
      if (!id) {
        if (!image) node.setAttribute('href', target);
        else {
          const anchor = document.createElement('a');
          anchor.href = target;
          anchor.textContent = label(node, 'Image');
          node.replaceWith(anchor);
        }
        continue;
      }
      const {item, available, data} = await resource(id);
      if (!item && !image) {
        // A Joplin note link targets the library and cannot open a second
        // note within a single-file export. Keep its visible label.
        const other = await core.Note.load(id, {fields:['id']});
        textWith(node, other ? '' : ' (attachment unavailable on this Mac)');
      } else if (format === 'txt') {
        textWith(node, '');
      } else if (image && available && raster.test(item?.mime)) {
        const img = document.createElement('img');
        const box = window.LotsAttachments?.framing(node.dataset.lonFraming);
        if (window.LotsAttachments?.strokes(node.dataset.lonInk)) {
          const png = await core.runAttachmentPreview('image',1,1600,Buffer.from(data,'base64'));
          checkPrivacy(note);
          const source = new Image();
          source.src = 'data:image/png;base64,' + png.subarray(4).toString('base64');
          await source.decode();
          checkPrivacy(note);
          img.src = window.LotsAttachments.framedCanvas(source,box || {turns:0},node.dataset.lonInk).toDataURL();
        } else if (box) {
          const png = await core.runAttachmentPreview('image',1,1600,Buffer.from(data,'base64'),node.dataset.lonFraming);
          checkPrivacy(note);
          img.src = 'data:image/png;base64,' + png.subarray(4).toString('base64');
        } else img.src = 'data:' + item.mime.toLowerCase() + ';base64,' + data;
        img.alt = node.getAttribute('data-lon-alt') || item.title || 'Image';
        if (node.title) img.title = node.title;
        for (const attr of ['width','height']) {
          const value = node.getAttribute('data-lon-' + attr);
          if (/^\d{1,4}$/.test(value || '')) img.setAttribute(attr, value);
        }
        node.replaceWith(img);
      } else if (available && format === 'html') {
        const download = document.createElement('a');
        download.href = 'data:application/octet-stream;base64,' + data;
        const filename = safeName(item.filename || item.title || label(node, 'Attachment'));
        download.setAttribute('download', filename);
        download.textContent = label(node, filename);
        node.replaceWith(download);
      } else if (image && item && !raster.test(item.mime)) {
        textWith(node, ' (image preview unavailable)');
      } else {
        textWith(node, format === 'html' || image ? ' (attachment unavailable on this Mac)' : '');
      }
    }
    // Strip the editor's DOM-only control attributes from the portable document.
    for (const el of article.querySelectorAll('*')) {
      if (el.dataset.lonAnchor) el.id = el.dataset.lonAnchor;
      if (el.hasAttribute('data-lon-href')) {
        if (el.dataset.lonTitle) el.title = el.dataset.lonTitle;
        else el.removeAttribute('title');
      }
      for (const name of el.getAttributeNames()) {
        if (name.startsWith('data-lon-') || ['contenteditable','tabindex','role','aria-label'].includes(name)) el.removeAttribute(name);
      }
      if (el.localName === 'input') el.disabled = true;
      if (el.localName === 'details' && ['pdf','print'].includes(format)) el.open = true;
    }
    return article;
  }
  function standalone(article, title) {
    const doc = document.implementation.createHTMLDocument(title);
    const charset = doc.createElement('meta');
    charset.setAttribute('charset','utf-8');
    const policy = doc.createElement('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
    doc.head.prepend(charset, policy);
    const style = doc.createElement('style');
    style.textContent = pageStyle;
    doc.head.append(style);
    doc.body.append(doc.importNode(article, true));
    return '<!doctype html>\n' + doc.documentElement.outerHTML + '\n';
  }
  async function nativeOutput(article, note, format) {
    const root = document.getElementById('lots-app');
    const surface = document.createElement('div');
    surface.className = 'ln-print-document';
    const style = document.createElement('style');
    style.media = 'print';
    style.textContent = pageStyle;
    surface.append(style, article);
    root.append(surface);
    const clearIfLocked = () => {
      if (!window.LotsPrivacy?.canAccessNote(note.id, note.notebookId)) surface.remove();
    };
    window.addEventListener('lots-privacy-change', clearIfLocked);
    try {
      await Promise.all(Array.from(article.images || article.querySelectorAll('img'), img => img.decode().catch(() => {
        const label = document.createTextNode(img.alt + ' (image preview unavailable)');
        img.replaceWith(label);
      })));
      checkPrivacy(note);
      const {ipcRenderer} = require('electron');
      return await ipcRenderer.invoke('lotsofnotes:note-output', format);
    } finally {
      window.removeEventListener('lots-privacy-change', clearIfLocked);
      surface.remove();
    }
  }
  async function publish(file, bytes, note, selection = [note]) {
    // Publish a complete document only after saving and rechecking access.
    const temp = core.path.join(core.path.dirname(file), '.lots-export-' + core.crypto.randomUUID() + '.tmp');
    const handle = await core.fs.open(temp, 'wx', 0o600);
    try {
      try { await handle.writeFile(bytes); await handle.sync(); }
      finally { await handle.close(); }
      for (const row of selection) await current(row);
      selection.forEach(checkPrivacy);
      await core.fs.rename(temp, file);
    } finally {
      await core.fs.unlink(temp).catch(e => { if (e.code !== 'ENOENT') throw e; });
    }
  }
  async function output(note, format) {
    if (busy) return false;
    if (format !== 'print' && !Object.hasOwn(extensions, format)) throw new Error('Choose Markdown, HTML, plain text, or PDF.');
    busy = true;
    try {
      let source = await current(note), file;
      if (format !== 'print') {
        file = await core.bridge.showSaveDialog({
          defaultPath:safeName(note.title) + '.' + format, filters:[{name:extensions[format], extensions:[format]}]
        });
        if (!file) return false;
        source = await current(note);
      }
      if (format === 'md') {
        await publish(file, markdown(source), note);
        return true;
      }
      const article = await documentFor(note, source, format);
      checkPrivacy(note);
      if (format === 'print') return await nativeOutput(article, note, 'print');
      const bytes = format === 'pdf' ? await nativeOutput(article, note, 'pdf') :
        format === 'txt' ? plainText(article) : standalone(article, String(note.title || 'Untitled'));
      await publish(file, bytes, note);
      return true;
    } finally {
      busy = false;
    }
  }
  function markdown(source) {
    const body = source.body || '';
    return source.markup_language === 1 ? body : window.LotsMarkdown.fromHTML(body);
  }
  async function collection(notes, title) {
    if (busy || !notes.length) return false;
    busy = true;
    let directory;
    const written = [];
    try {
      notes.forEach(checkPrivacy);
      const paths = await core.bridge.showOpenDialog({
        title:'Choose a location for the new Markdown folder',properties:['openDirectory','createDirectory']
      });
      if (!paths?.length) return false;
      notes.forEach(checkPrivacy);
      directory = await core.fs.mkdtemp(core.path.join(paths[0],safeName(title)+' - '));
      const used = new Set();
      for (const note of notes) {
        const source = await current(note);
        const stem = safeName(source.title);
        let name = stem+'.md', index = 1;
        while (used.has(name.normalize('NFC').toLowerCase())) name = stem+' ('+(++index)+').md';
        used.add(name.normalize('NFC').toLowerCase());
        const file = core.path.join(directory,name);
        const data = markdown(source);
        const handle = await core.fs.open(file,'wx',0o600);
        written.push(file);
        try { await handle.writeFile(data); } finally { await handle.close(); }
      }
      notes.forEach(checkPrivacy);
      return core.path.basename(directory);
    } catch (error) {
      for (const file of written) await core.fs.unlink(file).catch(()=>{});
      if (directory) await core.fs.rmdir(directory).catch(()=>{});
      throw error;
    } finally { busy = false; }
  }
  window.LotsExport = Object.freeze({
    collection,
    async combined(notes) {
      if (busy || !notes.length) return false;
      busy = true;
      try {
        const file = await core.bridge.showSaveDialog({defaultPath:'Selected Notes.md',filters:[{name:extensions.md,extensions:['md']}]});
        if (!file) return false;
        const sections = [];
        for (const note of notes) {
          const source = await current(note);
          sections.push('# '+String(source.title||'Untitled').replace(/[\r\n]/g,' ')+'\n\n'+markdown(source));
        }
        await publish(file,sections.join('\n\n'),notes[0],notes);
        return true;
      } finally { busy = false; }
    },
    async portable(scope) {
      if (busy) throw Error("Another export is in progress.");
      busy = true;
      try { return await window.LotsPortable.portable(core,scope,markdown); }
      finally { busy = false; }
    },
    async chooseBackupFolder() {
      const selected = await core.bridge.showOpenDialog({properties:['openDirectory','createDirectory'],title:'Choose a private local backup destination'});
      if (!selected?.length) return;
      const folder = await core.fs.realpath(selected[0]);
      const stat = await core.fs.stat(folder);
      return {folder,inode:stat.ino,device:stat.dev};
    },
    async backup(id,config,report) {
      if (busy) throw Error('Another export is running.');
      busy = true;
      try {
        const scope = id === 'library' ? {library:true} : {notebookId:id};
        let status={};
        const result = await window.LotsPortable.portable(core,scope,markdown,{...config,report:value=>{status=value}});
        if(status.missing){
          report?.(status);
          return result;
        }
        const name = scope.library ? result.name : result;
        // Rotate only this schedule's own previous snapshots. Never delete a folder.
        const {fs,path}=core;
        const overflow=[name,...(config.history||[])].slice(config.keep||10);
        try {
          if (overflow.length) {
            const archive=path.join(config.folder,'Archived snapshots');
            await fs.mkdir(archive,{recursive:true,mode:0o700});
            if (await fs.realpath(archive)!==archive) throw Error('Choose an unlinked backup folder.');
            for (const previous of overflow) {
              if (!/^Snapshot [0-9TZ.-]+ [a-f0-9]{8}$/.test(previous)) continue;
              const source=path.join(config.folder,previous);
              const stat=await fs.lstat(source).catch(e=>{ if(e.code!=='ENOENT') throw e; });
              if (!stat?.isDirectory()) continue;
              const destination=path.join(archive,previous);
              if (await fs.lstat(destination).catch(e=>{ if(e.code!=='ENOENT') throw e; })) throw Error('Archive name already exists.');
              await fs.rename(source,destination);
            }
          }
        } catch {
          // Publication succeeded. Preserve the outstanding history for a
          // later rotation instead of producing another snapshot on retry.
          status.archivePending=true;
        }
        report?.(status);
        return result;
      } finally { busy=false; }
    },
    checkpoint:config=>window.LotsExport.backup('library',{...config,sealed:window.LotsRecoverySecret?.()}),
    protectBackup:password=>core.backupSecret('wrap',password),
    choosePortable:(askPassword,folder)=>window.LotsPortable.choosePortable(core,askPassword,folder),
    open:(note, format = 'html') => output(note, format),
    print:note => output(note, 'print')
  });
})();
