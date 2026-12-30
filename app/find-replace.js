// Search is a view over the editor DOM. Highlights never become note content.
(() => {
  'use strict';
  const boundaries = new Set('address article aside blockquote dd details div dl dt figcaption h1 h2 h3 h4 h5 h6 hr li main ol p pre section summary table tbody td th thead tr ul br'.split(' '));
  const skip = 'input,textarea,select,button,img,[hidden],[aria-hidden="true"],[contenteditable="false"],.joplin-source';

  function matchesIn(body, term, matchCase, wholeWord) {
    if (!term) return [];
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Keep accents, non-Latin scripts and combining marks within a word.
    // Test boundaries on the joined text, including across inline formatting.
    const part = '[\\p{L}\\p{M}\\p{N}\\p{Pc}]';
    const source = wholeWord ? '(?<!'+part+')'+escaped+'(?!'+part+')' : escaped;
    const pattern = new RegExp(source, matchCase ? 'gu' : 'giu');
    const matches = [];
    let nodes = [], text = '';
    function flush() {
      if (!text) return;
      let first = 0, last = 0;
      for (const found of text.matchAll(pattern)) {
        const start = found.index, end = start + found[0].length;
        while (nodes[first].end <= start) first++;
        last = Math.max(last, first);
        while (nodes[last].end < end) last++;
        const range = document.createRange();
        range.setStart(nodes[first].node, start - nodes[first].start);
        range.setEnd(nodes[last].node, end - nodes[last].start);
        matches.push(range);
      }
      nodes = []; text = '';
    }
    function visit(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (node.length) {
          nodes.push({node, start:text.length, end:text.length + node.length});
          text += node.data;
        }
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.matches(skip)) { flush(); return; }
      const boundary = boundaries.has(node.localName);
      if (boundary) flush();
      for (const child of node.childNodes) visit(child);
      if (boundary) flush();
    }
    for (const child of body.childNodes) visit(child);
    flush();
    return matches;
  }

  function foldState() {
    const expanded = new Set();
    function expandMatch(range) {
      for (let child=range.startContainer;child;child=child.parentElement) {
        const group=child.parentElement;
        if (group?.localName!=='details' || group.open || child.localName==='summary') continue;
        expanded.add(group);
        if (window.LotsEditor?.revealForFind) window.LotsEditor.revealForFind(group);
        else group.open=true;
      }
    }
    function restoreFolds() {
      for (const group of expanded) {
        if (window.LotsEditor?.foldAfterFind) window.LotsEditor.foldAfterFind(group);
        else group.open=false;
      }
      expanded.clear();
    }
    return {expandMatch,restoreFolds};
  }

  // Mobile navigation leaves the native search field focused.
  function navigatorFor(root) {
    const folds=foldState();
    let last='', index=-1;
    function clear() {
      folds.restoreFolds();
      window.CSS?.highlights?.delete('lots-mobile-hit');
      last=''; index=-1;
    }
    function find(term,step) {
      if (!term || term!==last || !step) clear();
      if (!term) return '';
      const hits=matchesIn(root,term,false,false);
      if (!hits.length) { clear(); return 'No match'; }
      if (index<0) index=step<0 ? hits.length-1 : 0;
      else index=(index+step+hits.length)%hits.length;
      last=term;
      const range=hits[index];
      folds.expandMatch(range);
      if (window.CSS?.highlights && window.Highlight)
        CSS.highlights.set('lots-mobile-hit',new Highlight(range));
      const page=root.closest('.lon-page-scroll');
      if (page) page.scrollTop+=range.getBoundingClientRect().top-page.getBoundingClientRect().top-page.clientHeight*0.4;
      else range.startContainer.parentElement.scrollIntoView({block:'center'});
      return (index+1)+' / '+hits.length;
    }
    return {find,clear};
  }

  function mount(bar, {getNote, getBody, canAccess = note => window.LotsPrivacy?.canAccessNote(note.id, note.notebookId)}) {
    bar.innerHTML = '<div class="lf-row"><button data-find="toggle" title="Show replacement" aria-label="Show replacement" aria-expanded="false">›</button>' +
      '<input type="search" aria-label="Find in note" placeholder="Find in note" spellcheck="false">' +
      '<button data-find="case" aria-label="Match case" aria-pressed="false" title="Match case">Aa</button>' +
      '<button data-find="word" aria-label="Whole words" aria-pressed="false" title="Whole words"><u>ab</u></button>' +
      '<span class="lf-count" role="status" aria-live="polite"></span>' +
      '<button data-action="find-previous" aria-label="Previous match" title="Previous match (⇧↵)">↑</button>' +
      '<button data-action="find-next" aria-label="Next match" title="Next match (↵)">↓</button>' +
      '<button data-action="close-find" aria-label="Close find" title="Close find (Esc)">×</button></div>' +
      '<div class="lf-row lf-replace" hidden><input aria-label="Replace with" placeholder="Replace with" spellcheck="false">' +
      '<button data-action="replace-one">Replace</button><button data-action="replace-all">Replace All</button></div>';
    const query = bar.querySelector('input[type=search]'), replacement = bar.querySelector('.lf-replace input');
    const count = bar.querySelector('.lf-count'), toggle = bar.querySelector('[data-find=toggle]');
    const row = bar.querySelector('.lf-replace');
    const matchCase = bar.querySelector('[data-find=case]'), wholeWord = bar.querySelector('[data-find=word]');
    let matches = [], selected = -1, userNavigated = false, noteId = '', observing = null, queued = false, busy = false;
    const highlights = window.CSS?.highlights;
    function clearHighlights() {
      highlights?.delete('lots-find-active');
      highlights?.delete('lots-find-matches');
    }
    function bodyFor(writing = false) {
      const note = getNote(), body = getBody();
      if (!note || !body?.isConnected || note.privacyLocked ||
          !canAccess(note)) return null;
      if (writing && (note.readOnly || note.trashed || body.contentEditable !== 'true' ||
          body.getAttribute('aria-readonly') === 'true')) return null;
      return body;
    }
    function paint() {
      clearHighlights();
      if (highlights && typeof Highlight === 'function' && matches.length) {
        const all = new Highlight();
        for (const range of matches) all.add(range);
        highlights.set('lots-find-matches', all);
        if (selected >= 0) highlights.set('lots-find-active', new Highlight(matches[selected]));
      }
      count.textContent = !query.value ? '' : matches.length ? (selected + 1) + ' of ' + matches.length : 'No matches';
      for (const action of ['find-previous','find-next','replace-one','replace-all']) {
        bar.querySelector('[data-action="'+action+'"]').disabled = !matches.length || (action.startsWith('replace') && !bodyFor(true));
      }
    }
    const {expandMatch,restoreFolds}=foldState();
    function clear() {
      restoreFolds();
      selected = -1; userNavigated = false; matches = []; clearHighlights();
    }
    function close(focus = true) {
      const wasOpen = !bar.hidden;
      bar.hidden = true;
      observer.disconnect(); observing = null;
      query.value = ''; replacement.value = ''; noteId = '';
      for (const button of [matchCase,wholeWord]) button.setAttribute('aria-pressed','false');
      clear();
      if (focus && wasOpen) bodyFor()?.focus({preventScroll:true});
    }
    function refresh() {
      if (busy) return;
      if (bar.hidden) return;
      const body = bodyFor(), id = getNote()?.id;
      if (!body || (noteId && id !== noteId)) { close(false); return; }
      noteId = id;
      if (observing !== body) {
        observer.disconnect();
        observer.observe(body, {subtree:true, childList:true, characterData:true,
          attributes:true, attributeFilter:['contenteditable','aria-readonly','open','hidden']});
        observing = body;
      }
      matches = matchesIn(body, query.value, matchCase.getAttribute('aria-pressed') === 'true',
        wholeWord.getAttribute('aria-pressed') === 'true');
      selected = matches.length ? Math.min(Math.max(selected, 0), matches.length - 1) : -1;
      paint();
    }
    const observer = new MutationObserver(() => {
      if (queued || busy || bar.hidden) return;
      queued = true;
      queueMicrotask(() => { queued = false; refresh(); });
    });
    function setMode(withReplace) {
      row.hidden = !withReplace;
      toggle.setAttribute('aria-expanded', String(withReplace));
      toggle.title = withReplace ? 'Hide replacement' : 'Show replacement';
      toggle.setAttribute('aria-label', toggle.title);
    }
    function open(withReplace = false) {
      const body = bodyFor();
      if (!body) return;
      const selection = window.getSelection();
      if (selection.rangeCount && !selection.isCollapsed && body.contains(selection.getRangeAt(0).commonAncestorContainer)) {
        const text = selection.toString();
        if (!/[\r\n]/.test(text)) query.value = text;
      }
      bar.hidden = false; setMode(withReplace); userNavigated = false; selected = -1;
      refresh(); query.focus(); query.select();
    }
    function selectRange(range) {
      const selection = window.getSelection();
      selection.removeAllRanges(); selection.addRange(range);
    }
    function reveal(range) {
      expandMatch(range);
      const el = range.startContainer.parentElement;
      const scroll = el.closest('.lon-page-scroll');
      const rect = range.getBoundingClientRect();
      if (!scroll || !rect.height) { el.scrollIntoView({block:'nearest',inline:'nearest'}); return; }
      // A wide table or code block can have its own horizontal scrollbar.
      // Revealing the page vertically alone leaves these matches offscreen.
      for (let parent = el; parent && parent !== scroll; parent = parent.parentElement) {
        if (parent.scrollWidth <= parent.clientWidth || !/^(auto|scroll)$/.test(getComputedStyle(parent).overflowX)) continue;
        const viewport = parent.getBoundingClientRect(), match = range.getBoundingClientRect();
        if (match.left < viewport.left || match.width > viewport.width) parent.scrollLeft += match.left - viewport.left - 4;
        else if (match.right > viewport.right) parent.scrollLeft += match.right - viewport.right + 4;
      }
      const box = scroll.getBoundingClientRect(), margin = 16;
      if (rect.top < box.top + margin) scroll.scrollTop += rect.top - box.top - margin;
      else if (rect.bottom > box.bottom - margin) scroll.scrollTop += rect.bottom - box.bottom + margin;
    }
    function next(step = 1, keepField = false) {
      refresh();
      if (bar.hidden || !matches.length) return;
      if (userNavigated) selected = (selected + step + matches.length) % matches.length;
      else if (step < 0) selected = matches.length - 1;
      userNavigated = true;
      const range = matches[selected];
      const field = document.activeElement;
      reveal(range); selectRange(range); paint();
      if (keepField && (field === query || field === replacement)) field.focus({preventScroll:true});
    }
    function editBatch(body, inputType, work) {
      // Commit all replacement ranges as one history step and one autosave,
      // including after a partial edit.
      let changed = false;
      const collect = event => { changed = true; event.stopImmediatePropagation(); };
      body.addEventListener('input', collect, true);
      try { work(); } finally {
        body.removeEventListener('input', collect, true);
        if (changed) body.dispatchEvent(new InputEvent('input', {bubbles:true, inputType}));
      }
    }
    function replace(all) {
      refresh();
      const body = bodyFor(true);
      if (!body || bar.hidden || !matches.length || busy) return;
      const value = replacement.value, index = selected;
      const ranges = all ? matches.slice().reverse() : [matches[selected]];
      let changed = 0;
      busy = true;
      try {
        body.focus({preventScroll:true});
        const apply = () => {
          for (const range of ranges) {
            if (!body.contains(range.commonAncestorContainer) || !bodyFor(true)) break;
            if (range.toString() === value) continue;
            expandMatch(range);
            selectRange(range);
            if (!document.execCommand(value ? 'insertText' : 'delete', false, value)) break;
            changed++;
          }
        };
        if (all && ranges.length > 1) editBatch(body, 'insertReplacementText', apply);
        else apply();
      } finally { observer.takeRecords(); busy = false; }
      refresh();
      if (!all && matches.length) {
        const caret = window.getSelection();
        const point = caret.rangeCount ? caret.getRangeAt(0) : null;
        const following = point && matches.findIndex(r => r.compareBoundaryPoints(Range.START_TO_START, point) >= 0);
        selected = changed ? Math.max(Number(following) || 0, 0) : (index + 1) % matches.length;
        userNavigated = false;
        paint(); reveal(matches[selected]);
      }
      if (all && changed) count.textContent = 'Replaced ' + changed;
    }
    function resetMatches() {
      restoreFolds(); selected = -1; userNavigated = false; refresh();
      if (matches.length) reveal(matches[0]);
    }
    query.addEventListener('input', resetMatches);
    bar.addEventListener('click', e => {
      const action = e.target.closest('button');
      if (!action) return;
      e.stopPropagation();
      if (action === toggle) { setMode(row.hidden); (row.hidden ? query : replacement).focus(); }
      else if (action === matchCase || action === wholeWord) {
        action.setAttribute('aria-pressed', String(action.getAttribute('aria-pressed') !== 'true'));
        resetMatches();
      }
      else if (action.dataset.action === 'close-find') close();
      else if (action.dataset.action === 'find-next') next();
      else if (action.dataset.action === 'find-previous') next(-1);
      else if (['replace-one','replace-all'].includes(action.dataset.action)) replace(action.dataset.action === 'replace-all');
    });
    bar.addEventListener('keydown', e => {
      if (e.isComposing || e.key !== 'Enter' || ![query,replacement].includes(e.target)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.target === replacement) replace(e.metaKey);
      else next(e.shiftKey ? -1 : 1, true);
    });
    window.addEventListener('lots-privacy-change', () => { if (!bodyFor()) close(false); });
    return Object.freeze({open, close, next, refresh});
  }
  window.LotsFindReplace = Object.freeze({mount,navigatorFor});
})();
