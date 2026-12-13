// Formatting chosen from the phone's text selection menu. Runs in WebKit and Chromium.
async function runSelectionFormatRegression() {
  const host = document.createElement('div');
  document.getElementById('lots-app').append(host);
  const editor = window.LotsEditor.mount(host, {compactToolbar:true});
  const rich = host.querySelector('.lon-rich'), selection = getSelection();
  const check = (ok, text) => { if (!ok) throw Error('Selection format: ' + text + ' ' + rich.innerHTML); };
  const wait = () => new Promise(done => setTimeout(done, 15));
  let id = 0;
  const open = async (options = {}) => {
    editor.open({id:String(++id).padStart(32,'0'),title:'Format',body:'<p>one two three</p>',markupLanguage:2}, options);
    await wait();
    rich.focus();
    const text = document.createTreeWalker(rich, NodeFilter.SHOW_TEXT).nextNode();
    selection.setBaseAndExtent(text, 4, text, 7);
    await wait();
  };
  try {
    for (const action of ['bold','italic','underline','strike']) {
      await open();
      const plain = editor.snapshot().body;
      check(editor.selectedFormat()?.[action] === false, action + ' starts off');
      editor.formatSelection(action, '');
      check(editor.selectedFormat()?.[action] === true, action + ' turns on');
      check(selection.toString() === 'two' && rich.textContent === 'one two three', action + ' keeps the selection');
      check(editor.snapshot().body !== plain, action + ' is saved');
      editor.undo();
      check(editor.snapshot().body === plain, action + ' can be undone');
    }
    for (const kind of ['highlight','ink']) for (const [name,value] of editor.palettes[kind]) {
      if (!value.startsWith('#')) continue;
      await open();
      editor.formatSelection(kind, value);
      const property = kind === 'ink' ? 'color' : 'background-color';
      const rgb = 'rgb(' + [1,3,5].map(i => parseInt(value.slice(i, i + 2), 16)).join(', ') + ')';
      const painted = [...rich.querySelectorAll('*')].filter(el => el.style.getPropertyValue(property) === rgb ||
        kind === 'ink' && getComputedStyle(el).color === rgb && el !== rich.firstElementChild);
      check(painted.length && painted.every(el => el.textContent === 'two'), kind + ' ' + name);
      check(selection.toString() === 'two', kind + ' keeps the selection');
      editor.formatSelection(kind, kind === 'ink' ? 'inherit' : 'transparent');
      check(![...rich.querySelectorAll('*')].some(el => el.style.getPropertyValue(property) === rgb), kind + ' clears');
    }
    await open();
    const before = editor.snapshot().body;
    editor.formatSelection('highlight', 'url(x)');
    editor.formatSelection('undo', '');
    selection.collapseToEnd();
    check(editor.selectedFormat() === null, 'no format without selected text');
    editor.formatSelection('bold', '');
    check(editor.snapshot().body === before, 'ignores unknown colors, other commands and a bare caret');
    await open({readOnly:true});
    check(editor.selectedFormat() === null, 'a read-only note offers none');
    editor.formatSelection('bold', '');
    check(!rich.querySelector('b,strong'), 'a read-only note does not change');
  } finally { editor.clear(); host.remove(); }
  return 'PASS: the selection menu formats only the selected text.';
}
