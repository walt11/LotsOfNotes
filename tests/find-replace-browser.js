// Exercises normal editor input persistence. The test uses a synthetic local
// note and leaves the host app's library, current note and user settings alone.
async function runFindReplaceRegression(checkNativeUndo = true) {
  const assert = (value, message) => { if (!value) throw new Error(message); };
  const panel = document.createElement('section');
  panel.style.cssText = 'position:fixed;inset:80px 20px auto auto;width:440px;height:470px;z-index:99999;background:white';
  const bar = document.createElement('div'), host = document.createElement('div');
  bar.className = 'ln-find'; bar.hidden = true;
  panel.append(bar, host); document.getElementById('lots-app').append(panel);
  const note = {id:'9'.repeat(32), notebookId:'8'.repeat(32), title:'Packing',
    markup_language:2, body:'<p>Day <strong>one</strong>, day one.</p><p>red red <em>red</em></p><p>left</p><p>right</p>'};
  const writes = [];
  const editor = window.LotsEditor.mount(host, {onChange:value => writes.push(value.body)});
  editor.open(note);
  const body = host.querySelector('.lon-rich');
  const find = window.LotsFindReplace.mount(bar, {getNote:() => note, getBody:() => body});
  function input(el, value) { el.value = value; el.dispatchEvent(new Event('input', {bubbles:true})); }
  function click(action) { bar.querySelector('[data-action="' + action + '"]').click(); }
  const query = bar.querySelector('input[type=search]'), replacement = bar.querySelector('.lf-replace input');
  const count = () => bar.querySelector('.lf-count').textContent;
  function key(shift) {
    body.focus();
    body.dispatchEvent(new KeyboardEvent('keydown', {key:'z', metaKey:true, shiftKey:shift, bubbles:true, cancelable:true}));
  }
  try {
    find.open(false);
    assert(bar.querySelector('.lf-replace').hidden, 'Find should start with the replacement controls collapsed');
    input(query, 'day one');
    assert(count() === '1 of 2', 'Expected two matches across inline emphasis and plain text, got '+count());
    click('find-next');
    assert(getSelection().toString() === 'Day one', 'First match across bold text was not selected');
    click('find-next');
    assert(getSelection().toString() === 'day one', 'Next match did not move');
    click('find-previous');
    assert(getSelection().toString() === 'Day one', 'Previous match did not return to the first match');
    const caseButton = bar.querySelector('[data-find=case]'), wordButton = bar.querySelector('[data-find=word]');
    caseButton.click();
    assert(count()==='1 of 1' && caseButton.getAttribute('aria-pressed')==='true', 'Case filter missed a differently capitalized word');
    caseButton.click();
    input(query,'on'); wordButton.click();
    assert(count()==='No matches', 'Word filter split an emphasized word');
    input(query,'day one');
    assert(count()==='1 of 2', 'Word boundaries were lost across inline styles');
    wordButton.click();
    input(query, 'leftright'); assert(count() === 'No matches', 'Find joined text from distinct paragraphs');
    find.open(true); input(query, 'day one'); input(replacement,'Dawn');
    click('replace-one');
    assert(body.textContent.includes('Dawn, day one.'), 'Native replacement across bold runs failed: '+body.innerHTML);
    assert(writes.at(-1)?.includes('Dawn'), 'Replace did not emit a normal stored-note change');
    await new Promise(resolve => setTimeout(resolve, 25));
    const priorWrites = writes.length;
    input(query, 'red'); input(replacement, 'blue'); click('replace-all');
    assert(body.textContent.includes('blue blue blue'), 'Replace All missed matches: '+body.innerHTML);
    assert(body.querySelector('em')?.textContent === 'blue', 'Replace All lost inline emphasis');
    assert(!writes.at(-1).includes('red') && writes.at(-1).includes('blue'), 'Replace All was not persisted');
    assert(writes.length === priorWrites + 1, 'Bulk replacement should autosave as one edit');
    if (checkNativeUndo) {
      await new Promise(resolve => setTimeout(resolve, 25));
      key(false);
      assert(body.textContent.includes('red red red') && body.textContent.includes('Dawn'),
        'A single Undo did not restore only the replacement batch: '+body.innerHTML);
      await new Promise(resolve => setTimeout(resolve, 25));
      key(true);
      assert(body.textContent.includes('blue blue blue'), 'A single Redo did not restore the replacement batch');
    }
    input(query, 'blue'); input(replacement, '');
    click('replace-one');
    assert(body.textContent.match(/blue/g)?.length === 2, 'Replacing with an empty string did not delete exactly one match');
    editor.open({...note, body:'<p>café Café décaféiné <strong>café</strong>ine café_1 café42</p>' +
      '<p>cafe\u0301 cafe</p><table><tbody><tr>'+'<td>Cell</td>'.repeat(22)+'<td>final</td></tr></tbody></table>'});
    wordButton.click(); caseButton.click();
    input(query,'cafe');
    assert(count()==='1 of 1', 'Word filter split an accent from its letter');
    input(query,'café'); input(replacement,'house'); click('replace-all');
    assert(body.firstChild.textContent==='house Café décaféiné caféine café_1 café42',
      'Replace All ignored case or word boundaries: '+body.firstChild.textContent);
    input(query,'final'); click('find-next');
    const table = body.querySelector('table'), cell = table.querySelector('td:last-child');
    if (table.scrollWidth > table.clientWidth && getComputedStyle(table).overflowX === 'auto')
      assert(cell.getBoundingClientRect().left < table.getBoundingClientRect().right, 'Wide table match is off screen');
    const saved = body.innerHTML;
    note.readOnly = true; editor.setReadOnly(true); find.refresh();
    assert(bar.querySelector('[data-action="replace-all"]').disabled, 'Read-only replacement remained enabled');
    click('replace-all'); assert(body.innerHTML === saved, 'Read-only body changed');
    note.privacyLocked = true; find.refresh();
    assert(bar.hidden && !query.value && !replacement.value, 'Locking the note did not clear its find controls');
    assert([caseButton,wordButton].every(b => b.getAttribute('aria-pressed')==='false'), 'Find mode leaked into a different note');
    return 'Find/Replace passed for inline matches, previous/next, one/all, deletion, editable-note persistence, read-only and privacy guards' +
      (checkNativeUndo ? ', and single-step undo/redo.' : '.');
  } finally {
    find.close(false); editor.clear(); panel.remove();
  }
}
