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
    const picker = editorHost.querySelector('.lon-code-language');
    const painted = kind => Array.from(CSS.highlights.get('lots-code-' + kind) || [])
      .filter(range => body.contains(range.startContainer))
      .map(range => range.startContainer.data.slice(range.startOffset, range.endOffset));
    const repaint = () => new Promise(resolve => setTimeout(resolve, 120));
    function choose(id) {
      picker.focus();
      picker.value = id;
      picker.dispatchEvent(new Event('change', {bubbles:true}));
    }
    const ungroup = editorHost.querySelector('.lon-ungroup');
    assert(editorHost.querySelector('.lon-tools .lon-highlight svg path') &&
      editorHost.querySelector('.lon-tools .lon-ink').textContent==='A','Expected a marker and a text-color A');
    open('<pre>git status\ndocker compose up -d</pre>');
    assert(painted('function').includes('git') && painted('type').includes('-d'),'Missing shell highlighting');
    open('<pre class="language-js">const first = 1;\n'+'// long line '+ 'a'.repeat(66000)+'</pre>');
    assert(painted('keyword').includes('const') && painted('number').includes('1'),'Large block lost all syntax colors');
    const sample = '<pre><code class="language-js">const first = 42;\n  return first;</code></pre>';
    open(sample);
    place(body.querySelector('code').firstChild,3);
    assert(!ungroup.hidden && ungroup.textContent==='Remove code block','Missing remove action');
    ungroup.focus(); ungroup.click();
    const normal = editor.snapshot().body;
    assert(!body.querySelector('pre,code') && body.textContent==='const first = 42;\n  return first;' &&
      body.querySelector('p')?.style.whiteSpace==='pre-wrap' && outside(),'Remove lost code, formatting or caret');
    assert(editor.undo() && editor.snapshot().body===sample && editor.redo() &&
      editor.snapshot().body===normal,'Remove code block history');
    open(normal);
    assert(!body.querySelector('pre,code') && body.textContent.includes('\n  return first;'),'Reopening removed code lost indentation');
    open(sample);
    place(body.querySelector('code').firstChild,4);
    const bodyPicker = editorHost.querySelector('.lon-style');
    bodyPicker.value='p'; bodyPicker.dispatchEvent(new Event('change',{bubbles:true}));
    assert(!body.querySelector('pre,code') && editor.snapshot().body===normal,'Body did not remove code formatting');
    for (const html of ['<blockquote><p>Keep <b>this</b></p></blockquote>',
        '<details open><summary>Keep </summary><div><b>this</b></div></details>']) {
      open(html);
      place(body.querySelector('b,strong').firstChild,1);
      ungroup.click();
      assert(!body.querySelector('details,summary,blockquote') && body.querySelector('b,strong') &&
        body.textContent==='Keep this','Ungroup lost title or formatting');
    }
    open('<p>const apples = 3;</p>');
    place(body.querySelector('p').firstChild, 6);
    const style = editorHost.querySelector('.lon-style');
    style.value = 'pre';
    style.dispatchEvent(new Event('change', {bubbles:true}));
    await repaint();
    assert(!picker.hidden && painted('keyword').includes('const') && painted('number').includes('3'),
      'Formatting text as a code block did not activate highlighting');
    choose('javascript');
    assert(body.querySelector('pre.language-javascript') && !body.querySelector('code'),
      'Formatting a bare block added a redundant code wrapper or lost its language');

    open(source);
    assert(painted('keyword').includes('let') && painted('number').includes('2'), 'Missing automatic code highlighting');
    assert(!changes.length && editor.snapshot().body === source && !body.querySelector('pre span'),
      'Syntax colors modified the note on open');
    const codeText = body.querySelector('code').firstChild;
    place(codeText, 4);
    assert(!picker.hidden && picker.value === '', 'No automatic language control in code');
    choose('plaintext');
    await repaint();
    assert(!painted('keyword').length && editor.snapshot().body.includes('language-plaintext'), 'Plain text retained syntax colors');
    assert(getSelection().anchorNode === codeText && getSelection().anchorOffset === 4, 'Language choice moved the caret');
    editor.undo();
    await repaint();
    assert(editor.snapshot().body === source && painted('number').includes('2'), 'Undo did not restore automatic coloring');
    editor.redo();
    await repaint();
    assert(!painted('number').length, 'Redo failed to turn off highlighting');

    open('<p><code>let x = 17</code></p><pre><code class="hljs language-js">const n = </code></pre>');
    const line = body.querySelector('pre code').firstChild;
    place(line, line.length);
    assert(picker.value === 'javascript' && !painted('number').length, 'Wrong language alias or inline code was colored');
    document.execCommand('insertText', false, '42');
    function pasteCode(text) {
      const paste = new Event('paste', {bubbles:true,cancelable:true});
      Object.defineProperty(paste, 'clipboardData', {value:{
        getData: type => type === 'text/plain' ? text : '<b>unwanted styles</b>'
      }});
      body.dispatchEvent(paste);
    }
    pasteCode('; // <tag> 🗒️');
    await repaint();
    assert(painted('number').includes('42') && painted('comment').join('') === '// <tag> 🗒️', 'Typed or pasted code did not refresh');
    assert(atCode() && !body.querySelector('pre b, pre span') && editor.snapshot().body.includes('&lt;tag&gt;'),
      'Pasting formatted code lost the caret or inserted markup');
    choose('python');
    assert(window.LotsMarkdown.fromHTML(editor.snapshot().body).includes('```python\nconst n = 42; // <tag> 🗒️\n```'),
      'Language did not survive Markdown export');
    choose('');
    assert(!editor.snapshot().body.includes('language-'), 'Auto should remove explicit language');
    const multiline = '\nif (n > 0) {\n\n  return "yes";\n}';
    pasteCode(multiline);
    await repaint();
    assert(body.querySelectorAll('pre').length===1 && body.querySelector('pre').textContent.endsWith(multiline) &&
        painted('string').includes('"yes"'), 'Multiline paste split the code block or rewrote quotes or indentation');
    editor.undo();
    assert(!body.querySelector('pre').textContent.includes('yes'), 'Pasted code was not a single undo step');
    assert(window.LotsMarkdown.fromHTML('<pre class="language-c++">x<br>y</pre>') === '```c++\nx\ny\n```\n',
      'Export lost language or line breaks from a bare code block');
    open('<pre class="language-python"># test<br>return "ok"</pre>', true);
    assert(picker.hidden && painted('string').includes('"ok"') && painted('comment').includes('# test') && !changes.length,
      'Read-only code was not highlighted correctly');
    const oldText = body.querySelector('pre').firstChild;
    editor.clear();
    assert(!Array.from(CSS.highlights.get('lots-code-comment') || []).some(r => r.startContainer === oldText),
      'A closed note left behind syntax ranges');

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
      assert(atCode(), 'A second Return should preserve a blank code line');
      enter({metaKey:true});
      assert(outside(), 'Command-Return did not exit');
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
      assert(leave.hidden && ungroup.hidden, 'Read-only code exposed the editing control');
      pre = body.querySelector('pre');
      place(pre.firstChild,3);
      const protectedHTML = body.innerHTML;
      enter({metaKey:true});
      assert(body.innerHTML === protectedHTML && changes.length === 0, 'Read-only code was modified');
    } finally {
      if (wasOpen && toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
    }
    return 'Syntax colors, language selection, literal paste, Markdown export, code exits, undo/redo, rich saves and read-only handling passed.';
  } finally {editor.clear(); editorHost.remove();}
}
