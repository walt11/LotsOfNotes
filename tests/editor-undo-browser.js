// Run the same in-memory notes in the packaged Mac app and native WebKit.
async function runEditorUndoRegression(compactToolbar = false) {
    const host = document.createElement('section');
    Object.assign(host.style, {position:'fixed', inset:'10px', zIndex:30});
    document.getElementById('lots-app').append(host);
    const changes = [], id = 'a'.repeat(32), file = 'b'.repeat(32);
    const editor = window.LotsEditor.mount(host, {
        compactToolbar, onChange: value => changes.push(value),
        renderMarkdown: () => '<p><strong>Original</strong></p>',
        attachmentInfo: async () => null, previewAttachment: async () => null
    });
    const title = host.querySelector('.lon-title'), rich = host.querySelector('.lon-rich');
    const button = key => host.querySelector('.lon-tools [data-writer-action="' + key + '"]');
    const undo = button('undo'), redo = button('redo');
    const original = {id, title:'Fixture', body:'<p>Original</p>', markupLanguage:2};
    const assert = (ok, why) => { if (!ok) throw Error('Editor history: ' + why); };
    function open(overrides = {}) {
        changes.length = 0;
        editor.open({...original, ...overrides});
        assert(undo?.disabled && redo?.disabled && !changes.length, 'opening must start with empty history');
    }
    function select(start, end = start) {
        rich.focus();
        const node = rich.querySelector('p').firstChild;
        getSelection().setBaseAndExtent(node, start, node, end);
        document.dispatchEvent(new Event('selectionchange'));
    }
    function shortcut(target, modifiers, key = 'z') {
        target.focus();
        const event = new KeyboardEvent('keydown', {bubbles:true, cancelable:true, key, ...modifiers});
        target.dispatchEvent(event);
        assert(event.defaultPrevented, 'keyboard command escaped the note');
    }
    function historyInput(inputType) {
        rich.focus();
        const event = new InputEvent('beforeinput', {bubbles:true, cancelable:true, inputType});
        rich.dispatchEvent(event);
        assert(event.defaultPrevented, 'browser default could repeat ' + inputType);
    }
    function rename(value) {
        title.focus();
        title.value = value;
        title.dispatchEvent(new Event('input', {bubbles:true}));
    }
    try {
        open();
        for (const control of [undo, redo])
            assert(control.getAttribute('aria-label')?.toLowerCase().includes(control.dataset.writerAction),
                'icon has no accessible name');
        select(8);
        assert(document.execCommand('insertText', false, '!'), 'typing failed');
        assert(!undo.disabled && redo.disabled && changes.at(-1)?.body.includes('Original!'), 'typing not saved');
        undo.click();
        assert(rich.textContent === 'Original' && changes.at(-1)?.body === original.body &&
            undo.disabled && !redo.disabled, 'undo typing or save callback');
        redo.click();
        assert(rich.textContent === 'Original!' && changes.at(-1)?.body.includes('Original!') &&
            !undo.disabled && redo.disabled, 'redo typing or save callback');
        rename('Next title');
        shortcut(title, {ctrlKey:true});
        assert(title.value === original.title && rich.textContent === 'Original!', 'title and body were merged');
        shortcut(title, {ctrlKey:true}, 'y');
        assert(title.value === 'Next title' && changes.at(-1)?.title === title.value, 'Ctrl+Y did not restore title');
        shortcut(title, {metaKey:true});
        shortcut(rich, {metaKey:true});
        assert(undo.disabled && title.value === original.title && rich.textContent === 'Original', 'two-step undo');
        shortcut(rich, {metaKey:true, shiftKey:true});
        shortcut(title, {ctrlKey:true, shiftKey:true});
        assert(title.value === 'Next title' && rich.textContent === 'Original!' && redo.disabled, 'two-step redo');
        undo.click();
        rename('Revised');
        editor.redo();
        assert(redo.disabled && title.value === 'Revised', 'new typing did not discard the redo branch');

        open();
        select(0, 4);
        button('bold').click();
        const formatted = editor.snapshot().body;
        assert(formatted !== original.body && rich.textContent === 'Original', 'formatting did not apply');
        historyInput('historyUndo');
        assert(undo.disabled && editor.snapshot().body === original.body, 'undo formatting took multiple actions');
        assert(getSelection().toString() === 'Orig', 'undo formatting lost the selected range');
        historyInput('historyRedo');
        assert(editor.snapshot().body === formatted && redo.disabled, 'redo lost formatting');

        open();
        select(3);
        function typeCharacter(letter) {
            const input = {inputType:'insertText', data:letter, cancelable:true, bubbles:true};
            rich.dispatchEvent(new InputEvent('beforeinput', input));
            const node = getSelection().anchorNode, at = getSelection().anchorOffset;
            node.insertData(at, letter);
            getSelection().collapse(node, at + 1);
            rich.dispatchEvent(new InputEvent('input', input));
        }
        typeCharacter('a');
        typeCharacter('b');
        select(1);
        typeCharacter('c');
        editor.undo();
        assert(rich.textContent === 'Oriabginal' && getSelection().anchorOffset === 1, 'caret movement merged typing');
        editor.undo();
        assert(rich.textContent === 'Original' && getSelection().anchorOffset === 3 && undo.disabled,
            'adjacent typing was not one edit or lost its insertion point');
        editor.redo();
        assert(rich.textContent === 'Oriabginal', 'typing group did not replay');
        open();
        rename('Before composition');
        title.dispatchEvent(new Event('compositionstart'));
        rename('Intermediate');
        rename('Final');
        assert(undo.disabled && changes.length === 1, 'composition published an intermediate value');
        title.dispatchEvent(new Event('compositionend'));
        editor.undo();
        assert(title.value === 'Before composition' && changes.length === 3, 'composition did not undo as one edit');

        open({body:'<ul class="joplin-checklist"><li>Task</li></ul>'});
        const task = () => rich.querySelector('input[type=checkbox]');
        task().click();
        assert(task().checked && rich.querySelector('li.checked'), 'task did not toggle');
        editor.undo();
        assert(!task().checked && !rich.querySelector('li.checked') && undo.disabled, 'task was not one undo step');
        editor.redo();
        assert(task().checked && rich.querySelector('li.checked') && redo.disabled, 'task redo lost checked state');

        open();
        select(8);
        editor.insertAttachment({id:file, title:'Fixture.pdf', isImage:false});
        const attached = editor.snapshot().body;
        assert(attached.includes(':/'+file), 'attachment was not inserted');
        undo.click();
        assert(undo.disabled && rich.textContent === 'Original' && !changes.at(-1).body.includes(file),
            'undo left the attachment behind');
        redo.click();
        assert(changes.at(-1).body === attached && rich.querySelector('[data-lon-href=":/' + file + '"]') &&
            !attached.includes('data-lon-attachment-ui'), 'redo lost the link or persisted the preview');

        // Neither a new note nor a new revision of the same note can inherit an older stack.
        open({id:'c'.repeat(32), title:'Other', body:'<p>Other</p>'});
        shortcut(rich, {ctrlKey:true});
        shortcut(title, {ctrlKey:true});
        assert(!changes.length && rich.textContent === 'Other' && title.value === 'Other', 'undo crossed notes');
        rename('Draft');
        open({id:'c'.repeat(32), title:'Reloaded'});
        editor.undo();
        assert(!changes.length && title.value === 'Reloaded', 'undo crossed revisions');
        rename('Working');
        editor.setReadOnly(true);
        editor.undo();
        assert(title.value === 'Working' && undo.disabled && redo.disabled && changes.length === 1,
            'read-only transition still allowed undo');
        open({is_locked:true});
        editor.undo();
        editor.redo();
        assert(!changes.length && !rich.isContentEditable && title.readOnly, 'protected note was edited');

        const markdown = '**Original**  \n';
        open({body:markdown, markupLanguage:1});
        await new Promise(resolve => setTimeout(resolve, 10));
        rename('Renamed');
        shortcut(title, {ctrlKey:true});
        redo.click();
        assert(changes.length === 3 && changes[1].title === original.title && changes[2].title === 'Renamed' &&
            changes.every(value => value.body === markdown && value.markupLanguage === 1),
            'title history rewrote original Markdown');
        rich.focus();
        const text = rich.querySelector('strong').firstChild;
        getSelection().collapse(text, text.length);
        document.execCommand('insertText', false, '!');
        const converted = editor.snapshot();
        assert(converted.markupLanguage === 2 && converted.body.includes('!'), 'conversion missing');
        editor.undo();
        assert(editor.snapshot().body === markdown && editor.snapshot().markupLanguage === 1 &&
            rich.textContent === 'Original' && title.value === 'Renamed', 'first undo lost Markdown source');
        editor.redo();
        assert(editor.snapshot().body === converted.body && editor.snapshot().markupLanguage === 2,
            'redo lost converted body');
        return 'Undo and redo preserve title, body, formatting, tasks, attachments and per-note edit boundaries.';
    } finally {
        editor.clear();
        host.remove();
    }
}
