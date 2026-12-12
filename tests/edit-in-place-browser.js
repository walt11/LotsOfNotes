// Exercise the normal writer and autosave against a marked disposable profile.
async function runEditInPlaceBrowserRegression(testAutosave = true) {
    const api = window.notesAPI;
    function assert(condition,message) { if (!condition) throw Error(message); }
    async function wait(read,message) {
        const until = Date.now() + 10000;
        do {
            const result = await read();
            if (result) return result;
            await new Promise(resolve => setTimeout(resolve,25));
        } while (Date.now() < until);
        throw Error(message);
    }
    function append(editor,text) {
        editor.focus();
        const range = document.createRange();
        range.selectNodeContents(editor); range.collapse(false);
        const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
        assert(document.execCommand('insertText',false,text),'Native typing failed');
    }
    const host = document.createElement('section');
    Object.assign(host.style,{position:'fixed',inset:'10px',zIndex:'20'});
    document.getElementById('lots-app').append(host);
    const edits = [], originalId = 'a'.repeat(32);
    const writer = window.LotsEditor.mount(host,{onChange: data => edits.push(data)});
    const rich = host.querySelector('.lon-rich'), title = host.querySelector('.lon-title');
    const markdown = '## Morning\n\n**Bold text** and $x^2$.\n\n~~~js\nconst sum = 1;\n~~~';
    const html = '<p class="imported">Imported <strong>record</strong>.</p><img src=":/' + 'c'.repeat(32) + '" width="50%" alt="Map">';
    async function open(source,markupLanguage,readOnly=false) {
        edits.length = 0;
        writer.open({id:originalId,title:'Working note',body:source,markupLanguage}, {readOnly});
        await wait(()=>rich.textContent.trim(), 'Visual content did not load');
        assert(writer.snapshot().body===source && writer.snapshot().markupLanguage===markupLanguage && !edits.length,'Opening modified the source');
    }
    try {
        for (const [source,format] of [[markdown,1],[html,2]]) {
            await open(source,format);
            assert(rich.isContentEditable && !title.readOnly && !host.querySelector('.lon-notice button'), 'An editable note required another action');
            rich.dispatchEvent(new Event('input',{bubbles:true}));
            assert(!edits.length && writer.snapshot().body===source && writer.snapshot().markupLanguage===format,'A zero-change input converted the note');
            if (format===1) {
                assert(rich.querySelector('h2')?.textContent==='Morning' && rich.querySelector('strong')?.textContent==='Bold text' &&
                    rich.querySelector('pre')?.textContent.includes('const sum') && rich.querySelector('[data-lon-formula]'), 'Formatted Markdown lost content');
            }
            title.value = 'Renamed'; title.dispatchEvent(new Event('input',{bubbles:true}));
            assert(edits.at(-1)?.body===source && edits.at(-1)?.markupLanguage===format,'Title-only edit changed body or format');
            append(rich,' Edited here.');
            const saved = edits.at(-1);
            assert(saved.id===originalId && saved.markupLanguage===2 && saved.body.includes('Edited here.') &&
                saved.body.includes('<strong>'), 'First body input failed to produce a formatted edit on the same note');
            if (format===2) assert(saved.body.includes(':/'+'c'.repeat(32)), 'A linked attachment disappeared on edit');
        }
        await open(markdown,1,true);
        assert(!rich.isContentEditable && title.readOnly && !host.querySelector('.lon-notice button'),'Read-only note exposed an edit action');
    } finally {
        writer.clear(); host.remove();
    }
    if (testAutosave) {
        const fs = require('node:fs'), path = require('node:path'), home = process.env.LOTSOFNOTES_TEST_HOME;
        assert(home && fs.existsSync(path.join(home,'.lotsofnotes-test-home')),'Real edits require a disposable profile');
        const folder = await api.createNotebook('In-place editing');
        const id = await api.createNote(folder,'Imported draft',markdown,1);
        const read = async ()=>(await api.snapshot()).notes.find(n=>n.id===id);
        document.querySelector('.ln-sidebar [data-action="all"]').click();
        window.dispatchEvent(new Event('focus'));
        (await wait(()=>document.querySelector('.ln-row[data-note-id="'+id+'"]'),'Imported note did not appear')).click();
        const body = document.querySelector('.ln-editorpane .lon-rich'), heading = document.querySelector('.ln-editorpane .lon-title');
        await wait(()=>body.isContentEditable && body.querySelector('h2')?.textContent==='Morning','Main UI did not open a writable formatted note');
        heading.value = 'Edited imported draft'; heading.dispatchEvent(new Event('input',{bubbles:true}));
        const renamed = await wait(async()=>{const n=await read();return n.title===heading.value && n;},'Title did not autosave');
        assert(renamed.body===markdown && renamed.markupLanguage===1,'Title autosave converted Markdown');
        append(body,' Finished draft.');
        const persisted = await wait(async()=>{const n=await read();return n.body.includes('Finished draft.') && n;},'First rich edit did not autosave');
        assert(persisted.markupLanguage===2 && persisted.notebookId===folder && persisted.body.includes('<strong>'),'Original Joplin note or formatting changed');
        assert((await api.snapshot()).notes.filter(n=>n.notebookId===folder).length===1,'Editing created a copy');
    }
    return 'Writable Markdown and imported HTML opened directly. Title edits preserved the source and first rich edits saved on the original note. Read-only notes stayed protected.';
}
