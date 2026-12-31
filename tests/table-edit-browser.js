// Run in the same Chromium/WebKit document as the real writing surface. With
// useDatabase enabled, the target is a fresh note in the marked disposable profile.
async function runTableEditBrowserRegression(useDatabase = true) {
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const host = document.createElement('section');
  Object.assign(host.style, {position:'fixed', inset:'12px', background:'white', zIndex:1000});
  document.getElementById('lots-app').append(host);
  const writes = [];
  const editor = window.LotsEditor.mount(host, {onChange:note => writes.push(note.body)});
  const body = host.querySelector('.lon-rich');
  const source = '<p>Before the table</p><table><thead><tr><th>Left</th><th>Right</th></tr></thead>' +
    '<tbody><tr><td><strong>One</strong></td><td>Two</td></tr><tr><td>Three</td><td>Four</td></tr></tbody></table><p>After the table</p>';
  const merged = '<p>Above</p><table><tbody><tr><td rowspan="2">A</td><td colspan="2">B</td></tr>' +
    '<tr><td>C</td><td>D</td></tr><tr><td>E</td><td>F</td><td>G</td></tr></tbody></table><p>Below</p>';
  const title = 'Table editing regression';
  let id = 'e'.repeat(32), notebookId = 'f'.repeat(32), updatedAt;
  const tick = () => new Promise(resolve => setTimeout(resolve, 25));
  const table = () => body.querySelector('table');
  const tools = () => host.querySelector('[data-lon-table-tools]');
  const menu = () => host.querySelector('[data-lon-table-menu]');
  function open(html, readOnly = false) {
    editor.open({id, notebookId, title, body:html, markup_language:2}, {readOnly});
    writes.length = 0;
  }
  function locate(cell) {
    body.focus();
    const range = document.createRange();
    range.selectNodeContents(cell); range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges(); selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  }
  function focusCell() {
    const node = window.getSelection()?.anchorNode;
    const cell = (node?.nodeType === 1 ? node : node?.parentElement)?.closest('td,th');
    return cell && body.contains(cell) ? cell : null;
  }
  function tab(shiftKey = false) {
    const event = new KeyboardEvent('keydown', {key:'Tab', code:'Tab', shiftKey, bubbles:true, cancelable:true});
    body.dispatchEvent(event);
    return event.defaultPrevented;
  }
  function type(text) {
    assert(document.execCommand('insertText',false,text), 'Native input failed in a table cell');
  }
  function rows() {
    return Array.from(table().rows, row => Array.from(row.cells, cell => cell.textContent.trim()));
  }
  function expectRows(expected,label) {
    assert(JSON.stringify(rows()) === JSON.stringify(expected), label + ': ' + JSON.stringify(rows()));
  }
  function checkSurroundings(before='Before the table',after='After the table') {
    assert(body.querySelectorAll('table').length === 1 && table().previousElementSibling?.textContent === before &&
      table().nextElementSibling?.textContent === after, 'Table edit changed surrounding content');
  }
  async function showMenu(cell) {
    if (cell) locate(cell);
    await tick();
    const trigger = tools()?.querySelector('[data-table-tool="menu"]');
    assert(trigger && !tools().hidden && !trigger.disabled, 'Table options did not follow the selected cell');
    trigger.click();
    await tick();
    assert(menu() && !menu().hidden, 'Table options menu did not open for ' +
      (cell?.textContent.slice(0,12) || 'empty cell') + ' in row ' + cell?.parentElement?.rowIndex +
      ' viewport ' + [visualViewport.offsetTop, visualViewport.height,trigger.getBoundingClientRect().top,
        host.getBoundingClientRect().top,cell?.getBoundingClientRect().top]);
    assert(document.activeElement===body, 'Opening table options stole the editor focus');
  }
  async function edit(cell,action,mayGuard = false) {
    await showMenu(cell);
    const button = menu().querySelector('[data-table-action="'+action+'"]');
    assert(button, 'Missing table action '+action);
    if (button.disabled || button.getAttribute('aria-disabled') === 'true') {
      assert(mayGuard,'Unexpectedly disabled table action '+action);
      return false;
    }
    button.click();
    await tick();
    assert(!menu() || menu().hidden, 'Table menu remained open after '+action);
    return true;
  }
  // Expand merged cells into a logical grid. A live rowspan/colspan takes
  // multiple positions; duplicate ordinary cells must not masquerade as a span.
  function logicalGrid() {
    const matrix = [];
    for (const [r,row] of Array.from(table().rows).entries()) {
      matrix[r] ||= [];
      let c = 0;
      for (const cell of row.cells) {
        while (matrix[r][c]) ++c;
        for (let dy = 0; dy < cell.rowSpan; dy++) {
          matrix[r+dy] ||= [];
          for (let dx = 0; dx < cell.colSpan; dx++) {
            assert(!matrix[r+dy][c+dx], 'A table operation introduced overlapping spans');
            matrix[r+dy][c+dx] = cell;
          }
        }
        c += cell.colSpan;
      }
    }
    return matrix;
  }
  function expectGrid(expected) {
    const actual = logicalGrid().map(row => row.map(cell => cell.textContent.trim()));
    assert(JSON.stringify(actual) === JSON.stringify(expected), 'Merged table grid: '+JSON.stringify(actual));
  }
  try {
    if (useDatabase) {
      const fs = require('node:fs'), path = require('node:path'), home = process.env.LOTSOFNOTES_TEST_HOME;
      assert(home && fs.existsSync(path.join(home,'.lotsofnotes-test-home')), 'A disposable Joplin profile is required');
      notebookId = await window.notesAPI.createNotebook('Tables regression');
      id = await window.notesAPI.createNote(notebookId,title,source,2);
      updatedAt = (await window.notesAPI.snapshot()).notes.find(note => note.id === id).updatedAt;
    }

    // Insert through the same formatting menu a writer uses, then type in the
    // newly created cell before switching to a fixture with identifiable rows.
    open('<p>New table below</p>');
    const toggle = host.querySelector('[data-writer-action="toolbar"]');
    const expandToolbar = toggle.getAttribute('aria-expanded') !== 'true';
    if (expandToolbar) toggle.click();
    try {
      locate(body.querySelector('p'));
      const more = host.querySelector('[data-writer-action="more"]');
      more.scrollIntoView({block:'nearest',inline:'nearest'}); more.click();
      const insert = host.querySelector('.lon-format-menu [data-writer-action="table"]');
      assert(insert, 'Formatting menu did not offer Table');
      insert.click();
      assert(table()?.tBodies[0]?.rows[0]?.cells[0], 'The editing toolbar did not insert a table body');
      assert(focusCell() === table().rows[0].cells[0], 'New table did not put the typing caret in its first cell');
      type('Header');
      assert(table().rows[0].cells[0].textContent === 'Header', 'Immediate typing missed the first cell');
      const tableButton = host.querySelector('.lon-tools [data-writer-action="table"]');
      assert(tableButton?.getAttribute('aria-label') === 'Table options', 'Table formatting control did not switch to editing');
      if (tableButton.offsetWidth) {
        tableButton.scrollIntoView({block:'nearest', inline:'nearest'});
        tableButton.click();
      } else {
        // On small panes the current command lives in More.
        more.click();
        const hiddenTable = host.querySelector('.lon-format-menu [data-writer-action="table"]');
        assert(hiddenTable?.textContent === 'Table options', 'Overflow menu did not offer the current table commands');
        hiddenTable.click();
      }
      assert(!menu().hidden, 'Table formatting control did not open actions for the current cell');
      menu().querySelector('[data-table-action="column-right"]').click();
      assert(table().rows[0].cells.length === 3 && body.querySelectorAll('table').length === 1,
        'Toolbar table edit inserted a nested table or failed to add a column');
      more.scrollIntoView({block:'nearest', inline:'nearest'}); more.click();
      host.querySelector('.lon-format-menu [data-writer-action="table"]').click();
      assert(!menu().hidden, 'More formatting did not offer actions on the existing table');
      menu().querySelector('[data-table-action="delete-column"]').click();
      locate(table().tBodies[0].rows[0].cells[0]); type('Fresh cell');
      assert(table().tBodies[0].rows[0].cells[0].textContent.includes('Fresh cell') &&
        writes.at(-1)?.includes('Fresh cell'), 'The freshly inserted table did not accept or save direct typing');
    } finally { if (expandToolbar) toggle.click(); }

    const grip = () => host.querySelector('[data-lon-column-grip]');
    const pointer = (type,x) => grip().dispatchEvent(new PointerEvent(type,{
      clientX:x, pointerId:7, pointerType:'touch', isPrimary:true, bubbles:true, cancelable:true
    }));
    async function resize(cell,dx,cancel=false) {
      locate(cell); await tick();
      assert(!grip().hidden,'Missing column grip');
      const x = Math.round(cell.getBoundingClientRect().right);
      pointer('pointerdown',x);
      pointer('pointermove',x+dx);
      pointer(cancel?'pointercancel':'pointerup',x+dx);
      await tick();
    }
    open(source);
    const width = (i) => table().rows[0].cells[i].getBoundingClientRect().width;
    const first = width(0), second = width(1);
    await resize(table().rows[0].cells[0],60,true);
    assert(!writes.length && !table().querySelector('col'), 'Cancel committed column widths');
    await resize(table().rows[0].cells[0],60);
    const sized = editor.snapshot().body;
    assert(writes.length===1 && sized.includes('<col width=') && !sized.includes('grip'),'Column drag did not save one edit: '+sized);
    assert(Math.abs(width(0)-first-60)<2 && Math.abs(width(1)-second)<2,'Resize changed wrong widths: '+[first,second,width(0),width(1)]);
    assert(editor.undo() && editor.snapshot().body===source && editor.redo() && editor.snapshot().body===sized,'Width undo or redo failed');
    open(sized);
    assert(Math.abs(width(0)-first-60)<2 && !writes.length, 'Column width lost on reopen');
    await edit(table().rows[0].cells[0],'column-right');
    assert(table().querySelectorAll('col').length===3 && table().querySelectorAll('col')[1].width==='100','Column insertion lost widths');
    await edit(table().rows[0].cells[1],'delete-column');
    assert(table().querySelectorAll('col').length===2 && Math.abs(width(0)-first-60)<2,'Delete shifted column widths');
    await edit(table().rows[0].cells[0],'reset-widths');
    assert(!table().querySelector('colgroup') && Math.abs(width(0)-first)<2,'Could not reset widths '+[first,width(0),table().outerHTML]);
    body.style.zoom = '1.5';
    const zoomFirst = width(0), zoomSecond = width(1);
    await resize(table().rows[0].cells[0],60);
    assert(Math.abs(width(0)-zoomFirst-60)<3 && Math.abs(width(1)-zoomSecond)<3,
      'Zoom changed unrelated column widths: '+[zoomFirst,zoomSecond,width(0),width(1)]);
    // WebKit reports unscaled client rects on some OS versions.
    const scale = zoomFirst > first*1.25 ? 1.5 : 1;
    body.style.removeProperty('zoom');
    assert(Math.abs(width(0)-(zoomFirst+60)/scale)<3 && Math.abs(width(1)-zoomSecond/scale)<3,'Zoom leaked into saved widths: '+[first,second,zoomFirst,zoomSecond,width(0),width(1)]);
    open('<table><tbody><tr><td>Long text containing a verylongwordwithoutanyspacesinthetext</td><td>B</td></tr></tbody></table>');
    await resize(table().rows[0].cells[0],-2000);
    assert(Math.abs(width(0)-54)<2,'Long content did not wrap at minimum width: '+width(0));
    // The drag must outgrow the writing pane, however wide this window is.
    const wide = Math.max(1600,innerWidth);
    await resize(table().rows[0].cells[1],wide);
    assert(width(1)>wide && table().scrollWidth>table().clientWidth,'Wide table does not scroll: '+[width(1),table().scrollWidth,table().clientWidth]);
    open(merged);
    await resize(table().rows[0].cells[1],70);
    assert(table().querySelectorAll('col').length===3 && Number(table().querySelectorAll('col')[2].width)>=124,'Merged cell resized wrong column');
    open(source);
    locate(table().rows[0].cells[0]); await tick();
    pointer('pointerdown',40);
    open(sized,true);
    pointer('pointerup',140);
    assert(!writes.length && grip().hidden && editor.snapshot().body===sized,'A stale drag modified another note');
    open(source);
    assert(editor.snapshot().body === source && !writes.length, 'Opening a table rewrote its original body');
    locate(table().rows[1].cells[0]);
    assert(tab() && focusCell() === table().rows[1].cells[1], 'Tab did not move to the next cell');
    assert(tab(true) && focusCell() === table().rows[1].cells[0], 'Shift+Tab did not move back one cell');
    locate(table().rows[0].cells[0]);
    assert(!tab(true), 'Shift+Tab in the first cell trapped keyboard focus');
    assert(!writes.length, 'Navigating cells dirtied the note');
    locate(table().rows[1].cells[1]); type(' is edited');
    const text = 'Two is edited';
    expectRows([['Left','Right'],['One',text],['Three','Four']],'Typing in a regular cell');
    assert(writes.at(-1)?.includes(text), 'Typing in a cell did not enter the ordinary autosave path');

    // A context click can target a different cell from the keyboard selection.
    // Use two different rows so falling back to the old selection is observable.
    locate(table().rows[2].cells[0]);
    const target = table().rows[1].cells[1];
    const rect = target.getBoundingClientRect();
    target.dispatchEvent(new MouseEvent('contextmenu',{button:2,clientX:rect.left+2,clientY:rect.top+2,
      bubbles:true,cancelable:true}));
    await tick();
    const addBelow = menu()?.querySelector('[data-table-action="row-below"]');
    assert(addBelow && !menu().hidden && !addBelow.disabled,'Right-click on a different cell did not offer its table actions');
    addBelow.click(); await tick();
    expectRows([['Left','Right'],['One',text],['',''],['Three','Four']],'Insert row below');
    assert(focusCell() && table().contains(focusCell()), 'The new row did not leave a usable caret');
    await edit(table().rows[1].cells[1],'column-left');
    expectRows([['Left','','Right'],['One','',text],['','',''],['Three','','Four']],'Insert column before the selected column');
    assert(table().rows[0].cells[1].tagName === 'TH', 'Column insertion damaged header semantics');
    checkSurroundings();
    assert(table().querySelector('strong')?.textContent === 'One', 'Structural edit flattened rich cell contents');

    document.execCommand('undo'); await tick();
    expectRows([['Left','Right'],['One',text],['',''],['Three','Four']],'One Undo after inserting a column');
    document.execCommand('redo'); await tick();
    expectRows([['Left','','Right'],['One','',text],['','',''],['Three','','Four']],'Redo column insertion');

    await edit(table().rows[2].cells[1],'delete-row');
    await edit(table().rows[1].cells[1],'delete-column');
    expectRows([['Left','Right'],['One',text],['Three','Four']],'Delete exactly the selected row and column');
    locate(table().rows[2].cells[1]);
    assert(tab(), 'Tab in the final cell did not handle row extension');
    assert(table().rows.length === 4 && focusCell() === table().rows[3].cells[0], 'Final-cell Tab did not create and enter a new row');
    type('Next entry'); checkSurroundings();
    const finalRows = [['Left','Right'],['One',text],['Three','Four'],['Next entry','']];
    expectRows(finalRows,'Typing after keyboard row extension');
    const saved = editor.snapshot().body;
    assert(writes.at(-1) === saved && !saved.includes('data-table-action') && !saved.includes('data-lon-table-tools'),
      'Table controls leaked into the persisted note or its autosave snapshot is stale');
    editor.clear();
    if (useDatabase) {
      await window.notesAPI.saveNote(id,{body:saved,markupLanguage:2},updatedAt);
      const reopened = (await window.notesAPI.snapshot()).notes.find(note => note.id === id);
      editor.open(reopened);
    } else { open(saved); }
    expectRows(finalRows,'Saved and reopened table'); checkSurroundings();

    const ragged = '<table><tbody><tr><td>A</td><td>B</td></tr><tr><td>C</td></tr></tbody></table>';
    open(ragged);
    assert(editor.snapshot().body === ragged && !writes.length, 'Opening a short imported row modified the note');
    await edit(table().rows[1].cells[0], 'column-right');
    expectRows([['A','','B'],['C','','']], 'Editing an imported table with a shorter row');
    document.execCommand('undo'); await tick();
    expectRows([['A','B'],['C']], 'Undo restored the original short row');

    open('<p>Clipboard</p>');
    locate(body.querySelector('p'));
    const clipboard = new DataTransfer();
    clipboard.setData('text/html', ragged);
    body.dispatchEvent(new ClipboardEvent('paste', {bubbles:true, cancelable:true, clipboardData:clipboard}));
    assert(table()?.rows.length === 2, 'Pasted HTML lost its table structure');
    await edit(table().rows[1].cells[0], 'row-below');
    expectRows([['A','B'],['C',''],['','']], 'Adding a row to a pasted table');

    // A new table keeps its header in THEAD. Selecting across it must still clear and shade cells.
    open(source);
    locate(table().rows[0].cells[0]);
    getSelection().setBaseAndExtent(table().rows[0].cells[0],0,table().rows[1].cells[1],1);
    document.dispatchEvent(new Event('selectionchange'));
    assert(table().querySelectorAll('[data-lon-selected-cell]').length===4,'Header and body cells were not highlighted');
    const wipe=new KeyboardEvent('keydown',{key:'Backspace',bubbles:true,cancelable:true});
    body.dispatchEvent(wipe);
    assert(wipe.defaultPrevented,'Deleting selected cells fell through to the browser');
    expectRows([['',''],['',''],['Three','Four']],'Clearing cells across the header');
    checkSurroundings();

    open(merged);
    const old = editor.snapshot().body;
    if (await edit(table().rows[1].cells[0],'row-above',true)) {
      expectGrid([['A','B','B'],['A','',''],['A','C','D'],['E','F','G']]);
      assert(table().rows[0].cells[0].rowSpan === 3 && table().rows[0].cells[1].colSpan === 2,
        'Inserting through a vertical span changed its original content or geometry');
      checkSurroundings('Above','Below');
    } else { assert(editor.snapshot().body === old && !writes.length,'Guarding a merged row modified the original table'); }
    open(merged);
    if (await edit(table().rows[1].cells[1],'column-left',true)) {
      expectGrid([['A','B','B','B'],['A','C','','D'],['E','F','','G']]);
      assert(table().rows[0].cells[1].colSpan === 3 && table().rows[0].cells[0].rowSpan === 2,
        'Inserting through a horizontal span broke its geometry');
    } else { assert(editor.snapshot().body === merged && !writes.length,'Guarding a merged column modified the table'); }

    const toEnd='<table><tbody><tr><td rowspan="0">All</td><td>A</td></tr><tr><td>B</td></tr></tbody></table>';
    open(toEnd);
    locate(table().rows[1].cells[0]);
    assert(tab() && focusCell()===table().rows[2].cells[0], 'Row extension moved the caret to a merged cell');
    type('New');
    expectGrid([['All','A'],['All','B'],['New','']]);
    open(editor.snapshot().body);
    expectGrid([['All','A'],['All','B'],['New','']]);
    open(toEnd);
    await edit(table().rows[1].cells[0],'row-above');
    assert(table().rows[0].cells[0].rowSpan===0 && table().rows[1].cells.length===1,
      'Inserting inside a dynamic merged cell changed its extent');
    await edit(table().rows[1].cells[0],'delete-row');
    assert(table().rows[0].cells[0].rowSpan===0, 'Deleting a row lost the dynamic extent');
    open('<table><tbody><tr><td colspan="999">Wide</td></tr>'+'<tr><td>Short</td></tr>'.repeat(12)+'</tbody></table>');
    assert(!(await edit(table().rows[0].cells[0],'column-right',true)) && !writes.length,
      'Sparse imported table would generate thousands of blank cells');
    open('<table><tbody><tr><td>Only cell</td></tr></tbody></table>');
    await showMenu(table().rows[0].cells[0]);
    const escape = new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});
    body.dispatchEvent(escape);
    assert(menu().hidden && escape.defaultPrevented && focusCell()===table().rows[0].cells[0],
      'Escape did not dismiss the table menu at the current cell');
    await showMenu(table().rows[0].cells[0]);
    for (const action of ['delete-row','delete-column']) {
      const button = menu().querySelector('[data-table-action="'+action+'"]');
      assert(button?.disabled || button?.getAttribute('aria-disabled') === 'true','Removing the last '+action.slice(7)+' was enabled');
    }
    const stale = menu().querySelector('[data-table-action="row-below"]');
    editor.setReadOnly(true); stale.click(); await tick();
    locate(table().rows[0].cells[0]); tab(); await tick();
    assert(!body.isContentEditable && (tools()?.hidden || !tools()) && rows().length === 1 && !writes.length,
      'Read-only transition left an active table control or allowed an edit');
    const imported = '<table style="background-color:#fff"><tr><th style="background-color:#e9eef3">First</th>'+
      '<th>Last</th></tr><tr><td>Label</td><td style="background-color:#ffe49a">Value</td></tr></table>';
    host.style.setProperty('--paper','#1b2129');
    host.style.setProperty('--hover','#2b3340');
    host.style.setProperty('--ink','#edf2fa');
    open(imported);
    assert(getComputedStyle(table()).backgroundImage==='none' &&
      getComputedStyle(table()).backgroundColor==='rgb(27, 33, 41)' &&
      getComputedStyle(table().querySelector('th')).backgroundColor==='rgb(43, 51, 64)' &&
      getComputedStyle(table().querySelector('td:last-child')).backgroundColor==='rgb(255, 228, 154)' &&
      editor.snapshot().body===imported, 'Theme failed to preserve readable table edges and custom fills: '+table().outerHTML);
    open(source,true);
    locate(table().rows[2].cells[1]); tab(); await tick();
    assert(editor.snapshot().body === source && !writes.length && (!tools() || tools().hidden),
      'Read-only note allowed a table mutation on open');
    return 'Resized columns, edited table cells, inserted and removed rows and columns, navigated with Tab, preserved merged cells, undid and redid structure, reopened a saved note, and enforced read-only mode.';
  } finally {
    editor.clear(); host.remove();
  }
}
