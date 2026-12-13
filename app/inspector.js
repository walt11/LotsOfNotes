/* Note details and navigation for the writing pane. */
(() => {
  'use strict';
  const segmenters = Object.fromEntries(['grapheme', 'word', 'sentence'].map(unit =>
    [unit, new Intl.Segmenter(undefined, { granularity: unit })]));
  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  function wordCount(paragraphs) {
    let words = 0;
    for (const text of paragraphs)
      for (const part of segmenters.word.segment(text)) if (part.isWordLike) words++;
    return words;
  }
  function statistics(paragraphs) {
    const result = { words: wordCount(paragraphs), characters: 0, sentences: 0, paragraphs: 0 };
    for (const text of paragraphs) {
      if (!text.trim()) continue;
      result.paragraphs++;
      for (const part of segmenters.grapheme.segment(text)) if (part.segment !== '\n') result.characters++;
      for (const part of segmenters.sentence.segment(text)) if (part.segment.trim()) result.sentences++;
    }
    return result;
  }

  // Inline styles do not divide words. Whitespace indenting HTML and media display
  // labels do not become paragraphs when the editor displays the document.
  function paragraphsOf(root) {
    const blocks = /^(DIV|P|H[1-6]|LI|UL|OL|BLOCKQUOTE|PRE|TABLE|TR|TD|TH|DETAILS|SUMMARY|HR)$/;
    const paragraphs = [];
    let current = '';
    function finish() {
      if (current.trim()) paragraphs.push(current.trim());
      current = '';
    }
    function read(node, preformatted) {
      if (node.nodeType === 3) {
        const text = preformatted ? node.nodeValue : node.nodeValue.replace(/[ \t\r\n\f]+/g, ' ');
        current += !preformatted && current.endsWith(' ') && text.startsWith(' ') ? text.slice(1) : text;
        return;
      }
      if (node.nodeType !== 1 || node.hidden || node.hasAttribute('data-lon-image') || node.hasAttribute('data-lon-attachment-ui') ||
          /^(SCRIPT|STYLE|TEMPLATE|INPUT|IMG)$/.test(node.tagName)) return;
      const tag = node.tagName;
      if (tag === 'BR') { current += '\n'; return; }
      const block = blocks.test(tag);
      if (block) finish();
      for (const child of node.childNodes) read(child, preformatted || tag === 'PRE');
      if (block) finish();
    }
    for (const child of root.childNodes) read(child, false);
    finish();
    return paragraphs;
  }

  function linkedId(href) {
    return /^:\/([0-9a-f]{32})(?:#[^\s]*)?$/i.exec(href || '')?.[1].toLowerCase() || '';
  }

  function linksOf(html) {
    const template = document.createElement('template');
    template.innerHTML = String(html || '');
    const ids = new Set();
    for (const link of template.content.querySelectorAll('a[href]')) {
      if (link.closest('code,pre,script,style,[hidden]')) continue;
      const id = linkedId(link.getAttribute('href'));
      if (id) ids.add(id);
    }
    return ids;
  }

  function mount(root, { getNote, getNotes, openNote }) {
    const pane = root.querySelector('.ln-editorpane');
    const editor = pane.querySelector('.lon-rich');
    const panel = document.createElement('aside');
    panel.className = 'li-panel';
    panel.id = 'li-note-info';
    panel.setAttribute('aria-label', 'Note information');
    panel.hidden = true;
    panel.innerHTML =
      '<header><h2>Note information</h2><button class="li-close" type="button" aria-label="Close note information" title="Close note information"><span class="ln-i ln-i-close" aria-hidden="true"></span></button></header>' +
      '<div class="li-scroll"><details open><summary>Info</summary><dl><dt>Created</dt><dd data-li-date="createdAt"></dd><dt>Updated</dt><dd data-li-date="updatedAt"></dd></dl></details>' +
      '<details open><summary>Word count</summary><dl>' +
      ['Words', 'Characters', 'Sentences', 'Paragraphs'].map(label =>
        '<dt>' + label + '</dt><dd data-li-count="' + label.toLowerCase() + '">0</dd>').join('') +
      '</dl></details><details class="li-backlinks" open hidden><summary>Backlinks</summary><ul></ul></details>' +
      '<details class="li-outline" open hidden><summary>Table of contents</summary><ul></ul></details></div>';
    const scrim = document.createElement('div');
    scrim.className = 'li-scrim';
    scrim.hidden = true;
    pane.append(scrim, panel);

    const closeButton = panel.querySelector('.li-close');
    const contents = panel.querySelector('.li-outline');
    const backlinks = panel.querySelector('.li-backlinks');
    const articleScroll = pane.querySelector('.lon-page-scroll');
    const cache = new Map();
    let headings = [], currentId = '', returnFocus, refreshTimer, needsLinks = false;
    let outlineKey = '', backlinkKey = '';

    function responsive() {
      const compact = pane.getBoundingClientRect().width < 665;
      pane.classList.toggle('li-compact', compact);
      scrim.hidden = panel.hidden || !compact;
    }
    const resizeObserver = new ResizeObserver(responsive);
    resizeObserver.observe(pane);

    function updateTriggers() {
      for (const button of root.querySelectorAll('button[data-action="info"]')) {
        button.setAttribute('aria-controls', panel.id);
        button.setAttribute('aria-expanded', String(!panel.hidden));
      }
    }

    function close(restore = true) {
      if (panel.hidden) return;
      panel.hidden = scrim.hidden = true;
      pane.classList.remove('li-open');
      clearTimeout(refreshTimer);
      cache.clear();
      updateTriggers();
      if (restore) {
        const target = returnFocus?.isConnected ? returnFocus : root.querySelector('button[data-action="info"]');
        target?.focus({ preventScroll: true });
      }
    }

    function jump(index) {
      const target = headings[index];
      if (!target?.isConnected) return;
      if (!scrim.hidden) close(false);
      for (let parent = target.parentElement; parent && parent !== editor; parent = parent.parentElement) {
        if (parent.tagName === 'DETAILS') parent.open = true;
      }
      editor.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNodeContents(target);
      range.collapse(true);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      if (articleScroll) {
        const top = articleScroll.scrollTop + target.getBoundingClientRect().top -
          articleScroll.getBoundingClientRect().top - 18;
        articleScroll.scrollTo({ top, behavior: 'instant' });
      } else target.scrollIntoView({ block: 'start' });
    }

    function updateList(section, rows, activate) {
      const list = section.querySelector('ul');
      const focusKey = list.contains(document.activeElement) ? document.activeElement.dataset.key : null;
      const fragment = document.createDocumentFragment();
      for (const row of rows) {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.key = row.key;
        button.textContent = button.title = row.title;
        if (row.level) button.style.setProperty('--li-depth', row.level - 1);
        button.addEventListener('click', () => activate(row.key));
        item.append(button);
        fragment.append(item);
      }
      list.replaceChildren(fragment);
      section.hidden = !rows.length;
      if (focusKey !== null) {
        const next = [...list.querySelectorAll('button')].find(button => button.dataset.key === focusKey);
        (next || closeButton).focus({ preventScroll: true });
      }
    }

    function updateBacklinks(note) {
      const rows = [];
      const keep = new Set();
      const id = String(note.id).toLowerCase();
      if (/^[0-9a-f]{32}$/.test(id)) {
        const candidate = new RegExp(id, 'i');
        for (const source of getNotes()) {
          if (source.id === note.id || source.trashed || source.privacyLocked || !candidate.test(source.body || '')) continue;
          keep.add(source.id);
          let entry = cache.get(source.id);
          if (!entry || entry.body !== source.body || entry.language !== source.markupLanguage) {
            const html = Number(source.markupLanguage) === 2 ? source.body : window.notesAPI.renderMarkdown(source.body);
            entry = { body: source.body, language: source.markupLanguage, links: linksOf(html) };
            cache.set(source.id, entry);
          }
          if (entry.links.has(id)) {
            const path = window.lotsLinkPath?.(source.notebookId);
            rows.push({key:source.id,title:window.LotsSearches.noteName(source) + (path ? ' — ' + path : '')});
          }
        }
      }
      for (const key of cache.keys()) if (!keep.has(key)) cache.delete(key);
      rows.sort((a, b) => a.title.localeCompare(b.title) || a.key.localeCompare(b.key));
      const key = JSON.stringify(rows);
      if (key === backlinkKey) return;
      backlinkKey = key;
      updateList(backlinks, rows, sourceId => {
        if (!scrim.hidden) close(false);
        openNote(sourceId);
      });
    }

    function paint() {
      if (panel.hidden) return;
      const note = getNote();
      if (!note || note.privacyLocked || pane.hidden) { close(false); return; }
      if (currentId !== note.id) {
        panel.querySelector('.li-scroll').scrollTop = 0;
        currentId = note.id;
        needsLinks = true;
      }
      headings = [...editor.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(h => !h.closest('[data-lon-attachment-ui]') && paragraphsOf(h).length);
      const rows = headings.map((heading, index) => ({
        key: String(index), title: paragraphsOf(heading).join(' '), level: Number(heading.tagName.slice(1)),
      }));
      const key = JSON.stringify(rows);
      if (key !== outlineKey) {
        outlineKey = key;
        updateList(contents, rows, jump);
      }
      const counts = statistics(paragraphsOf(editor));
      for (const element of panel.querySelectorAll('[data-li-count]'))
        element.textContent = counts[element.dataset.liCount].toLocaleString();
      for (const element of panel.querySelectorAll('[data-li-date]')) {
        const date = Number(note[element.dataset.liDate]);
        element.textContent = date > 0 && Number.isFinite(new Date(date).getTime()) ? dateFormat.format(date) : '—';
      }
      if (needsLinks) {
        needsLinks = false;
        updateBacklinks(note);
      }
    }

    function schedule(libraryChanged) {
      if (panel.hidden) return;
      needsLinks ||= libraryChanged;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(paint, 90);
    }
    const mutationObserver = new MutationObserver(() => schedule(false));
    mutationObserver.observe(editor, { childList: true, characterData: true, subtree: true });
    function refresh() {
      updateTriggers();
      schedule(true);
    }
    function toggle(anchor) {
      if (!panel.hidden) return close();
      if (!getNote() || getNote().privacyLocked || pane.hidden) return;
      returnFocus = anchor || document.activeElement;
      panel.hidden = false;
      pane.classList.add('li-open');
      responsive();
      updateTriggers();
      needsLinks = true;
      paint();
      closeButton.focus({ preventScroll: true });
    }
    closeButton.addEventListener('click', () => close());
    window.addEventListener('lots-privacy-change', () => {
      close(false);
      headings = [];
      currentId = outlineKey = backlinkKey = '';
      cache.clear();
      updateList(contents, [], jump);
      updateList(backlinks, [], openNote);
      for (const value of panel.querySelectorAll('dd')) value.textContent = '';
    });
    scrim.addEventListener('click', () => close());
    window.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || panel.hidden || !panel.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    }, true);
    panel.addEventListener('keydown', event => {
      if (event.key === 'Tab' && !scrim.hidden) {
        const stops = [...panel.querySelectorAll('summary,button')].filter(el => el.getClientRects().length);
        if (event.shiftKey && document.activeElement === stops[0]) {
          event.preventDefault();
          stops.at(-1)?.focus();
        } else if (!event.shiftKey && document.activeElement === stops.at(-1)) {
          event.preventDefault();
          stops[0]?.focus();
        }
      }
    });
    return Object.freeze({ toggle, close, refresh });
  }

  if (typeof window === 'undefined') module.exports = { statistics, linkedId, paragraphsOf };
  else window.LotsInspector = Object.freeze({ mount, paragraphsOf, wordCount, statistics });
})();
