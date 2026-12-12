// Run against Chromium's contenteditable and native editing history in a disposable app.
async function runCodeBlockBrowserRegression(useDatabase = true) {
  function assert(value, reason) { if (!value) throw new Error(reason); }
  const editorHost = document.createElement('section');
  Object.assign(editorHost.style, {position:'fixed', inset:'10px', zIndex:20});
  document.getElementById('lots-app').append(editorHost);
  const changes = [];
  const editor = window.LotsEditor.mount(editorHost, {onChange: snapshot => changes.push(snapshot)});
  const body = editorHost.querySelector('.lon-rich');
  const title = 'Code block exits';
  let noteId = 'f'.repeat(32), book = 'c'.repeat(32), updatedAt;
  const source = '<p>Before</p><pre><code>let count = 2;\nreturn count;</code></pre>';
  function open(html, readOnly = false) {
    editor.open({id:noteId, notebookId:book, title, body:html, markup_language:2}, {readOnly});
    changes.length = 0;
  }
  function place(node, offset) {
    body.focus();
    const range = document.createRange();
    range.setStart(node, offset);
    range.collapse(true);
    const selection = getSelection();
    selection.removeAllRanges(); selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  }
  function enter(modifiers = {}) {
    const ev = new KeyboardEvent('keydown', {key:'Enter', code:'Enter', bubbles:true, cancelable:true, ...modifiers});
    body.dispatchEvent(ev);
    // An untrusted event doesn't perform Chromium's default paragraph insertion.
    if (!ev.defaultPrevented && body.isContentEditable && !modifiers.metaKey && !modifiers.ctrlKey) {
      document.execCommand(modifiers.shiftKey ? 'insertLineBreak' : 'insertParagraph');
    }
    return ev;
  }
  function atCode() {
    const node = getSelection().anchorNode;
    return (node?.nodeType === 1 ? node : node?.parentElement)?.closest('pre');
  }
  function outside() {
    const node = getSelection().anchorNode;
    return body.contains(node) && !atCode();
  }
  try {
    if (useDatabase) {
      const fs = require('node:fs'), path = require('node:path'), testHome = process.env.LOTSOFNOTES_TEST_HOME;
      assert(testHome && fs.existsSync(path.join(testHome, '.lotsofnotes-test-home')), 'A disposable profile is required');
      book = await window.notesAPI.createNotebook('Code editing checks');
      noteId = await window.notesAPI.createNote(book,title,source,2);
      updatedAt = (await window.notesAPI.snapshot()).notes.find(n => n.id === noteId).updatedAt;
    }
    open(source);
    const toggle = editorHost.querySelector('[data-writer-action="toolbar"]');
    const wasOpen = toggle.getAttribute('aria-expanded') === 'true';
    if (wasOpen) toggle.click();
    try {
      const before = body.querySelector('pre').textContent;
      place(body.querySelector('code').firstChild, 4);
      assert(enter({metaKey:true}).defaultPrevented, '⌘Return in the middle of code was not handled');
      assert(outside() && body.querySelector('pre').textContent === before, '⌘Return split or lost code');
      const paragraph = body.querySelector('pre').nextElementSibling;
      assert(paragraph?.matches('p') && paragraph.contains(getSelection().anchorNode), 'No writable paragraph after the final block');
      assert(!body.querySelector('pre p') && body.firstElementChild.textContent === 'Before', 'Exit changed adjacent content');
      assert(changes.length && changes.at(-1).body.includes('<pre'), 'Exit did not reach the rich editor save path');

      document.execCommand('undo');
      assert(body.querySelector('pre')?.textContent === before && !body.querySelector('pre').nextElementSibling,
        'Undo failed to restore the original code block and surrounding structure');
      document.execCommand('redo');
      assert(body.querySelector('pre')?.textContent === before && body.querySelector('pre').nextElementSibling?.matches('p'),
        'Redo failed to restore the normal paragraph');
      place(body.querySelector('pre').nextElementSibling,0);
      document.execCommand('insertText', false, 'Normal writing');
      assert(!body.querySelector('pre').textContent.includes('Normal writing'), 'Subsequent typing was captured as code');
      const saved = changes.at(-1)?.body;
      assert(saved?.includes('Normal writing'), 'Text after code was omitted from the autosave snapshot');
      if (useDatabase) {
        await window.notesAPI.saveNote(noteId,{body:saved,markupLanguage:2},updatedAt);
        const reopened = (await window.notesAPI.snapshot()).notes.find(n => n.id === noteId);
        editor.clear(); editor.open(reopened);
        assert(body.querySelector('pre').textContent === before && body.querySelector('pre').nextElementSibling.textContent === 'Normal writing',
          'Joplin round trip changed the code or following paragraph');
      }

      open('<pre>alpha</pre><p>Existing paragraph</p>');
      let pre = body.querySelector('pre');
      place(pre.firstChild, pre.firstChild.length);
      enter();
      assert(atCode(), 'First Return should start a new code line');
      enter({shiftKey:true});
      assert(atCode(), 'Shift+Return should retain a blank line in code');
      document.execCommand('insertText',false,'beta');
      assert(/^alpha\n\nbeta/.test(body.querySelector('pre').innerText), 'The intentional blank line in code was lost');
      enter();
      assert(atCode(), 'Return after the last nonempty line should stay in the code block');
      enter();
      assert(outside(), 'A second Return at the empty last line did not exit');
      assert(body.querySelector('pre').innerText.startsWith('alpha\n\nbeta'), 'Exiting damaged an interior blank line');
      assert(body.lastElementChild.textContent === 'Existing paragraph', 'Exiting removed following text');

      open('<pre>alpha\n\nomega</pre>');
      pre = body.querySelector('pre');
      place(pre.firstChild, 'alpha\n'.length);
      enter();
      assert(atCode() && body.querySelector('pre').textContent.includes('omega'), 'Return inside the code block discarded its suffix');

      open(source);
      place(body.querySelector('code').firstChild, 3);
      const leave = editorHost.querySelector('[data-writer-action="leave-code"]');
      assert(leave && !leave.hidden, 'The Leave code button did not appear');
      leave.focus();
      leave.click();
      assert(outside() && body.querySelector('pre').nextElementSibling?.matches('p'), 'The Leave code button did not restore the editing caret');
      document.execCommand('undo');
      assert(!body.querySelector('pre').nextElementSibling, 'Undo after Leave code kept the extra paragraph');

      open('<pre>protected</pre>', true);
      assert(leave.hidden, 'Read-only code exposed the editing control');
      pre = body.querySelector('pre');
      place(pre.firstChild,3);
      const protectedHTML = body.innerHTML;
      enter({metaKey:true});
      assert(body.innerHTML === protectedHTML && changes.length === 0, 'Read-only code was modified');
    } finally {
      if (wasOpen && toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
    }
    return '⌘Return and double Return exited code, Shift+Return kept a blank code line, and native undo/redo, rich saves and read-only handling passed.';
  } finally {editor.clear(); editorHost.remove();}
}
