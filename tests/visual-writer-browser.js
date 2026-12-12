// Render both toolbar variants in isolated panes. Exercise display-only
// changes without sending writes to a note store or to the native bridge.
async function runVisualWriterRegression() {
  const assert = (test, reason) => { if (!test) throw Error('Writer layout: ' + reason); };
  const tick = () => new Promise(resolve => setTimeout(resolve, 15));
  const luminance = color => {
    const [r,g,b] = color.match(/\d+/g).slice(0,3).map(n => +n <= 10 ? +n / 3294.6 : ((+n/255+.055)/1.055)**2.4);
    return .2126*r + .7152*g + .0722*b;
  };
  const fills = ['#ffe49a','#d2edb3','#b8d9f9','#f7bfd4','#d7c6f3'];
  const inks = ['','#226cb0','#307c4c','#c6504b','#8658b3','#ab641e','#697583'];
  const colored = fills.map(fill => inks.map(ink =>
    '<span style="background-color:'+fill+(ink?';color:'+ink:'')+'"><strong>Forecast </strong></span>').join('')).join('');
  const host = document.createElement('div');
  host.style.cssText='position:fixed;top:0;left:0;width:390px;height:520px;z-index:999;--ink:#edf1f5;--paper:#191b1f;';
  document.getElementById('lots-app').append(host);
  let editor;
  try {
    for (const compactToolbar of [true,false]) {
      const changes = [];
      editor = window.LotsEditor.mount(host,{compactToolbar,onChange:note=>changes.push(note)});
      const q = selector => host.querySelector(selector);
      const tools=q('.lon-tools'), rich=q('.lon-rich'), title=q('.lon-title');
      const control = action => tools.querySelector('[data-writer-action="'+action+'"]');
      const open = body=>editor.open({id:'8'.repeat(32),body,title:'Autumn shoreline inspection and equipment checklist',markupLanguage:2});
      open('<p>'+colored+'</p>');
      const wasHidden = tools.hidden;
      if (wasHidden) editor.toggleToolbar();
      for (const [text,paper] of [['#edf1f5','#191b1f'],['#20272f','#fff'],['#e3e6e9','#20262a']]) {
        host.style.setProperty('--ink',text);
        host.style.setProperty('--paper',paper);
        await tick();
        const spans = [...rich.querySelectorAll('span')];
        assert(spans.length===fills.length*inks.length,'lost a highlighted run');
        for (const span of spans) {
          const back=luminance(getComputedStyle(span).backgroundColor);
          const front=luminance(getComputedStyle(span.firstChild).webkitTextFillColor);
          assert((Math.max(front,back)+.05)/(Math.min(front,back)+.05)>=4.5,'illegible highlight '+span.outerHTML);
        }
        rich.dispatchEvent(new Event('input'));
        assert(!changes.length && editor.snapshot().body==='<p>'+colored+'</p>','display change dirtied a note');
      }
      const widths = compactToolbar ? [280,320,354,368,375,390,430,752,768,1024] : [195,235,320,391,520,620,1100];
      for (const width of widths) {
        host.style.width=width+'px';
        tools.scrollLeft=0;
        assert(control('undo').offsetWidth && control('redo').offsetWidth || width<250,'undo/redo unreachable at '+width);
        assert(control('attach').offsetWidth || !compactToolbar && width<365,'attachment hidden at '+width);
        assert(control('more').offsetWidth,'missing overflow button at '+width);
        if (compactToolbar) {
          const bar = tools.getBoundingClientRect();
          assert(!control('next') && [...tools.querySelectorAll('button')].every(b=>b.offsetWidth>=44),
            'Touch toolbar hid a command or shrank its tap target at '+width);
          assert(q('.lon-style-field').getBoundingClientRect().left>=bar.left-1 &&
              control(width>=390?'redo':width>=320?'attach':'checklist').getBoundingClientRect().right<=bar.right+1,'first tools clipped at '+width);
          if (width<700) {
            assert(getComputedStyle(tools).overflowX==='auto' && tools.scrollWidth>tools.clientWidth,
              'toolbar does not allow a swipe at '+width);
            tools.scrollLeft=tools.scrollWidth;
            assert(tools.scrollLeft>0 && control('more').getBoundingClientRect().right<=bar.right+1 &&
              control('highlight').getBoundingClientRect().left>=bar.left-1, 'cannot reach trailing tools at '+width);
          }
          rich.focus();
          const dismiss = q('.lon-hide-keyboard'), edge = dismiss.getBoundingClientRect();
          assert(edge.width>=44 && edge.height>=44 && tools.getBoundingClientRect().right<=edge.left,
            'Keyboard dismissal overlaps touch controls at '+width);
          tools.scrollLeft=0;
          assert(control(width>=320?'attach':'checklist').getBoundingClientRect().right<=edge.left+1,
            'First commands inaccessible when typing at '+width);
          tools.scrollLeft=tools.scrollWidth;
          assert(control('more').getBoundingClientRect().right<=edge.left+1 && dismiss.getBoundingClientRect().left===edge.left,
            'Scrolling moved dismissal or hid More at '+width);
          rich.blur();
        }
        if (!compactToolbar || width>=752) assert(tools.scrollWidth<=tools.clientWidth+1,'toolbar clipped at '+width);
      }
      host.style.width='390px';
      open('<p>Plan 🎯 <strong>Cafe\u0301</strong>teria reservations</p>');
      assert(editor.showMatches(['reservations','cafeteria']), 'formatted search returned no matches');
      const matches=Array.from(CSS.highlights.get('lots-search-matches') || [], range=>range.toString());
      assert(matches.join('|')==='Cafe\u0301teria|reservations' && !changes.length,
        'accented search missed a character, reordered results or changed the note');
      host.style.setProperty('--writing-size','30px');
      open('<table><tbody><tr>'+'<td>Item</td>'.repeat(7)+'</tr></tbody></table><p>https://example.org/'+'X'.repeat(150)+'</p><pre>Code</pre>');
      await tick();
      assert(!CSS.highlights.has('lots-search-matches'), 'search highlights leaked into the next note');
      const scroll=q('.lon-page-scroll'), table=q('table');
      assert(scroll.scrollWidth<=scroll.clientWidth+1 && table.scrollWidth>table.clientWidth,'table stretched the entire page');
      assert(title.scrollWidth<=title.clientWidth+1 && title.scrollHeight<=title.clientHeight+1 && title.offsetHeight>70,'long title clipped');
      assert(parseFloat(getComputedStyle(title).fontSize)>30 && parseFloat(getComputedStyle(q('pre')).fontSize)>20,'text size hierarchy inverted');
      host.style.setProperty('--writing-size','16px');
      if (compactToolbar) {
        open('<p>Write here</p>');
        rich.focus(); getSelection().setBaseAndExtent(rich.firstChild.firstChild,0,rich.firstChild.firstChild,5);
        document.dispatchEvent(new Event('selectionchange'));
        assert(tools.scrollLeft===0,'new note did not reset the toolbar');
        tools.scrollLeft=tools.scrollWidth;
        control('more').click();
        assert(!q('.lon-format-menu [data-writer-action="table"]'),'More repeated a toolbar command');
        const tableAction=control('table');
        assert(tableAction.offsetWidth && getSelection().toString()==='Write' && document.activeElement===rich,'lost selection on toolbar scroll');
        tableAction.click();
        assert(q('table') && control('table').title==='Table options','scrolled toolbar did not insert a table');
        control('table').click();
        assert(!q('[data-lon-table-menu]').hidden,'scrolled toolbar did not open table actions');
        q('[data-table-action="column-right"]').click();
        assert(rich.querySelectorAll('table').length===1 && q('table').rows[0].cells.length===3,'nested table after column addition');
        editor.undo();
        assert(q('table').rows[0].cells.length===2,'table undo failed');
        editor.setReadOnly(true);
        assert(!tools.offsetHeight && q('.lon-readonly').offsetHeight,'disabled toolbar took up space');
      } else {
        open('<p>Plan 🎯 • Budget</p>');
        assert(q('.lon-words').textContent==='2 words','footer and inspector disagree');
      }
      if (wasHidden) editor.toggleToolbar();
      editor.clear();
    }
    editor=window.LotsEditor.mount(host,{capabilities:{internalLink:false,attach:false,info:false,notebook:false,formula:false}});
    editor.open({id:'9'.repeat(32),title:'Reduced editor',body:'<p>Test</p>',markupLanguage:2});
    const tools=host.querySelector('.lon-tools'), hidden=tools.hidden;
    if (hidden) editor.toggleToolbar();
    tools.querySelector('[data-writer-action="more"]').click();
    assert(!host.querySelector('[data-writer-action="internal-link"],[data-writer-action="attach"],[data-writer-action="formula"]'),
      'unavailable actions were left in the detached editor');
    if (hidden) editor.toggleToolbar();
  } finally {
    editor?.clear();
    host.remove();
  }
}

