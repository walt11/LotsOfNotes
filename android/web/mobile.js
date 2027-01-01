'use strict';
const lib = new Library(),
    prefs = lib.prefs;
const $ = (s) => document.querySelector(s);
const nav = $('#nav'),
    library = $('#library'),
    writer = $('#lots-app'),
    sheet = $('#sheet');
let current = { scope: 'home', query: '' },
    generation = '',
    stack = [],
    busy = false,
    locked = false,
    sequence = 0,
    noticeTimer,
    delayed,
    position;
const callbacks = new Map();
function native(action, data = {}) {
    return new Promise((resolve, reject) => {
        const key = ++sequence;
        callbacks.set(key, { resolve, reject });
        Device.call(key, action, JSON.stringify(data));
    });
}
const requestServer = (action, data) => native('server', { action, ...data, wifiOnly: !!prefs.wifiOnly });
function toast(text) {
    const el = $('#toast');
    el.hidden = false;
    el.textContent = text;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => (el.hidden = true), 3500);
}
function safe(fn) {
    return (...args) =>
        Promise.resolve()
            .then(() => fn(...args))
            .catch((error) => problem(error.message));
}
function el(tag, cls, ...kids) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    for (const child of kids.flat()) if (child != null && child !== false) n.append(child);
    return n;
}
const paths = {
    phone: 'M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1 M11 19h2',
    cloud: 'M7 19a5 5 0 0 1-1-10 7 7 0 0 1 13 1 4.5 4.5 0 0 1-1 9Z',
    pin: 'M7 3H17V5L15.5 6V11L19 14V15H5V14L8.5 11V6L7 5Z M12 15V22',
    back: 'M15 4l-8 8 8 8',
    right: 'M9 5l7 7-7 7',
    down: 'M5 9l7 7 7-7',
    plus: 'M12 4v16M4 12h16',
    sync: 'M21 10A9 9 0 0 0 5 6L3 9m0-6v6h6M3 14a9 9 0 0 0 16 4l2-3m0 6v-6h-6',
    search: 'M17 17l5 5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
    gear: 'M9 3l1-2h4l1 3 3 1 2-1 2 4-2 2v4l2 2-2 4-3-1-2 1-1 3h-4l-1-3-3-1-2 1-2-4 2-2v-4L2 8l2-4 3 1z M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
    info: 'M12 11v6m0-10v.5M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',
    menu: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M7 12h.6m4 0h.6m4 0h.6',
    more: 'M4 12h1m6 0h1m6 0h1',
    compose: 'M13 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-9M9 15l4-1 9-10-3-2-9 10z',
    note: 'M5 2h9l5 5v15H5zM14 2v6h5M8 12h8m-8 4h6',
    all: 'M7 6h14v16H7zM3 17V2h13',
    tasks: 'M3 6l2 2 4-5M3 16l2 2 4-5M12 6h9m-9 10h9',
    quick: 'M12 2l3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z',
    shelf: 'M3 4h5v16H3zM9 4h4v16H9zM14 5l4-1 4 15-4 1z',
    folder: 'M2 5h7l3 3h10v12H2zM2 10h20',
    shared: 'M11 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M1 20q1-7 7-7t7 7M15 4a4 4 0 0 1 0 8m2 2q5 0 6 6',
    tags: 'M9 3L5 21m13-18-4 18M3 9h19M2 15h19',
    templates: 'M3 3h13v13H3zM9 17v4h12V9h-4',
    trash: 'M3 6h18M9 6V3h6v3M5 7l1 14h12l1-14M10 10v7m4-7v7',
    lock: 'M5 10h14v12H5zM8 10V7a4 4 0 0 1 8 0v3',
    clip: 'M6 12l9-9a5 5 0 0 1 7 7L11 21a6 6 0 0 1-8-9l10-9m4 4L7 17a1.5 1.5 0 0 0 2 2L19 9',
};
function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [k, v] of Object.entries({
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
    }))
        svg.setAttribute(k, v);
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', paths[name] || paths.note);
    svg.append(path);
    return svg;
}
function button(label, fn, cls = '', ...kids) {
    const b = el('button', cls, ...(kids.length ? kids : [label]));
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.onclick = safe(fn);
    return b;
}
const tool = (name, label, fn) => button(label, fn, '', icon(name));
const cluster = (...kids) => el('div', 'cluster', ...kids);
const text = (t) => el('p', '', t);
const card = (...kids) => el('div', 'card', ...kids);
function close() {
    if (sheet.open) sheet.close();
    sheet.replaceChildren();
}
function modal(title, ...kids) {
    if (locked) return;
    const heading = el('h1', '', title);
    const bar = el('div', 'sheetTop', button('Done', close, 'done'));
    sheet.replaceChildren(bar, heading, ...kids.flat().filter(Boolean));
    if (sheet.querySelector('.versionGrid, .mergePreview')) bar.prepend(heading);
    if (!sheet.open) sheet.showModal();
    sheet.scrollTop = 0;
}
function problem(message) {
    if (locked) return toast('Unlock with device credentials to continue.');
    modal('LotsOfNotes', text(message || 'Please try again.'));
}
function menu(title, entries) {
    modal(
        title,
        card(
            ...entries.filter(Boolean).map(([name, fn, danger]) =>
                button(
                    name,
                    () => {
                        close();
                        return fn();
                    },
                    danger ? 'danger' : '',
                ),
            ),
        ),
    );
}
function field(label, value = '', type = 'text') {
    const input = el(type === 'textarea' ? 'textarea' : 'input');
    if (type !== 'textarea') input.type = type;
    input.placeholder = label;
    input.setAttribute('aria-label', label);
    input.value = value;
    return input;
}
function ask(title, label, fn, value = '', multi = false) {
    const input = field(label, value, multi ? 'textarea' : 'text');
    const submit = async () => {
        if (!multi && !input.value.trim()) return;
        close();
        await fn(multi ? input.value : input.value.trim());
    };
    modal(title, input, card(button('Save', submit)));
    input.onkeydown = (e) => {
        if (!multi && e.key === 'Enter') safe(submit)();
    };
    input.focus();
    input.select();
}
function confirmAction(title, message, action, fn) {
    modal(
        title,
        text(message),
        card(
            button(
                action,
                () => {
                    close();
                    return fn();
                },
                'danger',
            ),
            button('Cancel', close),
        ),
    );
}
function context(node, fn) {
    let x, y;
    node.addEventListener(
        'touchstart',
        (e) => {
            x = e.touches[0].clientX;
            y = e.touches[0].clientY;
        },
        { passive: true },
    );
    node.addEventListener('touchend', (e) => {
        if (
            Math.abs(e.changedTouches[0].clientX - x) > 85 &&
            Math.abs(e.changedTouches[0].clientY - y) < 40
        ) {
            e.preventDefault();
            safe(fn)();
        }
    });
    node.oncontextmenu = (e) => {
        e.preventDefault();
        safe(fn)();
    };
    return node;
}
const scopeTitles = {
    all: 'All Notes',
    tasks: 'To-do',
    quick: 'Quick Access',
    shelf: 'Notebooks',
    shared: 'Shared Notebooks',
    tags: 'Tags',
    templates: 'Templates',
    trash: 'Trash',
    conflicts: 'Local conflicts',
};
const nameOf = (r) => r?.title || 'Untitled';
const spaceTitle = () => lib.org['space.' + prefs.space] || 'Personal';
const title = () => scopeTitles[current.scope] || nameOf(lib.get(current.scope));
const shared = (r) => lib.ancestors(r).some((x) => x.f.share_id || +x.f.is_shared);
const notes = () =>
    lib
        .all(1)
        .filter(
            (n) =>
                lib.visible(n) &&
                lib.space(n) === prefs.space &&
                !lib.trash(n) &&
                !templates(lib.get(n.f.parent_id)) &&
                !n.conflict,
        );
const secondaryMember = (note, book, value) => note && book && value != null &&
    (note.f.share_id || '') === (book.f.share_id || '') &&
    (value === (note.f.share_id || '') || (!note.f.share_id && (value === 1 || value === '1')));
const members = (n, id) => n.f.parent_id === id ||
    secondaryMember(n,lib.get(id),lib.org['member.' + n.id + '.' + id]);
// Notes per notebook, counted once for a whole list of notebooks.
function noteCounts(rows) {
    const counts = new Map(), add = (id) => counts.set(id, (counts.get(id) || 0) + 1);
    const homes = new Map(rows.map((n) => [n.id, n.f.parent_id]));
    for (const id of homes.values()) add(id);
    for (const [key, value] of Object.entries(lib.org)) {
        if (value == null || !key.startsWith('member.')) continue;
        const [, note, book] = key.split('.');
        if (homes.has(note) && homes.get(note) !== book && secondaryMember(lib.get(note),lib.get(book),value)) add(book);
    }
    return counts;
}
const books = () =>
    lib
        .all(2)
        .filter((b) => lib.visible(b) && lib.space(b) === prefs.space && !lib.trash(b))
        .sort((a, b) => inboxFirst(a,b) || a.title.localeCompare(b.title));
const starred = (r) => lib.org['star.' + r.id] === '1';
// A star can also be part of a synced title. Hide that prefix in Quick
// Access labels without renaming the note or changing its searchable text.
const noteLabel = (r) =>
    r.type === 1 && starred(r) ? nameOf(r).replace(/^[⭐★]\uFE0F?\s*/u, '') || nameOf(r) : nameOf(r);
