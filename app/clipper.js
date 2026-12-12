// The bookmark runs in the user's browser only when clicked. It sends visible text through macOS.
(() => {
  'use strict';
  const policyModule = typeof window === 'undefined' ? '../scripts/runtime/clipper-main.js' :
      require('node:url').fileURLToPath(new URL('lots/clipper-main.js', document.baseURI));
  const {sourceAddress} = require(policyModule);
  function collectPage(sourceAddress) {
    if (!/^https?:$/.test(location.protocol)) {
      alert('Open a web page to clip it.');
      return;
    }
    const selection = window.getSelection();
    const editing = node => {
      const element = node?.closest ? node : node?.parentElement;
      return element?.isContentEditable || element?.closest('input,textarea,[contenteditable]:not([contenteditable="false"])');
    };
    if (editing(document.activeElement) || (!selection?.isCollapsed &&
        (editing(selection?.anchorNode) || editing(selection?.focusNode)))) {
      alert('Click outside the text field, then select the page text you want to clip.');
      return;
    }
    const selected = String(selection || '').trim();
    const article = document.querySelector('article') || document.querySelector('main,[role="main"]');
    let text = selected, kind = selected ? 'selection' : 'link', more = false;
    if (!selected && article) {
      const
          paragraphs = [],
          ignored =
              'nav,footer,header,aside,form,input,textarea,select,button,script,style,[contenteditable],[hidden],[aria-hidden="true"]';
      const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
      let previousBlock, count = 0;
      while (walker.nextNode()) {
        const node = walker.currentNode, parent = node.parentElement;
        if (!parent || parent.closest(ignored) || !parent.getClientRects().length)
          continue;
        const css = getComputedStyle(parent);
        if (css.visibility !== 'visible' || css.display === 'none')
          continue;
        const words = node.textContent.replace(/\s+/g, ' ');
        if (!words.trim())
          continue;
        if (count > 12500) { more = true; break; }
        const block = parent.closest('p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,div,section,article,main');
        if (block !== previousBlock)
          paragraphs.push('\n\n');
        paragraphs.push(words, ' ');
        previousBlock = block;
        count += words.length + 1;
      }
      text = paragraphs.join('').replace(/ +\n/g, '\n').replace(/ {2,}/g, ' ').trim();
      if (text)
        kind = 'article';
    }
    const bytes = new TextEncoder(), original = bytes.encode(text.slice(0, 12500));
    const truncated = more || text.length > 12500 || original.length > 12000;
    if (truncated)
      text = new TextDecoder().decode(original.subarray(0, 12000)).replace(/\uFFFD$/, '').trimEnd();
    const page = new URL(location.href);
    page.username = '';
    page.password = '';
    const source = sourceAddress(page.href);
    const clip = {kind, text, title: (document.title || page.hostname).slice(0, 300), source, truncated};
    // Escaped text (especially code) can exceed the transport limit before
    // the visible text reaches the normal byte limit.
    let packed = bytes.encode(JSON.stringify(clip));
    while (packed.length > 21400 && clip.text.length) {
      clip.truncated = true;
      clip.text = clip.text.slice(0, Math.floor(clip.text.length * 0.85)).replace(/[\uD800-\uDBFF]$/, '');
      packed = bytes.encode(JSON.stringify(clip));
    }
    const payload = btoa(Array.from(packed, n => String.fromCharCode(n)).join(''))
                        .replace(/\+/g, '-')
                        .replace(/\//g, '_')
                        .replace(/=+$/, '');
    location.href = 'lotsofnotes://clip/#v1.' + payload;
  }

  // Encoding the source avoids raw '#' characters truncating the bookmark URL.
  const bookmarkURL = () => 'javascript:' + encodeURIComponent('(' + collectPage.toString() + ')(' + sourceAddress.toString() + ');void 0;');
  const htmlEscape = value => String(value).replace(
      /[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;'})[c]);
  function clipBody(text, source) {
    const paragraphs = String(text).trim().split(/\n\s*\n/).filter(Boolean).map(
        p => '<p>' + htmlEscape(p).replace(/\n/g, '<br>') + '</p>');
    if (source) {
      const safe = htmlEscape(sourceAddress(source));
      paragraphs.push('<p><a href="' + safe + '">' + safe + '</a></p>');
    }
    return paragraphs.join('');
  }
  if (typeof window === 'undefined') {
    module.exports = {collectPage, bookmarkURL, clipBody};
    return;
  }

  const {ipcRenderer, clipboard} = require('electron');
  const node = (tag, text) => {
    const el = document.createElement(tag);
    if (text !== undefined)
      el.textContent = text;
    return el;
  };
  const isLocked = () => window.LotsPrivacy?.status?.().appLocked !== false;
  let options, reading = false, waiting = false, currentSheet, waitingObserver, received, wake = 0,
               privacyEpoch = 0;
  function blocked(host) {
    return host.hidden || host.inert || document.getElementById('lots-privacy-screen') ||
        [...host.querySelectorAll('[aria-modal="true"],[role="dialog"],[role="alertdialog"],[role="menu"],.ln-dialog-wrap,.ln-settings-overlay,.lh-shade,.la-overlay')]
            .some(element => element.getClientRects().length && !element.closest('[hidden],[aria-hidden="true"]'));
  }
  function sheet(title) {
    const host = document.getElementById('lots-app');
    if (!host || blocked(host) || isLocked())
      return null;
    const previous = document.activeElement;
    const overlay = node('div');
    overlay.className = 'ln-dialog-wrap';
    const dialog = node('section');
    dialog.className = 'ln-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-label', title);
    dialog.setAttribute('aria-modal', 'true');
    const footer = node('footer'), cancel = node('button', 'Cancel');
    cancel.type = 'button';
    footer.append(cancel);
    dialog.append(node('h2', title));
    overlay.append(dialog);
    host.append(overlay);
    let busy = false;
    function close(privacyChanged = false) {
      if (busy && !privacyChanged)
        return;
      if (currentSheet?.overlay === overlay)
        currentSheet = null;
      overlay.remove();
      if (!privacyChanged && previous?.isConnected)
        previous.focus({preventScroll: true});
      queueMicrotask(receive);
    }
    overlay.addEventListener('click', e => {
      e.stopPropagation();
      if (e.target === overlay)
        close();
    });
    overlay.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
      if (e.key === 'Tab') {
        const controls =
            [...dialog.querySelectorAll('input,textarea,select,button,a[href]')].filter(el => !el.disabled);
        if (e.shiftKey && e.target === controls[0]) {
          e.preventDefault();
          controls.at(-1)?.focus();
        } else if (!e.shiftKey && e.target === controls.at(-1)) {
          e.preventDefault();
          controls[0]?.focus();
        }
      }
    });
    cancel.onclick = () => close();
    const ui = {
      dialog,
      footer,
      cancel,
      overlay,
      close,
      setBusy(v) {
        busy = v;
        cancel.disabled = v;
      }
    };
    currentSheet = ui;
    return ui;
  }
  function installBookmark() {
    const ui = sheet('Install Web Clipper');
    if (!ui)
      return;
    ui.cancel.textContent = 'Done';
    const link = node('a', 'Clip to Lots of Notes');
    link.href = bookmarkURL();
    link.draggable = true;
    link.style.cssText =
        'display:inline-block;margin:9px 0 6px;padding:7px 12px;border-radius:7px;background:var(--accent);color:white;font-weight:600;text-decoration:none;cursor:grab';
    link.addEventListener('click', e => e.preventDefault());
    link.addEventListener('dragstart', e => {
      e.dataTransfer.setData('text/uri-list', link.getAttribute('href'));
      e.dataTransfer.setData('text/plain', link.getAttribute('href'));
      e.dataTransfer.setData(
          'text/html', '<a href="' + htmlEscape(link.getAttribute('href')) + '">Clip to Lots of Notes</a>');
      e.dataTransfer.effectAllowed = 'copyLink';
    });
    const copy = node('button', 'Copy bookmark URL');
    copy.type = 'button';
    const status = node('p');
    status.setAttribute('role', 'status');
    copy.onclick = () => {
      clipboard.writeText(bookmarkURL());
      status.textContent =
          'Create a browser bookmark named “Clip to Lots of Notes” and paste the copied URL as its address.';
    };
    ui.dialog.append(
        node('p', 'Drag this bookmark to your browser’s bookmarks bar.'), link,
        node(
            'p',
            'On a webpage, click the bookmark to preview selected text or the main article. On other pages, it saves the page link.'),
        status);
    ui.footer.prepend(copy);
    ui.dialog.append(ui.footer);
    link.focus();
  }
  function availableBooks() {
    const all = options.getNotebooks(), byId = new Map(all.map(b => [b.id, b])), books = [];
    for (const book of all) {
      if (!window.LotsPrivacy.canAccessFolder(book.id))
        continue;
      const names = [], seen = new Set();
      let current = book, shared = false, writable = true;
      while (current && !seen.has(current.id)) {
        seen.add(current.id);
        names.unshift(current.title);
        shared ||= Boolean(current.shared || current.shareId);
        writable &&= !current.privacyLocked && !current.readOnly;
        current = byId.get(current.parentId);
      }
      if (writable)
        books.push({...book, shared, path: names.join(' / ')});
    }
    return books.sort((a, b) => a.path.localeCompare(b.path));
  }
  // A failed capture stays available for this unlocked session. Keep the
  // reviewed edits in memory only and purge immediately when the app locks.
  const failed = [];
  function preview(clip) {
    const ui = sheet('Save web clip');
    if (!ui)
      return false;
    const books = availableBooks();
    const title = node('input');
    title.value = clip.title;
    title.maxLength = 300;
    title.setAttribute('aria-label', 'Clip title');
    const text = node('textarea');
    text.value = clip.text;
    text.maxLength = 24000;
    text.rows = 7;
    text.setAttribute('aria-label', 'Clipped text');
    text.style.cssText =
        'width:100%;box-sizing:border-box;background:var(--paper);color:var(--ink);border:1px solid var(--rule);border-radius:5px;padding:7px;font:inherit;resize:vertical';
    const book = node('select');
    book.setAttribute('aria-label', 'Destination notebook');
    for (const b of books) {
      const o = node('option', b.path + (b.shared ? ' (shared)' : ''));
      o.value = b.id;
      book.append(o);
    }
    const preferred = clip.destination || options.preferredNotebook?.(),
          chosen = books.find(b => b.id === preferred && !b.shared) || books.find(b => !b.shared);
    if (chosen)
      book.value = chosen.id;
    let createdNotebook;
    const needsNotebook = books.length === 0 && typeof options.ensureNotebook === 'function';
    if (needsNotebook) {
      const create = node('option','Create My Notebook in this space');
      create.value='__create__';
      book.append(create);
    }
    const source = node('input');
    source.type = 'checkbox';
    source.checked = clip.includeSource !== false;
    source.style.width = 'auto';
    const sourceLabel = node('label');
    sourceLabel.append(source, document.createTextNode(' Include source link'));
    const address = node('p', clip.source);
    const status = node('p');
    status.setAttribute('role', 'status');
    const save = node('button', 'Save note');
    save.type = 'button';
    save.className = 'ln-button emphasis';
    function field(label, el) {
      const item = node('label', label);
      item.append(el);
      return item;
    }
    function update() {
      save.disabled = ui.cancel.disabled || !book.value || !title.value.trim() || (!text.value.trim() && !source.checked);
    }
    function saving(busy) {
      ui.setBusy(busy);
      for (const field of [book,title,text,source]) field.disabled = busy;
      update();
    }
    text.oninput = source.onchange = title.oninput = book.onchange = update;
    const shared = books.some(b => b.shared);
    if (shared && !chosen) {
      const placeholder = node('option', 'Choose a notebook…');
      placeholder.value = '';
      book.prepend(placeholder);
      book.value = '';
    }
    ui.dialog.append(
        field('Title', title), field('Notebook', book),
        field(clip.kind === 'selection' ? 'Selection' : 'Text', text), sourceLabel, address);
    if (clip.truncated)
      ui.dialog.append(
          node('p', 'This clip was shortened for transfer. Select a shorter passage to clip the remaining text.'));
    if (!books.length && !needsNotebook)
      status.textContent = 'Open a space with a writable notebook, then clip the page again.';
    ui.dialog.append(status);
    ui.footer.append(save);
    ui.dialog.append(ui.footer);
    update();
    title.focus();
    save.onclick = async () => {
      if (save.disabled || isLocked() || !ui.overlay.isConnected)
        return;
      saving(true);
      try {
        if (book.value === '__create__' && needsNotebook) {
          if (!createdNotebook) createdNotebook = await options.ensureNotebook();
        }
        const destination=createdNotebook || book.value;
        const live = availableBooks().find(b => b.id === destination);
        if (!live || isLocked() || !ui.overlay.isConnected)
          throw new Error('Choose an available notebook.');
        const body = clipBody(text.value, source.checked ? clip.source : '');
        const reviewed = books.find(b=>b.id===destination);
        const share = reviewed?.shareId || '';
        if (!!reviewed?.shared !== live.shared || share !== (live.shareId || '') || live.shared && !share)
          throw new Error('Notebook sharing changed. Reopen the clip and review its destination.');
        const id = await window.notesAPI.createNote(destination, title.value.trim(), body, 2, share);
        if (failed.includes(clip)) failed.splice(failed.indexOf(clip),1);
        ui.setBusy(false);
        if (!ui.overlay.isConnected || isLocked())
          return;
        ui.close();
        await options.onSaved?.(id);
      } catch (error) {
        if (ui.overlay.isConnected) {
          Object.assign(clip,{title:title.value,text:text.value,destination:book.value,includeSource:source.checked});
          if (!failed.includes(clip)) failed.push(clip);
          status.textContent = (error.message || 'Could not save the clip.') +
            ' Retry now or use Library actions before locking or closing this window.';
          save.textContent = 'Retry';
          saving(false);
        }
      }
    };
    return true;
  }
  function whenModalCloses(host) {
    if (waitingObserver)
      return;
    waitingObserver = new MutationObserver(() => {
      if (blocked(host))
        return;
      waitingObserver.disconnect();
      waitingObserver = null;
      receive();
    });
    waitingObserver.observe(document.body, {childList: true, subtree:true, attributes:true,
      attributeFilter:['aria-modal','hidden','inert','aria-hidden','role']});
  }
  async function receive() {
    if (!options || reading || !waiting || isLocked())
      return;
    const host = document.getElementById('lots-app');
    if (!host)
      return;
    if (blocked(host)) {
      whenModalCloses(host);
      return;
    }
    reading = true;
    const version = wake, epoch = privacyEpoch;
    try {
      const clip = received || await ipcRenderer.invoke('lotsofnotes:clip-take');
      if (!clip) {
        if (version === wake)
          waiting = false;
        return;
      }
      if (isLocked() || epoch !== privacyEpoch)
        return;
      if (clip.appLink && !blocked(host)) {
        received = null;
        await options.openAppLink?.(clip.appLink,clip.id);
        // More than one link or clip can arrive while the window opens.
        queueMicrotask(receive);
      } else if (!clip.appLink && preview(clip))
        received = null;
      else {
        received = clip;
        whenModalCloses(host);
      }
    } catch {
      waiting = false;
    } finally {
      reading = false;
      if (wake !== version)
        queueMicrotask(receive);
    }
  }
  ipcRenderer.on('lotsofnotes:clip-available', () => {
    wake++;
    waiting = true;
    receive();
  });
  window.addEventListener('lots-privacy-change', () => {
    privacyEpoch++;
    failed.length = 0;
    received = null;
    currentSheet?.close(true);
    waitingObserver?.disconnect();
    waitingObserver = null;
    if (!isLocked()) {
      waiting = true;
      setTimeout(receive, 0);
    }
  });
  window.LotsClipper = Object.freeze({
    installBookmark,
    failedCount: () => failed.length,
    retry() { if (!isLocked() && failed.length) preview(failed[0]); },
    start(config) {
      if (options)
        return;
      options = config;
      waiting = true;
      receive();
    }
  });
})();
