// Search shortcuts sync with the private organization catalog. Sort settings stay device-local.
(() => {
  'use strict';
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const fold = value => clean(value).toLocaleLowerCase();
  const knownFields = new Set(['updated', 'created', 'title']);
  const defaultDirection = field => field === 'title' ? 'asc' : 'desc';

  const plainMarkdown = body => body.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/(^|\n)\s{0,3}[#>*-]+\s?/g, ' ')
      .replace(/[*_~\x60]/g, '');
  // Use the same label in lists, sorting and pickers. Cache by snapshot, never by
  // ID alone, so a changed or locked note cannot reuse an earlier preview.
  const firstLines = new WeakMap();
  const lineBreaks = /<\/?(?:p|div|ul|ol|li|h[1-6]|pre|blockquote|table|tr|summary)\b[^>]*>|<br\b[^>]*>|\r?\n/i;
  function noteName(note) {
    if (note?.title) return note.title;
    if (!note || note.privacyLocked || note.protected) return 'Untitled';
    const {body = '', markupLanguage} = note;
    const cached = firstLines.get(note);
    if (cached && cached.body === body && cached.markupLanguage === markupLanguage) return cached.name;
    let name = 'Untitled';
    for (const line of (body || '').slice(0,4000).split(lineBreaks)) {
      if (!line.trim() || /<[^>]*$/.test(line)) continue;
      const value = markupLanguage === 2 ? window.notesAPI.textFromHtml(line) : plainMarkdown(line);
      const text = value.replace(/\s+/g,' ').trim();
      if (text) { name = Array.from(text).slice(0,120).join(''); break; }
    }
    firstLines.set(note,{body,markupLanguage,name});
    return name;
  }

  const scan = value => fold(value).normalize('NFD').replace(/\p{M}+/gu, '');
  const filters = Object.freeze({
    'is:task': 'Open tasks', 'has:attachment': 'Attachments', 'is:pinned':'Pinned', 'is:starred':'Quick Access',
    'is:pending': 'Pending sync', 'is:conflict': 'Conflicts'
  });
  function parse(query) {
    const words = [], keys = new Set();
    for (const token of clean(query).split(/\s+/)) {
      const key = token.toLowerCase();
      if (Object.hasOwn(filters, key)) keys.add(key);
      else if (scan(token)) words.push(scan(token));
    }
    return {words, keys};
  }
  function toggle(query, key) {
    const tokens = clean(query).split(/\s+/).filter(Boolean);
    const kept = tokens.filter(t => t.toLowerCase() !== key);
    return (tokens.length === kept.length ? [...tokens, key] : kept).join(' ');
  }
  function includes(words, fields) {
    if (!words.length) return true;
    const haystack = fields.map(scan);
    return words.every(word => haystack.some(field => field.includes(word)));
  }
  // Keep the matching word visible even in the narrow, single-line preview.
  function excerpt(words, body, tags) {
    const text = scan(body);
    let start = -1;
    for (const word of words) {
      const hit = text.indexOf(word);
      if (hit >= 0 && (start < 0 || hit < start)) start = hit;
    }
    if (start === -1) {
      const tag = tags.find(t => words.some(word => scan(t).includes(word)));
      if (tag) return '#' + tag;
    }
    // Folding may remove combining marks. Only build a source offset for a long prefix.
    let offset = 0;
    if (start > 8) {
      let folded = 0;
      for (const c of body) {
        if (folded >= start - 6) break;
        folded += c.normalize('NFD').replace(/\p{M}+/gu,'').length;
        offset += c.length;
      }
    }
    return (offset ? '…' : '') + body.slice(offset, offset + 260);
  }
  // Escaped text with each search word marked, found the same way as the search.
  const safe = text => text.replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  function marked(text, words) {
    text = String(text);
    if (!words.length) return safe(text);
    let folded = '';
    const offsets = [];
    for (let i = 0; i < text.length; i++) {
      const part = text[i].normalize('NFD').replace(/\p{M}+/gu,'').toLocaleLowerCase();
      for (let j = 0; j < part.length; j++) offsets.push(i);
      folded += part;
    }
    const hits = new Uint8Array(text.length);
    for (const word of words) for (let at = folded.indexOf(word); word && at >= 0; at = folded.indexOf(word,at + word.length))
      hits.fill(1,offsets[at],offsets[at + word.length - 1] + 1);
    let html = '';
    for (let start = 0, end; start < text.length; start = end) {
      for (end = start + 1; end < text.length && hits[end] === hits[start]; end++);
      const part = safe(text.slice(start,end));
      html += hits[start] ? '<mark>' + part + '</mark>' : part;
    }
    return html;
  }
  // iOS stores the same optional scope string. Older shortcuts search the whole space.
  const scopes = new Set(['tasks', 'quick', 'templates', 'trash']);
  function location(scope) {
    if (scope == null || scope === '') return {view:'all'};
    if (scopes.has(scope)) return {view:scope};
    if (typeof scope !== 'string') return null;
    if (scope.startsWith('tag:') && scope.length > 4) return {view:'tag', tag:scope.slice(4)};
    if (scope.startsWith('book:') && scope.length > 5) return {view:'book', book:scope.slice(5)};
    return null;
  }
  function shortcut({view, book, tag, query}) {
    if (view === 'book') return {scope:'book:'+book, query};
    if (view === 'tag') return {scope:'tag:'+tag, query};
    if (scopes.has(view)) return {scope:view, query};
    const key = {pending:'is:pending', attachments:'has:attachment', conflicts:'is:conflict'}[view];
    if (key && !parse(query).keys.has(key)) query = key + ' ' + query;
    return {query};
  }
  function saved(prefs, spaceId) {
    const entries = Array.isArray(prefs.savedSearches) ? prefs.savedSearches : [];
    return entries.filter(item => item && clean(item.id) && clean(item.name) && clean(item.query)
      && (item.spaceId || 'personal') === spaceId);
  }
  function match(prefs, spaceId, query, scope) {
    const normalized = fold(query);
    return normalized && saved(prefs, spaceId).find(item => (item.scope || null) === (scope || null) && fold(item.query) === normalized) || null;
  }
  function put(prefs, spaceId, id, name, query, scope) {
    name = clean(name);
    query = clean(query);
    if (!name || !query) throw new Error('Enter a name and a search.');
    const local = saved(prefs, spaceId);
    if (id && !local.some(item => item.id === id)) throw new Error('This saved search is no longer available.');
    if (!location(scope)) throw new Error('This search location is unavailable.');
    if (local.some(item => item.id !== id && (item.scope || null) === (scope || null) && fold(item.query) === fold(query))) {
      throw new Error('This search is already saved in this space.');
    }
    if (local.some(item => item.id !== id && fold(item.name) === fold(name))) {
      throw new Error('A saved search in this space already uses that name.');
    }
    const item = {id: id || crypto.randomUUID(), spaceId, name, query};
    if (scope) item.scope = scope;
    const entries = Array.isArray(prefs.savedSearches) ? prefs.savedSearches : [];
    prefs.savedSearches = id ? entries.map(current => current?.id === id && (current.spaceId || 'personal') === spaceId ? item : current)
      : [...entries, item];
    return item;
  }
  function remove(prefs, spaceId, id) {
    if (!Array.isArray(prefs.savedSearches)) return;
    prefs.savedSearches = prefs.savedSearches.filter(item => item?.id !== id || (item.spaceId || 'personal') !== spaceId);
  }
  function scope(state) {
    if (state.view === 'book' && state.book) return JSON.stringify(['book', state.book]);
    if (state.view === 'tag' && state.tag) return JSON.stringify(['tag', state.spaceId, state.tag]);
    return '';
  }
  function normalize(field, direction) {
    field = knownFields.has(field) ? field : 'updated';
    direction = ['asc','desc'].includes(direction) ? direction : defaultDirection(field);
    return {field, direction};
  }
  function sort(prefs, state) {
    const key = scope(state);
    const override = key && prefs.sortByView?.[key];
    if (override && knownFields.has(override.field)) return normalize(override.field, override.direction);
    return normalize(prefs.sort, prefs.sortDirection);
  }
  function setSort(prefs, state, field, direction) {
    const value = normalize(field, direction), key = scope(state);
    if (key) prefs.sortByView = {...prefs.sortByView, [key]: value};
    else { prefs.sort = value.field; prefs.sortDirection = value.direction; }
  }
  function resetSort(prefs, state) {
    const key = scope(state);
    if (key && Object.hasOwn(prefs.sortByView || {}, key)) delete prefs.sortByView[key];
  }
  function hasSort(prefs, state) { return Object.hasOwn(prefs.sortByView || {}, scope(state)); }
  function comparator(value, pinned) {
    const sign = value.direction === 'asc' ? 1 : -1;
    return (a,b) => {
      const pin = Number(pinned.has(b.id)) - Number(pinned.has(a.id));
      if (pin) return pin;
      const difference = value.field === 'title' ? noteName(a).localeCompare(noteName(b))
        : value.field === 'created' ? a.createdAt - b.createdAt : a.updatedAt - b.updatedAt;
      return sign * difference || a.id.localeCompare(b.id);
    };
  }

  window.LotsSearches = Object.freeze({saved, match, put, remove, sort, setSort, resetSort, hasSort, comparator,
    filters, parse, toggle, includes, marked, excerpt, location, shortcut, plainMarkdown, noteName});
})();