const pinned = (r) => lib.org['pin.' + r.id] === '1';
function pinIcon(r) {
    if (!pinned(r)) return null;
    const pin = icon('pin');
    pin.classList.add('notePin');
    return pin;
}
const artwork = (key) => 'covers/' + key + '.webp';
function cover(r) {
    const value = lib.org['cover.' + r.id];
    const img = el('img');
    img.alt = '';
    img.src = /^data:image\/(png|jpeg);base64,/.test(value)
        ? value
        : artwork(covers.includes(value) ? value : covers[parseInt(r.id.slice(0, 4), 16) % covers.length]);
    return img;
}
const previewCache = new WeakMap();
function plain(n) {
    if (!previewCache.has(n))
        previewCache.set(n, phoneWriter.revisionText({ body: n.body, format: +n.f.markup_language || 1 }));
    return previewCache.get(n);
}
// Building a formatter for every row took most of the time in long lists.
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const date = (ms) => (Number.isFinite(+ms) ? dateFormat.format(+ms) : 'Invalid Date');
const shortDate = (ms) =>
    date(ms) === date(Date.now())
        ? new Date(+ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
        : date(ms);
async function go(scope, query = '') {
    if (busy) return toast('Finishing sync…');
    const origin = current;
    await flush();
    if (locked || origin !== current) return;
    stack.push({ ...current, scroll: library.scrollTop });
    current = { scope, query };
    render();
}
async function flush() {
    if (current.note) await phoneWriter.flush();
}
async function back() {
    const crop = $("dialog.lon-crop[open]");
    if (crop) return crop.querySelector('[aria-label="Cancel"]').click();
    if (endFind && !sheet.open) return endFind();
    if (sheet.open) {
        close();
        return;
    }
    if (current.note && nav.hidden) {
        nav.hidden = false;
        return;
    }
    if (locked) return native('home');
    if (current.query && !current.note) {
        current.query = '';
        render();
        return;
    }
    if (!stack.length) return native('home');
    const origin = current;
    await flush();
    if (locked || origin !== current) return;
    current = stack.pop();
    render();
    if (prefs.unreadable?.length || needsSync) scheduleSync();
}
const wide = matchMedia('(min-width:760px)'),
    large = matchMedia('(min-width:1060px)');
function split() {
    const panes = wide.matches && !locked;
    const detail = panes && current.note && current.scope !== 'home';
    const rail = panes && current.scope !== 'home' && (!detail || large.matches);
    document.body.classList.toggle('split', !!(rail || detail));
    document.body.classList.toggle('listOnly', !!(detail && !rail));
    document.body.classList.toggle('triple', !!(detail && rail));
    $('#rail').hidden = !rail;
    $('#column').hidden = !detail;
    $('.railRows').replaceChildren();
    $('.listRows').replaceChildren();
    $('.railNav').replaceChildren();
    $('.listNav').replaceChildren();
    if (rail) tree($('.railNav'), $('.railRows'));
    if (detail) list($('.listNav'), $('.listRows'));
}
wide.onchange = large.onchange = split;
function render() {
    endFind?.();
    split();
    if (locked) return lockScreen();
    const editing = !!current.note;
    writer.hidden = !editing;
    library.hidden = editing;
    if (editing) return renderNote();
    phoneWriter.clear();
    generation = '';
    library.replaceChildren();
    library.reach = library.onscroll = null;
    nav.hidden = false;
    if (current.scope === 'home') tree();
    else list();
    library.reach?.(current.scroll || 0);
    library.scrollTop = current.scroll || 0;
}
function tree(nav = $('#nav'), library = $('#library')) {
    nav.replaceChildren(
        cluster(tool('sync', 'Synchronize', sync)),
        button(
            'Switch space, ' + spaceTitle(),
            spaces,
            'title space',
            el('span', '', spaceTitle()),
            icon('down'),
        ),
        cluster(
            tool('menu', 'Library actions', () =>
                menu('Library actions', [
                    ['Organize sidebar', organize],
                    ['Manage tags', manageTags],
                    ['Sync and recovery', recovery],
                    ['New notebook', () => newBook()],
                    ['Import Markdown', importMarkdown],
                    ['Import portable ZIP', importZip],
                    ['Import portable folder', () => importPortable(true)],
                ]),
            ),
            tool('gear', 'Settings', settings),
        ),
    );
    const all = notes(),
        counts = noteCounts(all),
        folders = books(),
        tints = ['#147de0', '#b174c0', '#158568', '#d48921', '#df5769'];
    function row(id, key, label, count, depth = 0, fold, fn, extra, tint) {
        const book = lib.get(id);
        const image =
            book?.type === 1
                ? pinIcon(book)
                : book?.type === 2 && ['classic', 'premium'].includes(prefs.tree)
                  ? cover(book)
                  : key && icon(key);
        const tap = button(
            label,
            fn || (() => go(id)),
            'label',
            image,
            el('span', '', label),
            count == null ? null : el('small', '', String(count)),
        );
        if (book) context(tap, () => actions(book));
        const line = el('div', 'tree' + (!depth ? ' head' : ' branch'), tap);
        if (id === current.scope) line.classList.add('activeRow');
        line.style.setProperty('--depth', String(Math.min(7, depth)));
        if (tint) line.style.setProperty('--tint', tint);
        if (fold) {
            const b = button(
                (fold.open ? 'Collapse ' : 'Expand ') + label,
                fold.fn,
                'fold',
                icon(fold.open ? 'down' : 'right'),
            );
            b.setAttribute('aria-expanded', String(fold.open));
            line.append(b);
        }
        if (extra) line.append(extra);
        library.append(line);
        return tap;
    }
    function fold(key) {
        return {
            open: !!prefs[key],
            fn: async () => {
                await lib.configure({ [key]: !prefs[key] });
                refresh();
            },
        };
    }
    const count = lib.syncQueue().conflicts;
    if (count) {
        const label = count === 1 ? 'Review conflict' : 'Review ' + count + ' conflicts';
        library.append(
            button(label, reviewConflicts, 'conflictShortcut', el('strong', '', label), icon('right')),
        );
    }
    row('all', 'all', 'All Notes', all.length);
    row('tasks', 'tasks', 'To-do', null, 0, null, null, null, '#e44843');
    row('smart','search','Smart notebooks',null,0,null,()=>smartForm(),button('New smart notebook',()=>smartForm(),'fold',icon('plus')));
    {
        for (const [k, v] of Object.entries(lib.org))
            if (k.startsWith('search.')) {
                const search = parseJSON(v);
                if (search.spaceId === prefs.space && typeof search.query === 'string')
                    context(
                        row(k, 'search', search.name, savedScope(search.scope) ? results(savedScope(search.scope),search.query,true).length : null, 1, null, () =>
                            savedScope(search.scope)
                                ? go(savedScope(search.scope), search.query)
                                : problem('Search scope unavailable.'),
                        ),
                        () =>
                            menu(search.name, [
                                [
                                    'Rename saved search',
                                    () =>
                                        ask(
                                            'Rename saved search',
                                            'Name',
                                            (name) => saveSearch(k, { ...search, name }),
                                            search.name,
                                        ),
                                ],
                                ['Edit rules',()=>smartForm(search)],
                                ['Remove smart notebook', () => setOrg(k, null), true],
                            ]),
                    );
            }
    }
    row('quick', 'quick', 'Quick Access', null, 0, fold('showQuick'), null, null, '#eb951a');
    if (prefs.showQuick) {
        for (const r of [...folders, ...all].filter(starred))
            row(
                r.id,
                r.type === 1 ? null : 'folder',
                noteLabel(r),
                null,
                1,
                null,
                r.type === 1 ? () => openNote(r) : null,
            );
    }
    const plus = tool('plus', 'New notebook', () => newBook());
    plus.className = 'extra';
    row('shelf', 'shelf', 'Notebooks', null, 0, null, null, plus);
    const descendants = new Map();
    for (const book of folders) {
        if (!shown(book)) continue;
        const parent = book.f.parent_id || '';
        if (!descendants.has(parent)) descendants.set(parent,[]);
        descendants.get(parent).push(book);
    }
    function children(parent, depth, branch) {
        const list = ordered(
            descendants.get(parent) || [],
            'tree.' + (parent || prefs.space),
        );
        list.forEach((r, i) => {
            const open = prefs.opened.includes(r.id),
                tint = branch || tints[i % tints.length];
            const expand = async () => {
                const opened = open
                    ? prefs.opened.filter((id) => !lib.ancestors(lib.get(id)).includes(r))
                    : [...prefs.opened, r.id];
                await lib.configure({ opened });
                refresh();
            };
            row(
                r.id,
                'folder',
                nameOf(r),
                counts.get(r.id) || 0,
                depth,
                descendants.has(r.id) ? { open, fn: expand } : null,
                null,
                null,
                prefs.tree === 'color' ? tint : null,
            );
            if (open) children(r.id, depth + 1, tint);
        });
    }
    children('', 1);
    row('shared', 'shared', 'Shared Notebooks');
    row('tags', 'tags', 'Tags', null, 0, fold('showTags'), fold('showTags').fn);
    if (prefs.showTags) {
        const usedTags = new Set(all.flatMap(n=>lib.tags(n.id)));
        const tags = ordered(
            lib.all(5).filter((t) => shown(t) && usedTags.has(t)),
            'labels.' + prefs.space,
        );
        if (!tags.length) library.append(text('No tags in this space'));
        for (const t of tags) row(t.id, 'tags', nameOf(t), null, 1);
    }
    row('templates', 'templates', 'Templates');
    row('trash', 'trash', 'Trash');
    if (prefs.locked.length && !lib.unlocked)
        row('unlock', 'lock', 'Unlock protected items', null, 0, null, unlock);
    if (prefs.connected && !prefs.upload) library.append(button('Download only · Manage uploads', recovery));
    else if (prefs.error && !autoRunning) library.append(button('Sync needs attention', recovery));
    library.append(
        el(
            'div',
            'dock',
            tool('search', 'Search', async () => {
                await go('all');
                $('.search input')?.focus();
            }),
            button('Capture', capture, '', icon('clip'), 'Capture'),
            button('New Note', () => create(), 'new', icon('compose'), 'New Note'),
        ),
    );
}
function refresh() {
    if (!current.note) {
        current.scroll = library.scrollTop;
        render();
    } else split();
}
async function setOrg(key, value) {
    await lib.save(lib.organization(key, value));
    refresh();
}
function spaces() {
    const entries = [
        ['personal', 'Personal'],
        ...Object.entries(lib.org)
            .filter(([k]) => k.startsWith('space.'))
            .map(([k, v]) => [k.slice(6), v]),
    ];
    menu('Spaces', [
        ...entries.map(([id, name]) => [
            name,
            async () => {
                await flush();
                await lib.configure({ space: id });
                current = { scope: 'home', query: '' };
                stack = [];
                render();
            },
        ]),
        [
            'New space',
            () =>
                ask('New space', 'Name', async (name) => {
                    const id = uid();
                    await setOrg('space.' + id, name);
                    await lib.configure({ space: id });
                    refresh();
                }),
        ],
    ]);
}
function shown(r) {
    const key = 'muted.' + r.id;
    return lib.times[key] ? lib.org[key] !== '1' : !prefs.hidden?.includes(r.id);
}
function ordered(rows, key) {
    const order = lib.times[key] ? (lib.org[key] || '').split(',') : prefs.sidebar || [];
    const ranks = new Map(order.map((id, i) => [id, i]));
    return [...rows].sort((a, b) => inboxFirst(a,b) || (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity));
}
function organize(query = '') {
    const input = field('Find a notebook or tag', query, 'search'),
        list = el('div');
    function draw() {
        list.replaceChildren();
        const folders = books(),
            seen = new Set();
        function group(title, key, rows) {
            const full = ordered(rows, key);
            const section = card();
            full.forEach((r, i) => {
                if (!nameOf(r).toLowerCase().includes(input.value.toLowerCase())) return;
                async function shift(delta) {
                    if (!full[i + delta]) return;
                    const ids = full.map((row) => row.id);
                    ids.splice(i + delta, 0, ...ids.splice(i, 1));
                    const missing = (lib.org[key] || '').split(',').filter((id) => id && !ids.includes(id));
                    await setOrg(key, [...ids, ...missing].join(','));
                    draw();
                }
                section.append(
                    el(
                        'div',
                        'setting',
                        button((shown(r) ? 'Hide ' : 'Show ') + nameOf(r), async () => {
                            await setOrg('muted.' + r.id, shown(r) ? '1' : null);
                            draw();
                        }),
                        i > 0 && !personalInbox(r) && !personalInbox(full[i-1]) && button('Move earlier', () => shift(-1), '', '↑'),
                        i < full.length - 1 && !personalInbox(r) && button('Move later', () => shift(1), '', '↓'),
                    ),
                );
            });
            if (section.children.length) list.append(el('h3', '', title), section);
            return full;
        }
        function walk(parent) {
            if (seen.has(parent)) return;
            seen.add(parent);
            const children = folders.filter((b) => (b.f.parent_id || '') === parent);
            if (!children.length) return;
            for (const r of group(
                parent ? nameOf(lib.get(parent)) : 'Notebooks',
                'tree.' + (parent || prefs.space),
                children,
            ))
                walk(r.id);
        }
        walk('');
        group('Tags', 'labels.' + prefs.space, lib.all(5));
    }
    input.oninput = draw;
    draw();
    modal('Organize sidebar', input, list);
}
function manageTags() {
    menu('Manage tags', [
        [
            'New tag',
            () =>
                ask('New tag', 'Name', async (title) => {
                    title = tagName(title);
                    if (lib.all(5).some((row) => tagName(row.title) === title))
                        throw Error('Choose an unused tag name.');
                    await lib.save(make(5, title));
                    refresh();
                }),
        ],
        ...lib.all(5).map((t) => [
            nameOf(t),
            () =>
                ask(
                    'Rename tag',
                    'Name',
                    async (title) => {
                        title = tagName(title);
                        if (lib.all(5).some((row) => row.id !== t.id && tagName(row.title) === title))
                            throw Error('Choose an unused tag name.');
                        await lib.save(edit(lib.get(t.id), { title }));
                        refresh();
                    },
                    t.title,
                ),
        ]),
    ]);
}
function newBook(parent = '') {
    ask(parent ? 'New subnotebook' : 'New notebook', 'Notebook name', async (name) => {
        await lib.notebook(name, parent);
        if (parent)
            await lib.configure({
                opened: [...new Set([...prefs.opened, ...lib.ancestors(lib.get(parent)).map((x) => x.id)])],
            });
        refresh();
    });
}
function sortKey() {
    const r = lib.get(current.scope);
    return (
        'sort.' +
        (r?.type === 2 ? 'book:' + r.id : r?.type === 5 ? 'tag:' + prefs.space + ':' + r.id : 'default')
    );
}
function editedAt(row) {
    return +row.f.user_updated_time || +row.f.updated_time;
}
function results(id=current.scope, raw=current.query, countOnly=false) {
    const {words, keys} = LotsSearches.parse(raw);
    const tags = words.filter(w=>w.startsWith('tag:')).map(w=>w.slice(4).replaceAll('%20',' '));
    const terms = words.filter(w=>!w.startsWith('tag:'));
    const r = lib.get(id);
    let rows = notes();
    if (keys.has('is:conflict'))
        rows = lib.all(1).filter((n) => n.conflict && lib.visible(n) && lib.space(n) === prefs.space);
    if (id === 'trash')
        rows = [...lib.all(2), ...lib.all(1)].filter(
            (n) => lib.visible(n) && lib.space(n) === prefs.space && +n.f.deleted_time,
        );
    if (id === 'templates')
        rows = lib.all(1).filter((n) => lib.visible(n) && !lib.trash(n) && templates(lib.get(n.f.parent_id)));
    if (id === 'tasks') rows = rows.filter((n) => pendingTasks(n).length);
    if (id === 'quick') rows = rows.filter(starred);
    if (r?.type === 2) rows = rows.filter((n) => members(n, id));
    if (r?.type === 5) rows = rows.filter((n) => lib.tags(n.id).includes(r));
    if (words.length || keys.size) {
        const categorized = new Set();
        if (keys.has('is:uncategorized')) {
            for (const [key,value] of Object.entries(lib.org)) {
                if (value == null || !key.startsWith('member.')) continue;
                const [,noteID,bookID] = key.split('.');
                const book = lib.get(bookID);
                if (book?.type === 2 && !book.removed && !+book.f.deleted_time &&
                    bookID !== lib.get(noteID)?.f.parent_id && secondaryMember(lib.get(noteID),book,value)) categorized.add(noteID);
            }
        }
        rows = rows.filter(n => {
            if (categorized.has(n.id)) return false;
            for (const key of keys) if (!filters[key][1](n)) return false;
            if (!words.length) return true;
            const names = lib.tags(n.id).map(t=>t.title);
            if (!tags.every(tag=>names.some(name=>name.toLowerCase().normalize('NFD').replace(/\p{M}+/gu,'')===tag))) return false;
            if (!terms.length) return true;
            const filenames = links(n).map(id=>lib.get(id))
                .filter(item=>item?.type===4 && (item.f.share_id || '')===(n.f.share_id || ''))
                .map(nameOf);
            return LotsSearches.includes(terms,[n.title,plain(n),...filenames,...names.map(name=>'#'+name)]);
        });
    }
    if (countOnly) return rows;
    const [key, dir] = (lib.org[sortKey()] || lib.org['sort.default'] || 'updated:desc').split(':');
    const manual = (lib.org['order.' + id] || '').split(',');
    const ranks = new Map(manual.map((id,index)=>[id,index]));
    const index = n => ranks.get(n.id) ?? Infinity;
    const customSort = lib.org[sortKey()];
    return rows.sort(
        (a, b) =>
            Number(pinned(b)) - Number(pinned(a)) ||
            (!customSort && index(a) - index(b)) ||
            (dir === 'asc' ? 1 : -1) *
                (key === 'title' ? a.title.localeCompare(b.title,undefined,{numeric:true}) :
                    key === 'updated' ? editedAt(a) - editedAt(b) : +a.f[key + '_time'] - +b.f[key + '_time']) || a.id.localeCompare(b.id),
    );
}
// Draw the first rows of a long list, then add more as the user scrolls.
function paged(host, count, add) {
    let next = 0;
    const reach = (bottom) => {
        do for (const end = Math.min(count, next + 60); next < end; next++) add(next);
        while (next < count && host.clientHeight && host.scrollHeight < bottom);
    };
    reach(0);
    host.reach = (top) => next < count && reach(top + 3 * host.clientHeight);
    host.onscroll = () => {
        if (host.scrollTop + 3 * host.clientHeight > host.scrollHeight) host.reach(host.scrollTop);
    };
}
function list(nav = $('#nav'), library = $('#library')) {
    const id = current.scope;
    const plus =
        id === 'shelf'
            ? tool('plus', 'New notebook', () => newBook())
            : !['trash', 'shared'].includes(id) &&
              tool('compose', 'New Note', () => create(id === 'tasks' ? 'check' : ''));
    nav.replaceChildren(
        cluster(tool('back', 'Back', back)),
        button(title(), recovery, 'title', el('span', '', title()), el('small', 'syncStatus', syncLabel())),
        cluster(tool('menu', 'List options', listOptions), plus),
    );
    const input = field('Search ' + title() + ' · ' + spaceTitle(), current.query, 'search');
    const content = el('div', 'results');
    library.append(el('label', 'search', icon('search'), input), content);
    function draw() {
        const top = library.scrollTop;
        content.replaceChildren();
        library.reach = library.onscroll = null;
        if (id === 'shelf' || id === 'shared') {
            const subset = books().filter(
                (b) =>
                    (id !== 'shared' || shared(b)) &&
                    b.title.toLowerCase().includes(current.query.toLowerCase()),
            );
            content.append(
                el(
                    'div',
                    'grid',
                    ...subset.map((r) =>
                        context(
                            button(r.title, () => go(r.id), '', cover(r), r.title),
                            () => actions(r),
                        ),
                    ),
                ),
            );
            if (!subset.length)
                content.append(empty(id === 'shared' ? 'No shared notebooks' : 'No notebooks', 'folder'));
            return;
        }
        const children = ordered(
            books().filter((b) => b.f.parent_id === id && shown(b)),
            'tree.' + id,
        );
        if (!current.query && children.length && !prefs.noChildren) {
            const counts = noteCounts(notes());
            content.append(
                el(
                    'div',
                    'children',
                    ...children.map((b) =>
                        context(
                            button(
                                b.title,
                                () => go(b.id),
                                'child',
                                cover(b),
                                b.title,
                                el('small', '', String(counts.get(b.id) || 0)),
                                icon('right'),
                            ),
                            () => actions(b),
                        ),
                    ),
                ),
            );
        }
        const rows = results();
        const {words} = LotsSearches.parse(current.query);
        if (!rows.length && !content.childElementCount)
            content.append(
                empty(current.query ? 'No results' : id === 'trash' ? 'Trash is empty' : 'No notes', 'note'),
            );
        paged(library, rows.length, (index) => {
            const n = rows[index];
            const book = id === n.f.parent_id ? '' : lib.get(n.f.parent_id)?.title;
            const preview =
                !prefs.compact && n.type === 1
                    ? el('div', 'preview', [book, words.length ? LotsSearches.excerpt(words,plain(n),lib.tags(n.id).map(t=>t.title)) : plain(n).slice(0,180)].filter(Boolean).join(' · '))
                    : null;
            const pin = pinIcon(n);
            const line = el(
                'div',
                'line',
                el('strong', '', pin, noteLabel(n)),
                el('small', '', shortDate(editedAt(n))),
            );
            const entry = button(
                (pinned(n) ? 'Pinned, ' : '') + nameOf(n),
                () => (n.type === 1 ? openNote(n) : actions(n)),
                'entry',
                line,
                preview,
            );
            if (current.note === n.id) entry.classList.add('activeRow');
            context(entry, () => actions(n));
            content.append(entry);
            if (id === 'tasks')
                for (const task of pendingTasks(n)) {
                    const check = button(task.text, () => finishTask(n, task.index), 'task', '☐', task.text);
                    check.disabled = !lib.writable(n);
                    content.append(check);
                }
        });
        library.reach(top);
        library.scrollTop = top;
    }
    input.oninput = () => {
        current.query = input.value;
        draw();
    };
    draw();
}
function empty(label, image) {
    return el(
        'div',
        'empty',
        icon(image),
        el('h2', '', label),
        !current.query &&
            !['shared', 'trash'].includes(current.scope) &&
            button(current.scope === 'shelf' ? 'New notebook' : 'New Note', () =>
                current.scope === 'shelf' ? newBook() : create(),
            ),
    );
}
function listOptions() {
    const book = lib.get(current.scope);
    menu('List options', [
        book?.type === 2 && ['Notebook actions', () => actions(book)],
        ['Search filters', searchFilters],
        current.scope === 'trash' && !current.query && ['Empty Trash', emptyTrash, true],
        !['shelf', 'shared', 'trash'].includes(current.scope) && ['Select notes', batch],
        [
            'Sort notes',
            () =>
                menu('Sort notes', [
                    ...['updated', 'created', 'title'].flatMap((key) =>
                        ['desc', 'asc'].map((dir) => [
                            key + ' · ' + (dir === 'asc' ? 'ascending' : 'descending'),
                            () => setOrg(sortKey(), key + ':' + dir),
                        ]),
                    ),
                    ['Use default sort', () => setOrg(sortKey(), null)],
                ]),
        ],
        book?.type === 2 && ['Arrange manually', arrange],
        [
            prefs.compact ? 'Show note previews' : 'Use compact list',
            async () => {
                await lib.configure({ compact: !prefs.compact });
                refresh();
            },
        ],
        [
            prefs.noChildren ? 'Show subnotebooks' : 'Hide subnotebooks',
            async () => {
                await lib.configure({ noChildren: !prefs.noChildren });
                refresh();
            },
        ],
        current.query &&
            !['shelf', 'shared'].includes(current.scope) && [
                'Search all notes in ' + spaceTitle(),
                () => go('all', current.query),
            ],
        current.query &&
            !['shelf', 'shared'].includes(current.scope) && [
                'Save as smart notebook', () => smartForm(null,current.query,searchScope()),
            ],
        !['shared', 'shelf', 'trash'].includes(current.scope) && [
            'Export notes…',
            () => exportSelection(results(), !current.query && lib.get(current.scope)?.type === 2),
        ],
        ['New checklist', () => create('check')],
        ['New from template', chooseTemplate],
        ['Import Markdown', importMarkdown],
        ['Import portable ZIP', importZip],
        ['Import portable folder', () => importPortable(true)],
        ['Sync and recovery', recovery],
        ['Settings', settings],
    ]);
}
function arrange() {
    const rows = results();
    modal(
        'Arrange manually',
        text('Tap a title to move it up.'),
        card(
            ...rows.map((r, i) =>
                button('↑  ' + nameOf(r), async () => {
                    if (!i) return;
                    rows.splice(i - 1, 0, ...rows.splice(i, 1));
                    await setOrg(sortKey(), null);
                    await setOrg('order.' + current.scope, rows.map((r) => r.id).join(','));
                    arrange();
                }),
            ),
        ),
    );
}
function captureSettings() {
    const key = 'inbox.' + prefs.space;
    menu('Capture destination', [
        ['Default Inbox', () => lib.configure({ [key]: null })],
        ...books()
            .filter((r) => lib.writable(r) && !lib.protected(r) && !shared(r))
            .map((r) => [r.title, () => lib.configure({ [key]: r.id })]),
    ]);
}
async function destination() {
    if (current.scope === 'templates') {
        let folder = lib.all(2).find(templates);
        if (!folder) {
            folder = make(2, 'LotsOfNotes Templates', {
                parent_id: '',
                user_data: JSON.stringify({
                    'net.lotsofnotes.mac-desktop': { templateCatalog: { v: 1, t: Date.now() } },
                }),
            });
            await lib.save(folder);
        }
        return folder.id;
    }
    const book = lib.get(current.scope);
    if (book?.type === 2 && lib.writable(book)) return book.id;
    if (book?.type === 2) throw Error('This notebook is read-only.');
    return privateDestination();
}
async function privateDestination() {
    const selected = prefs['inbox.' + prefs.space];
    if (
        selected &&
        books().some((r) => r.id === selected && lib.writable(r) && !lib.protected(r) && !shared(r))
    )
        return selected;
    return (
        books().find(
            (b) =>
                b.title === 'Inbox' && !b.f.parent_id && lib.writable(b) && !shared(b) && !lib.protected(b),
        ) || (await lib.notebook('Inbox'))
    ).id;
}
let creating = false;
async function create(kind = '', title = '', body = '', format = 2) {
    if (busy) throw Error('Finish syncing first.');
    if (body && lib.get(current.scope) && shared(lib.get(current.scope)) && body.includes(':/'))
        throw Error('Choose a private notebook for a template containing links or files.');
    if (kind === 'check') body = '<ul class="joplin-checklist"><li><input type="checkbox"> </li></ul>';
    if (locked || creating) throw Error('Wait for the current action to finish.');
    const origin = current, space = prefs.space;
    const stillHere = () => !locked && !busy && origin === current && space === prefs.space;
    creating = true;
    try {
        const parent = await destination();
        if (!stillHere()) throw Error('Destination changed. Choose a notebook again.');
        const r = await lib.note(parent, title, body, format);
        const tag = lib.get(origin.scope);
        if (tag?.type === 5) await lib.tag(r.id, tag.title);
        if (!stillHere()) throw Error('The new note was saved. Open it to continue.');
        await openNote(r);
        if (current.note !== r.id || locked) throw Error('The new note was saved. Open it to continue.');
        if (!body && !title) requestAnimationFrame(() => {
            if (!locked && current.note === r.id) $('.lon-title')?.focus();
        });
    } finally {
        creating = false;
    }
}
async function openNote(r, anchor = '') {
    if (busy) return toast('Finishing sync…');
    if (!lib.visible(r)) return toast('Note unavailable');
    if (r.conflict) return conflict(r);
    const origin = current;
    await flush();
    if (locked || origin !== current) return;
    stack.push({ ...current, scroll: library.scrollTop });
    current = {
        scope: current.scope === 'home' ? 'all' : current.scope,
        query: current.query || '',
        note: r.id,
        anchor,
    };
    render();
}
// Keep find confined to the current editor, including in a three-column window.
// CSS Highlights leave the editable DOM and undo stack untouched.
let endFind = null;
function findInNote() {
    if (!CSS.highlights || !window.Highlight) return native('find');
    if (endFind) {
        $('#noteFind input')?.focus();
        return;
    }
    const original = [...nav.childNodes],
        hidden = nav.hidden;
    const input = field('Find in note', '', 'search'),
        status = el('span', '');
    status.setAttribute('aria-live', 'polite');
    const search = window.LotsFindReplace.navigatorFor(writer.querySelector('.lon-rich'));
    const show = direction => { status.textContent = search.find(input.value,direction); };
    const find = () => show(0);
    const observer = new MutationObserver(() => {
        if (input.value) find();
    });
    observer.observe(writer, { childList: true, characterData: true, subtree: true });
    endFind = () => {
        observer.disconnect();
        search.clear();
        nav.replaceChildren(...original);
        nav.hidden = hidden;
        endFind = null;
    };
    input.oninput = find;
    input.onkeydown = (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            endFind();
        }
        if (e.key === 'Enter') {
            e.preventDefault();
            show(e.shiftKey ? -1 : 1);
        }
    };
    nav.hidden = false;
    const bar = el(
        'div',
        '',
        input,
        status,
        button('Previous match', () => show(-1), '', '↑'),
        button('Next match', () => show(1), '', '↓'),
        button('Close find', endFind, '', '×'),
    );
    bar.id = 'noteFind';
    nav.replaceChildren(bar);
    input.focus();
}
function renderNote() {
    const r = lib.get(current.note);
    if (!lib.visible(r)) {
        current = stack.pop() || { scope: 'home' };
        return render();
    }
    nav.hidden = false;
    nav.replaceChildren(
        cluster(tool('back', 'Back', back)),
        el('span'),
        cluster(
            tool('search', 'Find', findInNote),
            tool('info', 'Note information', information),
            tool('more', 'Note actions', async () => {
                await flush();
                actions(lib.get(current.note));
            }),
        ),
    );
    generation = uid();
    phoneWriter.open({
        id: r.id,
        title: r.title,
        body: r.body,
        markupLanguage: +r.f.markup_language || 1,
        notebookId: r.f.parent_id,
        generation,
        anchor: current.anchor || '',
        shareId: shared(r) ? 'shared' : '',
        linkDestination: nameOf(lib.get(r.f.parent_id)),
        readOnly: !lib.writable(r),
        readOnlyLabel: 'Read only',
        typewriter: prefs.typewriter,
        readFirst: prefs.readFirst,
        trackPosition: true,
        position: position?.id === r.id ? position : null,
    });
}
function capture() {
    menu('Capture', [
        ['New note', () => create()],
        ['Capture inbox (' + (prefs.inboxQueue?.length || 0) + ')', captureInbox],
        ['Checklist', () => create('check')],
        ['From template', chooseTemplate],
        ['Import Markdown', importMarkdown],
        ['Import portable ZIP', importZip],
        ['Import portable folder', () => importPortable(true)],
        ['Import files', () => pick('file', true)],
        ['Photos', () => pick('photo', true)],
        ['Take a photo', () => camera(false, true)],
        ['Scan document', () => camera(true, true)],
        ['Drawing', () => drawing(true)],
    ]);
}
function chooseTemplate() {
    const usable = r => r && templates(lib.get(r.f.parent_id)) && lib.visible(r) &&
        !lib.trash(r) && !lib.protected(r) && !Number(r.f.is_conflict);
    const list = lib.all(1).filter(usable);
    if (!list.length) return problem('Save a note as a template from Note actions first.');
    menu(
        'Templates',
        list.map((r) => [nameOf(r), () => {
            const source = lib.get(r.id);
            if (!usable(source)) return problem('Template unavailable.');
            const expand = window.LotsEditor.templateExpander();
            return create('', expand(source.title), expand(source.body), +source.f.markup_language || 1);
        }]),
    );
}
async function importMarkdown() {
    const files = await native('pick');
    if (!files) return;
    release(files);
    if (files.some((f) => f.markdown == null) || files.reduce((sum, f) => sum + f.size, 0) > 67108864)
        throw Error('Choose Markdown files up to 16 MB each and 64 MB total.');
    const parent = await destination();
    for (const f of files) await lib.note(parent, f.title.replace(/\.m(arkdown|d)$/i, ''), f.markdown, 1);
    refresh();
    toast('Imported ' + files.length);
}
// Picked files are private copies. Remove the ones no note or capture uses.
function release(files) {
    const waiting = new Set((prefs.inboxQueue || []).flatMap((item) => item.files.map((f) => f.id)));
    const ids = (files || []).filter((f) => f && !lib.get(f.id) && !waiting.has(f.id)).map((f) => f.id);
    if (ids.length) native('release', { ids }).catch(() => {});
}
// Sync can redraw the open note while a picker or drawing is on screen.
// The destination is the note itself, not that rendering of it.
async function attach(files, newNote = false, target = current.note) {
    if (!files?.length) return;
    try {
        if (locked || (current.note || '') !== (target || ''))
            throw Error('The note changed. Please add the file again.');
        if (newNote) await create('', files[0].title);
        await place(files);
    } finally {
        release(files);
    }
}
async function place(files) {
    const noteID = current.note;
    if (!noteID || !lib.writable(lib.get(noteID))) throw Error('Choose a writable note.');
    for (const f of files) {
        const fields = {
            mime: f.mime,
            size: String(f.size),
            file_extension: f.title.includes('.') ? f.title.split('.').pop() : '',
            encryption_blob_encrypted: '0',
        };
        const item = make(4, f.title, fields, '', f.id);
        if (lib.get(noteID).f.share_id) {
            item.f.share_id = lib.get(noteID).f.share_id;
            item.writableShare = true;
        }
        await lib.save(item);
        if (locked || current.note !== noteID) throw Error('The note changed. Please add the file again.');
        phoneWriter.insert({
            id: f.id,
            title: f.title,
            isImage: f.mime.startsWith('image/'),
            noteID,
            generation,
        });
    }
}
async function pick(kind, newNote = false) {
    const target = current.note;
    await attach(await native('pick', { mime: '*/*', photos: kind === 'photo' }), newNote, target);
}
async function camera(scan, newNote = false) {
    if (scan) return scanner(newNote);
    const target = current.note,
        result = await native('camera', { scan });
    if (result) await attach([result], newNote, target);
}
function kindOf(r) {
    const mime = r.f.mime || '';
    if (/\.o?xps$/i.test(r.title) || /xps/i.test(mime)) return 'xps';
    if (mime === 'application/pdf' || /\.pdf$/i.test(r.title)) return 'pdf';
    if (/^image\/(?!svg)/.test(mime)) return 'image';
    if (/^text\/|^application\/json/.test(mime)) return 'text';
    return 'file';
}
async function attachment(name, p, r, session) {
    const resource = lib.get(p.id);
    if (
        !resource ||
        resource.type !== 4 ||
        (resource.f.share_id || '') !== (r.f.share_id || '') ||
        (!r.body.includes(':/' + p.id) && !$('.lon-rich')?.innerHTML.includes(p.id))
    )
        return null;
    const id = p.id,
        kind = kindOf(resource),
        size = +resource.f.size;
    let local = await native('exists', { id, touch: true });
    if (!local && ['download', 'saveAttachment', 'reference', 'openResource'].includes(name)) {
        if (!prefs.connected) throw Error('Connect to download this attachment.');
        checked(await server('binary', { id, size }));
        local = true;
    }
    if (generation !== session) throw Error('The note changed.');
    const title = resource.title,
        mime = resource.f.mime || 'application/octet-stream',
        supported = kind !== 'file';
    if (name === 'saveAttachment') {
        if (!p.framing) return native('save', { id, title, mime });
        if (kind !== 'image' || !window.LotsAttachments.framing(p.framing)) throw Error('Invalid crop.');
        return native('save', { id, title: 'Edited photo.png', mime: 'image/png', framing: p.framing });
    }
    if (name === 'reference' || name === 'openResource') {
        if (supported) {
            const data = await native('preview', { id, kind, page: 1, side: 1600 });
            const img = el('img');
            img.style.width = '100%';
            if (data.dataUrl) img.src = data.dataUrl;
            modal(
                title,
                data.dataUrl ? img : text(data.text || 'Use the inline preview to read this document.'),
                card(button('Save to Files…', () => native('save', { id, title, mime }))),
            );
        } else await native('save', { id, title, mime });
        return;
    }
    if (name === 'mediaRange' && local)
        return native('range',{id,size,offset:p.offset,length:p.length});
    if (name === 'audio' && local && lib.visible(r)) return native('audio',p);
    if (name === 'mediaPosition') {
        const key='lots.resume.'+id;
        if (p.seconds!==undefined) localStorage.setItem(key,String(p.seconds));
        return Number(localStorage.getItem(key))||0;
    }
    if (name === 'xpsRange') return native('range', p);
    const meta = {
        id,
        title,
        mime,
        kind,
        size,
        local,
        previewSupported: supported,
        canPreview: local && supported,
        state: !local ? 'missing' : supported ? 'ready' : 'unsupported',
    };
    if (name === 'preview' && meta.canPreview) Object.assign(meta, await native('preview', { ...p, kind }));
    return meta;
}
async function message({ name, noteID, generation: session, payload: p }) {
    if (name === 'ready') return;
    // A retiring editor can only stop its own player, even after the active
    // note has switched. All read and playback requests still need access.
    if (name === 'audio' && p.action === 'stop') return native('audio',p);
    if (name === 'voice' && p.action === 'cancel') return native('voice',p);
    if (!noteID || session !== generation || current.note !== noteID || locked)
        throw Error('Note unavailable');
    const r = lib.get(noteID);
    switch (name) {
        case 'voice': {
            if (!lib.writable(r) && p.action !== 'cancel') throw Error('Choose a writable note.');
            const result=await native('voice',p);
            if (p.action !== 'finish') return result;
            if (session!==generation || noteID!==current.note) throw Error('Note changed.');
            await attach([result]);
            return null;
        }
        case 'pip':
            if (prefs.appLock || lib.protected(r)) throw Error('Picture in picture is unavailable for locked notes.');
            return native('pip');
        case 'change':
            return lib.change(noteID, p.title, p.body, p.markupLanguage);
        case 'position':
            position = { ...p, id: noteID };
            return;
        case 'preference':
            if (['typewriter', 'readFirst'].includes(p.key)) await lib.configure({ [p.key]: !!p.value });
            return;
        case 'templates':
            return lib.all(1).filter(n => n.id !== r.id && templates(lib.get(n.f.parent_id)) &&
                lib.visible(n) && !lib.trash(n) && !lib.protected(n) && !Number(n.f.is_conflict))
                .map(n => ({id:n.id,title:n.title,body:n.body,markupLanguage:+n.f.markup_language || 1}));
        case 'suggest': {
            const term = (p.term || '').trim().toLocaleLowerCase();
            const exact = n => n.title.trim().toLocaleLowerCase() === term;
            return (p.prefix === '#' ? lib.all(5) : notes())
                .filter(n => n.id !== r.id && n.title.toLocaleLowerCase().includes(term))
                .sort((a,b) => Number(exact(b)) - Number(exact(a)))
                .slice(0,8)
                .map((n) => ({ id: n.id, title: n.title, notebook: lib.get(n.f.parent_id)?.title || '' }));
        }
        case 'addTag':
            if (shared(r)) throw Error('Tags are private.');
            return lib.tag(noteID, p.title);
        case 'newLinkedNote':
            if (shared(r) || !lib.writable(r)) throw Error('Choose a private writable note.');
            return (await lib.note(r.f.parent_id, p.title)).id;
        case 'copyHeading':
            return native('copy', { text: p.link });
        case 'pickNote':
            return new Promise((resolve) => {
                const cancel = () => resolve(null);
                sheet.addEventListener('close', cancel, { once: true });
                const search = field('Find a note or notebook', '', 'search');
                const results = card();
                const render = () => {
                    const term = search.value.trim().toLocaleLowerCase();
                    const matches = notes().filter(n => n.id !== noteID &&
                        (nameOf(n) + ' ' + nameOf(lib.get(n.f.parent_id))).toLocaleLowerCase().includes(term));
                    results.replaceChildren();
                    let offset = 0;
                    const page = () => {
                        const items = matches.slice(offset,offset+40);
                        offset += items.length;
                        for (const n of items) {
                            results.append(button(nameOf(n)+' · '+nameOf(lib.get(n.f.parent_id)), () => {
                                if (!notes().some(item => item.id === n.id)) return render();
                                resolve({ id: n.id, title: n.title });
                                close();
                            }));
                        }
                        if (offset < matches.length) {
                            const next = button('Show more', () => { next.remove(); page(); });
                            results.append(next);
                        }
                    };
                    if (!matches.length) results.textContent = 'No matching notes';
                    else page();
                };
                search.oninput = render;
                render();
                modal('Link to a note', search, results);
            });
        case 'protectSource':
            await lib.save({
                ...r,
                history: [
                    { time: Date.now(), title: r.title, body: r.body, format: +r.f.markup_language || 1 },
                    ...(r.history || []),
                ],
            });
            return true;
        case 'attach':
            if (p.imagesOnly) return pick('photo');
            return menu('Insert', [
                ['Choose file', () => pick('file')],
                ['Photo library', () => pick('photo')],
                ['Take a photo', () => camera(false)],
                ['Scan document', () => camera(true)],
                ['Drawing', () => drawing()],
            ]);
        case 'video': return native('video',p);
        case 'external':
            return p.url?.startsWith('lotsofnotes://') ? link(p.url) : native('external', { url: p.url });
        case 'keyboard':
            if (p.action === 'find') return findInNote();
            nav.hidden = p.action === 'focus';
            return;
        case 'reference':
            if (lib.get(p.id)?.type === 1) return openNote(lib.get(p.id), p.anchor);
    }
    return attachment(name, p, r, session);
}
function information() {
    const r = lib.get(current.note),
        data = phoneWriter.info();
    const links = notes().filter((n) => n.body.includes(':/' + r.id));
    modal(
        'Note information',
        text(
            data.words +
                ' words · ' +
                plain(r).length +
                ' characters\n' +
                nameOf(lib.get(r.f.parent_id)) +
                '\nCreated ' +
                date(r.f.created_time) +
                '\nUpdated ' +
                date(editedAt(r)),
        ),
        card(button('Tags · ' + lib.tags(r.id).map(nameOf).join(', '), () => tags(r))),
        data.outline.length ? el('h3', '', 'Outline') : null,
        card(
            ...data.outline.map((s, i) =>
                button(s, () => {
                    close();
                    phoneWriter.jump(i);
                }),
            ),
        ),
        links.length ? el('h3', '', 'Backlinks') : null,
        card(
            ...links.map((n) =>
                button(nameOf(n), () => {
                    close();
                    return openNote(n);
                }),
            ),
        ),
    );
}
function tags(r) {
    modal(
        'Tags',
        text(lib.tags(r.id).map(nameOf).join(', ') || 'No tags'),
        card(
            button('Add tag', () =>
                ask('Add tag', 'Name', async (name) => {
                    await lib.tag(r.id, name);
                    refresh();
                }),
            ),
            ...lib.tags(r.id).map((t) =>
                button(
                    'Remove ' + t.title,
                    async () => {
                        const joins = lib.all(6).filter((j) => j.f.tag_id === t.id && j.f.note_id === r.id);
                        await lib.save(
                            ...joins.map((j) =>
                                j.base ? { ...j, dirty: true, removed: true } : { id: j.id, remove: true },
                            ),
                        );
                        tags(r);
                        refresh();
                    },
                    'danger',
                ),
            ),
            ...lib
                .all(5)
                .filter((t) => !lib.tags(r.id).includes(t))
                .map((t) =>
                    button(t.title, async () => {
                        await lib.tag(r.id, t.title);
                        tags(r);
                    }),
                ),
        ),
    );
}
async function move(rows, parent_id) {
    if (parent_id && (!lib.writable(lib.get(parent_id)) || shared(lib.get(parent_id))))
        throw Error('Choose a private notebook.');
    const locks = new Set(prefs.locked);
    const moved = rows.map((r) => {
        if (!lib.writable(r) || shared(r) || lib.ancestors(lib.get(parent_id)).includes(r))
            throw Error('This move is unavailable.');
        const next = edit(r, {}, { parent_id });
        if (lib.protected(r) && !lib.protected(next)) locks.add(r.id);
        return next;
    });
    // The lock list changes only once the move itself is saved.
    const locked = [...locks];
    await lib.save({ ...prefs, locked }, ...moved);
    prefs.locked = locked;
}
async function moveNotes(rows, parent) {
    const book = lib.get(parent);
    const review = lib.reviewMove(rows,book);
    const commit = async () => {
        if (locked || busy || autoRunning) throw Error('Wait for sync to finish and try again.');
        busy = true;
        const progress = text('Checking access and preparing attachments…');
        if (review.crossing) {
            modal('Moving notes',progress);
            sheet.querySelector('.sheetTop').hidden = true;
        }
        try {
            await review.commit(async () => {
                if (locked || !prefs.connected || !prefs.upload || prefs.encrypted)
                    throw Error('Connect and enable two-way sync to change notebook access.');
                await verifyTarget();
                const access = await server.grants();
                if (locked || prefs.encrypted) throw Error('Unlock the app and check notebook access.');
                return access;
            },async file => {
                await ensureLocal(file);
                return native('copyResource',{id:file.id});
            });
            if (current.note) render();
            else refresh();
        } finally {
            if (progress.isConnected) close();
            busy = false;
        }
        if (prefs.upload) scheduleSync(300);
    };
    if (!review.crossing) return commit();
    confirmAction('Change notebook access?',
        'Move ' + (rows.length === 1 ? '“'+nameOf(rows[0])+'”' : rows.length+' notes') +
        ' to “' + lib.ancestors(book).reverse().map(nameOf).join(' › ') + '”? ' +
        (review.losing ? 'Members of the original notebook lose access through that notebook. ' : '') +
        (review.to ? 'Everyone in the destination can see the moved notes and attachments.' : 'Moved notes become private.'),
        rows.length === 1 ? 'Move note' : 'Move notes',commit);
}
function chooseBook(label, fn, r, {allowShared = false, movingBook = false} = {}) {
    const dest = books().filter(b => lib.writable(b) && (allowShared || !shared(b)) &&
        !lib.ancestors(b).includes(r)).map(b => ({
            id:b.id, title:nameOf(b), parent:b.f.parent_id, shared:shared(b),
            path:lib.ancestors(b).reverse().map(nameOf).join(' › '),
        }));
    if (movingBook) dest.unshift({id:'',title:'Top level',path:'Top level'});
    const host = el('div');
    const currentParent = movingBook || r?.type === 1 ? r.f.parent_id || '' : null;
    window.LotsMoveTree(host,dest,currentParent,safe(b => {
        close();
        return fn(b.id);
    }));
    modal(label,host);
}
async function markdownSource(r) {
    const digest = await hash(r.body);
    if (lib.get(r.id) !== r || !lib.writable(r)) throw Error('Review the current note first.');
    const key = 'draft.' + r.id;
    let saved = lib.draft(r);
    if (prefs[key] && !saved) throw Error('Draft belongs to a different sharing context.');
    const base = saved || { time: r.f.updated_time, share: r.f.share_id || '', digest, body: r.body };
    const stale = base.digest !== digest || base.time !== r.f.updated_time || +r.f.markup_language === 2;
    const input = field('Markdown source', base.body, 'textarea');
    input.className = 'sourceDraft';
    input.spellcheck = false;
    function record() {
        if (lib.get(r.id) !== r || lib.draft(r) !== saved || locked || !lib.writable(r))
            throw Error('The note changed. Review the saved draft.');
        const next = { ...base, body: input.value };
        lib.configure({ [key]: next });
        saved = next;
    }
    input.oninput = () => {
        try {
            record();
            status.textContent = 'Draft saved on this device';
        } catch (e) {
            status.textContent = e.message;
        }
    };
    const status = text('Drafts stay on this device until applied.');
    async function commit(copy) {
        record();
        const result = await lib.commitDraft(r, saved, copy);
        close();
        if (current.note === result.id) render();
        else await openNote(result);
    }
    modal(
        'Markdown source',
        stale && text('The original changed. Keep both versions to avoid overwriting it.'),
        input,
        status,
        card(
            !stale && button('Apply changes', () => commit(false)),
            button('Keep both versions', () => commit(true)),
            button(
                'Discard draft',
                () =>
                    confirmAction(
                        'Discard draft?',
                        'This leaves the note unchanged.',
                        'Discard',
                        async () => {
                            if (lib.draft(r) !== saved) throw Error('The draft changed.');
                            await lib.configure({ [key]: null });
                            refresh();
                        },
                    ),
                'danger',
            ),
        ),
    );
}
function syncActivity(r) {
    if(!lib.visible(r) || locked) return;
    const paused=prefs.issues?.find(i=>i.id===r.id);
    const events=(r.activity||[]).map(e=>text(e.action+' · '+new Date(e.time).toLocaleString()));
    modal('Sync activity',text(paused?.message || (r.conflict?'Local conflict copy':r.dirty?'Waiting to upload':'No pending changes')),
        text('Recent activity on this device'),card(...(events.length?events:[text('Activity will appear after the next change.')])));
}
async function compareServer(r) {
    if(!prefs.connected || locked || !lib.visible(r)) throw Error('Connect and unlock this note first.');
    await verifyTarget();
    const fresh=decode(checked(await server('read',{id:r.id})).body,r.id);
    if(locked || lib.get(r.id)!==r || !lib.visible(r) || fresh.type!==1 || !sameBoundary(r,fresh) || +fresh.f.encryption_applied)
        throw Error('Version unavailable or note changed. Open the note again.');
    modal('Compare versions',LotsConflict.changesView(fresh,r,'Server'));
}
function historyMenu(r) {
    const saveNow = async () => {
        if (lib.get(r.id) !== r || !lib.writable(r)) throw Error('Review the latest version before saving.');
        await lib.save({
            ...r,
            history: [
                { title: r.title, body: r.body, format: +r.f.markup_language || 1, time: Date.now() },
                ...(r.history || []),
            ].slice(0, 25),
        });
        toast('Version saved on this device');
    };
    menu('Version history', [
        ['Save current version', saveNow],
        ...(r.history || []).map((v) => [
            (v.recovered ? 'Recovered edit · ' : '') + new Date(v.time).toLocaleString(),
            () =>
                modal(
                    v.title || 'Untitled',
                    text(phoneWriter.revisionText(v)),
                    button('Compare with current note',()=>modal('Compare versions',LotsConflict.changesView(v,r,'Saved version'))),
                    card(
                        button('Restore as a copy', async () => {
                            close();
                            await openNote(await lib.duplicate(r.id, v));
                        }),
                        button('Restore this version', async () => {
                            close();
                            if (lib.get(r.id) !== r)
                                throw Error('The note changed. Review the latest version.');
                            await lib.change(r.id, v.title, v.body, v.format, true);
                            render();
                        }),
                    ),
                ),
        ]),
    ]);
}
const seeThrough = (canvas) => {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
    return false;
};
// All covers sync in one settings record. Save them at the same size and format as the other apps.
function coverData(source) {
    const { width: w, height: h } = source, art = seeThrough(source), out = el('canvas');
    const scale = art ? Math.min(1, 220 / w, 270 / h) : Math.max(220 / w, 270 / h);
    out.width = art ? Math.max(1, Math.round(w * scale)) : 220;
    out.height = art ? Math.max(1, Math.round(h * scale)) : 270;
    out.getContext('2d').drawImage(source, (out.width - w * scale) / 2, (out.height - h * scale) / 2, w * scale, h * scale);
    return art ? out.toDataURL() : out.toDataURL('image/jpeg', 0.86);
}
async function customCover(r, url) {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = el('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.style.width = '50%';
    canvas.style.objectFit = 'cover';
    canvas.style.background = 'var(--panel)';
    const ctx = canvas.getContext('2d'),
        check = field('Remove white background', '', 'checkbox');
    function update() {
        ctx.clearRect(0, 0, img.width, img.height);
        ctx.drawImage(img, 0, 0);
        canvas.style.aspectRatio = seeThrough(canvas) ? img.width + '/' + img.height : '220/270';
        if (!check.checked) return;
        const pixels = ctx.getImageData(0, 0, img.width, img.height),
            data = pixels.data;
        const pending = [];
        function visit(i) {
            if (!data[i + 3] || Math.min(data[i], data[i + 1], data[i + 2]) < 235) return;
            data[i + 3] = 0;
            pending.push(i / 4);
        }
        const w = img.width,
            h = img.height;
        for (let i = 0; i < w; i++) {
            visit(i * 4);
            visit(((h - 1) * w + i) * 4);
        }
        for (let i = 0; i < h; i++) {
            visit(i * w * 4);
            visit((i * w + w - 1) * 4);
        }
        while (pending.length) {
            const i = pending.pop();
            if (i >= w) visit((i - w) * 4);
            if (i < (h - 1) * w) visit((i + w) * 4);
            if (i % w > 0) visit((i - 1) * 4);
            if (i % w < w - 1) visit((i + 1) * 4);
        }
        ctx.putImageData(pixels, 0, 0);
        if (seeThrough(canvas)) canvas.style.aspectRatio = img.width + '/' + img.height;
    }
    check.onchange = update;
    update();
    modal(
        'Notebook cover',
        canvas,
        card(
            el('label', 'setting', 'Remove white background', check),
            button('Save cover', async () => {
                if (!lib.writable(lib.get(r.id))) throw Error('Notebook unavailable.');
                await setOrg('cover.' + r.id, coverData(canvas));
                close();
            }),
        ),
    );
}
function trashReview(r) {
    const nested = lib
        .all(1)
        .concat(lib.all(2))
        .filter((item) => lib.ancestors(item).includes(r) && !lib.trash(item));
    const eligible = (item) =>
        lib.writable(item) && !lib.protected(item) && !item.conflict && !shared(item) && !lib.draft(item);
    const ready = nested.filter((item) => item.type === 1 && eligible(item));
    const blocked = nested.some((item) => !eligible(item));
    if (blocked) {
        return modal(
            'Review deletion',
            text(
                'This notebook includes protected, shared or read-only items, conflicts or Markdown drafts. Resolve these before moving the notebook to Trash.',
            ),
            ready.length &&
                card(
                    button('Move eligible notes (' + ready.length + ')', () =>
                        chooseBook(
                            'Move eligible notes',
                            async (id) => {
                                if (
                                    !id ||
                                    lib.ancestors(lib.get(id)).includes(r) ||
                                    ready.some((item) => lib.get(item.id) !== item || !eligible(item))
                                )
                                    throw Error(
                                        'Choose a destination outside this notebook and review the selection.',
                                    );
                                await move(ready, id);
                                refresh();
                            },
                            r,
                        ),
                    ),
                ),
        );
    }
    return confirmAction(
        'Move to Trash?',
        nameOf(r) + ' · ' + ready.length + ' notes including subnotebooks',
        'Move to Trash',
        async () => {
            const latest = lib
                .all(1)
                .concat(lib.all(2))
                .filter((item) => lib.ancestors(item).includes(r) && !lib.trash(item));
            if (
                latest.length !== nested.length ||
                nested.some((item) => lib.get(item.id) !== item || !eligible(item))
            )
                throw Error('Notebook changed. Review deletion again.');
            await moveToTrash([r]);
            if (current.scope === r.id) await back();
            else refresh();
        },
    );
}
function coversMenu(r) {
    modal(
        'Change cover',
        card(
            button('Reset cover', async () => {
                await setOrg('cover.' + r.id, null);
                close();
            }),
            button('Choose a photo', async () => {
                const files = await native('pick', { mime: 'image/*' });
                if (!files?.length) return;
                try {
                    const value = await native('preview', { id: files[0].id, kind: 'image', side: 380 });
                    return customCover(r, value.dataUrl);
                } finally {
                    release(files);
                }
            }),
        ),
        el(
            'div',
            'grid',
            ...covers.map((key) => {
                const img = el('img');
                img.src = artwork(key);
                img.alt = key;
                return button(
                    key,
                    async () => {
                        close();
                        await setOrg('cover.' + r.id, key);
                    },
                    '',
                    img,
                );
            }),
        ),
    );
}
function actions(r) {
    const note = r.type === 1,
        trash = lib.trash(r),
        writable = lib.writable(r),
        active = current.note === r.id;
    if (r.conflict) return conflict(r);
    if (r.type === 5) return manageTags();
    menu(nameOf(r), [
        !trash && [
            starred(r) ? 'Remove from Quick Access' : 'Add to Quick Access',
            () => setOrg('star.' + r.id, starred(r) ? null : 1),
        ],
        !trash && note && [pinned(r) ? 'Unpin' : 'Pin', () => setOrg('pin.' + r.id, pinned(r) ? null : 1)],
        writable &&
            !note &&
            !shared(r) &&
            !r.f.parent_id &&
            prefs.connected &&
            !prefs['detaching.' + r.id] && ['Share notebook', () => prepareSharing(r)],
        !note &&
            prefs.connected &&
            prefs['detaching.' + r.id] && [
                'Retry Stop sharing',
                () => stopSharing(r, prefs['detaching.' + r.id].share),
            ],
        !note && r.f.share_id && prefs.connected && ['Manage sharing', () => manageShare(r)],
        writable && !note && ['New subnotebook', () => newBook(r.id)],
        writable && !note && ['Change cover', () => coversMenu(r)],
        writable &&
            !note &&
            !shared(r) &&
            !r.f.parent_id && [
                'Move to space',
                () =>
                    menu('Move to space', [
                        ['Personal', () => setOrg('place.' + r.id, 'personal')],
                        ...Object.entries(lib.org)
                            .filter(([k]) => k.startsWith('space.'))
                            .map(([k, name]) => [name, () => setOrg('place.' + r.id, k.slice(6))]),
                    ]),
            ],
        writable &&
            !note && [
                'Rename',
                () =>
                    ask(
                        'Rename notebook',
                        'Name',
                        async (title) => {
                            await lib.save(edit(r, { title }));
                            refresh();
                        },
                        r.title,
                    ),
            ],
        writable &&
            (r.type === 1 || !shared(r)) && [
                'Move to notebook',
                () =>
                    chooseBook(
                        'Move to notebook',
                        async (parent_id) => {
                            if (r.type === 1) {
                                await flush();
                                return moveNotes([lib.get(r.id)],parent_id);
                            }
                            await move([lib.get(r.id)], parent_id);
                            refresh();
                        },
                        r, {allowShared:note, movingBook:r.type === 2},
                    ),
            ],
        writable &&
            !shared(r) &&
            note && [
                'Also show in notebook',
                () =>
                    menu(
                        'Show in notebook',
                        books()
                            .filter((b) => b.id !== r.f.parent_id && lib.writable(b) && !shared(b))
                            .map((b) => [
                                (members(r, b.id) ? 'Remove from ' : 'Add to ') +
                                    lib.ancestors(b).reverse().map(nameOf).join(' › '),
                                () => setOrg('member.' + r.id + '.' + b.id, members(r, b.id) ? null : ''),
                            ]),
                    ),
            ],
        !trash &&
            !r.conflict &&
            (prefs.offline?.includes(r.id)
                ? [
                      'Stop keeping offline',
                      async () => {
                          await lib.configure({ offline: prefs.offline.filter((id) => id !== r.id) });
                          toast('Downloads now follow storage settings');
                      },
                  ]
                : ['Keep offline', () => keepOffline(r)]),
        writable && !shared(r) && note && ['Tags', () => tags(r)],
        writable &&
            note && [
                +r.f.is_todo ? 'Convert to note' : 'Convert to to-do',
                async () => {
                    await lib.save(edit(r, {}, { is_todo: +r.f.is_todo ? '0' : '1', todo_completed: '0' }));
                    refresh();
                },
            ],
        writable &&
            !shared(r) &&
            note && [
                'Duplicate',
                async () => openNote(await lib.duplicate(r.id)),
            ],
        writable &&
            !shared(r) &&
            note && [
                'Save as template',
                async () => {
                    if (lib.protected(r)) throw Error('Remove protection before saving this note as a template.');
                    const scope = current.scope;
                    try {
                        current.scope = 'templates';
                        await lib.save(
                            make(
                                1,
                                r.title,
                                {
                                    parent_id: await destination(),
                                    markup_language: r.f.markup_language || '1',
                                },
                                r.body,
                            ),
                        );
                        toast('Template saved');
                    } finally {
                        current.scope = scope;
                    }
                },
            ],
        active && ['Note information', information],
        active && ['Focus mode', () => (nav.hidden = true)],
        writable &&
            note &&
            (+r.f.markup_language !== 2 || lib.draft(r)) && [
                lib.draft(r) ? 'Review Markdown draft' : 'Edit Markdown source',
                () => markdownSource(r),
            ],
        note && !trash && ['Sync activity',()=>syncActivity(r)],
        note && !trash && !r.conflict && ['Compare with server',()=>compareServer(r)],
        writable && note && ['Version history', () => historyMenu(r)],
        note && ['Export', () => exportNote(r)],
        [
            'Copy App Link',
            async () => {
                await native('copy', { text: 'lotsofnotes://' + (note ? 'note' : 'notebook') + '/' + r.id });
                toast('Link copied');
            },
        ],
        !trash && [
            prefs.locked.includes(r.id) ? 'Remove protection' : 'Protect ' + (note ? 'note' : 'notebook'),
            async () => {
                if (!(await native('unlock'))) return;
                lib.unlocked = true;
                await lib.configure({
                    locked: prefs.locked.includes(r.id)
                        ? prefs.locked.filter((x) => x !== r.id)
                        : [...prefs.locked, r.id],
                });
                await snapshots();
                appearance();
                refresh();
            },
        ],
        trash &&
            +r.f.deleted_time &&
            !readOnly(r) && [
                'Restore',
                async () => {
                    await lib.save(edit(r, {}, { deleted_time: '0' }));
                    render();
                },
            ],
        !note && writable && ['Move to Trash', () => trashReview(r), true],
        note &&
            writable && [
                'Move to Trash',
                () =>
                    confirmAction('Move to Trash?', nameOf(r), 'Move to Trash', async () => {
                        await moveToTrash([lib.get(r.id)]);
                        if (active || current.scope === r.id) await back();
                        else refresh();
                    }),
                true,
            ],
    ]);
}
function exportNote(r) {
    const title = (r.title || 'Note').replace(/[\\/]/g, '-');
    menu('Export', [
        ['Markdown with files and folders (ZIP)', () => portableExport([r])],
        prefs.connected &&
            !prefs.encrypted &&
            !shared(r) &&
            !lib.protected(r) && ['Publish to web', () => publishing(r)],
        ['Share text', () => native('share', { text: r.title + '\n\n' + plain(r) })],
        [
            'Save as text',
            () =>
                native('save', {
                    title: title + '.txt',
                    mime: 'text/plain',
                    text: r.title + '\n\n' + plain(r),
                }),
        ],
        [
            'Markdown only',
            () =>
                native('save', {
                    title: title + '.md',
                    mime: 'text/markdown',
                    text: +r.f.markup_language === 2 ? LotsMarkdown.fromHTML(r.body) : r.body,
                }),
        ],
        current.note && [
            'HTML',
            async () =>
                native('save', {
                    title: title + '.html',
                    mime: 'text/html',
                    text: '<!doctype html><meta charset="utf-8">' + (await renderedNoteHTML(r)),
                }),
        ],
        current.note && ['Print or save PDF', () => native('print')],
    ]);
}
async function renderedNoteHTML(note) {
    const doc = document.implementation.createHTMLDocument('');
    const content = doc.createElement('div');
    content.innerHTML = phoneWriter.exportHTML();
    const session = generation;
    for (const img of content.querySelectorAll('img[data-lon-framing],img[data-lon-ink]')) {
        const box = LotsAttachments.framing(img.dataset.lonFraming) || (LotsAttachments.strokes(img.dataset.lonInk) && {turns:0});
        const id = img.getAttribute('src').slice(2);
        if (!box || !/^[a-f0-9]{32}$/i.test(id)) throw Error('Invalid photo.');
        const data = await attachment('preview', { id, page: 1, side: 1600 }, note, session);
        if (!data?.dataUrl) throw Error('Download the photo before exporting.');
        const source = new Image();
        source.src = data.dataUrl;
        await source.decode();
        img.src = LotsAttachments.framedCanvas(source, box, img.dataset.lonInk).toDataURL();
        delete img.dataset.lonInk;
        delete img.dataset.lonFraming;
    }
    if (session !== generation || locked || current.note !== note.id) throw Error('The note changed.');
    return content.innerHTML;
}
function appearance() {
    const root = document.documentElement;
    const dark =
        prefs.brightness === 'Dark' ||
        (prefs.brightness === 'System' && matchMedia('(prefers-color-scheme: dark)').matches);
    root.classList.toggle('night', dark);
    root.dataset.skin = prefs.skin;
    root.dataset.tree = prefs.tree;
    // The accents are chosen for white paper. Lighten them for text on dark paper.
    root.style.setProperty('--blue', !dark ? prefs.accent : prefs.accent === '#1462ae' ? '#63b0ff' :
        `color-mix(in srgb, ${prefs.accent} 58%, white)`);
    phoneWriter.preferences({ ...prefs, isDark: dark });
    native('privacy', { secure: prefs.locked.length > 0 || prefs.appLock, dark });
}
function settings() {
    const sample = el(
        'div',
        'setting sampleTree',
        icon('note'),
        'Trips',
        icon('right'),
        icon('folder'),
        'Hiking',
    );
    const writing = el(
        'div',
        'sampleWriting',
        el('strong', '', 'Field notes'),
        el('div', '', 'Observations from the trail'),
    );
    function preview() {
        writing.style.fontFamily =
            document.documentElement.style.getPropertyValue('--writing-font') || 'system-ui';
        writing.style.fontSize = prefs.size + 'px';
        writing.style.lineHeight = String(prefs.leading);
        writing.lastElementChild.style.marginTop = prefs.paragraph + 'em';
        writing.style.width = prefs.width === 'Full' ? '100%' : '85%';
        sample.style.color = 'var(--blue)';
        sample.style.minHeight = 'var(--row)';
    }
    function shortcut(label, fn, key) {
        return button(label, fn, 'prefLink', icon(key), el('span', '', label), icon('right'));
    }
    async function defaults(values) {
        const prior = Object.fromEntries(Object.keys(values).map((key) => [key, prefs[key]]));
        const offset = sheet.scrollTop;
        await lib.configure(values);
        appearance();
        refresh();
        settings();
        const notice = el(
            'div',
            'undoDefaults',
            'Defaults restored',
            button('Undo', async () => {
                const untouched = Object.fromEntries(
                    Object.entries(prior).filter(([key]) => prefs[key] === values[key]),
                );
                await lib.configure(untouched);
                appearance();
                refresh();
                settings();
                sheet.scrollTop = offset;
            }),
        );
        $('.sheetTop').prepend(notice);
        setTimeout(() => notice.remove(), 9000);
        sheet.scrollTop = offset;
    }
    preview();

    function setting(key, title, values) {
        const input = el(values ? 'select' : 'input');
        if (values) {
            for (const [value, label] of Object.entries(values)) input.append(new Option(label, value));
            input.value = prefs[key];
        } else {
            input.type = 'checkbox';
            input.checked = !!prefs[key];
        }
        input.setAttribute('aria-label', title);
        input.onchange = safe(async () => {
            let value = values ? input.value : input.checked;
            if (key === 'appLock' && !(await native('unlock'))) {
                input.checked = !value;
                return;
            }
            if (['size', 'leading', 'paragraph'].includes(key)) value = +value;
            await lib.configure({ [key]: value });
            if (key === 'appLock') await snapshots();
            if (key === 'backgroundSync') await native('schedule', { enabled: value });
            appearance();
            preview();
            refresh();
        });
        return el('label', 'setting', title, input);
    }
    const options = (...items) => Object.fromEntries(items.map((x) => [x, x]));
    const group = (name) => el('h3', '', name);
    modal(
        'Settings',
        group('Appearance'),
        card(
            setting('skin', 'Theme', {
                classic: 'Classic',
                journal: 'Journal',
                studio: 'Studio',
                terminal: 'Terminal',
                editorial: 'Editorial',
                blueprint: 'Blueprint',
            }),
            setting('tree', 'Notebook tree', {
                classic: 'Classic',
                minimal: 'Minimalist',
                premium: 'Premium Library',
                explorer: 'Structured Explorer',
                native: 'Native Apple',
                color: 'Color-coded',
            }),
            setting('brightness', 'Brightness', options('System', 'Light', 'Dark')),
            setting('accent', 'Accent', {
                '#1462ae': 'Ocean',
                '#7844be': 'Violet',
                '#1a795c': 'Forest',
                '#bf4a2e': 'Coral',
                '#b73570': 'Rose',
            }),
            sample,
            button('Restore appearance defaults', () =>
                defaults({ skin: 'classic', tree: 'classic', brightness: 'System', accent: '#1462ae' }),
            ),
        ),
        group('Sync'),
        card(
            shortcut('Sync and recovery', recovery, 'sync'),
            shortcut(prefs.connected ? 'Joplin Server' : 'Connect to Joplin Server', connection, 'sync'),
        ),
        group('Writing'),
        card(
            setting('font', 'Font', options('System', 'Serif', 'Monospaced', writingDefaults.font, ...window.LotsFonts.list().filter((name) => name !== 'serif'), prefs.font)),
            setting(
                'size',
                'Text size',
                Object.fromEntries(Array.from({ length: 29 }, (_, i) => [i + 12, i + 12 + ' px'])),
            ),
            setting('leading', 'Line spacing', {
                1: 'Single (1×)',
                1.2: '1.2',
                1.3: 'Compact',
                1.4: '1.4',
                1.55: 'Regular',
                1.75: 'Relaxed',
                2: '2',
            }),
            setting('paragraph', 'Paragraph spacing',
                Object.fromEntries(Array.from({length:25}, (_,i) => [i/20, i/20+' em']))),
            setting('width', 'Line width', options('Comfortable', 'Full')),
            setting('typewriter', 'Typewriter mode'),
            setting('readFirst', 'Read first'),
            writing,
            button('Restore writing defaults', () =>
                defaults(writingDefaults),
            ),
        ),
        group('Downloads and background sync'),
        card(
            setting('auto', 'Download attachments on open'),
            setting('wifiOnly', 'Wi-Fi only for attachments'),
            setting('backgroundSync', 'Background sync'),
            setting('retention', 'Keep downloaded files', {
                0: 'Always',
                ...Object.fromEntries(
                    Array.from({ length: 90 }, (_, i) => [i + 1, i + 1 + (i ? ' days' : ' day')]),
                ),
            }),
            button('Downloads and storage', () => storagePanel()),
        ),
        prefs.connected && group('Sharing'),
        prefs.connected && card(button('Invitations', invitations)),
        group('Capture and Home Screen'),
        card(
            button('Capture inbox (' + (prefs.inboxQueue?.length || 0) + ')', captureInbox),
            button('Capture destination', captureSettings),
            button('Widgets', widgetSettings),
        ),
        group('Privacy'),
        card(
            setting('appLock', 'Require device unlock'),
            prefs.appLock &&
                button('Lock now', () => {
                    close();
                    leave();
                }),
            button('Privacy policy', () =>
                modal(
                    'Privacy policy',
                    text(
                        'Android stores notes and files in private app storage. Android Keystore protects your saved server session and optional remembered password. Background sync can be disabled in settings. Widget previews are opt-in and visible on your Home Screen.',
                    ),
                    text(policy),
                ),
            ),
        ),
    );
}
function uploadControl() {
    const enable = !prefs.upload;
    return button(enable ? 'Enable uploads and sync' : 'Switch to download only', () =>
        confirmAction(
            enable ? 'Enable uploads?' : 'Pause uploads?',
            enable
                ? 'Send pending and future changes, including local notes, attachments and deletions, to ' +
                      prefs.base +
                      ' for ' +
                      prefs.email +
                      '?'
                : 'Changes will stay on this device until you enable uploads again. Downloads will continue.',
            enable ? 'Enable uploads' : 'Pause uploads',
            async () => {
                if (busy || autoRunning || !prefs.connected || locked)
                    throw Error('Wait for the current sync to finish and try again.');
                await lib.configure({ upload: enable });
                refresh();
                if (enable) await sync();
                else recovery();
            },
        ),
    );
}
function connection() {
    if (busy) return toast('Sync in progress');
    const base = field('https://server.example.com', prefs.base || '', 'url'),
        email = field('Email', prefs.email || '', 'email'),
        password = field('Password', '', 'password');
    const remember = field('Renew session', '', 'checkbox'),
        upload = field('Upload local changes', '', 'checkbox');
    upload.checked = !!prefs.upload;
    const submit = button(prefs.connected ? 'Sign in again' : 'Connect to server', async () => {
        if (autoRunning || busy) throw Error('Wait for the current sync to finish.');
        submit.disabled = true;
        await server('login', {
            base: base.value,
            email: email.value,
            password: password.value,
            remember: remember.checked,
        });
        password.value = '';
        await lib.configure({
            base: base.value,
            email: email.value,
            connected: true,
            upload: prefs.connected ? !!prefs.upload : upload.checked,
        });
        close();
        await sync();
    });
    modal(
        'Joplin Server',
        text(
            'Use a Joplin v3 account. Personal encryption keys stay in memory until you lock or close the app. The library stays linked to its original account. Shared notebooks require confirmed edit access.',
        ),
        prefs.connected &&
            card(
                text(prefs.upload ? 'Two-way sync' : 'Download only · Local changes stay on this device'),
                uploadControl(),
            ),
        card(
            base,
            email,
            password,
            el('label', 'setting', 'Remember password for session renewal', remember),
            !prefs.connected && el('label', 'setting', 'Upload local changes and files', upload),
        ),
        !prefs.connected &&
            text(
                'Enabling upload sends your local notes, organization and attachments to this server. Leave off for download only.',
            ),
        card(
            prefs.base &&
                !prefs.connected &&
                button(
                    'Remove local library…',
                    () =>
                        confirmAction(
                            'Open Android storage settings?',
                            'Clearing app storage permanently removes local notes, files, widget settings, drafts, history and unsynced edits. Back up first. This does not delete server notes.',
                            'Open app settings',
                            () => native('appSettings'),
                        ),
                    'danger',
                ),
            submit,
            prefs.connected &&
                button('Forget saved password', async () => {
                    await server('forget');
                    remember.checked = false;
                    toast('Automatic sign-in disabled. Current session retained.');
                }),
            prefs.connected &&
                button(
                    'Sign out',
                    () =>
                        confirmAction(
                            'Sign out?',
                            'Your local notes, drafts and pending edits will stay on this device. Reconnect with the same account to resume sync.',
                            'Sign out',
                            async () => {
                                if (autoRunning || busy) throw Error('Wait for sync to finish.');
                                keyring = null;
                                if (!(await server('logout'))) throw Error('Sign out failed.');
                                await lib.configure({ connected: false, upload: false });
                                close();
                                refresh();
                            },
                        ),
                    'danger',
                ),
        ),
    );
}
async function moveToTrash(rows) {
    if (!rows.length || rows.some((r) => lib.get(r.id) !== r || !lib.writable(r)))
        throw Error('Review this selection before moving it to Trash.');
    const deleted_time = String(Date.now());
    await lib.save(...rows.map((r) => edit(r, {}, { deleted_time })));
    toast(rows.length === 1 ? 'Moved to Trash' : rows.length + ' moved to Trash');
    const notice = $('#toast');
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => (notice.hidden = true), 8500);
    notice.append(
        button('Undo', async () => {
            const now = rows.map((r) => lib.get(r.id));
            if (
                locked ||
                now.some(
                    (r) =>
                        !lib.visible(r) ||
                        r.f.deleted_time !== deleted_time ||
                        lib.ancestors(r).some(readOnly),
                )
            )
                throw Error('An item changed. Review Trash before restoring.');
            await lib.save(...now.map((r) => edit(r, {}, { deleted_time: '0' })));
            notice.hidden = true;
            refresh();
        }),
    );
}
function emptyTrash() {
    const selected = lib.trashSelection();
    if (!selected.length) return toast('Trash is empty');
    confirmAction(
        'Empty Trash in ' + spaceTitle() + '?',
        'Permanently remove ' +
            selected.length +
            ' items, including nested items. This cannot be undone and will sync when uploads are enabled.',
        'Delete permanently',
        async () => {
            await lib.eraseTrash(selected);
            refresh();
        },
    );
}
function mergeSections(rows) {
    const files = new Set();
    const sections = rows.map((r) => {
        const fragment = LotsEditor.previewFragment(
            +r.f.markup_language === 2 ? r.body : marked.parse(r.body),
        );
        for (const node of fragment.querySelectorAll('[data-lon-image]')) {
            const image = el('img'),
                src = node.dataset.lonImage;
            if (!/^:\/[a-f0-9]{32}$/i.test(src)) throw Error('Review external images before merging.');
            image.setAttribute('src', src);
            image.alt = node.dataset.lonAlt || '';
            for (const key of ['width', 'height', 'attachmentMode', 'attachmentStyle', 'framing', 'ink', 'percent']) {
                const value = node.dataset['lon' + key[0].toUpperCase() + key.slice(1)];
                if (value) image.dataset['lon' + key[0].toUpperCase() + key.slice(1)] = value;
            }
            node.replaceWith(image);
        }
        for (const node of fragment.querySelectorAll('[data-lon-href]')) {
            node.setAttribute('href', node.dataset.lonHref);
            node.removeAttribute('data-lon-href');
        }
        for (const node of fragment.querySelectorAll('[data-lon-anchor]'))
            node.dataset.lonAnchor = 'note-' + r.id + '-' + node.dataset.lonAnchor;
        const html = el('div', '', el('h2', '', nameOf(r)), fragment).innerHTML;
        for (const fid of links(r)) {
            const item = lib.get(fid);
            if (item?.type === 1) continue;
            if (item?.type !== 4 || !html.includes(fid)) throw Error('Review missing files before merging.');
            files.add(item);
        }
        return html;
    });
    return { sections, files };
}
async function mergeSelected(rows, title) {
    const { sections, files } = mergeSections(rows);
    const copy = await lib.mergeNotes(rows, title, sections.join('<hr>'), [...files]);
    close();
    await openNote(copy);
}
function reviewConflicts() {
    const conflicts = lib.all(1).filter((r) => r.conflict);
    if (conflicts.length === 1 && lib.visible(conflicts[0])) return conflict(conflicts[0]);
    recovery();
}
function conflict(copy) {
    if (lib.get(copy.id) !== copy || !lib.visible(copy)) return recovery();
    const original = lib.get(copy.conflict);
    const choices = lib.conflictChoices(original, copy);
    const label = nameOf(copy);
    const canSee = original && lib.visible(original);
    const localText = plain(copy);
    const serverText = canSee ? plain(original) : '';
    const sameTitle = canSee && label === nameOf(original);
    // Start near the first change, even for a long note. Keep the complete text available.
    let start = 0;
    if (canSee && localText !== serverText) {
        while (
            start < Math.min(localText.length, serverText.length) &&
            localText[start] === serverText[start]
        )
            start++;
    }
    function comparison(value) {
        const from = Math.max(0, start - 55);
        const end = Math.min(value.length, from + 220);
        // Emphasize the first changed line without inserting note HTML.
        const changed = canSee && localText !== serverText && start < value.length;
        const lineStart = Math.max(from, value.lastIndexOf('\n', start - 1) + 1);
        const newline = value.indexOf('\n', start);
        const lineEnd = newline < 0 ? end : Math.min(end, newline);
        const excerpt = () => [
            from ? '…' : '',
            ...(changed && lineEnd > lineStart
                ? [
                      value.slice(from, lineStart),
                      el('mark', '', value.slice(lineStart, lineEnd)),
                      value.slice(lineEnd, end),
                  ]
                : [value.slice(from, end)]),
            end < value.length ? '…' : '',
        ];
        const body = el('div', 'versionBody');
        function render(expanded) {
            body.replaceChildren(...(expanded ? [value] : excerpt()));
            if (value.length > end || from) {
                const more = button(
                    expanded ? 'Show less' : 'Show full text',
                    () => render(!expanded),
                    'moreText',
                );
                more.setAttribute('aria-expanded', String(expanded));
                body.append(more);
            }
        }
        render(false);
        return body;
    }
    function version(local) {
        const r = local ? copy : canSee ? original : null;
        const value = local ? localText : serverText;
        const key = local ? 'local' : 'server';
        const action = local ? 'Keep local' : 'Keep server';
        const hint = local
            ? original
                ? 'Saves the server text in history.'
                : 'Restores the deleted note.'
            : original
              ? 'Moves your local copy to Trash.'
              : 'Leaves the note deleted. Your copy moves to Trash.';
        return el(
            'section',
            'version',
            el(
                'div',
                'versionSource',
                icon(local ? 'phone' : 'cloud'),
                el('strong', '', local ? 'This device' : 'Server'),
                r && +r.f.updated_time > 0 && el('small', '', shortDate(r.f.updated_time)),
            ),
            r
                ? [
                      !sameTitle && el('b', '', nameOf(r)),
                      +r.f.deleted_time > 0 && text('Moved to Trash'),
                      +r.f.is_todo > 0 && text(+r.f.todo_completed ? 'Completed' : 'To-do'),
                      value
                          ? comparison(value)
                          : text(links(r).length ? 'Contains linked items' : 'Empty note'),
                  ]
                : text(original ? 'Server version unavailable' : 'Deleted on the server'),
            choices.includes(key) &&
                el(
                    'div',
                    'versionAction',
                    button(action, () => choose(key)),
                    el('small', '', hint),
                ),
        );
    }
    async function choose(choice, preview) {
        if (busy || autoRunning || locked) throw Error('Wait for sync to finish, then review again.');
        await lib.resolveConflict(original, copy, choice, preview);
        close();
        refresh();
        if (choice !== 'server' && prefs.upload && prefs.connected) await sync();
        if (!sheet.open && !locked && !document.hidden) {
            if (lib.syncQueue().conflicts || prefs.error) recovery();
            else
                toast(
                    choice === 'delete'
                        ? 'Both versions moved to Trash'
                        : 'Conflict resolved · ' + syncLabel(),
                );
        }
    }
    function previewMerge() {
        let merged = mergePreview(original, copy);
        if (!merged) {
            const { sections } = mergeSections([copy, original]);
            merged = {
                title: copy.title,
                body: sections.join('<hr>'),
                f: { markup_language: '2' },
                overlap: true,
            };
        }
        const title = field('Merged title', merged.title);
        modal(
            'Review merge',
            text(
                merged.overlap
                    ? 'These edits overlap. Both versions are included in one note for review.'
                    : 'The changes fit together. Review the combined text before saving.',
            ),
            title,
            ['is_todo', 'todo_due', 'todo_completed'].some(
                (key) =>
                    copy.f[key] !== original.f[key] &&
                    (!copy.ancestor || copy.ancestor.f[key] !== original.f[key]),
            ) && text('Server task details are kept when both versions changed them.'),
            el(
                'div',
                'mergePreview',
                plain(merged) || (links(merged).length ? 'Contains linked items' : 'Empty note'),
            ),
            card(
                button('Save merge', () => choose('merge', { ...merged, title: title.value })),
                button('Back to versions', () => conflict(copy)),
            ),
        );
    }
    modal(
        'Resolve conflict',
        sameTitle && el('h2', 'conflictTitle', label),
        canSee &&
            localText === serverText &&
            text('The visible text matches. Check the title, formatting and note details.'),
        copy.merge && text('Waiting for the previous merge to finish syncing.'),
        copy.merge &&
            button('Open merged note', () => {
                close();
                return openNote(lib.get(copy.merge.id));
            }),
        !copy.merge &&
            !choices.length &&
            text('Close the note and finish syncing before choosing a version.'),
        el('div', 'versionGrid', version(true), version(false)),
        choices.includes('merge') &&
            card(
                button(
                    'Attempt to merge',
                    previewMerge,
                    'mergeAction',
                    el(
                        'span',
                        '',
                        el('strong', '', 'Attempt to merge'),
                        el('small', '', 'Preview the combined note before saving'),
                    ),
                    icon('right'),
                ),
            ),
        card(
            !copy.merge &&
                !shared(copy) &&
                button('Keep both', async () => {
                    if (
                        busy ||
                        autoRunning ||
                        locked ||
                        lib.get(copy.id) !== copy ||
                        lib.get(copy.conflict) !== original ||
                        !lib.writable(lib.get(copy.f.parent_id)) ||
                        !lib.visible(copy) ||
                        lib.draft(copy)
                    )
                        throw Error('Review the versions in a writable notebook first.');
                    const saved = make(
                        1,
                        recoveredTitle(label),
                        { parent_id: copy.f.parent_id, markup_language: copy.f.markup_language || '1' },
                        copy.body,
                    );
                    const changes = lib.protected(copy) ? { locked: [...prefs.locked, saved.id] } : {};
                    await lib.save(
                        saved,
                        { id: copy.id, remove: true },
                        ...(changes.locked ? [{ ...prefs, ...changes }] : []),
                    );
                    Object.assign(prefs, changes);
                    close();
                    refresh();
                }),
            choices.includes('delete') &&
                button(
                    'Delete both',
                    () =>
                        confirmAction(
                            'Move both versions to Trash?',
                            'The server note will move to Trash on sync. The local copy stays recoverable in Trash.',
                            'Move both to Trash',
                            () => choose('delete'),
                        ),
                    'danger',
                ),
            button('Back to recovery', recovery),
        ),
    );
}
async function clearIssue(id) {
    const row = lib.get(id);
    if (!row?.dirty || !lib.writable(row)) throw Error('This item is protected or read-only.');
    const clean = (text) => text.replaceAll('\0', '');
    await lib.save(edit(row, { title: clean(row.title), body: clean(row.body) }));
    close();
    await sync();
}
function uploadOptions(row) {
    if (!row?.dirty || row.type !== 1 || !lib.writable(row)) return null;
    function recover(draft) {
        const label = draft ? 'Keep local draft and restore server version' : 'Sync edits as a new note';
        return button(label, () =>
            confirmAction(
                label + '?',
                draft
                    ? 'Keep your edits in Conflicts and restore the unchanged server copy.'
                    : 'Existing links will point to the original. A recovered copy will sync separately.',
                'Continue',
                async () => {
                    if (busy || autoRunning || locked) throw Error('Wait for sync to finish and try again.');
                    busy = true;
                    try {
                        await verifyTarget();
                        const reply = await server('read', { id: row.id });
                        if (reply.status !== 200 || locked)
                            throw Error('Could not verify the original. No changes made.');
                        await lib.recoverUpload(row, reply.body, draft);
                    } finally {
                        busy = false;
                    }
                    close();
                    refresh();
                    await sync();
                },
            ),
        );
    }
    const canCopy = row.base && !shared(row) && !lib.protected(row);
    return el(
        'div',
        '',
        button(row.paused ? 'Resume and sync' : 'Pause retries', async () => {
            if (busy || autoRunning || lib.get(row.id) !== row) throw Error('Refresh and try again.');
            await lib.save({ ...row, paused: !row.paused });
            if (row.paused) {
                close();
                await sync();
            } else recovery();
        }),
        button('Clear error and resync', () =>
            confirmAction(
                'Retry this note?',
                'Keep the note ID, remove invalid null characters and check for conflicting server edits.',
                'Retry',
                () => clearIssue(row.id),
            ),
        ),
        canCopy && recover(false),
        canCopy && recover(true),
    );
}
function organizationRecovery(row, issue) {
    modal(
        'Organization settings',
        text('Quick Access, pins, notebook order and covers sync separately from your notes.'),
        issue && text(issue.message),
        text(
            'Repair checks the server and keeps the newest change for each setting. If the record is missing, it creates a new private settings record. Your notes stay in place.',
        ),
        card(
            !prefs.connected
                ? button('Connect to server', connection)
                : !prefs.upload
                  ? uploadControl()
                  : button('Repair and sync', async () => {
                        if (autoRunning || busy || locked)
                            throw Error('Wait for sync to finish and try again.');
                        if (prefs.encrypted && !keyring) return encryptionPrompt();
                        busy = true;
                        try {
                            await server('info');
                            const reply = await server('read', { id: row.id });
                            if (locked || !prefs.connected || !prefs.upload) return;
                            await lib.repairOrganization(row, reply);
                        } finally {
                            busy = false;
                        }
                        close();
                        refresh();
                        await sync();
                        if (!sheet.open && !locked && !document.hidden) recovery();
                    }),
            button('Back to recovery', recovery),
        ),
    );
}
function organizationButton(row, issue) {
    return button(
        issue ? 'Review organization settings' : 'Organization settings',
        () => organizationRecovery(row, issue || prefs.issues?.find((i) => i.id === row.id)),
        'organizationIssue',
        el(
            'span',
            '',
            el('strong', '', 'Organization settings'),
            issue && el('small', '', issue.message),
            issue?.time && el('small', '', new Date(issue.time).toLocaleString()),
        ),
        icon('right'),
    );
}
function recovery() {
    const queue = [...lib.rows.values()].filter((n) => n.dirty && !n.conflict);
    const conflicts = lib.all(1).filter((r) => r.conflict && lib.visible(r));
    modal(
        'Sync and recovery',
        el('p', 'syncSummary', syncLabel()),
        offlineRecovery && text('Offline recovery mode. Restart normally to resume sync.'),
        autoRunning && el('p','liveTransfer',transferMessage()),
        prefs.connected && prefs.retryAt > Date.now() && text('Next automatic retry after ' + new Date(prefs.retryAt).toLocaleTimeString()),
        prefs.removalReview && card(
            text('Server removals are paused. ' + prefs.removalReview.count + ' items would be affected.'),
            button('Review server removals', reviewRemovals)),
        card(button('Library health and recovery copies', () => healthPanel())),
        conflicts.length > 0 &&
            card(
                ...conflicts.map((r) =>
                    button(
                        nameOf(r),
                        () => conflict(r),
                        '',
                        el('span', '', nameOf(r)),
                        el('strong', '', 'Resolve'),
                        icon('right'),
                    ),
                ),
            ),
        conflicts.length < lib.syncQueue().conflicts &&
            (prefs.locked.length && !lib.unlocked
                ? card(
                      button('Unlock protected items', async () => {
                          await unlock();
                          if (lib.unlocked) recovery();
                      }),
                  )
                : text('Some versions are unavailable. Sync to refresh notebook access.')),
        !initialSync.hidden &&
            card(
                text('Initial sync'),
                el('span', 'syncPhase', initialSync.querySelector('.syncPhase').textContent),
                el('span', 'syncTotals', initialSync.querySelector('.syncTotals').textContent),
                text('The bar tracks one batch at a time. You can open notes as they arrive.'),
            ),
        prefs.connected &&
            !prefs.upload &&
            text('Local changes stay on this device until you enable uploads.'),
        prefs.connected && prefs.error && text(prefs.error),
        prefs.connected &&
            prefs.upload &&
            prefs.lastFullSync &&
            text('Last full sync ' + new Date(prefs.lastFullSync).toLocaleString()),
        prefs.connected &&
            !prefs.upload &&
            prefs.lastDownloadCheck &&
            text('Last download check ' + new Date(prefs.lastDownloadCheck).toLocaleString()),
        text(queue.length + ' waiting · ' + lib.syncQueue().conflicts + ' local conflicts'),
        prefs.connected && !autoRunning && card(uploadControl()),
        card(
            prefs.encrypted &&
                button(keyring ? 'Lock encryption keys' : 'Unlock notes', () => {
                    if (keyring) {
                        keyring = null;
                        close();
                    } else encryptionPrompt();
                }),
            button('Retry sync', async () => {
                close();
                await sync();
            }),
            button('Sync settings', connection),
        ),
        ...(prefs.issues || []).map((i) => {
            const row = lib.get(i.id);
            if (catalog(row)) return card(organizationButton(row, i));
            return card(
                text((lib.visible(row) ? nameOf(row) : 'Protected item') + ' · ' + i.message),
                i.time && text(new Date(i.time).toLocaleString()),
                uploadOptions(row),
            );
        }),
        ...lib
            .all(1)
            .filter((r) => lib.draft(r))
            .map((r) => card(button('Markdown draft · ' + nameOf(r), () => markdownSource(r)))),

        queue.length > 0 && el('h3', '', 'Waiting to upload'),
        queue.length > 0 &&
            card(
                ...queue.filter(catalog).map((row) => organizationButton(row)),
                ...queue
                    .filter((r) => !catalog(r) && (r.type !== 1 || !lib.visible(r)))
                    .map((r) => text(lib.visible(r) ? nameOf(r) : 'Other pending item')),
                ...queue
                    .filter((r) => r.type === 1 && lib.visible(r))
                    .map((r) =>
                        button((r.paused ? 'Paused · ' : '') + nameOf(r), () => {
                            modal(
                                nameOf(r),
                                card(
                                    button('Open note', () => {
                                        close();
                                        return openNote(r);
                                    }),
                                    uploadOptions(r),
                                    button('Back to recovery', recovery),
                                ),
                            );
                        }),
                    ),
            ),
    );
}
function syncLabel() {
    if (!prefs.connected) return 'Sync off';
    if (autoRunning) return prefs.upload ? 'Syncing…' : 'Syncing… · Download only';
    const { waiting, paused, conflicts } = lib.syncQueue();
    const count = waiting ? ' · ' + waiting + ' waiting' : '';
    if (prefs.encrypted && !keyring) return 'Unlock to sync' + count;
    if (prefs.error) return 'Sync paused' + count;
    if (conflicts) return 'Review conflicts' + count;
    if (!prefs.upload) return 'Download only' + count;
    if (paused) return 'Uploads paused' + count;
    if (waiting) return waiting + ' waiting to upload';
    return prefs.lastFullSync ? 'Synced' : 'Ready to sync';
}
// The server exposes batch sizes, never a library-wide denominator.
const initialSync = $('#initialSync');
initialSync.onclick = safe(recovery);
function countSyncedNotes() {
    let notes = 0,
        books = 0;
    for (const row of lib.rows.values()) {
        if (!row.base || row.removed || row.conflict || +row.f.deleted_time) continue;
        if (row.type === 1) notes++;
        if (row.type === 2 && !catalog(row) && !templates(row)) books++;
    }
    const totals =
        notes.toLocaleString() +
        (notes === 1 ? ' note' : ' notes') +
        ' · ' +
        books.toLocaleString() +
        (books === 1 ? ' notebook' : ' notebooks') +
        ' on device';
    for (const label of document.querySelectorAll('.syncTotals')) label.textContent = totals;
}
function showSyncPhase(phase, done, total) {
    initialSync.hidden = false;
    const label = total ? phase + ' · ' + done + ' of ' + total + ' items' : phase;
    for (const entry of document.querySelectorAll('.syncPhase')) entry.textContent = label;
    const bar = initialSync.querySelector('progress');
    if (total) {
        bar.max = total;
        bar.value = done;
    } else bar.removeAttribute('value');
}
function syncIndicator() {
    if (jobArgs) return;
    document.body.classList.toggle('syncing', autoRunning);
    for (const label of document.querySelectorAll('.syncStatus')) label.textContent = syncLabel();
}
let pendingRefresh = false;
function refreshSyncPage() {
    if (jobArgs) return;
    pendingRefresh = true;
    if (locked || document.hidden || sheet.open) return;
    // Searching and writing should keep their original DOM nodes and caret.
    // An open list can redraw just the results under its search field.
    const active = document.activeElement;
    if (active?.matches('.search input')) {
        active.oninput();
    } else {
        const rail = $('.railRows'),
            column = $('.listRows');
        const top = rail.scrollTop,
            listTop = column.scrollTop;
        refresh();
        rail.scrollTop = top;
        column.reach?.(listTop);
        column.scrollTop = listTop;
    }
    pendingRefresh = false;
}
function resumeSyncView() {
    if (needsSync && !autoRunning && !locked && !document.hidden && !sheet.open) scheduleSync(300);
    if (pendingRefresh) refreshSyncPage();
}
sheet.addEventListener('close', resumeSyncView);
document.addEventListener('visibilitychange', resumeSyncView);
async function sync() {
    if (autoRunning) return recovery();
    if (busy || locked) return;
    if (!prefs.connected) return connection();
    await automatic(false, true);
}
async function unlock() {
    if (!(await native('unlock'))) return;
    lib.unlocked = true;
    locked = false;
    render();
    await waiting();
}
function lockScreen() {
    split();
    close();
    nav.hidden = writer.hidden = true;
    library.hidden = false;
    library.replaceChildren(
        el('div', 'empty', icon('lock'), el('h2', '', 'LotsOfNotes'), button('Unlock', unlock)),
    );
}
function leave() {
    window.LotsMedia?.cancel();
    if (prefs.backgroundSync && prefs.connected)
        flush()
            .then(() => { if (checkDue()) return automatic(true); })
            .catch(() => {});
    if (!lib.unlocked && !prefs.appLock) return;
    native('stopAudio').catch(()=>{});
    lib.unlocked = false;
    locked = !!prefs.appLock;
    close();
    stack = [];
    current = { scope: 'home', query: '' };
    phoneWriter.clear();
    position = null;
    $('#toast').hidden = true;
    render();
}
async function waiting() {
    if (checkDue()) scheduleSync(700);
    await applyTasks();
    if (delayed && !locked) {
        const action = delayed;
        delayed = null;
        await action();
    }
}
async function incomingAction(raw) {
    if (raw.length > 20100 || new TextEncoder().encode(raw).length > 20100) return;
    // WebView versions disagree on the host of a custom scheme.
    const match = raw.match(/^lotsofnotes:\/\/action(\/(?:new-note|new-notebook|filter|tag))(?:\?([^#]*))?$/);
    if (!match) return;
    const pathname = match[1],
        params = new URLSearchParams(match[2] || '');
    const param = (k) => params.get(k) || '';
    const name = Array.from(param('title')).slice(0, 255).join('');
    if (pathname === '/tag') {
        const tag = lib.all(5).find((t) => t.title === name);
        return tag ? go(tag.id) : toast('Tag unavailable');
    }
    if (pathname === '/filter') {
        const search = parseJSON(lib.org['search.' + param('id')]);
        const scope = savedScope(search.scope);
        if (search.spaceId !== prefs.space || !scope || typeof search.query !== 'string')
            return toast('Search unavailable');
        return go(scope, search.query);
    }
    const notebook = pathname === '/new-notebook',
        target = param('notebook');
    function destination() {
        if (!target) return '';
        const book = books().find((b) => b.id === target || b.title === target);
        if (!lib.writable(book) || shared(book) || lib.protected(book))
            throw Error('Choose an available private notebook.');
        return book.id;
    }
    const origin = current, space = prefs.space;
    const parent = destination(),
        title = field(notebook ? 'Notebook name' : 'Title', name),
        body = field('Text', param('text'), 'textarea');
    modal(
        notebook ? 'New notebook' : 'New note',
        text(parent ? nameOf(lib.get(parent)) : notebook ? spaceTitle() : 'Private capture destination'),
        title,
        !notebook && body,
        card(
            button('Create', async () => {
                if (locked || busy || destination() !== parent) throw Error('Review the destination again.');
                await flush();
                if (locked || busy || origin !== current || space !== prefs.space || destination() !== parent)
                    throw Error('Review the destination again.');
                if (notebook) {
                    const book = await lib.notebook(title.value, parent);
                    close();
                    return go(book.id);
                }
                const html = body.value
                    .split(/\r?\n/)
                    .map((s) => el('p', '', s).outerHTML)
                    .join('');
                const target = parent || (await privateDestination());
                if (locked || busy || origin !== current || space !== prefs.space || destination() !== parent)
                    throw Error('Review the destination again.');
                const row = await lib.note(target, title.value, html, 2);
                close();
                await openNote(row);
            }),
            button('Cancel', close),
        ),
    );
}
async function link(url) {
    if (locked) {
        delayed = () => link(url);
        return;
    }
    const match = url.match(/^lotsofnotes:\/\/(note|notebook)\/([a-f0-9]{32})$/i);
    if (match) {
        const r = lib.get(match[2]);
        if (!r || r.type !== (match[1] === 'note' ? 1 : 2)) return toast('Item unavailable');
        if (lib.protected(r) && !lib.unlocked) await unlock();
        if (!lib.visible(r)) return;
        await lib.configure({ space: lib.space(r) });
        return r.type === 1 ? openNote(r) : go(r.id);
    }
    if (url.startsWith('lotsofnotes://action/')) return incomingAction(url);
    if (url === 'lotsofnotes://capture/quick-access') return go('quick');
    if (url === 'lotsofnotes://capture/all') return go('all');
    if (/^lotsofnotes:\/\/capture\/(new|checklist|photos|camera|drawing|scan)$/.test(url)) {
        const origin = current;
        await flush();
        if (locked || busy || current !== origin) return;
        const r = lib.get(current.scope);
        if (r?.type !== 2 || shared(r) || lib.protected(r) || !lib.writable(r)) {
            stack = [];
            current = { scope: 'home', query: '' };
            render();
        }
    }
    if (url === 'lotsofnotes://capture/widgets') return widgetSettings();
    if (url === 'lotsofnotes://capture/new') return create();
    if (url === 'lotsofnotes://capture/search') {
        await go('all');
        $('.search input')?.focus();
        return;
    }
    if (url === 'lotsofnotes://capture/drawing') return drawing(true);
    if (url === 'lotsofnotes://capture/photos') return pick('photo', true);
    if (url === 'lotsofnotes://capture/scan') return scanner(true);
    if (url === 'lotsofnotes://capture/camera') return camera(false, true);
    if (url === 'lotsofnotes://capture/checklist') return create('check');
}
window.mobile = {
    reply(id, value, error) {
        const handler = callbacks.get(id);
        if (!handler) return;
        callbacks.delete(id);
        if (error) handler.reject(Error(error));
        else handler.resolve(value);
    },
    job: runJob,
    alert: problem,
    link: safe(link),
    shared: safe(sharedIntent),
    back: safe(back),
    pause: safe(flush),
    leave,
    resume: safe(waiting),
};
let originY;
library.addEventListener(
    'touchstart',
    (e) => (originY = library.scrollTop === 0 ? e.touches[0]?.clientY : null),
    { passive: true },
);
library.addEventListener(
    'touchend',
    (e) => {
        if (originY != null && e.changedTouches[0].clientY - originY > 105 && !sheet.open) safe(sync)();
        originY = null;
    },
    { passive: true },
);
document.addEventListener(
    'click',
    (event) => {
        if (busy && event.target.closest('#nav,#library,#rail,#column')) {
            event.preventDefault();
            event.stopImmediatePropagation();
            toast('Finishing sync…');
        }
    },
    true,
);
sheet.oncancel = (e) => {
    e.preventDefault();
    close();
};
document.addEventListener('keydown', (e) => {
    if (sheet.open || locked) return;
    if (e.key === 'Escape' && nav.hidden) {
        nav.hidden = false;
        return;
    }
    if (e.ctrlKey && e.key === 'n') {
        e.preventDefault();
        safe(() => create())();
    }
});
writer.addEventListener('dblclick', () => (nav.hidden = false));
matchMedia('(prefers-color-scheme: dark)').onchange = appearance;
(async () => {
    await lib.init();
    locked = !!prefs.appLock;
    lib.editing = (id) => current.note === id;
    if (jobArgs) {
        await runJob(+jobArgs[1], jobArgs[2] === '5102');
        return;
    }
    // Android lists aliases such as "arial" in lowercase. Families match in any case.
    const generic = new Set(['serif', 'monospace', 'cursive', 'fantasy', 'casual']);
    window.LotsFonts.set((await native('fontFamilies').catch(() => ['sans-serif','serif','monospace','cursive']))
        .map((name) => generic.has(name) || name.includes('-') ? name : name.replace(/(^| )[a-z]/g, (c) => c.toUpperCase())));
    // Housekeeping must never keep the library from opening.
    try { dropPicked(); } catch {}
    let timer;
    lib.onSave = (items) => {
        if (lib.recordingAttempt) return;
        if (items.some((r) => r.id !== 'settings') && !autoRunning) syncIndicator();
        if (!busy && prefs.upload && items.some((r) => r.dirty && !r.paused && !r.conflict)) scheduleSync();
        if (!prefs.widgets?.length) return;
        if (
            !items.some(
                (r) =>
                    r.id === 'settings' ||
                    r.type === 2 ||
                    r.type === 6 ||
                    r.remove ||
                    prefs.widgets.includes(r.id),
            )
        )
            return;
        clearTimeout(timer);
        timer = setTimeout(safe(snapshots), 120);
    };
    appearance();
    render();
    if (!offlineRecovery) await applyTasks();
    await native('ready');
    if (offlineRecovery) {
        toast('Offline recovery mode · Restart normally to resume sync');
        return;
    }
    if (!locked && lib.all(1).some(r => r.history?.some(h => h.recovered)))
        toast('Recovered edits are available in note history.');
    await native('schedule', { enabled: prefs.backgroundSync });
    if (checkDue()) scheduleSync(1200);
    setInterval(() => {
        if (!document.hidden && !locked && !sheet.open) {
            if (checkDue()) scheduleSync(50);
            safe(maintain)();
        }
    }, 300000);
})().catch((e) =>
    jobArgs
        ? native('jobDone', { token: +jobArgs[1], retry: true })
        : problem('Could not open the library. ' + e.message),
);

let keyring = null;
class UnlockNeeded extends Error {}
function encryptionPrompt() {
    const fieldPass = field('Master password', '', 'password');
    modal(
        'Unlock notes',
        text(
            'Unlock your personal Joplin keys on this device. The encryption password is not saved or sent to the server.',
        ),
        fieldPass,
        card(
            button('Unlock', async () => {
                const info = JSON.parse(checked(await requestServer('info')).body);
                try {
                    keyring = await JED.unlock(info, fieldPass.value);
                } catch {
                    throw Error(
                        'Could not unlock all active personal keys. Check the master password and key methods.',
                    );
                } finally {
                    fieldPass.value = '';
                }
                close();
                await sync();
            }),
        ),
    );
}
async function transformFile(id, size, ring, inbound, repair = false) {
    const handle = await native('temporary');
    let output;
    try {
        let result;
        if (inbound) {
            result = checked(await requestServer('binary', { id, handle }));
            output = await native('temporary');
        } else output = handle;
        const source = { size: inbound ? result.size : size };
        source.read = async (offset, length) =>
            JED.bytes(
                await native('range', {
                    ...(inbound ? { handle } : { id }),
                    offset,
                    length,
                    size: source.size,
                }),
            );
        await ring.file(
            source,
            async (chunk) => {
                if (keyring !== ring) throw new UnlockNeeded('Unlock notes to continue.');
                await native('append', { handle: output, chunk: JED.b64(chunk) });
            },
            inbound,
        );
        if (!inbound) {
            await verifyTarget();
            return await requestServer('attach', { id, handle, create: true });
        }
        await native('commit', { handle: output, id, size, repair });
        return result;
    } finally {
        await native('discard', { handle });
        if (output && output !== handle) await native('discard', { handle: output });
    }
}
async function verifyTarget(setup = false) {
    const result = await requestServer('info');
    // The sync pass sets up a new, empty account.
    if (setup && result.status === 404 && !prefs.encrypted) return result;
    const info = JSON.parse(checked(result).body);
    if (info.version !== 3 || typeof info.e2ee?.value !== 'boolean')
        throw Error('This server requires a different sync format.');
    if (prefs.encrypted && !info.e2ee.value)
        throw Error('Server encryption was disabled. Sync stopped to prevent sending readable notes.');
    if (info.e2ee.value) {
        if (!prefs.encrypted) await lib.configure({ encrypted: true });
        if (!keyring?.matches(info)) {
            keyring = null;
            throw new UnlockNeeded('Unlock notes to continue syncing.');
        }
    }
    return result;
}
async function server(action, data = {}) {
    if (action === 'info') return verifyTarget(true);
    if (['attach', 'write', 'binary', 'delete'].includes(action)) await verifyTarget();
    if (!prefs.encrypted || !['attach', 'binary', 'read', 'write'].includes(action))
        return requestServer(action, data);
    const ring = keyring;
    if (!ring) throw new UnlockNeeded('Unlock notes to sync.');
    if (action === 'attach') return transformFile(data.id, +lib.get(data.id).f.size, ring, false);
    if (action === 'binary')
        return +lib.get(data.id).f.encryption_blob_encrypted
            ? transformFile(data.id, data.size, ring, true, data.repair)
            : requestServer(action, data);
    if (action === 'read') {
        const result = await requestServer(action, data);
        if (result.status !== 200) return result;
        let outer, inner;
        try {
            outer = decode(result.body, data.id, true);
            if (!+outer.f.encryption_applied) return result;
            if (outer.f.share_id) throw Error('Encrypted shared items require Joplin.');
            inner = decode(await ring.string(outer.f.encryption_cipher_text, true), data.id);
            if (inner.type !== outer.type || inner.f.share_id) throw Error('Invalid encrypted metadata.');
        } catch (error) {
            // Only this item is affected while the unlocked keys are current.
            if (keyring !== ring) throw new UnlockNeeded('Unlock notes to continue.');
            throw Object.assign(Error(error.message || 'This item could not be decrypted.'), { item: true });
        }
        if (outer.f.updated_time) inner.f.updated_time = outer.f.updated_time;
        if (+outer.f.is_locked) inner.f.is_locked = '1';
        result.body = encode(inner);
        return result;
    }
    const inner = decode(data.body, data.id);
    if (inner.f.share_id) throw Error('Encrypted shares are read-only.');
    if (inner.type === 4) inner.f.encryption_blob_encrypted = '1';
    const f = { encryption_applied: '1', encryption_cipher_text: await ring.string(encode(inner), false) };
    for (const key of [
        'note_id',
        'tag_id',
        'parent_id',
        'share_id',
        'updated_time',
        'deleted_time',
        'is_locked',
        'extracted_resource_ids',
    ])
        if (inner.f[key] != null) f[key] = inner.f[key];
    if (keyring !== ring) throw new UnlockNeeded('Unlock notes to continue.');
    return requestServer(action, {
        ...data,
        body: encode({ type: inner.type, id: inner.id, f, title: '', body: '' }),
    });
}
server.identity = () => requestServer('identity');
server.unlocked = () => !!keyring;

async function finishTask(r, index) {
    if (r !== lib.get(r.id) || !lib.writable(r)) throw Error('The task changed or is read-only.');
    if (lib.draft(r)) throw Error('Review the Markdown draft before changing tasks.');
    if (index === -1) await lib.save(edit(r, {}, { todo_completed: String(Date.now()) }));
    else {
        const body = toggleBody(r, new Map([[index, true]]));
        await lib.change(r.id, r.title, body, +r.f.markup_language || 1);
    }
    refresh();
}
function searchScope() {
    const item = lib.get(current.scope);
    return item?.type === 2 ? 'book:' + item.id : item?.type === 5 ? 'tag:' + item.title : current.scope;
}
function smartForm(existing,initial='',scope=null) {
    const name=field('Name',existing?.name || initial);
    const rules=field('All words and filters',existing?.query || initial);
    const spaceId=prefs.space;
    modal(existing?'Edit smart notebook':'New smart notebook',name,rules,
        text('Updates automatically. Combine words with tag:work, is:today, is:pinned, is:untagged, is:task or has:attachment.'),
        card(button('Save',async()=>{
            if (!rules.value.trim() || !name.value.trim() || prefs.space!==spaceId) throw Error('Enter a name and rules in the same space.');
            const id=existing?.id || uid();
            await saveSearch('search.'+id,{name:name.value.trim(),query:rules.value.trim(),id,spaceId,scope:existing?.scope ?? scope});
            close(); render();
        })));
}
function saveSearch(key, search) {
    if (search.scope==='all') delete search.scope;
    const normalize = (s) => String(s).trim().normalize('NFC').toLowerCase();
    for (const [k, v] of Object.entries(lib.org)) {
        if (k === key || !k.startsWith('search.')) continue;
        const old = parseJSON(v);
        if (old.spaceId === search.spaceId && normalize(old.name) === normalize(search.name))
            throw Error('A search with that name already exists in this space.');
    }
    return setOrg(key, JSON.stringify(search));
}
function savedScope(saved) {
    if (saved == null || saved === '') return 'all';
    if (typeof saved !== 'string') return null;
    if (identifier.test(saved)) {
        const row = lib.get(saved);
        if (row?.type === 2) return books().find(b => b.id === saved)?.id;
        return row?.type === 5 && lib.visible(row) ? saved : null;
    }
    if (saved.startsWith('book:')) return books().find((b) => b.id === saved.slice(5))?.id;
    if (saved.startsWith('tag:')) return lib.all(5).find((t) => t.title === saved.slice(4))?.id;
    return Object.hasOwn(scopeTitles, saved) ? saved : null;
}
const filters = {
    'has:attachment': ['Attachments', (r) => links(r).some((id) => lib.get(id)?.type === 4)],
    'is:task': ['Open tasks', (r) => pendingTasks(r).length > 0],
    'is:conflict': ['Conflicts', (r) => !!r.conflict],
    'is:pending': ['Waiting to upload', (r) => !!r.dirty],
    'is:uncategorized': ['Inbox only', (r) => { const home = lib.get(r.f.parent_id); return !!home && personalInbox(home); }],
    'is:today': ['Today', (r) => date(editedAt(r)) === date(Date.now())],
    'is:untagged': ['Untagged', (r) => lib.tags(r.id).length === 0],
    'is:pinned': ['Pinned', pinned],
    'is:starred': ['Quick Access', starred],
    'is:published': ['Published', (r) => lib.org['published.' + r.id] === '1'],
};
function searchFilters() {
    menu(
        'Search filters',
        Object.entries(filters).map(([k, [title]]) => [
            title,
            () => {
                current.query = LotsSearches.toggle(current.query,k);
                render();
            },
        ]),
    );
}
function batch() {
    const all = results().filter((r) => r.type === 1 && lib.writable(r));
    const selected = new Set();
    const selection = card();
    function draw() {
        selection.replaceChildren(
            ...all.map((r) => {
                const b = field(nameOf(r), '', 'checkbox');
                b.checked = selected.has(r);
                b.onchange = () => (b.checked ? selected.add(r) : selected.delete(r));
                return el('label', 'setting', nameOf(r), b);
            }),
        );
    }
    function rows(forMove = false) {
        if (!forMove && [...selected].some(shared)) throw Error('Select only private notes for this action.');
        if (!selected.size) throw Error('Select notes first.');
        if ([...selected].some((r) => r !== lib.get(r.id) || !lib.writable(r)))
            throw Error('The selection changed. Select notes again.');
        return [...selected];
    }
    draw();
    modal(
        'Select notes',
        card(
            button('Select all', () => {
                all.forEach((r) => selected.add(r));
                draw();
            }),
            button('Move to notebook', () =>
                chooseBook('Move to notebook', parent_id => moveNotes(rows(true),parent_id), undefined, {allowShared:true}),
            ),
            button('Add tag', () =>
                ask('Add tag', 'Tag', async (t) => {
                    for (const r of rows()) await lib.tag(r.id, t);
                    refresh();
                }),
            ),
            button('Merge notes', () =>
                ask('Merge notes', 'New title', (title) => mergeSelected(rows(), title), 'Merged note'),
            ),
            button('Export selected', () => exportSelection(rows())),
            button(
                'Move to Trash',
                () =>
                    confirmAction('Move to Trash?', rows().length + ' notes', 'Move to Trash', async () => {
                        await moveToTrash(rows());
                        refresh();
                    }),
                'danger',
            ),
        ),
        selection,
    );
}
async function keepOffline(r, retry = false) {
    if (!retry) await lib.configure({ offline: [...new Set([...(prefs.offline || []), r.id])] });
    const coverage=offlineCoverage([r.id]);
    const subset =
        r.type === 1
            ? [r]
            : lib.all(1).filter((n) => lib.visible(n) && !lib.trash(n) && coverage.has(n.id));
    const ids = new Set(subset.flatMap(links).filter((id) => lib.get(id)?.type === 4));
    let i = 0, failed = 0;
    for (const id of ids) {
        if (locked || !lib.visible(r)) return;
        if (!prefs.offline?.includes(r.id)) return;
        try { await ensureLocal(lib.get(id)); } catch { failed++; continue; }
        if (!retry) toast('Saved ' + ++i + ' of ' + ids.size);
    }
    if(failed) throw Error(failed+' of '+ids.size+' files unavailable. The next sync will retry.');
    if (!retry) toast(ids.size+' files available offline');
}

// The note owns two-finger zoom. Keep the toolbar and app navigation fixed.
let notePinch;
writer.addEventListener('touchstart', event => {
    notePinch = null;
    if (event.touches.length !== 2 || !current.note || !event.target.closest('.lon-page-scroll') ||
        event.target.closest('.lon-photo-resize,.lon-file-grip')) return;
    const [a,b] = event.touches;
    const distance = Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
    if (!distance) return;
    event.preventDefault();
    notePinch = { distance, generation };
    phoneWriter.zoom({ session:generation, action:'start', x:(a.clientX+b.clientX)/2, y:(a.clientY+b.clientY)/2 });
}, { passive:false });
writer.addEventListener('touchmove', event => {
    if (event.touches.length !== 2 || notePinch?.generation !== generation || !notePinch) return;
    event.preventDefault();
    const [a,b] = event.touches;
    phoneWriter.zoom({ session:generation, action:'pinch',
        scale:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY) / notePinch.distance });
}, { passive:false });
for (const type of ['touchend','touchcancel']) writer.addEventListener(type, () => { notePinch = null; });

// Chromium may refocus a contenteditable ancestor before the iOS touchend
// handler replays the control click. Leave scroll, drag and select native.
writer.addEventListener(
    'pointerdown',
    (event) => {
        if (
            !event.target.closest('[data-lon-attachment-ui],input[type=checkbox]') ||
            event.target.closest('select,.lon-file-grip,.lon-photo-resize')
        )
            return;
        event.preventDefault();
        if (writer.contains(document.activeElement)) document.activeElement.blur();
    },
    true,
);
