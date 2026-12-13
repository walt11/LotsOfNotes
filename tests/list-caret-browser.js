// Turning a line into a list item must leave the caret in the same text.
// Runs in WebKit for iOS and in Chromium for Mac.
async function runListCaretRegression() {
  const host = document.createElement('div');
  document.getElementById('lots-app').append(host);
  const editor = window.LotsEditor.mount(host, {compactToolbar:true});
  const rich = host.querySelector('.lon-rich'), selection = getSelection();
  const cases = [
    ['<p>one</p><p>two</p>', 'p:last-child', 2, 'one|twXo'],
    ['<p>one</p><p>two</p>', 'p:last-child', 3, 'one|twoX'],
    ['<p>one</p><p>two</p><p>three</p>', 'p:nth-child(2)', 0, 'one|Xtwo|three'],
    ['<p>one<br>two</p>', 'p', 'end', 'one|twoX'],
    ['<p>one</p><p><br></p>', 'p:last-child', 'empty', 'one|X'],
    ['<ul><li>one</li></ul><p>two</p>', 'p', 3, 'one|twoX'],
    ['', '', 'empty', 'X'],
    ['<pre><code>one\n\n</code></pre><p><br></p>', 'p', 'empty', 'X'],
    ['<pre><code>one\n\n</code></pre><p><br></p><p><br></p>', 'p:last-child', 'empty', 'X'],
    ['<pre><code>one\n\n</code></pre><p>two</p>', 'p', 3, 'twoX']
  ];
  let id = 0;
  try {
    for (const action of ['bullets','numbers']) for (const [body,selector,offset,expected] of cases) {
      editor.open({id:String(++id).padStart(32,'0'),title:'List',body,markupLanguage:2});
      await new Promise(done => setTimeout(done, 5));
      rich.focus();
      const line = selector ? rich.querySelector(selector) : rich;
      if (offset === 'empty') selection.collapse(line, 0);
      else if (offset === 'end') selection.collapse(line, line.childNodes.length);
      else selection.collapse(line.firstChild, offset);
      // Let the editor record the new selection, as it does before a real tap.
      await new Promise(done => setTimeout(done, 15));
      host.querySelector('[data-writer-action="'+action+'"]').click();
      const anchor = selection.anchorNode;
      const item = (anchor.nodeType === 1 ? anchor : anchor.parentElement).closest('li');
      document.execCommand('insertText', false, 'X');
      const lines = [...rich.querySelectorAll('p,li')].flatMap(el => [...el.childNodes]
        .filter(n => !/^(UL|OL|LI|P)$/.test(n.nodeName)).map(n => n.textContent.trim())).filter(Boolean).join('|');
      if (!item || lines !== expected) throw Error('List caret: '+action+' on '+(body || 'an empty note')+' gave '+lines);
    }
    // A heading, and turning the list off again, use the same line.
    const style = host.querySelector('select');
    for (const change of [() => { style.value = 'h2'; style.onchange(); },
      () => { for (let i = 0; i < 2; i++) host.querySelector('[data-writer-action="bullets"]').click(); }]) {
      editor.open({id:String(++id).padStart(32,'0'),title:'Code',body:'<pre><code>one\n\n</code></pre><p><br></p><p><br></p>',markupLanguage:2});
      await new Promise(done => setTimeout(done, 5));
      rich.focus();
      selection.collapse(rich.lastElementChild, 0);
      await new Promise(done => setTimeout(done, 15));
      change();
      document.execCommand('insertText', false, 'X');
      if (rich.lastElementChild.textContent !== 'X') throw Error('List caret: left its line below code: '+rich.innerHTML);
    }
    // Each command changes only its own line, keeps the caret, and undoes in
    // one step. "|" marks the caret and "[" "]" a selection.
    const tool = name => host.querySelector('[data-writer-action="'+name+'"]').click();
    const styled = value => { style.value = value; style.onchange(); };
    // Chromium sends no beforeinput for a scripted Return, so press the key.
    const enter = () => {
      if (rich.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true,cancelable:true})))
        document.execCommand('insertParagraph');
    };
    const box = '<input type="checkbox">', rows = [box+' one', box+' two|', box+' three'];
    const list = (items, tag = 'ul') => '<'+tag+'>'+items.map(i => '<li>'+i+'</li>').join('')+'</'+tag+'>';
    const steps = [
      ['bullet a checklist item', list(rows), () => tool('bullets'), '<ul><li>[x]one</li></ul><ul><li>two|</li></ul><ul><li>[x]three</li></ul>'],
      ['number a checklist item', list(rows), () => tool('numbers'), '<ul><li>[x]one</li></ul><ol><li>two|</li></ol><ul><li>[x]three</li></ul>'],
      ['turn a checklist item off', list(rows), () => tool('checklist'), '<ul><li>[x]one</li></ul><p>two|</p><ul><li>[x]three</li></ul>'],
      ['keep a checklist item whole', list(rows), () => styled('h1'), '<ul><li>[x]one</li><li>[x]two|</li><li>[x]three</li></ul>'],
      ['check the middle of a line', '<p>one</p><p>t|wo</p><p>three</p>', () => tool('checklist'), '<p>one</p><ul><li>[x]t|wo</li></ul><p>three</p>'],
      ['check a bullet', list(['one','two|','three']), () => tool('checklist'), '<ul><li>one</li></ul><ul><li>[x]two|</li></ul><ul><li>three</li></ul>'],
      ['bullet below a checklist', list([box+' one'])+'<p>two|</p>', () => tool('bullets'), '<ul><li>[x]one</li></ul><ul><li>two|</li></ul>'],
      ['switch numbers to bullets', list(['one','two|','three'],'ol'), () => tool('bullets'), '<ol><li>one</li></ol><ul><li>two|</li></ul><ol><li>three</li></ol>'],
      ['turn a bullet off', list(['one','two|','three']), () => tool('bullets'), '<ul><li>one</li></ul><p>two|</p><ul><li>three</li></ul>'],
      ['turn a bullet with sub-items off', '<ul><li>two|<ul><li>sub</li></ul></li></ul>', () => tool('bullets'), '<p>two|</p><ul><li>sub</li></ul>'],
      ['number several bullets', list(['[one','two]','three']), () => tool('numbers'), '<ol><li>one</li><li>two</li></ol><ul><li>three</li></ul>'],
      ['number a bullet and its sub-item', '<ul><li>[one<ul><li>two]</li></ul></li></ul>', () => tool('numbers'), '<ol><li>one<ol><li>two</li></ol></li></ol>'],
      ['uncheck several items', list([box+' [one',box+' two]',box+' three']), () => tool('checklist'), '<p>one</p><p>two</p><ul><li>[x]three</li></ul>'],
      ['bullet several lines', '<p>[one</p><p>two]</p><p>three</p>', () => tool('bullets'), '<ul><li>one</li><li>two</li></ul><p>three</p>'],
      ['bullet a heading', '<p>one</p><h2>two|</h2>', () => tool('bullets'), '<p>one</p><ul><li>two|</li></ul>'],
      ['heading in a list', list(['one','two|','three']), () => styled('h2'), '<ul><li>one</li><li><h2>two|</h2></li><li>three</li></ul>'],
      ['bullet from a code block', '<pre><code>two|</code></pre><p>three</p>', () => tool('bullets'), '<pre><code>two</code></pre><ul><li>|</li></ul><p>three</p>'],
      ['code to body', '<pre><code>one\ntwo|</code></pre>', () => styled('p'), '<p>one<br>two|</p>'],
      ['highlighted code to body', '<pre><code><b>one\n</b><i>two|</i></code></pre>', () => styled('p'), '<p><strong>one<br></strong><em>two|</em></p>'],
      ['divider inside code', '<pre><code>on|e</code></pre>', () => {
        host.querySelector('.lon-tools').scrollLeft = 99999;
        tool('more');
        [...host.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Divider')).click();
      }, '<pre><code>on</code></pre><hr><p>|</p><pre><code>e</code></pre>'],
      ['quote to body', '<blockquote><p>one</p><p>two|</p><p>three</p></blockquote>', () => styled('p'), '<blockquote><p>one</p></blockquote><p>two|</p><blockquote><p>three</p></blockquote>'],
      ['leave a quote', '<blockquote><p>one</p><p>|<br></p></blockquote><p>three</p>', enter, '<blockquote><p>one</p></blockquote><p>|</p><p>three</p>'],
      ['heading in a table', '<table><tbody><tr><td>a</td><td>two|</td></tr></tbody></table>', () => styled('h2'), '<table><tbody><tr><td>a</td><td><h2>two|</h2></td></tr></tbody></table>']
    ];
    const shape = () => {
      const copy = rich.cloneNode(true);
      for (const n of copy.querySelectorAll('input')) n.replaceWith('[x]');
      for (const n of copy.querySelectorAll('br')) if (!n.nextSibling && !n.closest('strong,em')) n.remove();
      for (const n of copy.querySelectorAll('span')) n.replaceWith(...n.childNodes);
      for (const n of copy.querySelectorAll('*')) while (n.attributes.length) n.removeAttribute(n.attributes[0].name);
      return copy.innerHTML.replace(/\[x\]\s+/g, '[x]').replace(/<p><\/p>$/, '');
    };
    const mark = token => {
      const texts = document.createTreeWalker(rich, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const node = texts.currentNode, at = node.data.indexOf(token);
        if (at < 0) continue;
        node.deleteData(at, 1);
        if (node.data) return [node, at];
        const parent = node.parentNode, index = [...parent.childNodes].indexOf(node);
        node.remove();
        return [parent, index];
      }
      return null;
    };
    for (const [name,body,change,expected] of steps) {
      // Find the caret in the opened note, then open it again without the marks.
      const plainBody = body.replace(/[|[\]]/g, '');
      const path = node => { const p = []; for (; node !== rich; node = node.parentNode) p.unshift([...node.parentNode.childNodes].indexOf(node)); return p; };
      const walk = p => p.reduce((node, i) => node.childNodes[i] || node, rich);
      editor.open({id:String(++id).padStart(32,'0'),title:'Step',body,markupLanguage:2});
      await new Promise(done => setTimeout(done, 5));
      const start = mark('|') || mark('['), end = mark(']') || start;
      const from = [path(start[0]), start[1]], to = [path(end[0]), end[1]];
      editor.open({id:String(++id).padStart(32,'0'),title:'Step',body:plainBody,markupLanguage:2});
      await new Promise(done => setTimeout(done, 5));
      rich.focus();
      selection.setBaseAndExtent(walk(from[0]), from[1], walk(to[0]), to[1]);
      await new Promise(done => setTimeout(done, 15));
      const before = shape(), saved = editor.snapshot().body;
      change();
      const after = shape(), caret = expected.includes('|');
      if (after !== expected.replace('|', '')) throw Error('List step: '+name+' gave '+after);
      if (after !== before) {
        host.querySelector('[data-writer-action="undo"]').click();
        if (shape() !== before) throw Error('List step: undo after '+name+' gave '+shape());
        host.querySelector('[data-writer-action="redo"]').click();
        if (shape() !== after) throw Error('List step: redo after '+name+' gave '+shape());
      } else if (editor.snapshot().body !== saved) throw Error('List step: '+name+' changed the note');
      if (caret) {
        document.execCommand('insertText', false, '|');
        if (shape() !== expected) throw Error('List step: '+name+' left the caret at '+shape());
      }
    }
  } finally { editor.clear(); host.remove(); }
  return 'PASS: list and style commands change only their own line and keep the caret.';
}
