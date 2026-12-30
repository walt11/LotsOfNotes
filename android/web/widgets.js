'use strict';
function eligible(r) {
    return (
        !prefs.appLock &&
        r?.type === 1 &&
        lib.writable(r) &&
        !shared(r) &&
        !lib.protected(r) &&
        !r.conflict &&
        !lib.draft(r) &&
        !templates(lib.get(r.f.parent_id))
    );
}
function widgetSettings() {
    const allowed = new Set(prefs.widgets || []);
    const rows = notes().filter(eligible);
    if (prefs.appLock) return modal('Widgets', text('App lock hides all widget content.'));
    const search = field('Search notes and notebooks', '', 'search'),
        only = field('Allowed only', '', 'checkbox'),
        list = card(),
        summary = text('');
    const enabled = field('Show notes on Home Screen', '', 'checkbox');
    enabled.checked = prefs.showWidgets !== false;
    enabled.onchange = safe(async () => {
        await lib.configure({ showWidgets: enabled.checked });
        await snapshots();
    });
    const filter = el('select');
    filter.setAttribute('aria-label', 'Recent notes list');
    for (const [value, label] of [
        ['all', 'All allowed notes'],
        ['pinned', 'Pinned'],
        ['starred', 'Quick Access'],
        ...books()
            .filter((b) => !shared(b) && !lib.protected(b))
            .map((b) => ['book.' + b.id, nameOf(b)]),
        ...lib.all(5).map((t) => ['tag.' + t.id, '#' + t.title]),
    ])
        filter.append(new Option(label, value));
    filter.value = prefs.recentScope || 'all';
    filter.onchange = safe(async () => {
        await lib.configure({ recentScope: filter.value });
        await snapshots();
    });
    function renderChoices() {
        const q = search.value.toLowerCase().trim();
        const selected = lib.get(prefs.widgetDefault);
        summary.textContent =
            'Default note · ' + (eligible(selected) && allowed.has(selected.id) ? nameOf(selected) : 'None');
        list.replaceChildren();
        for (const r of rows) {
            const label = nameOf(r) + ' · ' + nameOf(lib.get(r.f.parent_id));
            if ((only.checked && !allowed.has(r.id)) || !label.toLowerCase().includes(q)) continue;
            const check = field(label, '', 'checkbox');
            check.checked = allowed.has(r.id);
            check.onchange = safe(async () => {
                if (check.checked) allowed.add(r.id);
                else allowed.delete(r.id);
                const primary = allowed.has(prefs.widgetDefault)
                    ? prefs.widgetDefault
                    : allowed.size === 1 && check.checked
                      ? r.id
                      : '';
                await lib.configure({ widgets: [...allowed], widgetDefault: primary });
                await snapshots();
                renderChoices();
            });
            list.append(el('label', 'setting', label, check));
            if (check.checked && r.id !== prefs.widgetDefault)
                list.append(
                    button('Use as default', async () => {
                        await lib.configure({ widgetDefault: r.id });
                        await snapshots();
                        renderChoices();
                    }),
                );
        }
        if (!list.children.length) list.append(text('No matching private notes in this space.'));
    }
    search.oninput = only.onchange = renderChoices;
    renderChoices();
    modal(
        'Widgets',
        text(
            'Allow private notes on the Home Screen. Long-press each widget to choose its note, size, title and task visibility. Tap a checkbox to toggle it or the text to open the note.',
        ),
        card(
            el('label', 'setting', 'Show notes on Home Screen', enabled),
            el('label', 'setting', 'Recent notes list', filter),
        ),
        summary,
        search,
        el('label', 'setting', 'Allowed only', only),
        list,
    );
}
function taskLabel(box) {
    const label = box.closest('li')?.cloneNode(true);
    label?.querySelectorAll('ul,ol').forEach(child => child.remove());
    return label?.textContent.trim() || 'Task';
}
const taskCache = new WeakMap();
function pendingTasks(r) {
    const cached = taskCache.get(r);
    if (cached) return cached;
    const tasks = [];
    if (+r.f.is_todo && !+r.f.todo_completed) tasks.push({ index: -1, text: nameOf(r) });
    if (/<(?:input|li)\b|\[ \]/i.test(r.body)) {
        const html = +r.f.markup_language === 2 ? r.body : marked.parse(r.body);
        LotsEditor.previewFragment(html).querySelectorAll('input[type=checkbox]').forEach((box,index) => {
            if (!box.checked) tasks.push({index,text:taskLabel(box)});
        });
    }
    taskCache.set(r,tasks);
    return tasks;
}

