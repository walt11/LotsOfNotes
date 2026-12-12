// Run from the disposable QA bundle's Electron main process. Clicks are hit-tested
// against the visible workspace; Return is delivered through Chromium's input path.
const fs = require('node:fs');
const path = require('node:path');

module.exports = async function nativeWriting(contents, record) {
  const home = process.env.LOTSOFNOTES_TEST_HOME;
  if (!home || !fs.existsSync(path.join(home, '.lotsofnotes-test-home'))) {
    throw Error('The native writing test requires an isolated profile');
  }
  const run = (fn, ...args) => contents.executeJavaScript(
    '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', true);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function wait(fn, reason) {
    for (let attempt = 0; attempt < 120; attempt++) {
      const value = await fn();
      if (value) return value;
      await sleep(50);
    }
    throw Error(reason);
  }
  const pane = '.ln-write:not([hidden])';
  const body = pane + ' .lon-rich';
  const tool = name => pane + ' [data-writer-action="' + name + '"]';
  const has = selector => run(s => !!document.querySelector(s)?.getClientRects().length, selector);
  async function click(selector) {
    let obstruction = '';
    const point = await wait(async () => {
      const hit = await run(s => {
        for (const el of document.querySelectorAll(s)) {
          if (el.disabled || !el.getClientRects().length) continue;
          el.scrollIntoView({block:'nearest', inline:'nearest', behavior:'instant'});
          const rect = el.getBoundingClientRect();
          const x = Math.floor(rect.x + rect.width / 2), y = Math.floor(rect.y + rect.height / 2);
          const target = document.elementFromPoint(x, y);
          if (el.contains(target)) return {x, y};
          return {obstruction: target?.tagName + '.' + target?.className};
        }
        return {};
      }, selector);
      obstruction = hit.obstruction || 'absent or hidden';
      return hit.x != null && hit;
    }, 'Could not hit ' + selector).catch(e => { throw Error(e.message + ' (' + obstruction + ')'); });
    const zoom = contents.getZoomFactor();
    const pos = {x:Math.round(point.x * zoom), y:Math.round(point.y * zoom)};
    contents.sendInputEvent({type:'mouseMove', ...pos});
    contents.sendInputEvent({type:'mouseDown', ...pos, button:'left', clickCount:1});
    contents.sendInputEvent({type:'mouseUp', ...pos, button:'left', clickCount:1});
    await sleep(50);
  }
  const text = async value => {
    await contents.insertText(value);
    await sleep(40);
  };
  async function enter() {
    contents.sendInputEvent({type:'keyDown', keyCode:'Return'});
    contents.sendInputEvent({type:'char', keyCode:'\r'});
    contents.sendInputEvent({type:'keyUp', keyCode:'Return'});
    await sleep(45);
  }
  const html = () => run(s => document.querySelector(s)?.innerHTML, body);
  const tasks = () => run(s => [...document.querySelectorAll(s + ' li')].map(li => ({
    text:li.textContent.trim(), checked:li.querySelector('input[type=checkbox]')?.checked
  })), body);
  async function expectTasks(expected) {
    const actual = await tasks();
    if (JSON.stringify(actual) !== JSON.stringify(expected.map(([text, checked]) => ({text, checked})))) {
      throw Error('Expected tasks ' + JSON.stringify(expected) + ', visible note contains ' + await html());
    }
  }
  const persisted = (id, fragment) => run(async (id, fragment) => {
    const note = (await window.notesAPI.snapshot()).notes.find(item => item.id === id);
    return note?.markupLanguage === 2 && note.body.includes(fragment);
  }, id, fragment);
  const win = contents.getOwnerBrowserWindow();
  win.show(); win.focus(); contents.focus();
  const originalFocus = await has('#lots-app.focus-mode');
  if (originalFocus) {
    await click('[data-action="focus"]');
    await wait(()=>has('.ln-list'), 'Focus mode did not reveal the list');
  }
  async function revealLibrary() {
    if (!await has('.ln-sidebar')) await click('[data-action="sidebar"]');
    await wait(()=>has('.ln-sidebar'), 'Sidebar did not open');
  }
  async function selectFromLibrary(selector) {
    await revealLibrary();
    await click(selector);
  }
  async function format(action) {
    if (!await has(tool(action))) await click(tool('more'));
    await click(tool(action));
  }
  const fixtures = await run(async () => {
    const api = window.notesAPI;
    const folder = await api.createNotebook('Native workspace writing checks');
    const fixture = async (title, body, language) => ({
      title, id:await api.createNote(folder, title, body, language)
    });
    const notes = [
      await fixture('Native checklist test', '', 2),
      await fixture('Native Markdown task test', '- [x] Imported task', 1),
      await fixture('Native table test', '<p><br></p>', 2)
    ];
    window.dispatchEvent(new Event('focus'));
    return notes;
  });
  await selectFromLibrary('.ln-sidebar [data-action="all"]');
  async function open(note) {
    await click('.ln-row[data-note-id="' + note.id + '"]');
    await wait(() => run((pane, title) => {
      const host = document.querySelector(pane);
      return host?.querySelector('.lon-title')?.value === title && host.querySelector('.lon-rich')?.isContentEditable;
    }, pane, note.title), 'The workspace did not open ' + note.title);
  }
  const [fresh, imported, grid] = fixtures;
  await open(fresh);
  const originalToolbar = await has(tool('more'));
  if (!originalToolbar) await click(tool('toolbar'));
  const errors = [];
  async function check(name, fn) {
    try { await fn(); record(name); }
    catch (error) {
      const message = name + ' — ' + error.message;
      errors.push(message); record('Failed: ' + message);
    }
  }
  try {
    await check('Default color follows the theme and preserves the selection, highlights and typing', async () => {
      const code = fs.readFileSync(path.join(home,'text-color-browser.js'),'utf8');
      await contents.executeJavaScript(code + '\nrunTextColorRegression(false)',true);
      await open(fresh);
    });
    await check('Toolbar checklist continues on Return and exits on the next Return', async () => {
      await click(body);
      await format('checklist');
      await text('First task');
      await expectTasks([['First task', false]]);
      await enter();
      await expectTasks([['First task', false], ['', false]]);
      await enter();
      await text('Plain paragraph');
      await expectTasks([['First task', false]]);
      if (!await run(s => [...document.querySelector(s).children].some(el =>
        el.matches('p,div') && el.textContent.trim() === 'Plain paragraph'), body)) {
        throw Error('Text after the second Return was not ordinary prose: ' + await html());
      }
      await wait(() => persisted(fresh.id, 'Plain paragraph'), 'Checklist edit did not autosave on the original note');
      await open(imported); await open(fresh);
      await expectTasks([['First task', false]]);
      if (!(await html()).includes('Plain paragraph')) throw Error('Checklist prose disappeared on reopen');
    });
    await check('Markdown source history stays inside the open sheet', async () => {
      await open(imported);
      await click('[data-action="note-menu"]');
      await click('[data-action="organize-note"]');
      await click('[data-action="markdown-source"]');
      const source = () => run(() => document.querySelector('.ln-dialog textarea').value);
      const initial = await source();
      const undo = '[data-source-history="undo"]', redo = '[data-source-history="redo"]';
      const disabled = selector => run(s => document.querySelector(s)?.disabled, selector);
      if (!await disabled(undo) || !await disabled(redo)) throw Error('Inherited source history');
      await text('Journal ');
      if (await source() !== 'Journal ' + initial) throw Error('Source insertion missed the selection');
      await click(undo);
      if (await source() !== initial || !await disabled(undo)) throw Error('Source undo did not reach its boundary');
      await run(() => window.dispatchEvent(new CustomEvent('lots-menu-action',{detail:'redo'})));
      if (await source() !== 'Journal ' + initial || !await disabled(redo)) throw Error('Source menu redo failed');
      await click(undo);
      await text('Branch ');
      if (await source() !== 'Branch ' + initial || !await disabled(redo)) throw Error('Source kept stale redo');
      await click('.ln-dialog [data-cancel]');
      await expectTasks([['Imported task', true]]);
      await open(fresh);
    });
    await check('Checkbox undo and redo restore the original Markdown and autosave on the same note', async () => {
      await open(imported);
      await click(body + ' input[type=checkbox]');
      await expectTasks([['Imported task', false]]);
      await wait(() => persisted(imported.id, 'Imported task'), 'Initial conversion did not save');
      await click(tool('undo'));
      await expectTasks([['Imported task', true]]);
      const original = () => run(async id => {
        const n = (await window.notesAPI.snapshot()).notes.find(n => n.id === id);
        return n?.body === '- [x] Imported task' && n.markupLanguage === 1;
      }, imported.id);
      await wait(original, 'Undo did not restore original Markdown after autosave');
      await click(tool('redo'));
      await expectTasks([['Imported task', false]]);
      await wait(() => persisted(imported.id, 'Imported task'), 'Redo did not persist the rich note');
      await click(tool('undo'));
      await wait(original, 'Second undo failed after autosave');
      await open(fresh);
    });
    await check('Imported Markdown tasks continue and exit with real Return and survive reopening', async () => {
      await open(imported);
      await click(body + ' li');
      await enter();
      await expectTasks([['Imported task', true], ['', false]]);
      await enter();
      await text('Imported paragraph');
      await expectTasks([['Imported task', true]]);
      await wait(() => persisted(imported.id, 'Imported paragraph'), 'Imported edit did not autosave on the original note');
      await open(grid); await open(imported);
      await expectTasks([['Imported task', true]]);
      if (!(await html()).includes('Imported paragraph')) throw Error('Imported prose disappeared on reopen');
    });
    await check('A table accepts cell text and row insertion from the visible workspace controls and reopens with both edits', async () => {
      await open(grid);
      await click(body);
      await format('table');
      await text('Column title');
      if (!await run(s => document.querySelector(s + ' th')?.textContent === 'Column title', body)) {
        throw Error('Typing immediately after insertion missed the first header cell: ' + await html());
      }
      const cell = body + ' tbody tr:first-child td:first-child';
      await click(cell);
      await text('Cell content');
      if (!await run(s => document.querySelector(s)?.textContent === 'Cell content', cell)) {
        throw Error('Native typing missed the clicked table cell: ' + await html());
      }
      const rows = () => run(s => document.querySelector(s)?.rows.length, body + ' table');
      const before = await rows();
      if (!await has(pane + ' [data-table-tool="menu"]')) {
        throw Error('Clicking a cell did not reveal its table options');
      }
      await format('table');
      await click(pane + ' [data-table-action="row-below"]');
      if (await rows() !== before + 1 || await has(body + ' table table')) {
        throw Error('Visible Add row command did not extend the existing table: ' + await html());
      }
      await wait(() => run(async (id, count) => {
        const note = (await window.notesAPI.snapshot()).notes.find(n => n.id === id);
        const root = new DOMParser().parseFromString(note.body, 'text/html');
        return root.querySelector('table')?.rows.length === count &&
          root.querySelector('th')?.textContent === 'Column title' && root.body.textContent.includes('Cell content');
      }, grid.id, before + 1), 'The new table structure did not autosave');
      await open(fresh); await open(grid);
      if (await rows() !== before + 1 || !(await html()).includes('Cell content')) {
        throw Error('The table did not survive reopening');
      }
    });
    await check('A mouse click and Return split adjacent attachments without losing either file', async () => {
      const code = fs.readFileSync(path.join(home,'attachment-tail-browser.js'),'utf8');
      await contents.executeJavaScript(code + '\nrunAttachmentTailBrowserRegression()',true);
      const gap = await run(async () => {
        const api = window.notesAPI, folder = await api.createNotebook('Separate files');
        const title = 'Adjacent image test';
        const id = await api.createNote(folder,title,'<p><img src=":/'+'7'.repeat(32)+'" alt="First"><img src=":/'+'8'.repeat(32)+'" alt="Second"></p>',2);
        window.dispatchEvent(new Event('focus'));
        return {id,title,folder};
      });
      await open(gap);
      const location = await run(s => {
        const [a,b] = Array.from(document.querySelectorAll(s+' [data-lon-image]'), e=>e.getBoundingClientRect());
        if (b.left-a.right < 5) throw Error('No clickable space between unloaded images');
        return {x:(a.right+b.left)/2, y:(a.top+a.bottom)/2};
      }, body);
      const scale=contents.getZoomFactor();
      const pos={x:Math.round(location.x*scale),y:Math.round(location.y*scale)};
      contents.sendInputEvent({type:'mouseMove',...pos});
      for (const type of ['mouseDown','mouseUp']) contents.sendInputEvent({type,...pos,button:'left',clickCount:1});
      await sleep(100);
      if (!await run(s => {
        const caret=getSelection(), row=document.querySelector(s+' [data-lon-image]').parentNode;
        return caret.isCollapsed && caret.focusNode===row && caret.focusOffset===1;
      }, body)) throw Error('Click missed the gap between unloaded images');
      await enter();
      await wait(()=>persisted(gap.id,'<br>'),'Return did not save the separation');
      await open(fresh); await open(gap);
      if (!await has(body+' [data-lon-image] + br + [data-lon-image]')) throw Error('File separation lost after reopening');
    });
    await check('Notebook delete confirmation, cancellation, Trash and restore', async () => {
      const id=await run(async()=>{
        const book=await window.notesAPI.createNotebook('Empty recovery test');
        window.dispatchEvent(new Event('focus'));
        return book;
      });
      const selector='.ln-sidebar [data-book-id="'+id+'"]';
      await selectFromLibrary(selector);
      for (const accept of [false,true]) {
        await click('[data-action="book-actions"]');
        await click('[data-action="trash-book"]');
        if (!await run(()=>document.activeElement.matches('.ln-dialog [data-cancel]'))) throw Error('Cancel should be focused');
        await click(accept ? '.ln-dialog [type="submit"]' : '.ln-dialog [data-cancel]');
      }
      await revealLibrary();
      await wait(async()=>!await has(selector),'Trashed notebook remained visible');
      await selectFromLibrary('.ln-sidebar [data-action="trash"]');
      await click('[data-action="restore-book"][data-restore-id="'+id+'"]');
      await revealLibrary();
      await wait(()=>has(selector),'Restored notebook not found');
      await selectFromLibrary('.ln-sidebar [data-action="all"]');
    });
    await check('Empty Trash requires confirmation and deletes only the trashed test note', async () => {
      await open(grid);
      await click('[data-action="note-menu"]');
      await click('[data-action="trash-note"]');
      await selectFromLibrary('.ln-sidebar [data-action="trash"]');
      for (const accept of [false,true]) {
        await click('[data-action="empty-trash"]');
        if (!await run(()=>document.activeElement.matches('.ln-dialog [data-cancel]') &&
            document.querySelector('.ln-dialog').textContent.includes('1 note and 0 notebooks'))) throw Error('Unexpected confirmation');
        await click(accept ? '.ln-dialog [type="submit"]' : '.ln-dialog [data-cancel]');
      }
      await wait(async()=>!await has('[data-action="empty-trash"]'),'Trash is not empty');
      await selectFromLibrary('.ln-sidebar [data-action="all"]');
      await open(fresh);
      if (await run(async id => (await window.notesAPI.snapshot()).notes.some(n => n.id===id),grid.id))
        throw Error('Test note still present');
    });
  } finally {
    if (!originalToolbar && await has(tool('more'))) await click(tool('toolbar'));
    if (originalFocus) await click('[data-action="focus"]');
  }
  if (errors.length) throw Error(errors.join('\n'));
};
