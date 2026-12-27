// Imports a user-selected UpNote HTML or Markdown export. Reading markup never creates a browser document.
(() => {
  'use strict';
  const appId = 'net.lotsofnotes.mac-desktop';
  const htmlFile = /\.html?$/i;
  const markdownFile = /\.(?:md|markdown)$/i;
  const assetFolders = new Set(['files', 'attachments', '_resources', 'assets']);
  const allowed = new Set(
      'p div span br hr h1 h2 h3 h4 h5 h6 strong b i em u s del sub sup pre code blockquote ul ol li table thead tbody tr td th a img mark details summary input'
          .split(' '));
  const hidden = new Set(
      'head script style template noscript iframe object embed svg math button select textarea canvas'.split(' '));
  const voids = new Set(['br', 'img', 'hr', 'input']);
  const sourceId = /^[a-z0-9_-]{8,100}$/i;
  let core, plan, activeImport, importing = false, privacyRevision = 0;
  function connect() {
    if (window.lotsRuntime)
      core = window.lotsRuntime;
  }
  connect();
  window.addEventListener('lots-runtime-ready', connect, {once: true});
  window.addEventListener('lots-privacy-change', () => {
    plan = null;
    privacyRevision++;
  });
  const digest = input => core.crypto.createHash('sha256').update(input).digest('hex');
  const idFor = (kind, ...parts) => digest(JSON.stringify(['lots-upnote-html-v1', kind, ...parts])).slice(0, 32);
  const escape = value =>
      String(value || '')
          .replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;'})[c]);
  const localName = path => core.path.posix.basename(path);
  const folder = path => core.path.posix.dirname(path).split('/').filter(s => s && s !== '.');
  const notebookIndex = parts => parts.findIndex(s => s.toLowerCase() === 'notebooks');
  const stem = path => localName(path).replace(/\.(lnk|webloc|url|alias)$/i, '').replace(htmlFile, '').replace(markdownFile, '');
  const comparable = name => name.normalize('NFC').toLocaleLowerCase();
  function warn(p, text) {
    p.problems.set(text, (p.problems.get(text) || 0) + 1);
  }
  const warnings = p => [...p.problems].map(([text, count]) => text + (count > 1 ? ' (' + count + ')' : ''));
  function metadata(item, key) {
    try {
      return JSON.parse(item?.user_data || '{}')[appId]?.[key]?.v;
    } catch {
      return undefined;
    }
  }
  function marked(item, key, value) {
    const all = JSON.parse(item?.user_data || '{}');
    all[appId] = {...all[appId], [key]: {v: value, t: Date.now()}};
    return JSON.stringify(all);
  }
  const unavailable = n =>
      !n || n.deleted_time || n.encryption_applied || n.is_locked || n.is_conflict || n.is_read_only || n.share_id || n.is_shared;
  const access = (id, folders) => window.LotsPrivacy?.canAccessFolder(id, folders) !== false;
  function accessibleNote(n, folders) {
    return !unavailable(n) && access(n.parent_id, folders) &&
        window.LotsPrivacy?.canAccessNote(n.id, n.parent_id, folders) !== false;
  }
  // Only paths enumerated from inside the selected root are addressable. Links
  // in note HTML can never select another file, URL, or data payload to read.
  function relativeLink(base, value) {
    if (!value || /^[a-z][\w+.\-]*:|^[\\/]|^#/i.test(value))
      return '';
    try {
      const name = decodeURIComponent(value.split(/[?#]/)[0]).replaceAll('\\', '/');
      if (!name || /^\/|\0/.test(name))
        return '';
      const result = core.path.posix.normalize(core.path.posix.join(core.path.posix.dirname(base), name));
      return result === '..' || result.startsWith('../') ? '' : result.normalize('NFC');
    } catch {
      return '';
    }
  }
  function tree(html) {
    const root = {name: 'root', attrs: {}, children: []}, stack = [root];
    const elements = [];
    const parser = new core.HtmlParser(
        {
          onopentag(name, attrs) {
            const node = {name, attrs, children: []};
            stack.at(-1).children.push(node);
            stack.push(node);
            elements.push(node);
          },
          ontext(value) {
            stack.at(-1).children.push(value);
          },
          onclosetag() {
            if (stack.length > 1)
              stack.pop();
          },
        },
        {decodeEntities: true});
    parser.end(html);
    return {root, elements};
  }
  const textOf = n => typeof n === 'string' ? n : n.children.map(textOf).join('');
  const normalize = value => comparable(String(value || '').trim());
  const textHash = node => digest(normalize(textOf(node)).replace(/\s+/gu, ''));
  function headerList(header, key) {
    // Read only UpNote's simple lists. Do not resolve YAML directives or aliases.
    const lines = header.split(/\r?\n/);
    const start = lines.findIndex(line => line.trimEnd() === key + ':');
    if (start < 0) return [];
    const values = [];
    for (const line of lines.slice(start + 1)) {
      const item = /^[ \t]*-[ \t]+(.+)$/.exec(line);
      if (!item) break;
      let value = item[1].trim();
      if (/^'.*'$/.test(value)) value = value.slice(1,-1).replaceAll("''","'");
      else if (/^".*"$/.test(value)) {
        try { value = JSON.parse(value); } catch { /* Preserve literal quotes. */ }
      }
      if (value && !/[\x00-\x1f\x7f]/.test(value)) values.push(value.normalize('NFC'));
    }
    return values;
  }
  function categoryPaths(header) {
    return headerList(header, 'categories')
        .map(value => value.split(' / ').map(name => name.trim()))
        .filter(parts => parts.length <= 100 && parts.every(Boolean));
  }
  function sourceDocument(raw, rel) {
    if (!markdownFile.test(rel)) return raw;
    // Only recognize UpNote's dated header. No YAML objects or code execution.
    const header = /^﻿?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
    if (!header || !/^created:\s*\d{4}-\d\d-\d\d/m.test(header[1]) ||
        !/^date:\s*\d{4}-\d\d-\d\d/m.test(header[1])) return null;
    const dates = ['created','date'].map(key => {
      const stamp = new RegExp('^' + key + ': *([0-9-]+) ([0-9:]+)', 'm').exec(header[1]);
      return stamp ? Date.parse(stamp[1] + 'T' + stamp[2]) : NaN;
    });
    return {html:core.renderImportMarkdown(raw.slice(header[0].length)), dates, categories:categoryPaths(header[1]),
      tags:headerList(header[1],'tags').map(name=>name.replace(/^#/,'').trim()).filter(Boolean)};
  }
  function parsePage(raw, rel) {
    const page = sourceDocument(raw, rel);
    if (page === null) return null;
    const html = typeof page === 'string' ? page : page.html;
    const info = information(html, rel);
    if (page.tags) info.tags=[...new Set([...info.tags,...page.tags])];
    return {info, html, dates:page.dates, categories:page.categories || []};
  }

  function information(html, rel) {
    const {root, elements} = tree(html);
    const body = elements.find(n => n.name === 'body') || root;
    const editor = elements.find(n => n.name === 'div' && /\bshine-editor\b/.test(n.attrs.class || '')) || body;
    const title = textOf(elements.find(n => n.name === 'title') || '').trim();
    const first = editor.children.find(n => typeof n !== 'string');
    const heading = first && /^(h[1-6]|p|div)$/.test(first.name) ? textOf(first).trim() : '';
    const hints = {heading:normalize(heading), text:textHash(editor)};
    const name = (title && !/^UpNote$/i.test(title) ? title : stem(rel)) || 'Untitled';
    if (first && /^h[12]$/.test(first.name) && textOf(first).trim() === name)
      editor.children = editor.children.filter(n => n !== first);
    const meta = new Map(elements.filter(n => n.name === 'meta')
                             .map(n => [(n.attrs.name || n.attrs.property || '').toLowerCase(), n.attrs.content]));
    const candidate = meta.get('upnote-id') || meta.get('upnote:note-id') || editor.attrs['data-note-id'] ||
        body.attrs['data-note-id'] ||
        (/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(stem(rel)) ? stem(rel) : '');
    const refs = [], tags = new Set();
    function walk(node) {
      if (typeof node === 'string' || hidden.has(node.name))
        return;
      const a = node.attrs;
      if (node.name === 'a' && a['data-upnote-tag'])
        tags.add(a['data-upnote-tag'].replace(/^#/, '').trim());
      const href = node.name === 'a'                              ? a.href :
          ['img', 'audio', 'video', 'source'].includes(node.name) ? a.src :
                                                                    null;
      if (href)
        refs.push({href, upId: a['data-note-id'] || '', image: node.name !== 'a'});
      node.children.forEach(walk);
    }
    walk(editor);
    return {name, hints, id: sourceId.test(candidate) ? candidate : '', refs, tags: [...tags].filter(Boolean), editor};
  }
  function safeStyle(attributes) {
    const rules = [];
    for (const declaration of (attributes.style || '').split(';')) {
      const match = declaration.trim().match(
          /^(color|background-color|text-align|font-weight|font-style|text-decoration)\s*:\s*(.+)$/i);
      if (!match)
        continue;
      const [, prop, v] = match;
      if (/^(?:#[\da-f]{3,8}|rgba?\([\d\s,.%]+\)|[a-z-]+(?: [a-z-]+)?)$/i.test(v))
        rules.push(prop.toLowerCase() + ':' + v);
    }
    return rules.length ? ' style="' + escape(rules.join(';')) + '"' : '';
  }
  function render(node, resolve, parent = null) {
    if (typeof node === 'string')
      return escape(node);
    let name = node.name;
    if (hidden.has(name))
      return '';
    const a = node.attrs;
    let children = node.children.map(n => render(n, resolve,node)).join('');
    let attrs = safeStyle(a);
    if (/\bshine-collapsible-section\b/.test(a.class || ''))
      name = 'details';
    if (/\bshine-section-title-inner\b/.test(a.class || ''))
      name = 'summary';
    if (name === 'span' && /highlight[-_]|shine-highlight/i.test(a.class || ''))
      name = 'mark';
    if (a.id && /^[\w.-]{1,130}$/.test(a.id)) attrs += ' id="' + a.id + '"';
    if (name === 'li') {
      const checked = a['data-checked'] ?? parent?.attrs?.['data-checked'] ??
        (['checked','unchecked'].includes(a['data-list']) ? String(a['data-list']==='checked') :
        /\bjoplin-checklist\b/.test(parent?.attrs?.class||'') ? String(/\bchecked\b/.test(a.class||'')) : null);
      if (checked !== null && !/<input type="checkbox"/.test(children.split(/<(?:ul|ol)\b/)[0]))
        children = '<input type="checkbox"' + (checked === 'true' ? ' checked' : '') + '> ' + children;
    }
    if (name === 'input')
      return a.type?.toLowerCase() === 'checkbox' ?
          '<input type="checkbox"' + (Object.hasOwn(a, 'checked') ? ' checked' : '') + '>' :
          '';
    if (name === 'img' || name === 'audio' || name === 'video' || name === 'source') {
      const href = resolve(a.src, a['data-note-id'], true),
            title = a.alt || a.title || localName((a.src || '').split(/[?#]/)[0]) || 'Media';
      if (!href)
        return a.src ? escape(title) + children : children;
      if (name !== 'img')
        return '<a href="' + escape(href) + '">' + escape(title) + '</a>' + children;
      return '<img src="' + escape(href) + '" alt="' + escape(a.alt || '') + '">';
    }
    if (!allowed.has(name))
      return children;
    if (name === 'a') {
      const href = resolve(a.href, a['data-note-id'], false);
      if (!href)
        return children;
      attrs += ' href="' + escape(href) + '"';
    }
    if (name === 'ol' && /^\d{1,8}$/.test(a.start))
      attrs += ' start="' + a.start + '"';
    if (name === 'th' || name === 'td')
      for (const key of ['rowspan', 'colspan'])
        if ((key==="rowspan" && a[key]==="0") || /^[1-9]\d{0,2}$/.test(a[key]))
          attrs += ' ' + key + '="' + a[key] + '"';
    return '<' + name + attrs + '>' + (voids.has(name) ? '' : children + '</' + name + '>');
  }
  async function inventory(root) {
    const files = new Map(), shortcuts = [], dirs = [], skipped = new Set();
    async function visit(path, rel) {
      const entries = await core.fs.readdir(path, {withFileTypes: true});
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === '__MACOSX')
          continue;
        const name = (rel ? rel + '/' : '') + entry.name.normalize('NFC'),
              absolute = core.path.join(path, entry.name);
        const parts = folder(name), ix = notebookIndex(parts);
        if (entry.isDirectory()) {
          dirs.push(name);
          await visit(absolute, name);
          continue;
        }
        if (ix >= 0 && ix < parts.length - 1 && !parts.slice(0, ix).some(s => assetFolders.has(s.toLowerCase()))) {
          shortcuts.push({
            rel: name,
            absolute,
            link: entry.isSymbolicLink(),
            regular: entry.isFile(),
            book: parts.filter((_, i) => i !== ix),
            space: parts.slice(0, ix).join('/')
          });
          continue;
        }
        if (!entry.isFile())
          continue;
        if (files.has(name))
          throw new Error('Two export files have the same normalized name. Rename one before importing.');
        files.set(name, {rel: name, absolute});
        if (ix === -1 && !parts.some(s => assetFolders.has(s.toLowerCase())) &&
            /\.(md|markdown|txt|pdf|zip|upnote)$/i.test(name))
          skipped.add(core.path.extname(name).toLowerCase());
      }
    }
    await visit(root, '');
    return {files, shortcuts, dirs, skipped};
  }
  async function checkedFile(p, file) {
    if (!file || await core.fs.realpath(file.absolute) !== file.absolute ||
        !file.absolute.startsWith(p.root + core.path.sep))
      throw new Error('A file moved outside the selected export. Select the folder again.');
    const handle = await core.fs.open(file.absolute, core.fs.constants.O_RDONLY | core.fs.constants.O_NOFOLLOW);
    try {
      if (!(await handle.stat()).isFile())
        throw new Error('The export changed. Select the folder again.');
    } catch (e) {
      await handle.close();
      throw e;
    }
    return handle;
  }
  async function readHtml(p, file) {
    const h = await checkedFile(p, file);
    try {
      return await h.readFile('utf8');
    } finally {
      await h.close();
    }
  }
  async function hashAsset(p, file, destination) {
    const handle = await checkedFile(p, file), hash = core.crypto.createHash('sha256');
    const output = destination && await core.fs.open(destination, 'wx', 0o600);
    try {
      for await (const chunk of handle.createReadStream({autoClose: false})) {
        hash.update(chunk);
        if (output)
          await output.writeFile(chunk);
      }
      return hash.digest('hex');
    } finally {
      await handle.close();
      if (output)
        await output.close();
    }
  }
  const pathKey = parts => JSON.stringify(parts);
  function addBook(p, parts) {
    if (!parts.length)
      return;
    for (let i = 1; i <= parts.length; i++) {
      const sub = parts.slice(0, i);
      p.books.set(pathKey(sub), sub);
    }
  }
  function bookId(p, parts) {
    return idFor('folder', p.scope, ...parts);
  }
  async function chooseExport() {
    await window.notesAPI.ready;
    if (importing)
      throw new Error('An import is already running.');
    if (window.LotsPrivacy?.status?.().appLocked)
      throw new Error('Unlock the app to import notes.');
    plan = null;
    const revision = privacyRevision;
    const paths =
        await core.bridge.showOpenDialog({title: 'Choose UpNote HTML or Markdown export', properties: ['openDirectory']});
    if (!paths?.length)
      return null;
    const root = await core.fs.realpath(paths[0]);
    const {files, shortcuts, dirs, skipped} = await inventory(root);
    const group = core.path.basename(root).replace(/(?:[ _-]\d{4}[-_.]\d{2}[-_.]\d{2})(?:[ _-].*)?$/, '');
    const p = {
      root,
      scope: digest(comparable(group || 'UpNote')),
      token: core.crypto.randomUUID(),
      files,
      notes: [],
      books: new Map(),
      assets: new Map(),
      problems: new Map(),
      byFile: new Map(),
      byUpId: new Map()
    };
    for (const entry of files.values()) {
      if ((!htmlFile.test(entry.rel) && !markdownFile.test(entry.rel)) ||
          folder(entry.rel).some(s => assetFolders.has(s.toLowerCase()) || s.toLowerCase() === 'notebooks'))
        continue;
      const raw = await readHtml(p, entry), page = parsePage(raw, entry.rel);
      if (!page) continue;
      const {html, info, dates} = page;
      const n = {
        file: entry,
        title: info.name,
        categories: page.categories,
        hints: {...info.hints, dates},
        upId: info.id,
        refs: info.refs,
        tags: info.tags,
        audit: {
          tasks:(html.match(/<input\b[^>]*checkbox/gi)||[]).length,
          tables:(html.match(/<table\b/gi)||[]).length,
          headings:(html.match(/<h[1-6]\b[^>]*\bid=/gi)||[]).length,
          links:info.refs.filter(r=>r.href.includes('#')).length
        },
        contentHash: digest(raw),
        books: [],
        assets: new Set()
      };
      p.notes.push(n);
      p.byFile.set(entry.rel, n);
    }
    for (const ext of ['.md','.markdown']) {
      if (![...files.values()].some(f => f.rel.toLowerCase().endsWith(ext) && !p.byFile.has(f.rel) &&
          !folder(f.rel).some(s=>assetFolders.has(s.toLowerCase())))) skipped.delete(ext);
    }
    // Cross-links exported by UpNote often identify their target UUID even when
    // the target page itself contains only its title. Use unambiguous evidence.
    for (const n of p.notes)
      for (const ref of n.refs) {
        const target = p.byFile.get(relativeLink(n.file.rel, ref.href));
        if (target && sourceId.test(ref.upId)) {
          if (target.upId && target.upId!==ref.upId) throw new Error('Conflicting UpNote link targets. Review the export before importing.');
          target.upId = ref.upId;
        }
      }
    const byName = new Map(), priorPaths = new Map();
    // An isolated note export may omit the UUID supplied by a backlink in a
    // complete export. Reconcile both identifiers before rewriting any links.
    for (const row of await core.Note.all({fields: ['id', 'user_data']})) {
      const old = metadata(row, 'upNoteImport');
      const path = old?.sourcePath || (old?.key?.startsWith('path:') && old.key);
      if (path) priorPaths.set(path, priorPaths.has(path) ? null : {id:row.id, key:old.key});
    }
    for (const n of p.notes) {
      n.sourcePath = 'path:' + p.scope + ':' + n.file.rel;
      const previous = priorPaths.get(n.sourcePath);
      const knownId = previous?.key?.startsWith('upnote:') ? previous.key.slice(7) : '';
      if (!n.upId && knownId) n.upId = knownId;
      if (n.upId && p.byUpId.has(n.upId))
        throw new Error('Two source notes claim the same UpNote ID. Select a single complete export.');
      if (n.upId)
        p.byUpId.set(n.upId, n);
      n.key = n.upId ? 'upnote:' + n.upId : n.sourcePath;
      if (previous && (!knownId || knownId === n.upId)) {
        n.key = previous.key;
        n.id = previous.id;
      } else {
        n.id = idFor('note', n.key);
      }
      const key = pathKey([folder(n.file.rel).join('/'), comparable(stem(n.file.rel))]);
      const names = byName.get(key) || [];
      names.push(n);
      byName.set(key, names);
    }
    for (const dir of dirs) {
      const parts = dir.split('/'), ix = notebookIndex(parts);
      if (ix >= 0 && ix < parts.length - 1 && !parts.slice(0, ix).some(s => assetFolders.has(s.toLowerCase())))
        addBook(p, parts.filter((_, i) => i !== ix));
    }
    for (const s of shortcuts) {
      let target;
      if (s.link) {
        try {
          const real = await core.fs.realpath(s.absolute);
          target = p.byFile.get(core.path.relative(root, real).normalize('NFC'));
        } catch { /* Missing shortcut target. */
        }
      }
      if (!target && !s.link && s.regular && htmlFile.test(s.rel)) {
        const shortcut = await readHtml(p, s), {elements} = tree(shortcut);
        for (const el of elements) {
          const url = el.name === 'a' ? el.attrs.href :
              el.attrs['http-equiv']?.toLowerCase() === 'refresh' ?
                                        /url\s*=\s*(.*)/i.exec(el.attrs.content || '')?.[1] :
                                        '';
          target = p.byFile.get(relativeLink(s.rel, url));
          if (target)
            break;
        }
      }
      if (!target && !s.link) {
        const options = byName.get(pathKey([s.space, comparable(stem(s.rel))]));
        if (options?.length === 1)
          target = options[0];
      }
      if (target) {
        if (!target.books.some(b => pathKey(b) === pathKey(s.book)))
          target.books.push(s.book);
      } else
        warn(p, 'A notebook shortcut could not be matched to an exported note.');
    }
    for (const n of p.notes) {
      for (const category of n.categories) {
        const path = folder(n.file.rel).concat(category);
        if (!n.books.some(book => pathKey(book) === pathKey(path))) n.books.push(path);
      }
      n.hasShortcut = n.books.length > 0;
      if (!n.books.length) {
        const parts = folder(n.file.rel);
        n.books = [parts];
        if (!parts.length)
          warn(p, 'No notebook was supplied for a note. It will appear in Imported from UpNote.');
      }
      n.books.forEach(b => addBook(p, b));
    }
    for (const n of p.notes)
      for (const ref of n.refs) {
        const path = relativeLink(n.file.rel, ref.href);
        if (p.byFile.has(path) || (ref.upId && p.byUpId.has(ref.upId)))
          continue;
        const file = p.files.get(path);
        if (file) {
          if (!p.assets.has(path))
            p.assets.set(path, {...file, hash: await hashAsset(p, file)});
          n.assets.add(path);
        }
      }
    if (skipped.size)
      warn(
          p,
          'Only HTML and dated UpNote Markdown pages are imported. Other formats were found (' + [...skipped].join(', ') + ').');
    if (!p.notes.length)
      warn(
          p,
          'No note pages found. In UpNote, export notes to HTML or Markdown as separate files and select the exported folder.');
    if (p.notes.some(n => !n.upId))
      warn(
          p,
          'Notes without an exported ID use their path within this export. Keep their filenames and export folder base name consistent. Give unrelated libraries different export folder names.');
    p.initialProblems = new Map(p.problems);
    return finishPreview(p, revision, null);
  }
  // Match only within a named export space. Neither dates (often shared by
  // batches) nor a title on its own is sufficient evidence of a match.
  function recoverPaths(p, index) {
    const books = new Map(index.books.map(b => [b.id,b])), paths = new Map(), names = new Map();
    for (const book of books.values()) {
      const parts = [], seen = new Set();
      let current = book;
      while (current) {
        const name = String(current.title || '').normalize('NFC').trim();
        if (!name || seen.has(current.id) || current.space !== book.space || seen.size >= 100 ||
            (current.parent && !books.has(current.parent)))
          throw new Error('There is an incomplete notebook path in UpNote. Sync it and try again.');
        seen.add(current.id);
        parts.unshift(name);
        current = books.get(current.parent);
      }
      parts.unshift(book.space.normalize('NFC'));
      const key = pathKey(parts.map(normalize));
      if (names.has(key)) throw new Error('Two UpNote notebooks have the same path. Rename one before recovery.');
      names.set(key, book.id);
      paths.set(book.id, parts);
    }
    const groups = new Map(), byId = new Map();
    const groupKey = (space,title) => pathKey([normalize(space), normalize(title)]);
    for (const item of index.notes) {
      const key = groupKey(item.space,item.title);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
      byId.set(item.id,item);
    }
    const hash = item => item.textHash ||= textHash(tree(item.html || '').root);
    const matches = new Map(), candidates = new Map(), taken = new Set();
    for (const n of p.notes) {
      const parts = folder(n.file.rel);
      if (parts.length !== 1) continue;
      const space = parts[0], {heading,text,dates} = n.hints;
      const ids = byId.get(n.upId);
      let choices = n.upId ? (ids && normalize(ids.space) === normalize(space) ? [ids] : []) :
        (heading && groups.get(groupKey(space,heading))) || groups.get(groupKey(space,n.title)) || [];
      if (!n.upId) {
        const dated = dates && choices.filter(item =>
          Math.floor(item.created / 1000) === dates[0] / 1000 && Math.floor(item.updated / 1000) === dates[1] / 1000);
        if (dated?.length) choices = dated;
        if (!dated?.length || choices.length > 1) {
          choices = choices.filter(item => hash(item) === text);
          // UpNote can store nonbreaking spaces in a table as &amp;nbsp;.
          // Its Markdown table export drops this padding. Compare the entire
          // text again only for records matching both exported timestamps.
          if (!choices.length && dated?.length && n.audit.tables) {
            choices = dated.filter(item => {
              if (!item.html?.includes('&amp;nbsp;')) return false;
              const markup = item.html.replace(/(<t[hd]\b[^>]*>)([\s\S]*?)(<\/t[hd]>)/gi,
                (_, open, cell, close) => open + cell.replaceAll('&amp;nbsp;', '&nbsp;') + close);
              return textHash(tree(markup).root) === text;
            });
          }
        }
      }
      if (choices.length) {
        const key = pathKey(choices.map(c=>c.id).sort());
        if (!candidates.has(key)) candidates.set(key, {choices, pages:[]});
        candidates.get(key).pages.push(n);
      }
    }
    // Never guess among duplicate titles. Interchangeable copies are safe only
    // when both sides agree on multiplicity and each set is byte-identical.
    const occurrences = new Map();
    for (const {choices} of candidates.values())
      for (const c of choices) occurrences.set(c.id,(occurrences.get(c.id)||0)+1);
    for (const {choices,pages} of candidates.values()) {
      if (choices.length !== pages.length || choices.some(c => occurrences.get(c.id) !== 1)) continue;
      if (choices.length > 1 && (new Set(choices.map(c => c.html)).size !== 1 ||
          new Set(pages.map(n => n.contentHash)).size !== 1 || pages.some(n=>n.hasShortcut))) continue;
      choices.sort((a,b)=>a.id.localeCompare(b.id));
      pages.sort((a,b)=>a.file.rel.localeCompare(b.file.rel));
      for (let i=0; i<pages.length; i++) {
        const n=pages[i], item=choices[i], memberships=[...new Set(item.books)].map(id=>paths.get(id));
        if (memberships.some(b=>!b || normalize(b[0]) !== normalize(item.space))) continue;
        matches.set(n, {memberships, nativeID:choices.length===1 ? item.id : undefined});
        taken.add(normalize(item.space));
      }
    }
    const recovery = {restored:0, retained:0, unfiled:0, excluded:[]};
    const next = {...p, token:core.crypto.randomUUID(), recovery, notes:[], books:new Map(), byFile:new Map(),
                  byUpId:new Map(), assets:new Map(), problems:new Map(p.initialProblems)};
    for (const n of p.notes) {
      const match = matches.get(n);
      if (!match) { recovery.excluded.push(n.file.rel); continue; }
      const paths = match.memberships;
      // Preserve the old import key and Joplin ID. A recovered UpNote ID is
      // another way to resolve a link, never grounds for creating a duplicate.
      const copy = {...n, upId:n.upId || match.nativeID};
      delete copy.linkRepair;
      delete copy.repair;
      delete copy.receipt;
      delete copy.resume;
      delete copy.currentPath;
      delete copy.fullPath;
      delete copy.disposition;
      if (n.hasShortcut) recovery.retained++;
      else if (paths.length) {
        copy.books = paths.sort((a,b)=>pathKey(a).localeCompare(pathKey(b)));
        copy.recovered = true;
        recovery.restored++;
      } else recovery.unfiled++;
      next.notes.push(copy);
      next.byFile.set(copy.file.rel, copy);
      if (copy.upId) {
        if (next.byUpId.has(copy.upId)) throw new Error('Two pages match the same UpNote ID. Check the export.');
        next.byUpId.set(copy.upId, copy);
      }
      for (const asset of copy.assets) next.assets.set(asset,p.assets.get(asset));
      copy.books.forEach(b => addBook(next,b));
    }
    if (!next.notes.length)
      throw new Error('No verified matches. Select the top-level UpNote export from the account synced on this Mac.');
    for (const parts of paths.values())
      if (taken.has(normalize(parts[0]))) addBook(next,parts);
    return next;
  }
  async function recoverNotebooks(token) {
    if (!plan || plan.token !== token || plan.recovery || importing || window.LotsPrivacy?.status?.().appLocked)
      throw new Error('Choose the export again before recovering notebooks.');
    const previous = plan, revision = privacyRevision;
    const index = await core.readUpNoteIndex();
    if (previous !== plan || revision !== privacyRevision) return null;
    return finishPreview(recoverPaths(previous, index), revision, previous);
  }
  const fingerprint = (p,n,books=n.books) =>
      digest(JSON.stringify([n.contentHash, books, [...n.assets].map(f => p.assets.get(f).hash)]));
  const displayPath = parts => parts.join(' / ') || 'Imported from UpNote';
  const bookIds = (p,n) => n.books.map(parts=>bookId(p,parts));
  const flatBooks = n => [folder(n.file.rel)];
  function importRecord(p,n,complete,receipt) {
    return {key:n.key,sourcePath:n.sourcePath,fingerprint:n.fingerprint,complete,
      sourceDigest:digest(JSON.stringify([n.contentHash,[...n.assets].map(f=>p.assets.get(f).hash)])),
      ...(n.unresolvedIds.length ? {unresolvedUpNoteIds:n.unresolvedIds} : {}),
      memberships:bookIds(p,n), ...(receipt ? {receipt} : {})};
  }
  // A manual secondary membership or removal counts as a local filing decision.
  // Preserve it, even when the primary notebook is still the old flat root.
  function catalog(folders) {
    const entries = window.LotsOrganization.index({notebooks:folders.map(f=>({
      id:f.id, parentId:f.parent_id, shareId:f.share_id, organization:window.LotsOrganization.fields(f)
    }))}).entries;
    const members = new Map();
    for (const [key,entry] of entries) {
      const [,id,book] = /^member\.([a-f0-9]{32})\.([a-f0-9]{32})$/.exec(key) || [];
      if (!book) continue;
      if (!members.has(id)) members.set(id,new Map());
      members.get(id).set(book,entry);
    }
    return members;
  }
  function placementMatches(entries,ids,allowPartial=false) {
    const secondary = new Set(ids.slice(1));
    for (const [book,entry] of entries || []) {
      if (!secondary.has(book) || entry.d || entry.v !== '') return false;
      secondary.delete(book);
    }
    return !secondary.size || allowPartial;
  }
  function folderPath(id,folders) {
    const parts=[], visited=new Set();
    while (id) {
      const row=folders.get(id);
      if (!row || unavailable(row) || visited.has(id)) return '';
      visited.add(id);
      parts.unshift(row.title);
      id=row.parent_id;
    }
    return parts.join(' / ');
  }
  async function finishPreview(p, revision, previous) {
    const folders = await core.Folder.all({includeDeleted: false});
    const byID = new Map(folders.map(f=>[f.id,f])), members = catalog(folders);
    const existingFolders = new Set((await core.Folder.all({includeDeleted:true})).map(f => f.id));
    const missingBooks = [...p.books.values()].filter(parts => !existingFolders.has(bookId(p,parts))).length;
    let changed = 0, existing = 0, resumable = 0, repairable = 0, manual = 0, correct = 0, links = 0;
    let undoable = 0, missingFiles = 0, unresolved = 0, blocked = 0;
    for (const n of p.notes) {
      n.fingerprint = fingerprint(p,n);
      n.disposition = 'New';
      n.unresolved = [];
      n.missing = [];
      n.unresolvedIds = [];
      for (const ref of n.refs) {
        const path=relativeLink(n.file.rel,ref.href);
        if (p.byFile.has(path) || p.byUpId.has(ref.upId) || upLink(p,ref.href) || n.assets.has(path) ||
            (!ref.image && /^(https?:\/\/|mailto:|#)/i.test(ref.href))) continue;
        const label=ref.href.slice(0,500);
        if (ref.image || assetFolders.has(folder(path).at(-1)?.toLowerCase())) {
          missingFiles++;
          n.missing.push(label);
        } else {
          unresolved++;
          n.unresolved.push(label);
        }
        // Keep a plain source ID in the receipt for unresolved callbacks.
        // Never put unverified URLs or executable schemes into the note.
        const source=callbackId(ref.href) || ref.upId;
        if (source && sourceId.test(source)) n.unresolvedIds.push(source);
      }
      const current = await core.Note.load(n.id), m = metadata(current, 'upNoteImport');
      n.create=!current;
      if (current) {
        existing++;
        if (!accessibleNote(current,folders) || m?.key !== n.key || !(n.currentPath=folderPath(current.parent_id,byID))) {
          n.disposition = 'Unavailable · skipped';
          blocked++;
          continue;
        }
        const ids=bookIds(p,n), entries=members.get(n.id), flat=flatBooks(n);
        const memberPaths=[...entries || []].filter(([id,entry])=>!entry.d && access(id,folders))
          .map(([id])=>folderPath(id,byID)).filter(Boolean);
        n.fullPath=[n.currentPath,...memberPaths].join(' + ');
        const sourceID=bookId(p,flat[0]), fromFlat=n.recovered && m.fingerprint===fingerprint(p,n,flat);
        const expectedParent=fromFlat ? sourceID : m.memberships?.[0] || ids[0];
        const originalFolder=byID.get(sourceID);
        if (current.parent_id!==expectedParent ||
            (fromFlat && (metadata(originalFolder,'upNoteFolder')!==sourceID ||
             originalFolder?.title!==flat[0][0] || originalFolder?.parent_id!==bookId(p,[]) || entries?.size)) ||
            (m.fingerprint===n.fingerprint && !placementMatches(entries,ids,!m.complete))) {
          n.disposition='Manual placement preserved';
          manual++;
          continue;
        }
        if (fromFlat && m.complete) {
          n.repair = {sourceID, fingerprint:m.fingerprint};
          n.disposition='Repair placement';
          repairable++;
        } else if (m.fingerprint!==n.fingerprint) {
          n.disposition='Changed export · skipped';
          changed++;
          continue;
        } else if (!m.complete) {
          n.resume=true;
          n.disposition='Resume';
          resumable++;
        } else {
          n.disposition='Already filed';
          correct++;
          if (m.receipt?.sourceID===sourceID && m.receipt.fingerprint===fingerprint(p,n,flat) &&
              m.receipt.sourceID !== ids[0] && metadata(originalFolder,'upNoteFolder')===sourceID &&
              access(sourceID,folders) && !unavailable(originalFolder) &&
              ids.slice(1).every(id=>entries?.get(id)?.t===m.receipt.versions?.[id])) {
            n.receipt=m.receipt;
            undoable++;
          }
        }
        if (p.recovery && previous && current.markup_language===2 &&
            n.refs.some(ref => !ref.image && (upLink(p,ref.href) || p.byUpId.get(ref.upId)) &&
              !(upLink(previous,ref.href) || previous.byUpId.get(ref.upId)))) {
          const raw=await readHtml(p,n.file);
          if (digest(raw)!==n.contentHash) throw new Error('A source note changed. Preview the export again.');
          const info=parsePage(raw,n.file.rel).info;
          const before=convertedBody(previous,n,info), after=convertedBody(p,n,info);
          // Never replace edited content. Require a byte-identical conversion
          // and ensure the only additions are verified internal anchors.
          if (current.body===before && before!==after && textOf(tree(before).root)===textOf(tree(after).root) &&
              n.refs.every(ref => {
                const path = relativeLink(n.file.rel,ref.href);
                const old = previous.byFile.get(path) || previous.byUpId.get(ref.upId) || upLink(previous,ref.href);
                const next = p.byFile.get(path) || p.byUpId.get(ref.upId) || upLink(p,ref.href);
                // A previously valid link, asset or web URL may never be replaced.
                if (old) return next?.id===old.id;
                if (!next) return true;
                return !ref.image && !n.assets.has(path) && !/^(https?:\/\/|mailto:|#)/i.test(ref.href);
              })) {
            n.linkRepair=digest(before);
            links++;
          }
        }
      }
    }
    if (missingFiles || unresolved)
      warn(p,'An unavailable local link or embedded image will keep its label. Review the original files below.');
    if (changed) warn(p, 'Changed export entries are skipped to preserve local edits.');
    if (privacyRevision !== revision || plan !== previous || importing) return null;
    plan = p;
    const excludedSources = new Set(p.recovery?.excluded);
    return {
      token: p.token, recovery: p.recovery,
      unfiled: p.notes.filter(n => !n.hasShortcut && !n.recovered).length,
      paths: [...p.books.values()].map(displayPath).sort(),
      skippedSources:[...p.files.keys()].filter(path=>!p.byFile.has(path) && !p.assets.has(path) &&
        !excludedSources.has(path) && !folder(path).some(part=>assetFolders.has(part.toLowerCase()) || part.toLowerCase()==='notebooks') &&
        /\.(md|markdown|txt|pdf|zip|upnote|html?)$/i.test(path)),
      notes: p.notes.length, newNotes: p.notes.length - existing, emptyNotebooks: missingBooks,
      existingNotes: existing, changedNotes: changed, resumableNotes: resumable,
      repairableNotes:repairable, manualNotes:manual, correctNotes:correct, blockedNotes:blocked,
      linkRepairs:links, missingFiles, unresolvedLinks:unresolved, undoableNotes:undoable,
      attachments: p.assets.size, notebooks: p.books.size,
      review: p.notes.map(n=>({path:n.file.rel,...n.audit,notebooks:n.books.length,attachments:n.assets.size,
        disposition:n.disposition, currentPath:n.fullPath, proposed:n.books.map(displayPath), repair:!!n.repair,
        linksAvailable:!!n.linkRepair, unresolved:n.unresolved, missing:n.missing, undo:!!n.receipt,
        unfiled:!n.hasShortcut && !n.recovered, exportPath:folder(n.file.rel),
        destinations:n.books.map(parts=>[...parts]), pending:!!(n.create || n.repair || n.resume),
        skipped:n.disposition==='Unavailable · skipped' || n.disposition==='Changed export · skipped'})),
      multipleMemberships: p.notes.filter(n => n.books.length > 1).length,
      warnings: warnings(p)
    };
  }

  function callbackId(href) {
    if (!/^upnote:\/\/x-callback-url\/openNote\?/i.test(href || ''))
      return null;
    try {
      return new URL(href).searchParams.get('noteId');
    } catch {
      return null;
    }
  }
  function upLink(p, href) {
    return p.byUpId.get(callbackId(href));
  }
  function convertedBody(p,n,info) {
          return info.editor.children
                           .map(
                               node => render(
                                   node,
                                   (href, upId, media) => {
                                     if (!href)
                                       return '';
                                     const path = relativeLink(n.file.rel, href),
                                           target = p.byFile.get(path) || p.byUpId.get(upId) || upLink(p, href);
                                     if (target && !media)
                                       return ':/' + target.id +
                                           (href.includes('#') ? '#' + href.split('#').slice(1).join('#') : '');
                                     if (n.assets.has(path))
                                       return ':/' + idFor('resource', n.id, path, p.assets.get(path).hash);
                                     return !media && /^(https?:\/\/|mailto:|#[\w.-]+$)/i.test(href) ? href : '';
                                   }))
                           .join('');
  }
  async function compareExport(token,index) {
    const p=plan, n=p?.notes[index];
    if (!n || p.token!==token) throw new Error('Preview expired.');
    const html=await readHtml(p,n.file);
    if (plan!==p || digest(html)!==n.contentHash) throw new Error('Choose the export again.');
    return {
      original:html, converted:convertedBody(p,n,parsePage(html,n.file.rel).info),
      memberships:n.books.map(parts=>parts.join(' / ')||'Imported from UpNote'),
      hashes:[...n.assets].map(path=>path+' · '+p.assets.get(path).hash)
    };
  }
  async function importExport(token, onProgress, {repairLinks = false, undoRepairs = false, hasDraft = () => false} = {}) {
    if (importing || !plan || plan.token !== token)
      throw new Error('Choose and preview the export again.');
    if (window.LotsPrivacy?.status?.().appLocked)
      throw new Error('Unlock the app to import notes.');
    await window.LotsReliability?.checkpoint('import');
    if(importing||plan?.token!==token)throw Error('Preview the export again.');
    const p = plan, revision = privacyRevision;
    importing = true;
    activeImport = p;
    plan = null;
    let repaired = 0, relinked = 0, resumed = 0, reverted = 0, firstNote = '';
    let created = 0, skipped = 0, attachments = 0, notebooks = 0, done = 0;
    const temp =
        await core.fs.mkdtemp(core.path.join(core.Setting.value('tempDir'), 'upnote-import-')).catch(e => {
          activeImport = undefined;
          importing = false;
          throw e;
        });
    const parentIds = new Map(), resourceIds = new Map();
    const readable = item => accessibleNote(item, parentIds);
    function checkAccess() {
      if (revision !== privacyRevision || window.LotsPrivacy?.status?.().appLocked)
        throw new Error('The library lock changed. Unlock the app and preview the export again to continue.');
    }
    async function ensureFolder(parts) {
      checkAccess();
      const id = bookId(p, parts);
      const parent = parts.length ? await ensureFolder(parts.slice(0, -1)) : '';
      let f = await core.Folder.load(id);
      checkAccess();
      if (!f) {
        if (window.LotsPrivacy?.status?.().appLocked)
          throw new Error('Unlock the app to import notes.');
        const mark = marked(null, 'upNoteFolder', id);
        f = await core.Folder.save(
            {id, title: parts.at(-1) || 'Imported from UpNote', parent_id: parent, user_data: mark},
            {isNew: true, userSideValidation: true});
        notebooks++;
      }
      parentIds.set(id, f.parent_id || '');
      checkAccess();
      if (unavailable(f) || (parts.length && f.title!==parts.at(-1)) || (f.parent_id || '') !== parent || metadata(f, 'upNoteFolder') !== id ||
          !access(id, parentIds))
        throw new Error('An import destination is unavailable. Unlock or restore it and try again.');
      return id;
    }
    async function resource(n, path) {
      const key = n.id + ':' + path;
      if (resourceIds.has(key))
        return resourceIds.get(key);
      const asset = p.assets.get(path), id = idFor('resource', n.id, path, asset.hash);
      let exists = await core.Resource.load(id);
      if (exists && unavailable(exists))
        throw new Error('An imported attachment is unavailable.');
      if (!exists) {
        const dir = await core.fs.mkdtemp(core.path.join(temp, 'file-'));
        const dest = core.path.join(dir, localName(path));
        if (await hashAsset(p, asset, dest) !== asset.hash)
          throw new Error('An attachment changed after preview. Choose the export again.');
        checkAccess();
        exists = await core.shim.createResourceFromPath(
            dest, {id, title: localName(path)}, {resizeLargeImages: 'never', userSideValidation: true});
        if (!exists || exists.id !== id)
          throw new Error('Could not import an attachment.');
        attachments++;
      }
      resourceIds.set(key, id);
      return id;
    }
    const stale=()=>new Error('Placement or access changed. Preview the export again. Existing edits are preserved.');
    async function applyNote(n) {
      const linkOnly = n.linkRepair && repairLinks && !n.repair && !n.resume;
      if (undoRepairs ? !n.receipt : (!linkOnly && !n.resume && !n.repair && !n.create)) {
        skipped++;
        return;
      }
      if (hasDraft(n.id)) throw new Error('Save or recover pending drafts before repairing a note.');
      const raw=await readHtml(p,n.file);
      if (digest(raw)!==n.contentHash) throw new Error('A note changed after preview. Choose the export again.');
      const ids=bookIds(p,n);
      for (const book of undoRepairs ? flatBooks(n) : n.books) await ensureFolder(book);
      let current, m;
      if (n.create && !undoRepairs) {
        if (await core.Note.load(n.id)) throw stale();
        checkAccess();
        for (const path of n.assets) { checkAccess(); await resource(n,path); }
        const body=convertedBody(p,n,parsePage(raw,n.file.rel).info);
        const audit=n.audit;
        if ((body.match(/<input\b[^>]*checkbox/gi)||[]).length<audit.tasks ||
            (body.match(/<table\b/gi)||[]).length<audit.tables ||
            (body.match(/<h[1-6]\b[^>]*\bid=/gi)||[]).length<audit.headings ||
            (body.match(/href="[^"]*#/gi)||[]).length<audit.links)
          warn(p,"Review converted formatting and links in "+n.file.rel);
        await ensureFolder(n.books[0]);
        const [createdAt,edited] = n.hints.dates || [];
        const dates = createdAt > 0 && edited >= createdAt && edited <= Date.now()
            ? {created_time:createdAt,user_created_time:createdAt,user_updated_time:edited,updated_time:Date.now()} : {};
        await core.Note.save({id:n.id,title:n.title,body,markup_language:2,parent_id:ids[0],
          ...dates,user_data:marked(null,'upNoteImport',importRecord(p,n,false))},
          {isNew:true,userSideValidation:true,autoTimestamp:!dates.created_time});
        created++;
      } else {
        const live=await core.Folder.all({includeDeleted:false});
        const entries=catalog(live).get(n.id);
        const from=n.repair?.sourceID || ids[0];
        const expected=n.repair?.fingerprint || n.fingerprint;
        current=await core.Note.load(n.id);
        m=metadata(current,'upNoteImport');
        checkAccess();
        if (!accessibleNote(current,live) || folderPath(from,new Map(live.map(f=>[f.id,f])))!==n.currentPath ||
            m?.key!==n.key || m.fingerprint!==expected || current.parent_id!==from ||
            !!m.complete===!!n.resume || hasDraft(n.id) ||
            !placementMatches(entries,n.repair ? [from] : ids,n.resume)) throw stale();
        if (undoRepairs) {
          if (m.receipt?.sourceID!==n.receipt.sourceID || m.receipt.fingerprint!==n.receipt.fingerprint ||
              JSON.stringify(m.receipt.versions)!==JSON.stringify(n.receipt.versions) ||
              ids.slice(1).some(id=>entries?.get(id)?.t!==n.receipt.versions?.[id])) throw stale();
          const undo={...m,fingerprint:n.receipt.fingerprint,memberships:[n.receipt.sourceID],undone:true};
          delete undo.receipt;
          await core.Note.save({id:n.id,parent_id:n.receipt.sourceID,
            user_data:marked(current,'upNoteImport',undo)},{userSideValidation:true});
          for (const id of ids.slice(1)) {
            checkAccess();
            await window.notesAPI.organization.setMembership(n.id,id,false);
          }
          reverted++;
          firstNote ||= n.id;
          return;
        }
        const patch={id:n.id};
        if (n.repair) {
          patch.parent_id=ids[0];
          patch.user_data=marked(current,'upNoteImport',importRecord(p,n,ids.length===1,n.repair));
        }
        if (n.linkRepair && repairLinks) {
          if (current.markup_language!==2 || digest(current.body)!==n.linkRepair) throw stale();
          patch.body=convertedBody(p,n,parsePage(raw,n.file.rel).info);
        }
        if (Object.keys(patch).length>1) {
          await core.Note.save(patch,{userSideValidation:true});
          if (patch.body!==undefined) relinked++;
          if (n.repair) repaired++;
          if (linkOnly || (n.repair && ids.length===1)) {
            firstNote ||= n.id;
            return;
          }
        }
        if (n.resume) resumed++;
      }
      for (const id of ids.slice(1)) {
        checkAccess();
        await window.notesAPI.organization.setMembership(n.id,id,true);
      }
      if (!n.repair && !m?.receipt) for (const title of n.tags) {
        checkAccess();
        await window.notesAPI.changeTag(n.id,{title},true);
      }
      const receipt=n.repair || m?.receipt;
      if (receipt) {
        const entries=catalog(await core.Folder.all({includeDeleted:false})).get(n.id);
        if (!placementMatches(entries,ids)) throw stale();
        receipt.versions=Object.fromEntries(ids.slice(1).map(id=>[id,entries.get(id).t]));
      }
      const fresh=await core.Note.load(n.id), marker=metadata(fresh,'upNoteImport');
      checkAccess();
      if (!readable(fresh) || fresh.parent_id!==ids[0] || marker?.key!==n.key ||
          marker.fingerprint!==n.fingerprint || marker.complete) throw stale();
      // Completing the import receipt changes sync metadata, not the user's edit date.
      await core.Note.save({id:n.id,user_data:marked(fresh,'upNoteImport',importRecord(p,n,true,receipt)),
        updated_time:Math.max(Date.now(), fresh.updated_time+1)},
        {autoTimestamp:false,userSideValidation:true});
      firstNote ||= n.id;
    }
    try {
      for (const f of await core.Folder.all({includeDeleted: false})) parentIds.set(f.id, f.parent_id || '');
      for (const n of p.notes) {
        checkAccess();
        if (p.stop) break;
        await applyNote(n);
        done++;
        onProgress?.({done,total:p.notes.length,title:n.title});
      }
      if (!undoRepairs) for (const parts of p.books.values()) {
        if (p.stop) break;
        if (!parentIds.has(bookId(p,parts))) await ensureFolder(parts);
      }
      return {created, skipped, repaired, resumed, relinked, reverted, firstNote, stopped:!!p.stop, done,
        attachments, notebooks, warnings:warnings(p)};
    } finally {
      activeImport=undefined;
      importing=false;
      await core.fs.rm(temp,{recursive:true,force:true});
    }
  }

  // Persist only opaque identities. The user reselects the same files after
  // restart, so note text and absolute source paths never enter the receipt.
  async function importMarkdown(documents, destination, share, {onProgress,stop}={}) {
    await window.notesAPI.ready;
    if (importing) throw new Error('An import is already running.');
    if (!documents.length) throw new Error('Choose Markdown files to import.');
    const revision=privacyRevision;
    function check() {
      if (privacyRevision!==revision || window.LotsPrivacy?.status?.().appLocked)
        throw new Error('Unlock the app and reselect the same files to continue.');
    }
    check();
    const storage=window.localStorage, hashes=documents.map(d=>digest(JSON.stringify([d.title,d.body])));
    const key='lots.md.v1.'+digest(JSON.stringify([window.lotsDraftNamespace,destination,hashes.slice().sort()]));
    const raw=storage.getItem(key);
    const batch=raw ? JSON.parse(raw) : {share,ids:hashes.map(hash=>[hash,core.crypto.randomBytes(16).toString('hex')])};
    if (!Array.isArray(batch.ids) || batch.ids.length!==documents.length || batch.share!==share ||
        new Set(batch.ids.map(row=>row[1])).size!==documents.length)
      throw new Error('The import receipt or notebook sharing changed. Check the destination before retrying.');
    const byHash=new Map();
    for (const [hash,id] of batch.ids) {
      if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('The import receipt is damaged.');
      if (!byHash.has(hash)) byHash.set(hash,[]);
      byHash.get(hash).push(id);
    }
    const ids=hashes.map(h=>byHash.get(h)?.pop());
    if (ids.some(id=>!id)) throw new Error('The selected files no longer match the import receipt.');
    await window.LotsReliability?.checkpoint('markdown',documents.reduce((n,d)=>n+4*d.body.length,0));
    check();
    if(importing)throw Error('An import is already running.');
    if (!raw) storage.setItem(key,JSON.stringify(batch));
    importing=true;
    let imported=0, skipped=0, first='';
    try {
      for (const [index,doc] of documents.entries()) {
        check();
        if (stop?.()) break;
        const id=ids[index];
        const present=await core.Note.load(id);
        check();
        if (!present) {
          await window.notesAPI.createNote(destination,doc.title,doc.body,1,share,id);
          imported++;
          first ||= id;
        } else {
          skipped++;
          if (accessibleNote(present) && present.parent_id===destination) first ||= id;
        }
        onProgress?.(imported+skipped);
      }
      const stopped=imported+skipped<documents.length;
      if (!stopped) storage.removeItem(key);
      return {imported,skipped,first,stopped};
    } finally { importing=false; }
  }

  window.LotsUpNote = Object.freeze({
    chooseExport,
    importMarkdown,
    recoverNotebooks,
    compareExport,
    importExport,
    cancelExport(token) {
      if (activeImport && activeImport.token === token) activeImport.stop = true;
      if (plan?.token === token)
        plan = null;
    }
  });
})();