function widgetLines(r) {
    const html = +r.f.markup_language === 2 ? r.body : marked.parse(r.body);
    const root = LotsEditor.previewFragment(html),
        lines = [];
    root.querySelectorAll('[data-lon-image],img,script,style').forEach((n) => n.remove());
    let remaining = 720,
        task = -1;
    function line(t, extra = {}) {
        t = t.trim().slice(0, remaining);
        if (t && lines.length < 20) {
            lines.push({ text: t, ...extra });
            remaining -= t.length;
        }
    }
    for (const node of root.childNodes) {
        if (node.nodeType !== 1) {
            line(node.textContent);
            continue;
        }
        const checks = node.matches('input[type=checkbox]') ? [node] : node.querySelectorAll('input[type=checkbox]');
        if (!checks.length) {
            if (node.matches('ol,ul')) {
                [...node.children].forEach((child, i) =>
                    line((node.matches('ol') ? String(i + 1) + '. ' : '• ') + child.textContent),
                );
            } else
                line(node.textContent, {
                    strong: node.matches('h1,h2,h3,h4,h5,h6,strong,b'),
                    code: node.matches('pre,code'),
                });
            continue;
        }
        for (const c of checks) {
            line(taskLabel(c), { task: ++task, checked: c.checked });
        }
    }
    if (lines.length > 1 && lines[0].task == null && lines[0].text.trim() === r.title.trim()) lines.shift();
    return lines;
}
let updating = Promise.resolve();
function recentWidget(r) {
    const scope = prefs.recentScope || 'all';
    if (scope === 'all') return true;
    if (scope === 'pinned') return pinned(r);
    if (scope === 'starred') return starred(r);
    if (scope.startsWith('book.')) return members(r, scope.slice(5));
    return lib.tags(r.id).some((tag) => scope === 'tag.' + tag.id);
}
function snapshots() {
    const notes = (prefs.showWidgets === false ? [] : prefs.widgets || [])
        .map((id) => lib.get(id))
        .filter(eligible)
        .sort((a, b) => b.f.updated_time - a.f.updated_time)
        .map((r) => ({
            id: r.id,
            recent: !!recentWidget(r),
            primary: r.id === prefs.widgetDefault,
            book: nameOf(lib.get(r.f.parent_id)).slice(0, 100),
            title: nameOf(r).slice(0, 180),
            version: +r.f.updated_time,
            lines: widgetLines(r),
        }));
    updating = updating.catch(() => {}).then(() => native('widgets', { notes }));
    return updating;
}
async function applyTasks() {
    if (locked) return;
    const tasks = await native('tasks');
    for (const id of new Set(Object.keys(tasks).map((k) => k.split('/')[0]))) {
        if (current.note === id) await flush();
        const r = lib.get(id);
        if (prefs.showWidgets === false || !eligible(r) || !prefs.widgets?.includes(id)) continue;
        const prefix = id + '/' + r.f.updated_time + '/';
        const relevant = Object.keys(tasks).filter((k) => k.startsWith(prefix));
        if (!relevant.length) {
            toast('A widget task changed. Review the latest note.');
            continue;
        }
        let body;
        try {
            body = toggleBody(r, new Map(relevant.map((k) => [+k.split('/')[2], tasks[k]])));
        } catch {
            toast('A widget task changed. Review the latest note.');
            continue;
        }
        if (body !== r.body) {
            await lib.change(id, r.title, body, +r.f.markup_language || 1);
            if (current.note === id) render();
        }
    }
    await native('ackTasks', tasks);
    await snapshots();
}

function toggleBody(r, changes) {
    if (+r.f.markup_language === 2) return LotsEditor.toggleTasks(r.body,changes);
    // A Markdown example in a code block can look exactly like a task.
    // Verify every visible checkbox before committing a widget action.
    const preview = text => LotsEditor.previewFragment(marked.parse(text));
    const before = preview(r.body);
    const boxes = before.querySelectorAll('input[type=checkbox]');
    const matches = body => {
        const after = preview(body);
        const result = after.querySelectorAll('input[type=checkbox]');
        return result.length === boxes.length && after.textContent === before.textContent &&
            [...boxes].every((box,i)=>result[i].checked === (changes.get(i) ?? box.checked));
    };
    const body = markdownTasks(r.body, index => changes.get(index));
    if (matches(body)) return body;
    // Indented code and nested list items share the same prefix. If the
    // ordinary mapping is ambiguous, try excluding indented candidates.
    const flat = markdownTasks(r.body, index => changes.get(index), true);
    if (flat !== body && matches(flat)) return flat;
    throw Error('Checklist changed. Open the note to review it.');
}
function markdownTasks(body, visit, skipIndented = false) {
    let i = 0;
    let fence = '';
    return body
        .split('\n')
        .map((line) => {
            const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
            if (fence) {
                if (
                    marker &&
                    marker[1][0] === fence[0] &&
                    marker[1].length >= fence.length &&
                    !marker[2].trim()
                )
                    fence = '';
                return line;
            }
            if (marker) {
                fence = marker[1];
                return line;
            }
            if (skipIndented && /^(?: {4}|\t)/.test(line)) return line;
            return line.replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[)[ xX](\])(?=\s|$)/, (m, a, b) => {
                const next = visit(i++, m.at(-2) !== ' ', line.slice(m.length).trim());
                return next === undefined ? m : a + (next ? 'x' : ' ') + b;
            });
        })
        .join('\n');
}
