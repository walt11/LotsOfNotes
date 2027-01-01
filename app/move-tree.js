// Each move dialog has its own disclosure state, independent of the sidebar.
window.LotsMoveTree = function (host, books, current, choose, confirm = false) {
    const ids = new Set(books.map(b => b.id)), children = new Map(), expanded = new Set();
    for (const book of books) {
        const parent = book.parent && ids.has(book.parent) ? book.parent : null;
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent).push(book);
    }
    const search = document.createElement('input'), list = document.createElement('div');
    search.type = 'search';
    search.placeholder = 'Search notebooks';
    search.setAttribute('aria-label','Search notebooks by name or path');
    list.className = 'lm-list';
    host.classList.add('lm-tree');
    host.append(search,list);
    let selection;
    const fold = text => text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
    function draw(focus) {
        const terms = fold(search.value).split(/\s+/).filter(Boolean);
        const fragment = document.createDocumentFragment(), seen = new Set();
        const stack = (terms.length ? books : children.get(null) || []).map(b => [b,0]).reverse();
        let focusButton;
        while (stack.length) {
            const [b,depth] = stack.pop();
            if (seen.has(b.id)) continue;
            seen.add(b.id);
            if (terms.length) {
                const path = fold(b.path);
                if (!terms.every(t => path.includes(t))) continue;
            }
            const row = document.createElement('div'), target = document.createElement('button');
            row.className = 'lm-row';
            row.style.paddingInlineStart = Math.min(depth,6)*15+'px';
            const branch = !terms.length && children.get(b.id);
            if (branch) {
                const arrow = document.createElement('button'), open = expanded.has(b.id);
                arrow.type = 'button';
                arrow.className = 'lm-toggle';
                arrow.setAttribute('aria-expanded',String(open));
                arrow.setAttribute('aria-label',(open ? 'Collapse ' : 'Expand ')+b.title);
                arrow.onclick = () => {
                    if (open) expanded.delete(b.id); else expanded.add(b.id);
                    draw(b.id);
                };
                if (focus === b.id) focusButton = arrow;
                if (open) for (let i=branch.length-1;i>=0;i--) stack.push([branch[i],depth+1]);
                row.append(arrow);
            }
            target.type = 'button';
            target.className = 'lm-book';
            target.dataset.destination = b.id;
            target.disabled = current === b.id;
            target.title = b.path;
            const label = document.createElement('span');
            label.textContent = (terms.length ? b.path : b.title) + (b.shared ? ' · Shared' : '') +
                (target.disabled ? ' · Current' : '');
            target.append(label);
            if (confirm) target.setAttribute('aria-pressed', String(selection === b.id));
            target.onclick = () => {
                if (confirm) {
                    list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
                    selection = b.id;
                    target.setAttribute('aria-pressed','true');
                }
                choose(b);
            };
            row.append(target);
            fragment.append(row);
        }
        if (!fragment.childNodes.length) {
            const empty = document.createElement('p');
            empty.textContent = terms.length ? 'No matches' : 'No available notebooks';
            fragment.append(empty);
        }
        const top = list.scrollTop;
        list.replaceChildren(fragment);
        list.scrollTop = focus === undefined ? 0 : top;
        focusButton?.focus({preventScroll:true});
    }
    search.oninput = () => {
        if (selection !== undefined) {
            selection = undefined;
            choose(null);
        }
        draw();
    };
    search.onkeydown = event => {
        if (event.key === 'Enter') {
            event.preventDefault();
            const matches = list.querySelectorAll('.lm-book:enabled');
            if (matches.length === 1) matches[0].click();
            else matches[0]?.focus();
        }
    };
    draw();
    return search;
};
