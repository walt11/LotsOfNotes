// Run from the installed workspace in the disposable Chromium regression profile.
async function runPopoversBrowserRegression() {
  'use strict';
  const app = document.querySelector('#lots-app');
  const q = selector => app.querySelector(selector);
  const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const rect = el => el.getBoundingClientRect();
  const assert = (ok, why) => { if (!ok) throw new Error(why); };
  const sendKey = (el, key, options = {}) => el.dispatchEvent(new KeyboardEvent('keydown',
    {key, bubbles:true, cancelable:true, ...options}));
  function anchored(trigger, popup, boundary, label) {
    assert(popup?.isConnected, label + ' did not open');
    const a = rect(trigger), b = rect(popup), frame = rect(boundary);
    assert(b.width > 50 && b.height > 18, label + ' collapsed');
    assert(b.left >= frame.left + 4 && b.right <= frame.right - 4 &&
      b.top >= frame.top + 4 && b.bottom <= frame.bottom - 4, label + ' crossed its bounds');
    assert(Math.abs(b.top - a.bottom - 4) < 2 || Math.abs(a.top - b.bottom - 4) < 2,
      label + ' drifted away from its trigger');
    const expected = a.left + b.width <= frame.right - 6 ? a.left :
      Math.max(frame.left + 6, Math.min(a.right - b.width,frame.right - b.width - 6));
    assert(Math.abs(b.left - expected) < 2, label + ' horizontal alignment changed');
  }
  async function waitForAlignment(trigger, popup, boundary, label) {
    const deadline = performance.now() + 1800;
    for (;;) {
      try { anchored(trigger,popup,boundary,label); return; }
      catch (error) { if (performance.now() >= deadline) throw error; }
      await settle();
    }
  }
  const opened = [];
  const originalFocus = app.classList.contains('focus-mode');
  try {
    const noteMore = q('[data-action="note-menu"]');
    assert(noteMore, 'Expected a selected note on regression startup');
    noteMore.focus(); noteMore.click();
    let menu = q('.ln-menu');
    anchored(noteMore,menu,app,'More note actions');
    assert(!menu.querySelector('[data-action="share"]') && menu.childElementCount <= 11,'Note commands include notebook actions or exceed the compact limit: ' + [...menu.children].map(b=>b.dataset.action));
    assert(menu.scrollHeight<=menu.clientHeight+1,'Top-level note menu overflows');
    const organize = menu.querySelector('[data-action="organize-note"]');
    organize.focus(); sendKey(organize,'ArrowRight');
    assert(menu.querySelector('[data-action="menu-back"]') && document.activeElement === menu.children[1], 'Right Arrow did not open the submenu');
    sendKey(document.activeElement,'ArrowLeft');
    assert(document.activeElement.dataset.action==='organize-note','Left Arrow did not return focus to Organize');
    const exportMenu = menu.querySelector('[data-action="export-note"]');
    exportMenu.click();
    assert(menu.querySelector('[data-action="export-portable-note"]'),'Portable export is missing');
    sendKey(document.activeElement,'Escape');
    assert(document.activeElement.dataset.action==='export-note','Escape did not return focus to Export');
    sendKey(document.activeElement,'End');
    assert(document.activeElement === menu.lastElementChild,'Cannot reach the last menu item by keyboard');
    sendKey(document.activeElement,'Escape');
    assert(!q('.ln-menu') && document.activeElement === noteMore,'Escape did not return to the More button');
    opened.push('workspace More and keyboard focus');

    if (originalFocus) q('[data-action="focus"]').click();
    const row = q('.ln-row[aria-pressed="true"]') || q('.ln-row[data-note-id]'), id = row.dataset.noteId;
    row.focus(); sendKey(row,'F10',{shiftKey:true});
    menu = q('.ln-menu');
    const liveRow = q('.ln-row[data-note-id="' + CSS.escape(id) + '"]');
    anchored(liveRow,menu,app,'Keyboard context menu');
    sendKey(document.activeElement,'Escape');
    const r = rect(liveRow), x = r.left + Math.min(25,r.width/2), y = r.top + r.height/2;
    liveRow.dispatchEvent(new MouseEvent('contextmenu',{button:2, clientX:x, clientY:y, bubbles:true, cancelable:true}));
    menu = q('.ln-menu');
    const m = rect(menu);
    assert(Math.abs(m.left-x)<2 && (Math.abs(m.top - y - 4)<2 || Math.abs(m.bottom - y + 4)<2),'Pointer context menu missed the click');
    sendKey(document.activeElement,'Escape');
    opened.push('pointer and keyboard context menus');

    if (!app.classList.contains('focus-mode')) q('[data-action="focus"]').click();
    const real = q('.ln-write .lon-editor'), toolbar = real.querySelector('.lon-tools');
    const toggle = real.querySelector('.lon-aa'), hidden = !toolbar.getClientRects().length;
    if (hidden) toggle.click();
    try {
      const trigger = toolbar.querySelector('[data-writer-action="more"]');
      trigger.scrollIntoView({block:'nearest',inline:'nearest'}); trigger.click();
      anchored(trigger,real.querySelector('.lon-format-menu'),real,'Editor More in Focus Mode');
      sendKey(document.activeElement,'Escape');
      assert(document.activeElement===trigger,'Editor menu did not restore keyboard focus');
      opened.push('editor More in Focus Mode');
    } finally { if (hidden) toggle.click(); }
  } finally {
    if (app.classList.contains('focus-mode') !== originalFocus) q('[data-action="focus"]')?.click();
    if (q('.ln-menu')) sendKey(document.activeElement,'Escape');
  }
  const fixture = document.createElement('section');
  fixture.style.cssText = 'position:fixed;top:75px;left:31px;width:735px;height:440px;z-index:100;background:white;';
  app.append(fixture);
  const editor = window.LotsEditor.mount(fixture, {});
  editor.open({id:'e'.repeat(32), notebookId:'f'.repeat(32), title:'Geometry test', markupLanguage:2, body:'<p>Body</p>'});
  const real = fixture.querySelector('.lon-editor'), tools = real.querySelector('.lon-tools'), toggle = real.querySelector('.lon-aa');
  const hidden = !tools.getClientRects().length;
  try {
    if (hidden) toggle.click();
    const trigger = tools.querySelector('[data-writer-action="more"]');
    trigger.scrollIntoView({block:'nearest',inline:'nearest'}); trigger.click();
    const menu = real.querySelector('.lon-format-menu');
    anchored(trigger,menu,real,'Editor More at original size');
    fixture.style.width='620px'; fixture.style.height='290px';
    await waitForAlignment(trigger,menu,real,'Editor More after resizing');
    menu.scrollTop = menu.scrollHeight;
    await settle(); anchored(trigger,menu,real,'Scrolled editor More');
    sendKey(document.activeElement,'Escape');
    fixture.style.width='235px'; await settle();
    assert(tools.scrollWidth<=tools.clientWidth+1 && trigger.offsetWidth,
      'Compact toolbar must keep its overflow button visible');
    trigger.click();
    const overflow=real.querySelector('.lon-format-menu');
    anchored(trigger,overflow,real,'Narrow toolbar More');
    assert(overflow.querySelector('[data-writer-action="ink"]') && overflow.querySelector('[data-writer-action="bold"]'),
      'Narrow toolbar did not expose overflowed tools');
    toggle.click(); await settle();
    assert(!real.querySelector('.lon-format-menu'), 'Hidden toolbar trigger kept an orphaned menu open');
    toggle.click();
    opened.push('resize, overflow commands and hidden toolbar triggers');
  } finally {
    if (hidden && tools.getClientRects().length) toggle.click();
    editor.clear(); fixture.remove();
  }
  return 'Verified anchored popovers in ' + opened.join(', ') + '.';
}
