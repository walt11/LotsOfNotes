// Executed in the trusted main window of a separately identified disposable app.
// The caller provides a fresh profile, a 1950px viewport and two full launches.
async function runWorkspaceRegression(phase) {
    'use strict';
    const api = window.notesAPI;
    const $ = selector => document.querySelector(selector);
    const all = selector => [...document.querySelectorAll(selector)];
    const visible = node => Boolean(node?.getClientRects().length);
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const results = [];
    const record = message => {
        results.push(message);
        console.log('[Lots regression] ' + message);
    };
    const assert = (condition, message) => {
        if (!condition) throw new Error(message);
    };
    async function wait(predicate, message) {
        const deadline = performance.now() + 6000;
        while (performance.now() < deadline) {
            const result = await predicate();
            if (result) return result;
            await sleep(35);
        }
        throw new Error(message);
    }
    async function click(selector) {
        const node = await wait(() => all(selector).find(el => visible(el) && !el.disabled), 'Missing control ' + selector);
        node.scrollIntoView({ block: 'nearest' });
        node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
        node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        node.click();
        await sleep(55);
        return node;
    }
    const action = key => click('[data-action="' + key + '"]');
    const tool = key => click('[data-writer-action="' + key + '"]');
    const nodeByTitle = text => all('.ln-row').find(node => node.querySelector('strong')?.textContent === text);
    const title = () => $('.lon-title')?.value;
    const source = 'Workspace regression — North trail';
    const linked = 'Workspace regression — Field guide';
    function selectWords(words) {
        const body = $('.lon-rich');
        body.focus();
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            const n = walker.currentNode, start = n.data.indexOf(words);
            if (start < 0) continue;
            const range = document.createRange();
            range.setStart(n, start);
            range.setEnd(n, start + words.length);
            const selection = getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            document.dispatchEvent(new Event('selectionchange'));
            body.dispatchEvent(new MouseEvent('mouseup', {bubbles:true}));
            return;
        }
        throw new Error('Cannot select fixture text ' + words);
    }
    async function width(expected) {
        await wait(() => {
            const pane = $('.lon-page-scroll'), page = $('.lon-page'), body = $('.lon-rich');
            if (!visible(body)) return false;
            const inner = pane.clientWidth;
            const target = expected === 'full' ? inner : Math.min(inner, expected);
            return Math.abs(page.getBoundingClientRect().width - target) <= 1 &&
                Math.abs(body.getBoundingClientRect().width - (target - 24)) <= 1;
        }, 'Wrong writable width: ' + expected + ', viewport ' + innerWidth +
           ', pane ' + $('.lon-page-scroll')?.clientWidth + ', page ' + $('.lon-page')?.clientWidth +
           ', body ' + $('.lon-rich')?.clientWidth);
        return Math.round($('.lon-rich').getBoundingClientRect().width);
    }
    async function editorSettings() {
        await action('settings');
        return wait(() => visible($('#ln-line-length')) && $('#ln-line-length'), 'Editor line-length setting missing');
    }
    async function chooseWidth(current, value) {
        const slider = await editorSettings();
        assert(Number(slider.value) === current, 'Unexpected line-length preference ' + slider.value);
        slider.value = String(value);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        slider.dispatchEvent(new Event('change', { bubbles: true }));
        const dialog = slider.closest('[role="dialog"]');
        const close = [...dialog.querySelectorAll('button')].find(button =>
            ['Done','Close','Close settings','Close sheet'].includes(button.getAttribute('aria-label') || button.textContent.trim()));
        assert(close, 'Could not find the editor settings close button');
        close.click();
        await wait(() => !visible(dialog), 'Editor settings did not close');
    }
    async function openNote(noteTitle) {
        await action('all');
        const row = await wait(() => nodeByTitle(noteTitle), 'Missing note ' + noteTitle);
        await click('.ln-row[data-note-id="' + row.dataset.noteId + '"]');
        await wait(() => title() === noteTitle, 'Wrong open note ' + title());
    }
    assert(innerWidth >= 1650, 'Workspace test requires a wide desktop viewport');
    await wait(() => $('#lots-app')?.dataset.ready === 'true', 'Workspace did not start');
    assert(!visible($('#react-root')), 'Stock screen was exposed');
    const searchGap = $('.ln-titlebar .ln-search').getBoundingClientRect().left -
        $('.ln-titlebar .ln-history').getBoundingClientRect().right;
    assert(searchGap >= 0 && searchGap <= 12, 'Search moved away from navigation');
    if (phase === 2) {
        assert($('#lots-app').dataset.tree==='premium','Tree preference lost on relaunch');
        await wait(() => $('.ln-bookrow .ln-cover-art'), 'Transparent photo was lost on relaunch');
        const restoredBranch = $('.ln-bookrow .disclose[aria-label="Toggle subnotebooks in Hikes"]');
        assert(restoredBranch?.getAttribute('aria-expanded')==='false','Mixed notebook expansion lost on relaunch');
        await openNote(source);
        assert(!visible($('.lon-tools')), 'Formatting toolbar preference was lost across relaunch');
        const restored = await width(600);
        await action('focus');
        await width(600);
        await action('focus');
        await chooseWidth(3, 17);
        const reset = await width('full');
        await action('focus');
        const focus = await width('full');
        assert(focus > reset + 100, 'Focus did not expand the writing space after reset');
        record('Relaunch restored ' + restored + 'px of writable content; reset restored full width (' + reset +
               'px, ' + focus + 'px in focus mode).');
        await action('compose-options');
        await action('new-checklist');
        await wait(()=>$('.lon-rich input[type=checkbox]'),'Checklist did not open');
        record('Created a checklist from the secondary compose menu.');
        await action('focus');
        const weekends = '.ln-bookrow .disclose[aria-label="Toggle subnotebooks in Weekends"]';
        const parentId = $(weekends).dataset.section;
        await click(weekends);
        await action('new-book');
        $('#ln-name').value = 'New trips';
        $('#ln-parent').value = parentId;
        $('#ln-name').form.requestSubmit();
        await wait(() => all('.ln-bookrow [data-book-id]').some(row => row.textContent.includes('New trips')),
                   'New notebook hidden under folded parent');
        assert($('.ln-bookrow .disclose[aria-label="Toggle subnotebooks in Hikes"]')?.getAttribute('aria-expanded') === 'false',
               'Creating a notebook expanded its sibling');
        record('Creating a notebook reveals its path while siblings remain folded.');
        return results;
    }

    const initial = await api.snapshot();
    assert(initial.notebooks.length === 1 && initial.notebooks[0].title === 'My Notebook', 'Expected one starter notebook');
    const book = initial.notebooks[0].id;
    const base = await api.createNote(book, source,
        '<h2>Trailhead</h2><p>Find the marker and check the approach.</p>' +
        '<p>Keep the map nearby.</p>'.repeat(80) +
        '<h3>Creek crossing</h3><p>Follow the steps toward the ridge.</p>', 2);
    await api.createNote(book, linked, '<p>See <a href=":/' + base + '">North trail</a>.</p>', 2);
    window.dispatchEvent(new Event('focus'));
    await openNote(source);
    await click('.ln-bookrow [data-book-id="' + book + '"]');
    await action('sort'); await action('sort-title');
    await wait(()=>all('.ln-row')[0]?.querySelector('strong')?.textContent===linked,'Notebook title sort');
    await click('.ln-row[data-note-id="' + base + '"]');
    await action('note-menu'); await action('organize-note'); await action('rank-up');
    await wait(()=>all('.ln-row')[0]?.querySelector('strong')?.textContent===source,'Manual note move');
    await action('sort'); await action('sort-title');
    await wait(()=>all('.ln-row')[0]?.querySelector('strong')?.textContent===linked,'Override manual order');
    await action('sort'); await action('sort-inherit');
    await wait(()=>all('.ln-row')[0]?.querySelector('strong')?.textContent===source,'Restore manual order');
    record('Moved a note, overrode the order with title sort and restored the arrangement.');
    await action('all'); await openNote(source);
    const normal = Math.round($('.lon-rich').getBoundingClientRect().width);
    assert(normal > 900, 'Wide test viewport unexpectedly capped at ' + normal);
    await action('focus');
    await wait(() => !visible($('.ln-sidebar')) && !visible($('.ln-list')), 'Focus mode');
    const focused = Math.round($('.lon-rich').getBoundingClientRect().width);
    assert(focused > 500 && focused < 860 && focused < normal, 'Default Focus should use a comfortable reading measure');
    await action('focus');
    assert(Math.abs($('.lon-rich').getBoundingClientRect().width-normal) < 2,'Normal writing measure restored');
    await chooseWidth(17, 3);
    await width(600);
    await action('focus');
    await width(600);
    await action('focus');
    await width(600);
    record('Automatic width ' + normal + 'px in the three-pane workspace and ' + focused + 'px in focus mode; 600px setting gave a 576px writing column in both.');

    const addBook = $('.lon-foot-notebook [data-action="memberships"]');
    const chip = $('.lon-foot-notebook .ln-crumb');
    assert(visible(addBook) && visible(chip), 'Missing notebook controls on a writable note');
    const buttonStyle = getComputedStyle(addBook);
    assert(buttonStyle.appearance === 'none' && buttonStyle.borderTopWidth === '0px' &&
        buttonStyle.boxShadow === 'none', 'Add to notebooks picked up native button chrome');
    const centerY = el => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2;
    assert(Math.abs(centerY(addBook.querySelector('.ln-i')) - centerY(chip)) < 1,
        'The add button should line up with the notebook label');
    const formatting = $('.lon-tools');
    assert(visible(formatting), 'Formatting toolbar should begin expanded on a fresh Mac profile');
    await tool('toolbar');
    assert(!visible(formatting), 'Aa did not close the toolbar');
    await tool('toolbar');
    assert(visible(formatting), 'Aa did not reopen the toolbar');
    selectWords('marker');
    await tool('highlight');
    await click('[data-color="#d2edb3"]');
    assert(all('.lon-rich *').some(el => el.textContent === 'marker' &&
        getComputedStyle(el).backgroundColor === 'rgb(210, 237, 179)'), 'Highlight color was not applied');
    selectWords('Keep the map nearby.');
    const style = $('.lon-style');
    const pickerCSS = getComputedStyle(style);
    assert(pickerCSS.textAlignLast === 'center' && pickerCSS.appearance === 'none' &&
      pickerCSS.paddingLeft === pickerCSS.paddingRight, 'Off-center paragraph style');
    assert([...style.options].some(o => o.value === 'h6'), 'Heading 6 missing from toolbar');
    style.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}));
    style.value = 'h6';
    style.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(() => $('.lon-rich h6')?.textContent === 'Keep the map nearby.', 'Heading 6 formatting failed');
    for (const [name, selector] of [['divider','hr'],['section','details']]) {
        selectWords('Follow the steps toward the ridge.');
        getSelection().collapseToEnd();
        await tool('more');
        if (name==='divider') await click('.lon-format-menu [data-writer-action="group"][aria-label="Insert"]');
        await tool(name);
        await wait(() => $('.lon-rich ' + selector), 'Failed to insert ' + name);
    }
    const previousText = $('.lon-rich').innerText;
    selectWords('Find the');
    getSelection().collapseToEnd();
    await tool('more');
    await tool('datetime');
    await wait(() => $('.lon-rich').innerText !== previousText, 'Failed to insert date/time');
    record('Aa opened and closed the toolbar. Highlight, Heading 6, divider, collapsible section and date insertion changed the note.');

    await action('info');
    const panel = await wait(() => visible($('.li-panel')) && $('.li-panel'), 'Information panel missing');
    const heading = await wait(() => [...panel.querySelectorAll('.li-outline button')].find(el =>
        el.textContent.trim() === 'Creek crossing'), 'Inspector outline missing heading');
    heading.click();
    await wait(() => {
        const heading = all('.lon-rich h3').find(el => el.textContent === 'Creek crossing');
        const scroll = $('.lon-page-scroll');
        return scroll.scrollTop > 0 && heading.getBoundingClientRect().bottom <= scroll.getBoundingClientRect().bottom + 1;
    }, 'Outline did not navigate to the heading');
    const backlink = await wait(() => [...panel.querySelectorAll('.li-backlinks button')].find(el =>
        el.textContent.includes(linked)), 'Inspector backlink missing');
    backlink.click();
    await wait(() => title() === linked, 'Backlink did not open the referring note');
    if (visible($('.li-close'))) await click('.li-close');
    record('Inspector outline scrolled to an offscreen heading and its backlink opened the referring note.');

    await openNote(source);
    selectWords('Find the');
    getSelection().collapseToEnd();
    await tool('more');
    await tool('internal-link');
    const linkQuery = await wait(() => $('[aria-label="Find a note"]'), 'Note link picker missing');
    linkQuery.value = linked;
    linkQuery.dispatchEvent(new Event('input', {bubbles:true}));
    await click('[data-link-id]');
    const inserted = await wait(() => all('.lon-rich [data-lon-href]').find(el => el.textContent === linked),
                                'Note link insertion did not produce a navigable link');
    inserted.dispatchEvent(new MouseEvent('click', {bubbles:true, metaKey:true}));
    await wait(() => title() === linked, 'Command-click did not navigate to the linked note');
    await action('history-back');
    await wait(() => title() === source, 'History back did not reopen the originating note');
    await action('history-forward');
    await wait(() => title() === linked, 'History forward did not reopen the link destination');
    record('Inserted and followed a note link, then revisited both notes with back and forward.');
    await action('history-back');
    await action('note-menu');
    await action('organize-note');
    await action('edit-tags');
    const input = await wait(() => $('[aria-label="Find or create a tag"]'), 'Tags sheet missing');
    input.value = 'Fieldwork';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await click('[data-tag-create]');
    const added = await wait(async () => (await api.snapshot()).notes.find(n => n.id === base)?.tags
        .some(name => name.toLowerCase() === 'fieldwork'), 'Tag addition was not saved');
    assert(added, 'Could not tag the note');
    const dialog = input.closest('[role="dialog"]');
    const done = [...dialog.querySelectorAll('button')].find(el => el.textContent.trim() === 'Done');
    assert(done, 'Tag sheet has no Done button');
    await wait(() => !done.disabled, 'Tag sheet did not finish refreshing the saved tag');
    done.click();
    await wait(() => !visible(dialog), 'Tag sheet did not close');
    const tag = await wait(() => all('[data-tag]').find(el => el.dataset.tag.toLowerCase() === 'fieldwork'), 'Sidebar tag missing');
    tag.click();
    await wait(() => all('.ln-row').length === 1 && Boolean(nodeByTitle(source)), 'Tag filter failed');
    await action('shelf');
    await click('.ln-shelf .ln-book-grid [data-book-id="' + book + '"]');
    await wait(() => nodeByTitle(source) && nodeByTitle(linked), 'Notebook did not show its two fixture notes');
    await openNote(source);
    const menuAction = key => window.dispatchEvent(new CustomEvent('lots-menu-action', {detail:key}));
    menuAction('replace');
    const find = await wait(() => visible($('.ln-find')) && $('.ln-find [aria-label="Find in note"]'), 'Find bar missing');
    find.focus();
    find.value = '';
    assert(document.execCommand('insertText', false, 'approach.'), 'Could not type in the Find field');
    menuAction('undo');
    assert(find.value === '', 'Edit > Undo did not target the active Find field');
    menuAction('redo');
    assert(find.value === 'approach.', 'Edit > Redo did not restore the Find query');
    const replacement = $('.ln-find [aria-label="Replace with"]');
    replacement.value = 'north slope.';
    await action('replace-one');
    assert($('.lon-rich').textContent.includes('north slope.'), 'Formatted replacement was not applied');
    await action('close-find');
    menuAction('undo');
    assert(!$('.lon-rich').textContent.includes('north slope.') && $('.lon-rich').textContent.includes('approach.'),
        'Edit > Undo did not reverse the replacement');
    menuAction('redo');
    assert($('.lon-rich').textContent.includes('north slope.'), 'Edit > Redo did not restore the replacement');
    record('Edit menu routed undo and redo to the active Find field and note editor.');
    selectWords('north slope.');
    getSelection().collapseToEnd();
    await tool('more');
    await click('.lon-format-menu [data-writer-action="group"][aria-label="Insert"]');
    await tool('formula');
    const tex = await wait(() => $('[aria-label="LaTeX formula"]'), 'TeX editor missing');
    tex.value = 'E=mc^2';
    tex.dispatchEvent(new Event('input', {bubbles:true}));
    assert($('.lon-formula-preview math'), 'Live formula preview missing');
    tex.closest('form').requestSubmit();
    await wait(() => $('.lon-rich [data-lon-formula] math'), 'Formula was not inserted');
    record('Replaced formatted text and inserted a rendered TeX formula in a note.');

    await action('note-menu');
    await action('export-note');
    await action('publish');
    const publish = await wait(() => $('.lp-overlay'), 'Publication sheet did not open on a disconnected account');
    await wait(() => publish.querySelector('[role=status]')?.textContent.includes('server') ||
        publish.innerText.includes('Joplin Server'), 'Publishing did not report the offline account');
    publish.querySelector('.la-close, [aria-label=Close], [data-close], header button').click();
    menuAction('web-clipper');
    const install = await wait(() => $('[role=dialog][aria-label="Install Web Clipper"]'), 'Clipper setup did not open');
    assert(install.querySelector('a')?.getAttribute('href')?.startsWith('javascript:'), 'Install link missing');
    [...install.querySelectorAll('button')].find(el => el.textContent === 'Done').click();
    record('Opened web clipper setup and publishing status without making a note public.');

    const globalSearch = $('[data-action=search]');
    globalSearch.value = 'Workspace regression'; globalSearch.dispatchEvent(new Event('input', {bubbles:true}));
    await action('save-search');
    $('#ln-search-name').value = 'Trail research';
    $('#ln-search-name').closest('form').requestSubmit();
    const shortcut = await wait(() => $('[data-saved-search]'), 'Saved search missing from sidebar');
    await action('all'); shortcut.isConnected ? shortcut.click() : $('[data-saved-search]').click();
    assert($('.ln-list-title').textContent.includes('Trail research'), 'Saved search did not reopen');
    const dest = await api.createNotebook('Weekends');
    window.dispatchEvent(new Event('focus'));
    await wait(() => $('.ln-bookrow [data-book-id="' + dest + '"]'), 'Drop target missing');
    await openNote(linked);
    const dragged = nodeByTitle(linked), to = $('.ln-bookrow [data-book-id="' + dest + '"]');
    const transfer = new DataTransfer();
    dragged.dispatchEvent(new DragEvent('dragstart', {bubbles:true, dataTransfer:transfer}));
    to.dispatchEvent(new DragEvent('drop', {bubbles:true, cancelable:true, dataTransfer:transfer}));
    await wait(async () => (await api.snapshot()).notes.find(n => n.title === linked)?.notebookId === dest,
        'Dragging the note did not change its primary notebook');
    await click('.ln-toast button');
    const atHome = async () => (await api.snapshot()).notes.find(n=>n.title===linked)?.notebookId === book;
    await wait(atHome,'Undo drag did not restore the home notebook');
    await openNote(linked);
    await action('note-menu'); await action('move');
    const destination = $('.lm-book[data-destination="'+dest+'"]');
    destination.click();
    destination.closest('form').requestSubmit();
    await wait(async () => (await api.snapshot()).notes.find(n => n.title === linked)?.notebookId === dest,
        'Move from the note menu failed');
    await click('.ln-bookrow [data-book-id="' + dest + '"]');
    await action('book-actions'); await action('organize-book'); await action('book-color');
    const designs = all('.ln-cover-grid .ln-cover-design');
    const coverInputs = all('.ln-cover-grid input');
    assert(designs.length === 48 && new Set(coverInputs.map(input => input.value)).size === 56, 'Missing cover styles');
    assert(new Set(coverInputs.map(input => input.getAttribute('aria-label'))).size === 56, 'Ambiguous cover labels');
    await Promise.all(designs.map(image => image.decode()));
    const row = '.ln-bookrow [data-book-id="' + dest + '"] ';
    for (const style of ['folder-manila', 'book-spiral', 'folder-cobalt', 'book-cobalt', 'book-silver']) {
        await click('.ln-cover-option input[value="' + style + '"]');
        await click('.ln-dialog button[type=submit]');
        const icon = await wait(() => $(row + '[data-color="' + style + '"] img'), 'Sidebar cover missing');
        assert(icon.naturalWidth && getComputedStyle(icon.parentElement).boxShadow === 'none', 'Design is clipped or framed');
        await action('book-actions'); await action('organize-book'); await action('book-color');
        assert($('.ln-cover-option input:checked').value === style, 'Last choice missing from picker');
    }
    const canvas = document.createElement('canvas'); canvas.width = 100; canvas.height = 100;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 100, 100);
    ctx.fillStyle = '#1462ae'; ctx.fillRect(16, 25, 68, 50);
    const sample = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const files = new DataTransfer(); files.items.add(new File([sample],'cover.png',{type:'image/png'}));
    const photo = $('#ln-cover-file'); photo.files = files.files;
    photo.dispatchEvent(new Event('change', {bubbles:true}));
    await wait(() => $('.ln-cover-custom .ln-cover-art'), 'No transparent preview');
    await click('.ln-cover-clean input');
    assert(!$('.ln-cover-custom .ln-cover-art') && $('.ln-cover-custom .ln-cover-photo'), 'Cannot keep white');
    await click('.ln-cover-clean input');
    await click('.ln-dialog button[type=submit]');
    const logo = await wait(() => $(row + '.ln-cover-art'), 'Notebook artwork missing');
    assert(getComputedStyle(logo.parentElement).backgroundImage === 'none' &&
        getComputedStyle(logo).objectFit === 'contain', 'Unexpected background or logo cropping');
    await action('shelf');
    await wait(() => $('.ln-book-card[data-book-id="' + dest + '"] .ln-cover-art'), 'Shelf artwork missing');
    record('Verified all 56 covers, folder and notebook selection, photo preview, opt-out, sidebar and shelf.');
    await openNote(source);
    await tool('toolbar');
    assert(!visible(formatting), 'Toolbar did not remain collapsed for relaunch');
    const child = await api.createNotebook('Hikes',dest);
    const leaf = await api.createNotebook('Spring',child);
    window.dispatchEvent(new Event('focus'));
    const leafSelector = '.ln-bookrow [data-book-id="'+leaf+'"]';
    const rootFold = '.ln-bookrow [data-section="'+dest+'"]';
    const childFold = '.ln-bookrow [data-section="'+child+'"]';
    await wait(()=>$(rootFold),'Missing refreshed notebook branch');
    assert(!$(childFold) && !$(leafSelector),'Synced descendants expanded automatically');
    await click(rootFold);
    assert($(childFold) && !$(leafSelector),'Opening a notebook expanded grandchildren');
    await click(childFold);
    await wait(()=>$(leafSelector),'Missing nested sidebar entry');
    await click(row.trim());
    const nested = id => '.ln-results .ln-subbook[data-book-id="'+id+'"]';
    assert($(nested(child)+' .ln-cover') && !$(nested(leaf)) && $('.ln-results .ln-row'), 'Expected direct children alongside notes');
    assert($('.ln-subbooks') && $(nested(child)+' small') && !$('.ln-subhead') &&
      !all('.ln-results h2').some(h=>['Subnotebooks','Notes'].includes(h.textContent)), 'Unexpected grouping headers');
    await action('book-actions'); await action('toggle-subnotebooks');
    assert(!$(nested(child)) && $('.ln-results .ln-row'), 'Collapse should leave notes visible');
    await action('book-actions'); await action('toggle-subnotebooks');
    globalSearch.value='No matches'; globalSearch.dispatchEvent(new Event('input',{bubbles:true}));
    await wait(()=>!$('.ln-subbooks'),'Nested notebooks leaked into search');
    globalSearch.value=''; globalSearch.dispatchEvent(new Event('input',{bubbles:true}));
    assert($('.ln-parent-book').hidden,'Root notebook has a parent arrow');
    await click(nested(child));
    assert($('.ln-parent-book').title==='Back to Weekends','Missing parent name');
    assert($(nested(leaf)) && !$('.ln-results .ln-row'), 'Missing child in notebook without notes');
    await click(nested(leaf));
    assert(!$('.ln-subbooks') && $('.ln-list-title').textContent.includes('Spring'),'Leaf notebook did not open');
    await action('history-back');
    assert($(nested(leaf)) && !$('.ln-empty').textContent.includes('This notebook is empty'), 'Back did not restore the parent');
    await action('history-forward');
    assert(!$('.ln-subbooks') && $('.ln-list-title').textContent.includes('Spring'), 'Forward did not restore the leaf');
    assert($('.ln-parent-book').title==='Back to Hikes','Incorrect parent at depth two');
    await action('parent-book');
    assert($(nested(leaf)) && $('.ln-list-title').textContent==='Hikes','Parent arrow did not restore Hikes');
    await action('parent-book');
    assert($(nested(child)) && $('.ln-parent-book').hidden,'Parent arrow did not restore root');
    await click(leafSelector);
    await action('parent-book');
    assert($(nested(leaf)), 'Parent arrow followed unrelated history');
    await click(nested(leaf));
    await action('book-path');
    await action('ancestor-'+child);
    assert($(nested(leaf)), 'Path menu did not restore ancestor');
    globalSearch.value = 'Workspace regression'; globalSearch.dispatchEvent(new Event('input', {bubbles:true}));
    await click('.ln-empty [data-action="search-all"]');
    assert(globalSearch.value === 'Workspace regression' && $('.ln-row mark'), 'Wider search lost text or highlight');
    await action('clear-search');
    await click(nested(leaf));
    const compactBefore = $('#lots-app').classList.contains('compact-list');
    await action('toggle-density');
    assert(compactBefore !== $('#lots-app').classList.contains('compact-list'),'List density unchanged');
    await action('toggle-density');
    record('Verified direct subnotebooks, parent arrows, collapse, search, back and forward through an empty parent.');
    await action('settings');
    await click('.ln-settings-panel [data-page="appearance"]');
    const treePicker=$('#ln-tree');
    for (const [style,marker] of [['minimal','.ln-guide'],['explorer','.ln-guide'],['native','.ln-tree-folder'],
                                   ['color','.ln-tree-badge'],['classic','.ln-i-book'],['premium','.ln-cover']]) {
        treePicker.value=style;
        treePicker.dispatchEvent(new Event('input',{bubbles:true}));
        const item=$(leafSelector).closest('.ln-bookrow');
        assert(item.querySelector(marker) && item.querySelector('.selected'), 'Tree style or selection missing '+style);
        if (style !== 'classic') {
            const header = $('.ln-group .ln-nav[data-action=shelf]');
            for (const action of ['all','quick','tasks']) {
                const link = $('.ln-side-scroll .ln-nav[data-action="'+action+'"]');
                assert(link && link.offsetHeight === item.offsetHeight, 'Sidebar row height mismatch '+style+' '+action);
                const reference = action === 'tasks' ? item.querySelector('.ln-nav') : header;
                assert(getComputedStyle(link).fontSize === getComputedStyle(reference).fontSize,
                    'Sidebar text size mismatch '+style+' '+action);
            }
        }
        for (const surface of [$('.ln-sidebar .ln-space'), $('.ln-side-scroll'), $(row).closest('.ln-bookrow')]) {
            const css = getComputedStyle(surface);
            assert(css.backgroundColor === 'rgba(0, 0, 0, 0)' && css.backgroundImage === 'none',
                'Unexpected sidebar background on '+surface.className+' for '+style);
        }
        assert(getComputedStyle(item).backgroundColor !== 'rgba(0, 0, 0, 0)', 'Missing selection fill '+style);
        if(style==='explorer') assert($('.ln-tree-path')?.textContent.includes('Hikes / Spring'),'Missing path');
        if(style==='color') assert(item.dataset.family===$(row).closest('.ln-bookrow').dataset.family,'Family tint mismatch');
    }
    await click('.ln-settings-panel [data-page="writing"]');
    await click('.ln-settings-panel [data-close]');
    const fold='.ln-bookrow [data-section="'+child+'"]';
    await click(fold);
    assert(!$(leafSelector),'Collapse did not hide the child');
    await click(fold);
    assert($(leafSelector),'Expand did not restore the child');
    for (const key of ['sidebar-organizer','batch-tags']) {
        assert(!$('.ln-sidebar [data-action="'+key+'"]'), key+' should be in Library actions only');
    }
    await action('library-menu');
    await action('sidebar-organizer');
    const findBook=()=>all('.ln-arrange > div').find(line=>line.firstChild.textContent.endsWith('Spring'));
    assert(findBook(), 'Organizer did not include the empty notebook');
    const searchBox=$('.ln-dialog input[type=search]');
    searchBox.value='Spring'; searchBox.dispatchEvent(new Event('input'));
    assert(all('.ln-arrange > div').length===1,'Organizer search');
    findBook().lastChild.click();
    await wait(()=>!$(leafSelector) && findBook()?.lastChild.textContent==='Show','Hide notebook');
    findBook().lastChild.click();
    await wait(()=>$(leafSelector) && findBook()?.lastChild.textContent==='Hide','Show notebook');
    searchBox.value='';searchBox.dispatchEvent(new Event('input'));
    const rootBook=()=>all('.ln-arrange > div').find(line=>line.firstChild.textContent==='Weekends');
    const before=all('.ln-bookrow [data-book-id]').map(node=>node.dataset.bookId).indexOf(dest);
    const up=rootBook().children[1];
    (up.disabled ? rootBook().children[2] : up).click();
    await wait(()=>all('.ln-bookrow [data-book-id]').map(node=>node.dataset.bookId).indexOf(dest)!==before,'Reorder sibling notebook');
    await click('.ln-dialog button[type=submit]');
    await click(rootFold);
    await click(rootFold);
    assert($(childFold)?.getAttribute('aria-expanded')==='false' && !$(leafSelector),'Grandchildren reopened with their parent');
    const secondSpace = await api.organization.createSpace('Tree test');
    window.dispatchEvent(new Event('focus'));
    await sleep(300);
    await action('spaces');
    await click('[data-space-id="'+secondSpace+'"]');
    await wait(()=>!$(rootFold) && $('[data-space-label]').textContent==='Tree test','Space change failed');
    await action('spaces');
    await click('[data-space-id="personal"]');
    await wait(()=>$(childFold)?.getAttribute('aria-expanded')==='false','Space change lost mixed expansion');
    assert(!$(leafSelector),'Space change reopened a nested branch');
    const inbox = await api.createNotebook('Inbox');
    const alpha = await api.createNotebook('Aardvark');
    const nestedInbox = await api.createNotebook('Inbox',dest);
    await api.organization.preference('tree.personal',[dest,alpha,inbox].join(','));
    await api.organization.preference('tree.'+dest,[child,nestedInbox].join(','));
    window.dispatchEvent(new Event('focus'));
    const treeIds=()=>all('.ln-bookrow [data-book-id]').map(node=>node.dataset.bookId);
    await wait(()=>treeIds().includes(alpha) && treeIds()[0]===inbox,'Personal Inbox should beat saved ranks');
    assert(treeIds().indexOf(dest)<treeIds().indexOf(alpha),'Other manual ranks changed');
    assert(treeIds().includes(nestedInbox) && treeIds().indexOf(child)<treeIds().indexOf(nestedInbox),
        'Nested Inbox incorrectly promoted');
    await action('library-menu');
    await action('sidebar-organizer');
    const inboxRow=all('.ln-arrange > div').find(line=>line.firstChild.textContent==='Inbox');
    assert(inboxRow && !inboxRow.draggable && inboxRow.children[2].disabled,'Inbox should stay fixed');
    assert(inboxRow.nextElementSibling.firstChild.textContent==='Weekends' &&
        inboxRow.nextElementSibling.children[1].disabled,'Another notebook can move above Inbox');
    await click('.ln-dialog button[type=submit]');
    await action('shelf');
    await wait(()=>$('.ln-book-card')?.dataset.bookId===inbox,'Personal Inbox missing at top of gallery');
    record('Verified fixed Inbox, manual sibling ranks, nested namesake, organizer and gallery.');
    record('Verified organizer path search, empty notebooks, hide, restore and manual sorting.');
    record('Verified five notebook trees, nested selection, shared family color, path and collapse.');
    record('Created and applied a tag, filtered the sidebar to the tagged note and opened both notes from their notebook.');
    return results;
}
