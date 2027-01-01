// Exercise the actual writing surface, browser selection and native editing history.
async function runChecklistReturnBrowserRegression(useDatabase = true) {
  const host = document.createElement('section');
  Object.assign(host.style, {position: 'fixed', inset: '10px', zIndex: 20});
  document.getElementById('lots-app').append(host);
  const edits = [];
  const editor = window.LotsEditor.mount(host, {onChange: note => edits.push(note.body)});
  const body = host.querySelector('.lon-rich');
  const list = items => '<ul class="joplin-checklist">' + items + '</ul>';
  const source = list('<li class="checked">Completed</li><li>Pending</li>');
  const title = 'Checklist Return regression';
  let id = 'f'.repeat(32), notebookId = 'd'.repeat(32), version;

  function assert(value, message) {
    if (!value) throw new Error(message);
  }
  function open(html, readOnly = false) {
    editor.open({id, notebookId, title, body: html, markup_language: 2}, {readOnly});
    edits.length = 0;
  }
  function place(node, offset) {
    body.focus();
    const range = document.createRange();
    range.setStart(node, offset);
    range.collapse(true);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  }
  function activeElement() {
    const node = window.getSelection().anchorNode;
    return node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  }
  function rows() {
    return Array.from(body.querySelectorAll('ul.joplin-checklist > li'));
  }
  function rowText(row) {
    return row.textContent.replace(/[\u200B\uFEFF]/g, '').trim();
  }
  function verifyRows(expected, label) {
    const actual = rows();
    assert(actual.length === expected.length, label + ' (item count ' + actual.length + ')');
    for (const [i, [text, checked]] of expected.entries()) {
      const boxes = actual[i].querySelectorAll('input[type="checkbox"]');
      assert(boxes.length === 1 && boxes[0].checked === checked && (checked || !actual[i].classList.contains('checked')) &&
        rowText(actual[i]) === text,
        label + ' (item ' + (i + 1) + ': ' + actual[i].outerHTML + ')');
    }
  }
  function enter(modifiers = {}) {
    const event = new KeyboardEvent('keydown', {
      key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, ...modifiers
    });
    body.dispatchEvent(event);
    // Untrusted key events omit the browser's editing default; invoke it only when applicable.
    if (!event.defaultPrevented && body.isContentEditable) {
      document.execCommand(modifiers.shiftKey ? 'insertLineBreak' : 'insertParagraph');
    }
  }
  function typed(text) {
    assert(document.execCommand('insertText', false, text), 'Native typing failed');
  }
  function typeAtTaskStart(row, text, label) {
    const before = getSelection().getRangeAt(0);
    assert(before.collapsed && row.contains(before.startContainer), label + ': caret is outside the task');
    const box = row.querySelector('input[type=checkbox]');
    let caret = before.getBoundingClientRect();
    // Element-boundary ranges have no rectangle in WebKit. On an empty line
    // the BR at the insertion point carries the line's position instead.
    if (!caret.height) {
      const next = before.startContainer.childNodes[before.startOffset];
      caret = next?.getBoundingClientRect?.() ?? caret;
    }
    const marker = box.getBoundingClientRect();
    assert(caret.height && caret.left >= marker.right + 2,
      label + ': caret overlaps the checkbox before typing');
    typed(text);
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node && !node.data.includes(text)) node = walker.nextNode();
    assert(node && (box.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING),
      label + ': typing inserted text before the checkbox');
    const first = document.createRange(), offset = node.data.indexOf(text);
    first.setStart(node, offset);
    first.setEnd(node, offset + 1);
    const glyph = first.getBoundingClientRect();
    assert(Math.abs(caret.left - glyph.left) <= 1 && caret.top < glyph.bottom && caret.bottom > glyph.top,
      label + ': first glyph moved from the initial caret column');
  }
  try {
    if (useDatabase) {
      const fs = require('node:fs'), path = require('node:path');
      const home = process.env.LOTSOFNOTES_TEST_HOME;
      assert(home && fs.existsSync(path.join(home, '.lotsofnotes-test-home')), 'A disposable Joplin profile is required');
      notebookId = await window.notesAPI.createNotebook('Checklist editing checks');
      id = await window.notesAPI.createNote(notebookId, title, source, 2);
      version = (await window.notesAPI.snapshot()).notes.find(note => note.id === id).updatedAt;
    }
    open('<ul><li>Parent</li><li>Child<ul><li>Detail</li></ul></li><li>Next</li></ul><p>End</p>');
    const indent = host.querySelector('.lon-list-indent'), outdent = host.querySelector('.lon-list-outdent');
    place(body.querySelector('li'),0);
    assert(!indent.hidden && indent.disabled && outdent.disabled,'Cannot nest before the first item');
    place(body.querySelector('li:nth-child(2)').firstChild,2);
    assert(indent.offsetWidth && !indent.disabled && outdent.disabled,'Depth controls missing');
    indent.click();
    assert(body.querySelector('li > ul > li > ul > li')?.textContent==='Detail' &&
      getSelection().anchorNode.data==='Child' && getSelection().anchorOffset===2,'Indent lost subtree or caret');
    open(editor.snapshot().body);
    const child = body.querySelector('li > ul > li');
    assert(child?.firstChild.data==='Child','Nested item did not reopen');
    place(child.firstChild,2);
    outdent.click();
    assert(body.querySelector('li:nth-child(2) > ul > li')?.textContent==='Detail' &&
      body.querySelector('li:nth-child(3)')?.textContent==='Next','Outdent lost children or reordered items');
    place(body.querySelector('p').firstChild,0);
    assert(indent.hidden && outdent.hidden,'Unexpected depth controls outside lists');
    open(list('<li class="checked">Done<ul><li>Plain bullet</li></ul></li>'));
    place(body.querySelector('li li').firstChild,2);
    outdent.click();
    open(editor.snapshot().body);
    assert(body.querySelectorAll('input').length===1 && body.querySelector('input').checked &&
      body.querySelector('li:nth-child(2)')?.textContent==='Plain bullet','Outdent turned a plain bullet into a task');
    open(source);
    verifyRows([['Completed', true], ['Pending', false]], 'Opening class-only checklist');
    assert(edits.length === 0 && editor.snapshot().body === source, 'Opening a checklist rewrote its source');
    place(rows()[0].lastChild, 'Completed'.length);
    enter();
    assert(rows()[1]?.contains(activeElement()), 'Return from a checked item misplaced the caret');
    verifyRows([['Completed', true], ['', false], ['Pending', false]], 'Return from a checked item');
    typeAtTaskStart(rows()[1], 'Review', 'Empty task created by Return');
    place(rows()[2].lastChild, 'Pending'.length);
    enter();
    typed('Archive');
    verifyRows([['Completed', true], ['Review', false], ['Pending', false], ['Archive', false]], 'Return from an unchecked item');
    rows()[1].querySelector('input').click();
    const editedRows = [['Completed', true], ['Review', true], ['Pending', false], ['Archive', false]];
    verifyRows(editedRows, 'Toggling a newly inserted checkbox');
    const saved = editor.snapshot().body;
    assert(edits.length && edits.at(-1) === saved, 'Checklist changes did not reach autosave');
    editor.clear();
    if (useDatabase) {
      await window.notesAPI.saveNote(id, {body: saved, markupLanguage: 2}, version);
      editor.open((await window.notesAPI.snapshot()).notes.find(note => note.id === id));
    } else {
      open(saved);
    }
    verifyRows(editedRows, 'Reloaded checkbox state and item text');

    open(list('<li class="checked"><strong>AlphaBeta</strong></li>'));
    place(body.querySelector('strong').firstChild, 5);
    enter();
    verifyRows([['Alpha', true], ['Beta', false]], 'Return inside formatted text');
    assert(rows().every(row => row.querySelector('b,strong')), 'A split removed inline formatting');
    assert(rows()[1].contains(activeElement()), 'Splitting text placed the caret outside the new item');
    assert(document.execCommand('undo'), 'Undo of a checklist split was unavailable');
    verifyRows([['AlphaBeta', true]], 'Native undo of a checklist split');
    assert(document.execCommand('redo'), 'Redo of a checklist split was unavailable');
    verifyRows([['Alpha', true], ['Beta', false]], 'Native redo of a checklist split');

    open('<p>Before</p>' + list('<li>First</li><li class="checked"><br></li><li class="checked">Last</li>') + '<p>After</p>');
    const empty = rows()[1];
    place(empty, 1);
    enter();
    const lists = body.querySelectorAll('ul.joplin-checklist');
    assert(lists.length === 2, 'Exiting an empty middle item failed to separate the later checklist');
    const writing = activeElement()?.closest('p,div');
    assert(writing && writing !== body && lists[0].nextElementSibling === writing &&
      writing.nextElementSibling === lists[1], 'The empty middle item did not yield a writing line between both lists');
    typed('A paragraph');
    assert(writing.textContent.trim() === 'A paragraph', 'Typing after an empty item reentered the checklist');
    verifyRows([['First', false], ['Last', true]], 'Adjacent checklist after exit');
    assert(body.firstElementChild.textContent === 'Before' && body.lastElementChild.textContent === 'After',
      'Exiting the checklist changed adjacent prose');

    open(list('<li>First</li><li><br></li>'));
    place(rows()[1], 1);
    enter();
    typed('Outside');
    verifyRows([['First', false]], 'Exiting the final empty checklist item');
    assert(!activeElement()?.closest('li') && body.lastElementChild.textContent.trim() === 'Outside',
      'Return at the end of the list did not resume ordinary writing');

    open(list('<li><br></li>'));
    place(rows()[0], 1);
    enter();
    typed('Start here');
    assert(!body.querySelector('ul,li,input') && body.textContent.trim() === 'Start here',
      'Exiting the only empty item left a checklist in the document');

    open(list('<li>Only item</li>'));
    place(rows()[0].lastChild, 'Only item'.length);
    const paragraphEvent = new InputEvent('beforeinput', {inputType: 'insertParagraph', bubbles: true, cancelable: true});
    body.dispatchEvent(paragraphEvent);
    if (!paragraphEvent.defaultPrevented) document.execCommand('insertParagraph');
    verifyRows([['Only item', false], ['', false]], 'Return received through beforeinput');
    enter();
    typed('Finished');
    verifyRows([['Only item', false]], 'Two successive Returns');
    assert(body.lastElementChild.textContent.trim() === 'Finished' && !activeElement()?.closest('li'),
      'A second Return kept the caret in a checklist');

    open(list('<li><b>OneTwo</b></li>'));
    place(body.querySelector('b,strong').firstChild, 3);
    const nativeCommand = document.execCommand.bind(document);
    const sendParagraph = () => body.dispatchEvent(
      new InputEvent('beforeinput', {inputType:'insertParagraph', bubbles:true, cancelable:true}));
    try {
      document.execCommand = (command, ...args) => command === 'insertParagraph' ? false : nativeCommand(command, ...args);
      sendParagraph();
      verifyRows([['One', false], ['Two', false]], 'Software keyboard with nested editing commands unavailable');
      place(rows()[1].querySelector('strong,b').firstChild, 3);
      sendParagraph();
      sendParagraph();
      typed('After');
      verifyRows([['One', false], ['Two', false]], 'Software keyboard exiting its empty row');
      assert(body.lastElementChild.textContent === 'After' && !activeElement()?.closest('li'),
        'Software keyboard failed to resume ordinary text');
    } finally { delete document.execCommand; }

    open(list('<li class="checked">OneTwo</li>'));
    place(rows()[0].lastChild, 3);
    enter({shiftKey: true});
    assert(rows()[0].contains(activeElement()) && rows()[0].innerText.includes('\n'),
      'Shift-Return did not insert a line break inside the current item');
    typed('Line');
    verifyRows([['OneLineTwo', true]], 'Shift-Return retained the existing checkbox');

    open('<ul><li>Regular bullet</li></ul>');
    place(body.querySelector('li').firstChild, 7);
    enter();
    assert(body.querySelectorAll('ul > li').length === 2 && !body.querySelector('input,.joplin-checklist'),
      'Ordinary bullet items acquired checkbox semantics');

    open(source, true);
    place(rows()[0].lastChild, 3);
    const before = body.innerHTML;
    enter();
    enter({shiftKey: true});
    body.dispatchEvent(new InputEvent('beforeinput', {inputType: 'insertParagraph', bubbles: true, cancelable: true}));
    assert(body.innerHTML === before && edits.length === 0 && editor.snapshot().body === source,
      'Enter modified a read-only checklist');
    open('');
    host.querySelector('[data-writer-action=checklist]').click();
    typeAtTaskStart(rows()[0], 'First task', 'Empty task created by toolbar');
    enter();
    verifyRows([['First task', false], ['', false]], 'Typing immediately after toolbar insertion');
    enter();
    typed('Normal line');
    verifyRows([['First task', false]], 'Leaving the toolbar-created checklist');
    assert(body.lastElementChild.matches('p,div') && body.lastElementChild.textContent === 'Normal line',
      'Typing after two Returns stayed inside the toolbar-created checklist');

    const savedEmptyTask = list('<li><input type="checkbox"></li>');
    open(savedEmptyTask);
    const blank = rows()[0], checkbox = blank.querySelector('input');
    // Home or a click in the gutter can deliver a collapsed range before
    // the noneditable checkbox. Check the selection before sending any text.
    place(checkbox.parentNode, Array.from(checkbox.parentNode.childNodes).indexOf(checkbox));
    assert(edits.length === 0 && editor.snapshot().body === savedEmptyTask,
      'Placing the caret in an imported empty task rewrote its content');
    typeAtTaskStart(blank, 'Left edge', 'Caret at the leading edge of a checkbox');
    verifyRows([['Left edge', false]], 'Typing from the checkbox gutter');

    for (const html of [
      '<ul><li data-checked="true">First</li><li data-checked="false">Second</li></ul>',
      '<ul data-checked="true"><li>First</li></ul><ul data-checked="false"><li>Second</li></ul>',
      '<ol><li data-list="checked">First</li><li data-list="unchecked">Second</li></ol>',
      '<ul data-is-checklist="1"><li class="checked">First</li><li>Second</li></ul>',
      '<p><input type="checkbox" checked>First</p><p><input type="checkbox">Second</p>',
      '<div><label><input type="checkbox" checked></label>First</div><div><label><input type="checkbox"></label>Second</div>'
    ]) {
      open(html);
      const original = body.querySelectorAll('li');
      const check = original[0]?.querySelector('input[type=checkbox]');
      assert(check?.checked && original[1]?.querySelector('input[type=checkbox]')?.checked === false,
        'A synced checklist lost its checked or unchecked state: ' + html);
      assert(edits.length === 0 && editor.snapshot().body === html, 'Opening imported tasks changed storage');
      check.focus();
      const onBox = new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true});
      check.dispatchEvent(onBox);
      assert(onBox.defaultPrevented && activeElement()?.closest('li')?.querySelector('input[type=checkbox]')?.checked === false,
        'Return on a focused checkbox failed to continue that row');
      typed('Next');
      assert([...body.querySelectorAll('li')].map(rowText).join('|') === 'First|Next|Second',
        'Continuing a synced checklist misplaced the new text: ' + html);
    }

    if (useDatabase) {
      const markdown = '* [x] Done\n* Ordinary bullet\n* [ ] **Open**\n\n+ [X] Another\n+ [ ] Last';
      editor.open({id, notebookId, title, body:markdown, markup_language:1});
      for (let i = 0; i < 50 && !body.isContentEditable; i++) await new Promise(r => setTimeout(r, 10));
      const items = body.querySelectorAll('li');
      assert(items.length === 5 && !items[1].querySelector('input') && items[0].querySelector('input')?.checked &&
        items[2].querySelector('input')?.checked === false && items[3].querySelector('input')?.checked,
        'The desktop Markdown renderer lost per-item task markers');
      place(items[2].querySelector('strong').firstChild, 4);
      enter();
      typed('Continue Markdown');
      assert(body.querySelectorAll('li')[3].querySelector('input')?.checked === false &&
        rowText(body.querySelectorAll('li')[3]) === 'Continue Markdown', 'Return in a synced Markdown task failed');
    }

    const softDelete = () => {
      const event = new InputEvent('beforeinput', {inputType:'deleteContentBackward',bubbles:true,cancelable:true});
      body.dispatchEvent(event);
      if (!event.defaultPrevented && body.isContentEditable) document.execCommand('delete');
    };
    const checkedTask = '<li><input type="checkbox" checked>Done</li>';
    const plainItem = '<li>Plain</li>';
    const mixed = items=>'<ul>'+items+'</ul>';
    const labelNode = li=>document.createTreeWalker(li,NodeFilter.SHOW_TEXT).nextNode();
    const listTool = name=>host.querySelector('.lon-tools [data-writer-action="'+name+'"]').click();
    const forward = soft=>{
      const event = soft ? new InputEvent('beforeinput',{inputType:'deleteContentForward',bubbles:true,cancelable:true}) :
        new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true});
      if (body.dispatchEvent(event)) document.execCommand('forwardDelete');
    };
    for (const items of [checkedTask+plainItem,plainItem+checkedTask]) {
      for (const soft of [true,false]) {
        open(mixed(items));
        const firstLabel = labelNode(body.querySelector('li'));
        place(firstLabel,firstLabel.length);
        forward(soft);
        assert(body.querySelectorAll('li').length===2 && body.querySelector('input:checked')?.closest('li').textContent==='Done' &&
          body.querySelector('li:last-child').contains(activeElement()) && !edits.length,'Delete crossed a checkbox boundary');
      }
    }
    open(mixed(plainItem+checkedTask+plainItem));
    const adjacent = body.querySelectorAll('li');
    place(labelNode(adjacent[0]),1);
    getSelection().extend(labelNode(adjacent[1]),2);
    softDelete();
    const joined = editor.snapshot().body;
    open(joined);
    assert(!/line-through|<strike|<s>/.test(joined) && body.textContent==='PnePlain' &&
      !body.querySelector('input,[data-lon-done]'),'Range deletion copied a completed task style to a plain bullet: '+joined);
    open(mixed(checkedTask+'<li><br></li>'+plainItem));
    place(labelNode(body.querySelector('li')),4);
    forward(true);
    assert(body.querySelectorAll('li').length===2 && body.querySelector('input:checked') &&
      body.lastElementChild.textContent==='DonePlain','Removing a blank separator changed its neighbors');
    const parent = mixed('<li><input type="checkbox" checked>Done<ul>'+plainItem+'</ul></li>'+plainItem);
    for (const at of [0,4]) {
      open(parent);
      place(labelNode(body.querySelector('li')),at);
      enter(); typed('New');
      open(editor.snapshot().body);
      const original=body.querySelector('input:checked')?.closest('li');
      const added=body.querySelector('input:not(:checked)')?.closest('li');
      assert(original?.querySelector('ul li')?.textContent==='Plain' && original.textContent==='DonePlain' &&
        added?.textContent==='New' && !added.querySelector('s,strike,[data-lon-done]') &&
        (at ? original.nextElementSibling : original.previousElementSibling)===added,
        'Return transferred children or completion to the new task: '+body.innerHTML);
    }
    open(mixed('<li>Parent<ul>'+checkedTask+'</ul></li>'));
    place(body.querySelector('li').firstChild,6);
    enter(); typed('Next');
    assert(body.querySelector('li:first-child > ul input:checked') && body.querySelector('li:nth-child(2)').textContent==='Next',
      'Adding a bullet moved the existing subtask');
    for (const action of ['bullets','numbers']) {
      open(mixed(checkedTask+checkedTask));
      place(labelNode(body.querySelector('li')),2);
      listTool(action);
      const result = editor.snapshot().body;
      assert(editor.undo() && body.querySelectorAll('input:checked').length===2,'Undo lost the original checkbox');
      open(result);
      assert(body.querySelector((action==='numbers'?'ol':'ul')+' > li')?.textContent==='Done' &&
        body.querySelectorAll('input').length===1 && body.querySelector('li:last-child input:checked'),
        'List conversion left a detached checkbox or changed a sibling: '+result);
    }
    open(list(checkedTask)+'<p>New bullet</p>'+list(checkedTask));
    place(body.querySelector('p').firstChild,2);
    listTool('bullets');
    open(editor.snapshot().body);
    assert(body.querySelectorAll('input:checked').length===2 && body.querySelectorAll('input').length===2 &&
      body.querySelectorAll('li')[1].textContent==='New bullet','A bullet between checklists became a task on reopen');
    open(parent);
    place(labelNode(body.querySelector('li')),0);
    softDelete();
    assert(!body.querySelector('input') && body.querySelector('li > ul > li')?.textContent==='Plain',
      'Backspace removed children or left a stray checkbox');
    open(mixed('<li>Parent<ul><li><input type="checkbox"><br></li></ul></li>'+plainItem));
    place(body.querySelector('li li'),1);
    enter(); typed('Promoted');
    assert(body.querySelector('li:nth-child(2) input') && body.querySelector('li:nth-child(2)').textContent==='Promoted' &&
      !body.querySelector('li ul'),'Empty nested Return escaped more than one level');
    open(list('<li>Passport</li><li>Charger</li><li><br></li>'));
    place(rows()[2],1);
    softDelete();
    for (const character of 'Ready to leave.') typed(character);
    const paragraph = editor.snapshot().body;
    open(paragraph);
    verifyRows([['Passport',false],['Charger',false]], 'Typing after the final empty task');
    assert(body.lastElementChild.matches('p') && body.lastElementChild.textContent === 'Ready to leave.',
      'Typing after the final task lost text on reopen: '+paragraph);
    open(list('<li>Keep</li><li class="checked"><br></li><li>Later</li>'));
    place(rows()[1], 1);
    softDelete();
    verifyRows([['Keep',false],['Later',false]], 'Backspace on a blank middle task');
    assert(edits.length === 1 && !activeElement().closest('li'), 'Blank task deletion lost the caret or made duplicate writes');
    typed('Ordinary');
    const afterDelete = editor.snapshot().body;
    open(afterDelete);
    verifyRows([['Keep',false],['Later',false]], 'Reload after removing a blank item');
    assert(body.querySelector('p,div')?.textContent === 'Ordinary', 'Deleted marker came back after save');

    open(list('<li class="checked"><strong>XY</strong></li>'));
    place(body.querySelector('strong').firstChild, 2);
    softDelete();
    verifyRows([['X',true]], 'Partial deletion removed the checked marker');
    // End the typing group before verifying the last deletion.
    open(editor.snapshot().body);
    await new Promise(done=>setTimeout(done,20));
    place(body.querySelector('strong,b').firstChild,1);
    softDelete();
    verifyRows([['',true]], 'The final letter must leave the checked item in place');
    assert(document.execCommand('undo'), 'Unable to undo the final deletion');
    verifyRows([['X',true]], 'Undo restored the wrong content '+body.innerHTML);
    assert(document.execCommand('redo'), 'Redo failed to clear the label');
    verifyRows([['',true]], 'Redo dropped the empty checkbox');
    place(rows()[0],1);
    softDelete();
    assert(!body.querySelector('li,input'), 'Backspace on the empty row did not exit');

    open(list('<li>🌸</li>'));
    place(rows()[0].lastChild,0);
    if (body.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true})))
      document.execCommand('forwardDelete');
    verifyRows([['',false]], 'Forward deletion dropped the marker');
    assert(document.execCommand('undo'), 'Unable to undo a forward delete');
    verifyRows([['🌸',false]], 'Undo of single-grapheme forward deletion');
    open('<p><input type="checkbox">\u200b<br></p>');
    place(rows()[0],1);
    body.dispatchEvent(new KeyboardEvent('keydown',{key:'Backspace',bubbles:true,cancelable:true}));
    assert(!body.querySelector('li,input') && edits.length === 1, 'Hardware Backspace on an imported task');
    open(list('<li>Selected</li>'));
    place(rows()[0].lastChild,0);
    getSelection().extend(rows()[0].lastChild,8);
    softDelete();
    verifyRows([['',false]], 'Removing the label lost the checkbox');
    assert(editor.undo(), 'Unable to undo deletion of a selected label');
    verifyRows([['Selected',false]], 'Undo lost the selected label');
    assert(editor.redo(), 'Unable to redo deletion of a selected label');
    verifyRows([['',false]], 'Redo lost the checkbox');

    open(list('<li class="checked">Done</li>'));
    place(rows()[0].lastChild,4);
    getSelection().extend(rows()[0].lastChild,0);
    softDelete();
    verifyRows([['',true]], 'Backwards selection dropped checked state');
    rows()[0].replaceChildren(document.createElement('br'));
    place(rows()[0],0);
    body.dispatchEvent(new InputEvent('input',{inputType:'deleteContentBackward',bubbles:true}));
    verifyRows([['',true]], 'Input-only deletion lost checked marker');

    open(list('<li>Text</li>'));
    place(rows()[0].lastChild,4);
    rows()[0].lastChild.replaceWith(document.createElement('br'));
    place(rows()[0],1);
    body.dispatchEvent(new InputEvent('input',{inputType:'deleteContentBackward',bubbles:true}));
    verifyRows([['',false]], 'Input-only deletion dropped a checkbox');

    open(list('<li>First</li><li>Middle</li><li>Last</li>'));
    place(rows()[1].lastChild,0);
    softDelete();
    verifyRows([['First',false],['Last',false]], 'Outdent a nonempty task');
    assert(body.querySelector('div,p')?.textContent==='Middle','Task label lost while outdenting');

    open(list('<li>Parent<ul><li>Child</li></ul></li>'));
    const first = rows()[0].childNodes[1];
    place(first,0);
    getSelection().extend(first,first.length);
    softDelete();
    assert(body.textContent.includes('Child'), 'Removed a child when deleting its parent label');
    open(list('<li><br></li>'),true);
    place(rows()[0],1);
    softDelete();
    assert(!edits.length && rows().length===1, 'Delete changed a read-only task');

    open('<p>Inline option <input type="checkbox"> inside ordinary prose.</p>');
    assert(!body.querySelector('li'), 'An inline checkbox in ordinary prose became a checklist');

    const formatTask = ()=>host.querySelector('[data-writer-action=checklist]').click();
    const nested = '<ol start="4"><li>Parent<ul><li>First</li><li><strong>Second</strong></li><li>Last</li></ul></li><li>Other</li></ol>';
    open(nested);
    place(body.querySelector('strong').firstChild,2);
    formatTask();
    const verifyNested = checked=>{
      const child=body.querySelector('strong').closest('li');
      assert(body.querySelectorAll('input').length===1 && child.querySelector(':scope > input')?.checked===checked &&
        !body.querySelector('ol > li').classList.contains('lon-task-row') && body.querySelector('ol').start===4 &&
        body.querySelectorAll('ol > li > ul > li').length===3, 'Wrong nested checkbox target: '+body.innerHTML);
    };
    verifyNested(false);
    assert(editor.undo() && !body.querySelector('input'), 'Undo changed the parent bullet');
    assert(editor.redo(), 'Redo subtask');
    verifyNested(false);
    body.querySelector('input').click();
    open(editor.snapshot().body);
    verifyNested(true);
    place(body.querySelector('strong').firstChild,1);
    formatTask();
    open(editor.snapshot().body);
    assert(!body.querySelector('input') && body.querySelectorAll('ol > li > ul > li').length===3 &&
      body.querySelector('strong').textContent==='Second', 'Removing checkbox dropped the sub-bullet');
    open(nested);
    place(body.querySelector('strong').firstChild,3);
    getSelection().extend(body.querySelector('ul li').firstChild,1);
    document.dispatchEvent(new Event('selectionchange'));
    formatTask();
    open(editor.snapshot().body);
    assert(body.querySelectorAll('ul > li > input').length===2 &&
      !body.querySelector('ol > li > input,ul > li:last-child > input'), 'A backwards selection changed unselected bullets: '+body.innerHTML);
    for (const html of ['<ul><li>Main<br><em>Child</em><br>Tail</li></ul>',
        '<ul><li><strong>Main<br><em>Child</em><br>Tail</strong></li></ul>',
        '<ul><li>Main<div><em>Child</em></div>Tail</li></ul>',
        '<details open><summary>Main</summary><div><p>Before<br><em>Child</em><br>Tail</p></div></details>']) {
      open(html);
      place(body.querySelector('em').firstChild,2);
      formatTask();
      open(editor.snapshot().body);
      assert(body.querySelectorAll('input').length===1 && body.querySelector('em').closest('li')?.textContent==='Child' &&
        body.querySelector('em').closest('li').querySelector(':scope > input') && body.textContent.includes('Tail'),
        'The checkbox moved onto another line: '+body.innerHTML);
    }

    // A decoration on an ancestor strikes through descendants even when
    // getComputedStyle(child).textDecorationLine is "none". Check the path.
    const struck = node=>{
      for (let el=node.parentElement; el && el!==body; el=el.parentElement)
        if (getComputedStyle(el).textDecorationLine.includes('line-through')) return true;
      return false;
    };
    const label = text=>{
      const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) if (walker.currentNode.data===text) return walker.currentNode;
      throw Error('Missing label '+text);
    };
    const style=body.dataset.done;
    body.dataset.done='Gray and strikethrough';
    open('<ul><li><p><input type="checkbox">Wrapped</p></li><li><label><input type="checkbox">Label</label></li></ul>');
    for (const [i,text] of ['Wrapped','Label'].entries()) {
      body.querySelectorAll('input')[i].click();
      assert(struck(label(text)), 'Wrapped task did not strike through: '+text);
    }
    open('<ul><li><input type="checkbox" checked><div>Label</div><div>Second line</div></li></ul>');
    assert(struck(label('Label')) && !struck(label('Second line')), 'Block continuation inherited parent decoration');
    open('<div><input type="checkbox" checked>Imported<ul><li>Plain</li></ul></div>');
    assert(struck(label('Imported')) && !struck(label('Plain')), 'Imported checkbox leaked into its list');
    open('<ul><li><input type="checkbox">Parent <strong>bold</strong><br>Continuation'+
      '<ol><li>Plain</li><li><input type="checkbox">Child<ul><li>Grandchild</li></ul></li></ol>'+
      '</li><li>Sibling</li></ul>');
    const checkLines=(parent,child)=>{
      for(const [text,done] of [['Parent ',parent],['bold',parent],['Continuation',false],
        ['Plain',false],['Child',child],['Grandchild',false],['Sibling',false]])
        assert(struck(label(text))===done,'Incorrect completion formatting: '+text+' '+body.innerHTML);
    };
    body.querySelector('input').click();
    checkLines(true,false);
    body.querySelectorAll('input')[1].click();
    checkLines(true,true);
    const both=editor.snapshot().body;
    assert(!both.includes('data-lon-task') && !both.includes('<span') && !both.includes('line-through'),
      'Display formatting leaked into storage');
    open(both);
    checkLines(true,true);
    body.dataset.done='Gray';
    checkLines(false,false);
    body.dataset.done='None';
    checkLines(false,false);
    body.dataset.done='Strikethrough';
    checkLines(true,true);
    body.querySelector('input').click();
    checkLines(false,true);
    assert(editor.undo(),'Undo parent toggle');
    checkLines(true,true);
    assert(editor.redo(),'Redo parent toggle');
    checkLines(false,true);
    open(both,true);
    checkLines(true,true);
    body.dataset.done=style;

    return 'Checked and unchecked items, rich splits, native undo/redo, empty-list exits, task deletion and reopen, Shift-Return, rich reload and read-only guards passed.';
  } finally {
    editor.clear();
    host.remove();
  }
}
