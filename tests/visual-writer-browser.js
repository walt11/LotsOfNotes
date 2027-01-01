// Render both toolbar variants in isolated panes. Exercise display-only
// changes without sending writes to a note store or to the native bridge.
async function runVisualWriterRegression() {
  const assert = (test, reason) => { if (!test) throw Error('Writer layout: ' + reason); };
  const migrate=window.LotsMarkdown.migration;
  assert(migrate('Test.enex','<en-export><note><title>Sample</title><content><![CDATA[<en-note><b>Body</b></en-note>]]></content></note></en-export>')[0].body.includes('Body'),'ENEX text');
  assert(migrate('Keep.json',JSON.stringify({title:'Food',listContent:[{text:'Bread',isChecked:true}]}))[0].body==='- [x] Bread','Keep list');
  assert(migrate('Simplenote.json',JSON.stringify({activeNotes:[{content:'Text'}]}))[0].body==='Text','Simplenote export');
  assert(migrate('Apple.html','<p>Apple</p>')[0].body.trim()==='Apple','Apple HTML');
  assert(migrate('Bear.md','# Hello')[0].body==='# Hello','Bear Markdown');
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
      let added, copied, video;
      editor = window.LotsEditor.mount(host,{compactToolbar,onChange:note=>changes.push(note),
        playVideo:url=>{ video=url; }, newLinkedNote:async()=> '4'.repeat(32),
        preference:()=>{}, copyHeading:link=>{copied=link;}, addTag:async tag=>{added=tag;},
        suggest:async (prefix,term)=>term==='roadmap' ? Array.from({length:9},(_,i)=>({
          id:'3'.repeat(32),title:i===8?'Roadmap':'Roadmap '+i})) : [{title:prefix==='#'?'project':'Project notes',id:'2'.repeat(32)}]});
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
          assert(!control('next') && [...tools.querySelectorAll('button:not(.lon-depth)')].every(b=>b.offsetWidth>=44),
            'Touch toolbar hid a command or shrank its tap target at '+width);
          assert(q('.lon-style-field').getBoundingClientRect().left>=bar.left-1 &&
              control(width>=320?'redo':'attach').getBoundingClientRect().right<=bar.right+1,'first tools clipped at '+width);
          if (width<700) {
            assert(getComputedStyle(tools).overflowX==='auto' && tools.scrollWidth>tools.clientWidth,
              'toolbar does not allow a swipe at '+width);
            tools.scrollLeft=tools.scrollWidth;
            assert(tools.scrollLeft>0 && control('more').getBoundingClientRect().right<=bar.right+1 &&
              control('highlight').getBoundingClientRect().left>=bar.left-1, 'cannot reach trailing tools at '+width);
          }
        }
        if (!compactToolbar || width>=752) assert(tools.scrollWidth<=tools.clientWidth+1,'toolbar clipped at '+width);
      }
      assert(control('list-indent').hidden && control('list-outdent').hidden,'Depth buttons outside list');
      open('<ul><li>First</li><li>Next</li></ul>');
      rich.focus();
      getSelection().collapse(rich.querySelector('li:last-child').firstChild,1);
      document.dispatchEvent(new Event('selectionchange'));
      for (const width of widths) {
        host.style.width=width+'px';
        for (const action of ['list-indent','list-outdent']) {
          const rect=control(action).getBoundingClientRect(), bar=tools.getBoundingClientRect();
          assert(rect.width>=(compactToolbar?44:30) && rect.left>=bar.left-1 && rect.right<=bar.right+1,
            'Unreachable '+action+' at '+width);
        }
      }
      host.style.width='390px';
      {
        open('<p><span style="font-family:Georgia;font-size:22px;color:#226cb0;background-color:#ffe49a"><b><u>Source</u></b></span></p>');
        rich.focus();
        getSelection().selectAllChildren(rich.querySelector('u'));
        document.dispatchEvent(new Event('selectionchange'));
        control('more').click();
        const brush=q('.lon-format-menu [data-writer-action="copy-format"]');
        assert(brush && !brush.hidden,'copy formatting missing from More');
        const original=editor.snapshot().body;
        brush.click();
        assert(editor.snapshot().body===original,'copy formatting edited the source');
        open('<p><i><s>Keep Target</s></i> <a href="https://example.org/">Link</a> End</p>');
        const first=rich.querySelector('s').firstChild, link=rich.querySelector('a');
        rich.focus();
        getSelection().setBaseAndExtent(first,5,link.firstChild,4);
        document.dispatchEvent(new Event('selectionchange'));
        control('more').click();
        const paste=q('.lon-format-menu [data-writer-action="paste-format"]');
        assert(paste && !paste.disabled,'paste formatting not enabled');
        paste.click();
        const verifyBrush=()=>{
          const target=[...rich.querySelectorAll('span')].find(s=>s.textContent==='Target');
          assert(rich.textContent==='Keep Target Link End' && rich.querySelector('s').textContent==='Keep ' &&
            target && !target.closest('i,s') && target.style.fontFamily==='Georgia' && target.style.fontSize==='22px' &&
            target.style.backgroundColor && target.style.color && +getComputedStyle(target).fontWeight>=600 &&
            target.style.textDecoration.includes('underline') && rich.querySelector('a span')?.style.fontSize==='22px' &&
            rich.querySelector('a').dataset.lonHref==='https://example.org/', 'formatting failed: '+rich.innerHTML);
        };
        verifyBrush();
        editor.undo();
        assert(rich.querySelector('s').textContent==='Keep Target','format paste not one undo');
        editor.redo();
        open(editor.snapshot().body);
        verifyBrush();
      }
      open('<p>Choose text</p>');
      rich.focus();
      getSelection().setBaseAndExtent(rich.firstChild.firstChild,0,rich.firstChild.firstChild,6);
      document.dispatchEvent(new Event('selectionchange'));
      if (compactToolbar) tools.scrollLeft=control('font').offsetLeft-80;
      control('font').click();
      const panel=q('.lon-font-dialog');
      panel.querySelector('select').value='Georgia';
      panel.querySelector('input').value='22';
      panel.dispatchEvent(new Event('input'));
      panel.requestSubmit();
      open(editor.snapshot().body);
      const selectedFont=q('.lon-rich span');
      assert(selectedFont?.textContent==='Choose' && selectedFont.style.fontFamily==='Georgia' &&
        selectedFont.style.fontSize==='22px' && rich.textContent==='Choose text','Font selection and reopen');
      host.style.width='390px';
      const inspectFont = (start,end) => {
        rich.focus();
        getSelection().setBaseAndExtent(start,0,end,end.nodeType===3 ? end.length : end.childNodes.length);
        document.dispatchEvent(new Event('selectionchange'));
        control('font').click();
        return q('.lon-font-dialog');
      };
      const same = inspectFont(selectedFont,selectedFont);
      assert(same.querySelector('select').value==='Georgia','reopened selection family');
      same.querySelector('button').click();
      const mixed = inspectFont(rich.firstChild,rich.firstChild);
      assert(mixed.querySelector('select').selectedOptions[0].text==='Mixed','mixed selection');
      mixed.querySelector('input').value='18';
      mixed.dispatchEvent(new Event('input'));
      mixed.requestSubmit();
      assert(rich.querySelector('span').style.fontFamily==='Georgia' &&
        !rich.querySelector('span:last-child').style.fontFamily,'size-only edit overwrote families');
      host.style.setProperty('--writing-font','"Courier New", monospace');
      open('<p>Inherited</p>');
      const inherited = inspectFont(rich.firstChild,rich.firstChild);
      assert(inherited.querySelector('select').value==='Courier New','inherited family');
      inherited.querySelector('button').click();
      host.style.removeProperty('--writing-font');
      open('<p><font face="Georgia">Imported</font></p>');
      const imported = inspectFont(rich.firstChild,rich.firstChild);
      assert(imported.querySelector('select').value==='Georgia','legacy font face missing');
      imported.querySelector('button').click();
      open('<p><span style="font-family: &quot;源ノ角ゴシック&quot;">Example</span></p>');
      const local = inspectFont(rich.firstChild,rich.firstChild);
      assert(local.querySelector('select').value==='源ノ角ゴシック','non-Latin family lost');
      local.querySelector('button').click();
      host.style.setProperty('--writing-size','30px');
      open('<table><tbody><tr>'+'<td>Item</td>'.repeat(7)+'</tr></tbody></table><p>https://example.org/'+'X'.repeat(150)+'</p><pre>Code</pre>');
      await tick();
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
        const tableAction=q('.lon-format-menu [data-writer-action="table"]');
        assert(tableAction?.offsetWidth && getSelection().toString()==='Write' && document.activeElement===rich,'lost selection on toolbar scroll');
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
      editor.open({id:'8'.repeat(32),body:'<p>Draft</p>',markupLanguage:2,readFirst:true});
      assert(!rich.isContentEditable && !q('.lon-edit-gate').hidden,'read first');
      q('.lon-edit-gate').click();
      assert(rich.isContentEditable,'edit gate');
      function inParagraph() {
        rich.focus();
        const node=rich.querySelector('p').firstChild;
        getSelection().setBaseAndExtent(node,node.length,node,node.length);
        rich.dispatchEvent(new Event('mouseup'));
      }
      function moreAction(action) {
        tools.scrollLeft=tools.scrollWidth;
        control('more').click();
        const item=q('.lon-format-menu [data-writer-action="'+action+'"]');
        assert(item,'missing action '+action);
        if (item.hidden) {
          let group=item.previousElementSibling;
          while (group && group.dataset.writerAction!=='group') group=group.previousElementSibling;
          group.click();
          assert(!item.hidden,'inaccessible action '+action);
        }
        item.click();
      }
      inParagraph();moreAction('rtl');
      assert(editor.snapshot().body.includes('dir="rtl"'),'RTL not stored');
      inParagraph();moreAction('ltr');
      assert(editor.snapshot().body.includes('dir="ltr"'),'LTR not stored');
      inParagraph();moreAction('page-break');
      assert(editor.snapshot().body.includes('data-page-break'),'page break lost');
      const saved=editor.snapshot().body;
      open(saved);
      assert(q('hr[data-page-break]'),'page break reopen');
      open('<p>Draft /date and time</p>');
      inParagraph();rich.dispatchEvent(new Event('input'));await tick();
      assert(q('[data-kind="completion"] button')?.textContent==='Date and time','slash suggestion');
      q('[data-kind="completion"] button').click();
      assert(!rich.textContent.includes('/date') && rich.textContent.startsWith('Draft '),'date replacement');
      open('<p>Draft #pro</p>');
      inParagraph(); rich.dispatchEvent(new Event('input')); await new Promise(r=>setTimeout(r,100));
      q('[data-kind="completion"] button').click(); await tick();
      assert(added==='project' && rich.textContent.includes('#project'),'tag completion');
      open('<p>Draft [[Pro</p>');
      inParagraph();rich.dispatchEvent(new Event('input'));await new Promise(r=>setTimeout(r,100));
      q('[data-kind="completion"] button').click();await tick();
      assert(editor.snapshot().body.includes(':/'+ '2'.repeat(32)) && !rich.textContent.includes('[['),'inline note link');
      open('<p>Draft [[Roadmap</p>');
      inParagraph();rich.dispatchEvent(new Event('input'));await new Promise(r=>setTimeout(r,100));
      const choices=q('[data-kind="completion"]');
      assert(choices.firstChild.textContent==='Roadmap' && !choices.textContent.includes('Create Roadmap'),'Exact ninth result');
      choices.firstChild.click();await tick();
      assert(editor.snapshot().body.includes(':/'+ '3'.repeat(32)),'Link existing exact title');
      open('<p>Draft [[New title</p>');
      inParagraph(); rich.dispatchEvent(new Event('input')); await new Promise(r=>setTimeout(r,100));
      q('[data-kind="completion"] button').click(); await tick();
      assert(editor.snapshot().body.includes(':/'+ '4'.repeat(32)),'new note target');
      open('<p><a href="https://youtu.be/12345678901">▶ Play video</a></p>');
      q('.lon-rich a').click();
      assert(video==='https://www.youtube-nocookie.com/embed/12345678901','video provider '+String(video)+' '+q('.lon-rich a').outerHTML);
      open('<p><a href="https://geo.dailymotion.com/player/Player123.html?video=xabc123&amp;tracking=drop">▶ Play video</a></p>');
      q('.lon-rich a').click();
      assert(video==='https://geo.dailymotion.com/player/Player123.html?video=xabc123','Filtered Dailymotion player URL');
      open('<p><a href="https://www.youtube.com/shorts/12345678901">▶ Play video</a></p>');
      q('.lon-rich a').click();
      assert(video==='https://www.youtube-nocookie.com/embed/12345678901','Short video');
      open('<h2>Section</h2><p>Text</p>');
      rich.focus();const head=rich.querySelector('h2').firstChild;
      getSelection().setBaseAndExtent(head,2,head,2);
      rich.dispatchEvent(new Event('mouseup')); moreAction('heading-link');
      assert(copied?.startsWith(':/'+ '8'.repeat(32)+'#') && editor.snapshot().body.includes(copied.split('#')[1]),'heading link');
      inParagraph();moreAction('typewriter');
      assert(q('.lon-centered'),'typewriter');
      moreAction('typewriter');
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

