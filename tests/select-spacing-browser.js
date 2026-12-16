// Measure the app's native selects and rendered attachment widgets in an actual browser.
async function runSelectSpacingBrowserRegression() {
  function assert(ok, message) { if (!ok) throw new Error(message); }
  const rect = node => node.getBoundingClientRect();
  const inside = (inner, outer) => inner.left >= outer.left - 1 && inner.right <= outer.right + 1;
  const host = document.createElement('section');
  host.style.cssText = 'position:fixed;left:8px;top:8px;width:680px;height:440px;z-index:100';
  document.getElementById('lots-app').append(host);
  const first = '1'.repeat(32), second = '2'.repeat(32);
  const longName = '2025_09_30_Q3-Inspection_d5782fc333d247f7b0cc39a8ae34d0f1.pdf';
  const labelFor = id => id === first ? longName : 'Map.pdf';
  const info = id => ({id, kind:'pdf', title:id === first ? id + '.pdf' : labelFor(id),
    local:true, state:'ready', size:1536, canPreview:true});
  const sample = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4FBzsmtHKsHnVNB5lVwAo2gUykfRi6QAAAABJRU5ErkJggg==';
  const bodyHTML = [first,second].map(id => '<p><a href=":/' + id +
    '" data-lon-attachment-mode="thumbnail">' + labelFor(id) + '</a></p>').join('');
  function labelFits(select, context) {
    const text = document.createElement('span'), css = getComputedStyle(select);
    text.style.cssText = 'position:fixed;visibility:hidden;width:max-content;white-space:pre';
    text.style.font = css.font;
    text.textContent = select.selectedOptions[0].textContent;
    host.append(text);
    const required = rect(text).width + parseFloat(css.paddingLeft) + parseFloat(css.paddingRight) + 18;
    text.remove();
    assert(select.clientWidth >= required - 1, context + ' leaves too little space for "' +
      select.selectedOptions[0].textContent + '" and its arrow (' + select.clientWidth + 'px, need ' + Math.ceil(required) + 'px)');
  }
  function headerFits(widget, rich, context) {
    const header = widget.querySelector('.lon-file-header'), open = header.querySelector('.lon-file-open');
    const grip = rect(header.querySelector('.lon-file-grip')), more = rect(header.querySelector('.lon-file-more'));
    const h = rect(header), b = rect(open), card = rect(widget);
    assert(inside(card,rect(rich)) && inside(b,h) && inside(grip,card) && inside(more,card),
      context + ' placed a control outside the card or writing pane');
    assert(grip.width && grip.right <= b.left + 1 && b.right <= more.left + 1,
      context + ' overlapped the filename or misplaced the drag handle');
    const track = widget.dataset.layout==='preview' ? h : card;
    assert(Math.abs(grip.top+grip.height/2-track.top-track.height/2)<2,context+' misplaced drag handle vertically');
    const text = document.createRange();
    text.selectNodeContents(open);
    const lines = Array.from(text.getClientRects());
    assert(lines.length && lines.every(line => inside(line,b) && line.top >= b.top - 1 && line.bottom <= b.bottom + 1),
      context + ' clipped the visible filename');
    const meta = widget.querySelector('.lon-file-meta');
    assert(meta.hidden || meta.scrollWidth <= meta.clientWidth + 1, context + ' clipped file metadata');
    assert(open.getAttribute('aria-label') && !open.disabled && header.querySelector('.lon-file-more').getAttribute('aria-label'),
      context + ' controls lost their accessible names or keyboard interaction');
    assert(header.querySelector('select').hidden,context+' exposed the old size dropdown');
  }
  function present(widget, mode) {
    const select = widget.querySelector('select');
    select.value = mode;
    select.dispatchEvent(new Event('change', {bubbles:true}));
    assert(widget.dataset.presentation === mode, 'Changing display did not update the attachment');
  }
  const observer = window.IntersectionObserver;
  let editor, tools, toolbarWasHidden;
  try {
    // The geometry of offscreen cards must be testable without waiting for a viewport observation.
    try {
      window.IntersectionObserver = undefined;
      editor = window.LotsEditor.mount(host, {
        attachmentInfo: async id => info(id),
        previewAttachment: async id => ({...info(id), page:1, pageCount:2, dataUrl:sample})
      });
    } finally { window.IntersectionObserver = observer; }
    editor.open({id:'a'.repeat(32), notebookId:'b'.repeat(32), title:'Control spacing', markupLanguage:2, body:bodyHTML});
    const rich = host.querySelector('.lon-rich');
    const deadline = Date.now() + 3000;
    while (rich.querySelectorAll('.lon-file .lon-file-mode').length !== 2) {
      assert(Date.now() < deadline, 'Attachment widgets failed to render');
      await new Promise(resolve => setTimeout(resolve, 15));
    }
    tools = host.querySelector('.lon-tools');
    toolbarWasHidden = tools.hidden;
    if (toolbarWasHidden) editor.toggleToolbar();
    const style = tools.querySelector('.lon-style'), divider = style.parentElement.nextElementSibling;
    for (const width of [680,320,195]) {
      host.style.width = width + 'px';
      tools.scrollLeft = 0;
      for (const option of style.options) {
        style.value = option.value;
        labelFits(style,width + 'px paragraph style');
      }
      const visible = [...tools.querySelectorAll('button')].filter(b => b.offsetWidth);
      assert(visible.length && rect(style).right <= rect(visible[0]).left - 4 &&
        (!divider.offsetWidth || rect(style).right <= rect(divider).left - 4) &&
        rect(visible.at(-1)).right <= rect(tools).right + 1,
        width + 'px paragraph style overlapped the next group or pushed More offscreen');
      for (const widget of rich.querySelectorAll('.lon-file')) {
        const widths = [];
        for (const mode of ['text','thumbnail','small','medium','large']) {
          present(widget,mode);
          headerFits(widget,rich,width + 'px ' + mode);
          if (mode !== 'text') widths.push(rect(widget.querySelector('.lon-file-view')).width);
        }
        assert(widths.every((size,index) => size > 0 && (!index || size > widths[index-1] + 1)),
          width + 'px pane lost the separate preview sizes (' + widths.join(', ') + ')');
      }
      const scroll = host.querySelector('.lon-page-scroll');
      assert(scroll.scrollWidth <= scroll.clientWidth + 1, width + 'px writing pane overflowed horizontally');
    }
    return 'Paragraph styles and attachment selectors, filenames, native control spacing and all four preview sizes fit at 195, 320 and 680 pixels.';
  } finally {
    if (toolbarWasHidden && tools && !tools.hidden) editor.toggleToolbar();
    editor?.clear();
    host.remove();
  }
}
