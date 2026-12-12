// Chromium integration check, for a separately identified, disposable app window.
async function runFormulaBrowserRegression() {
  'use strict';
  const assert = require('node:assert/strict');
  const fs = require('node:fs'), path = require('node:path');
  const profile = window.lotsDraftNamespace;
  assert.ok(profile && fs.existsSync(path.join(process.env.LOTSOFNOTES_TEST_HOME || '', '.lotsofnotes-test-home')),
    'Use a marked disposable test profile.');
  const api = window.notesAPI;
  const root = document.getElementById('lots-app');
  const host = document.createElement('div');
  Object.assign(host.style,{position:'fixed',inset:'10px',zIndex:20});
  root.append(host);
  const editor = window.LotsEditor.mount(host);
  try {
    const folder = await api.createNotebook('Formula validation');
    const id = await api.createNote(folder,'Inline and block formulas','<p>A formula follows. </p>');
    const initial = (await api.snapshot()).notes.find(n => n.id === id);
    editor.open(initial);
    const body = host.querySelector('.lon-rich');
    body.focus();
    const range = document.createRange();
    range.selectNodeContents(body.querySelector('p'));
    range.collapse(false);
    const selection = getSelection();
    selection.removeAllRanges();selection.addRange(range);
    body.dispatchEvent(new KeyboardEvent('keydown',{key:'m',metaKey:true,shiftKey:true,bubbles:true}));
    let panel = host.querySelector('.lon-formula-dialog');
    assert.ok(panel,'Formula keyboard shortcut');
    const type = (dialog,tex) => {
      const input = dialog.querySelector('textarea');
      input.value=tex;input.dispatchEvent(new Event('input',{bubbles:true}));
    };
    type(panel,String.raw`\frac{a}{b}`);
    assert.ok(panel.querySelector('math mfrac'),'Live fraction preview');
    panel.querySelector('[type=submit]').click();
    let chip = body.querySelector('[data-lon-formula]');
    assert.ok(chip?.querySelector('math mfrac'),'Typeset inline formula inserted');
    assert.equal(chip.dataset.lonDisplay,'inline');
    chip.click();
    panel=host.querySelector('.lon-formula-dialog');
    assert.equal(panel.querySelector('textarea').value,String.raw`\frac{a}{b}`);
    type(panel,String.raw`\frac{a}`);
    assert.ok(panel.querySelector('[type=submit]').disabled,'Incomplete formula cannot replace existing math');
    type(panel,String.raw`\sqrt{x^2+1}`);
    const select=panel.querySelector('select');
    select.value='block';select.dispatchEvent(new Event('change'));
    panel.querySelector('[type=submit]').click();
    assert.equal(body.querySelectorAll('[data-lon-formula]').length,1);
    chip=body.querySelector('[data-lon-formula]');
    assert.equal(chip.dataset.lonDisplay,'block');
    assert.ok(chip.querySelector('math msqrt'));
    const saved=editor.snapshot();
    const tpl=document.createElement('template');
    tpl.innerHTML=saved.body;
    assert.equal(tpl.content.querySelector('div.joplin-editable > pre[hidden]').textContent,String.raw`\sqrt{x^2+1}`);
    assert.ok(tpl.content.querySelector('math[display=block] msqrt'));
    assert.doesNotMatch(saved.body,/data-lon-|contenteditable/);
    await api.saveNote(id,{body:saved.body,markupLanguage:2},initial.updatedAt);
    editor.clear();
    editor.open((await api.snapshot()).notes.find(n => n.id === id));
    assert.equal(body.contentEditable,'true');
    assert.ok(body.querySelector('[data-lon-formula] math msqrt'),'Rendered after SQLite round trip');
    const untrusted='<p><span class="joplin-editable"><span hidden class="joplin-source" data-joplin-language="katex">x^2</span>'+
      '<img src="https://example.invalid/ignored.png" onerror="void 0"><math><mtext onclick="void 0">other</mtext></math></span></p>';
    const view=window.LotsEditor.previewFragment(untrusted);
    assert.ok(view.querySelector('math msup'));
    assert.equal(view.querySelector('img,[onclick],[onerror]'),null,'Incoming expression markup is ignored');
    const md=window.LotsEditor.previewFragment(api.renderMarkdown('Inline $x^2$ and text.'));
    assert.ok(md.querySelector('math msup'),'Original Markdown math is typeset visually');
    const math=window.LotsFormula.node(document,window.LotsFormula.fromNode(chip),'export');
    assert.ok(math.matches('math[display=block]'));
    return 'Inline/block formulas, visual previews, edits, invalid input, native MathML, SQLite round trip and sanitized Markdown/pasted HTML passed.';
  } finally {editor.clear();host.remove();}
}
