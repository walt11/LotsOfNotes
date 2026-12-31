// Search shortcuts sync with the private organization catalog. Sort overrides use stable notebook and tag IDs on the wire.
(() => {
  'use strict';
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const fold = value => clean(value).toLocaleLowerCase();
  const knownFields = new Set(['updated', 'created', 'title']);
  const defaultDirection = field => field === 'title' ? 'asc' : 'desc';

  const scan = value => fold(value).normalize('NFD').replace(/\p{M}+/gu, '');
  const filters = Object.freeze({
    'is:task': 'Open tasks', 'has:attachment': 'Attachments', 'is:pinned':'Pinned', 'is:starred':'Quick Access',
    'is:uncategorized':'Inbox only', 'is:today':'Today', 'is:untagged':'Untagged', 'is:published':'Published', 'is:pending': 'Pending sync', 'is:conflict': 'Conflicts'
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
  // Pass long text already folded. Folding every note again on each keystroke
  // took most of the search time in a large library.
  function includes(words, fields, folded = '') {
    if (!words.length) return true;
    let haystack;
    return words.every(word => folded.includes(word) ||
      (haystack ??= fields.map(scan)).some(field => field.includes(word)));
  }
  // Keep the matching word visible even in the narrow, single-line preview.
  function excerpt(words, body, tags, folded) {
    const text = folded ?? scan(body);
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
    // Include the start of the word without losing hits in long, unbroken text.
    const prefix = body.slice(0, offset);
    const partial = prefix.match(/\S+$/u)?.[0];
    if (partial && partial.length <= 18) offset -= partial.length;
    return (offset ? '…' : '') + body.slice(offset, offset + 260);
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
      const difference = value.field === 'title' ? (a.title || 'Untitled').localeCompare(b.title || 'Untitled', undefined, {numeric:true})
        : value.field === 'created' ? a.createdAt - b.createdAt : (a.editedAt || a.updatedAt) - (b.editedAt || b.updatedAt);
      return sign * difference || a.id.localeCompare(b.id);
    };
  }

  window.LotsSearches = Object.freeze({saved, match, put, remove, sort, setSort, resetSort, hasSort, comparator,
    filters, parse, scan, toggle, includes, excerpt, location, shortcut});
})();
