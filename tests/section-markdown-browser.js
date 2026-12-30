// Uses the real editor and the same Markdown exporter as both Apple apps.
async function runSectionMarkdownRegression() {
  const assert = (value,message) => { if (!value) throw Error(message); };
  const host = document.createElement('section');
  Object.assign(host.style,{position:'fixed',inset:'10px',zIndex:40});
  document.getElementById('lots-app').append(host);
  const changes = [], editor = window.LotsEditor.mount(host,{onChange:snap=>changes.push(snap)});
  const id = 'd'.repeat(32), rich = host.querySelector('.lon-rich'), sel = getSelection();
  const open = (body,readOnly=false)=>editor.open({id,title:'Demo',markupLanguage:2,body},{readOnly});
  const key = key=>rich.dispatchEvent(new KeyboardEvent('keydown',{key,code:key==='.'?'Period':key,metaKey:key==='.',bubbles:true,cancelable:true}));
  try {
    open('<p><br></p>');
    rich.focus(); sel.collapse(rich.firstChild,0); key('.');
    const section = rich.querySelector('details'), heading = section?.querySelector('summary'), body = heading?.nextElementSibling;
    assert(section?.open && heading?.contains(sel.anchorNode) && sel.isCollapsed,'Missing initial title caret');
    assert(heading.dataset.lonSectionHint==='Title' && body.dataset.lonSectionHint==='Content','Missing hints');
    assert(!/Title|Content|Section|data-lon/.test(editor.snapshot().body),'Hint leaked into saved data');
    const rect = heading.getBoundingClientRect(), style = getComputedStyle(heading);
    const gutter = parseFloat(style.paddingInlineStart);
    assert(gutter>=32 && Math.abs(rect.left+gutter-body.getBoundingClientRect().left)<1 &&
      body.getBoundingClientRect().top>rect.bottom,'Section fields are not aligned');
    assert(style.listStyleType==='none' && getComputedStyle(heading,'::before').content!=='none','Missing custom disclosure');
    document.execCommand('insertText',false,'Trip');
    assert(!heading.dataset.lonSectionHint && heading.textContent==='Trip','Typing in the title failed');
    const enter = new InputEvent('beforeinput',{inputType:'insertParagraph',bubbles:true,cancelable:true});
    rich.dispatchEvent(enter);
    assert(enter.defaultPrevented && body.contains(sel.anchorNode),'iOS Return did not enter the body');
    document.execCommand('insertText',false,'Plan');
    assert(!body.dataset.lonSectionHint && body.textContent==='Plan','Entering content failed');
    function click(x) { heading.dispatchEvent(new MouseEvent('click',{detail:1,bubbles:true,cancelable:true,clientX:rect.left+x,clientY:rect.top+10})); }
    click(gutter+8); assert(section.open,'Editing the title closed the section');
    const expandedHeight=section.offsetHeight;
    click(gutter/2); assert(!section.open && section.offsetHeight<expandedHeight,'Chevron failed to collapse');
    click(gutter/2); assert(section.open && body.textContent==='Plan','Chevron failed to expand');
    const saved=editor.snapshot().body;
    open(saved);
    assert(rich.querySelector('summary').textContent==='Trip' && rich.querySelector('summary+div').textContent==='Plan','Saved section did not reopen');
    rich.focus(); sel.collapse(rich.querySelector('summary').firstChild,4);
    assert(!key('Delete'),'Forward delete crossed into body');
    const forward=new InputEvent('beforeinput',{inputType:'deleteContentForward',cancelable:true,bubbles:true});
    assert(!rich.dispatchEvent(forward) && editor.snapshot().body===saved,'Software Delete crossed into body');
    sel.collapse(rich.querySelector('summary').firstChild,2);
    assert(key('Delete'),'Forward delete blocked within title');
    sel.collapse(rich.querySelector('summary').firstChild,4); key('Enter');
    assert(rich.querySelector('summary+div').contains(sel.anchorNode),'Hardware Return missed section body');
    sel.collapse(rich.querySelector('summary+div').firstChild,0);
    assert(!key('Backspace') && rich.querySelector('summary+div').contains(sel.anchorNode),'Backspace crossed into title');
    sel.collapse(rich.querySelector('summary').firstChild,4);
    key('Enter');
    assert(rich.querySelector('summary+div').contains(sel.anchorNode) && editor.snapshot().body===saved,
        'Backspace and Return changed the original section');
    open('<details open><summary>Trip</summary><div><br></div></details>');
    rich.focus(); sel.collapse(rich.querySelector('summary+div'),0);
    const back=new InputEvent('beforeinput',{inputType:'deleteContentBackward',bubbles:true,cancelable:true});
    rich.dispatchEvent(back);
    assert(back.defaultPrevented && rich.querySelector('summary+div').contains(sel.anchorNode),'Empty body was merged into summary');
    sel.collapse(rich.querySelector('summary').firstChild,4);
    rich.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertParagraph',bubbles:true,cancelable:true}));
    document.execCommand('insertText',false,'Back again');
    assert(rich.querySelector('summary+div').textContent==='Back again','Could not type after re-entering body');
    const returnKey = () => rich.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertParagraph',bubbles:true,cancelable:true}));
    assert(!returnKey() && rich.querySelector('details').contains(sel.anchorNode),'First Return should stay in section');
    assert(!returnKey() && rich.querySelector('details').contains(sel.anchorNode),'Second Return should stay inside');
    document.execCommand('insertText',false,'Inside');
    assert(rich.querySelector('details').textContent==='TripBack againInside','Repeated Return lost content');
    open('<details open><summary>Trip</summary><div>Plan</div></details>');
    const lastSection = rich.querySelector('details'), tail = lastSection.nextElementSibling;
    assert(tail && !editor.snapshot().body.includes('<p>'),'Missing or persisted exit target');
    rich.focus(); sel.collapse(lastSection.querySelector('div').firstChild,4);
    rich.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,clientY:Math.ceil(lastSection.getBoundingClientRect().bottom)+5}));
    assert(tail.contains(sel.anchorNode),'Click below section did not exit');
    for (const marker of ['-', '*', '+']) {
      open('<details open><summary>Trip</summary><div>'+marker+'</div></details>');
      const content = rich.querySelector('summary+div');
      rich.focus(); sel.collapse(content.firstChild,marker.length);
      const space = new InputEvent('beforeinput',{inputType:'insertText',data:' ',cancelable:true,bubbles:true});
      rich.dispatchEvent(space);
      assert(space.defaultPrevented && content.querySelector('ul > li')?.contains(sel.anchorNode),'Space missed hyphen list');
      document.execCommand('insertText',false,'Milk');
      open(editor.snapshot().body);
      assert(rich.querySelector('summary+div ul > li')?.textContent==='Milk','List lost on reopen');
    }
    open('<details open><summary>Trip</summary></details><p>Outside</p>');
    rich.focus(); sel.collapse(rich.querySelector('summary').firstChild,4); key('Enter');
    document.execCommand('insertText',false,'Recovered');
    assert(rich.querySelector('summary+div')?.textContent==='Recovered' && rich.lastChild.textContent==='Outside',
        'Return failed to rebuild the deleted body');
    const multiline = '<details open><summary><strong>Trip</strong></summary><div>First</div><div>Second</div></details>';
    open(multiline);
    const group = rich.querySelector('details'), label = group.querySelector('strong');
    rich.focus(); sel.collapse(label.firstChild,0);
    assert(!key('Enter') && group.previousElementSibling?.matches('p') && label.contains(sel.anchorNode) && !sel.anchorOffset && group.textContent==='TripFirstSecond',
      'Return at title start did not move intact section down');
    const lines = group.querySelector('summary+div').children;
    sel.setBaseAndExtent(lines[0].firstChild,1,lines[1].firstChild,4);
    document.dispatchEvent(new Event('selectionchange'));
    assert(sel.toString().replace(/\s/g,'')==='irstSeco' && key('Backspace') && returnKey(),'Multiline selection intercepted');
    document.execCommand('insertText',false,'oo');
    assert(group.textContent==='TripFoond','Multiline replacement lost the title or neighboring characters');
    const count=changes.length;
    open(saved,true); rich.querySelector('summary').click();
    assert(changes.length===count && editor.snapshot().body===saved,'Reading a section saved the note');

    const resource = 'c'.repeat(32);
    const html = '<h2>Weekly</h2><p>See <strong>bold</strong> and <em>italic</em>.</p>'+
      '<ul class="joplin-checklist"><li><input type="checkbox" checked>Done</li><li><input type="checkbox">Next</li></ul>'+
      '<ol start="3"><li>Third<ul><li>Nested</li></ul></li></ol>'+
      '<blockquote><p>Quote</p></blockquote>'+
      '<table><tr><th>Name</th><th>Cost</th></tr><tr><td>A|B</td><td>5</td></tr></table>'+
      '<p><a href="https://example.org/a(b)">Map</a> <img src=":/'+resource+'" alt="Site"></p>'+
      '<pre><code class="language-js">let a = 1;\n\n\n// end</code></pre>'+
      '<p><span data-lon-formula="x^2">math</span></p>'+saved+
      '<script>badCode()</script><a href="javascript:badCode()">visible</a>';
    const md=window.LotsMarkdown.fromHTML(html);
    const ticks=String.fromCharCode(96).repeat(3);
    for (const piece of ['## Weekly','**bold**','*italic*','- [x] Done','- [ ] Next','3. Third\n   - Nested',
      '> Quote','| --- | --- |','| A\\|B | 5 |','[Map](https://example.org/a%28b%29)','![Site](:/'+resource+')',
      ticks+'js\nlet a = 1;\n\n\n// end\n'+ticks,'$x^2$','<details open>','<summary>Trip</summary>','Plan','visible']) {
      assert(md.includes(piece),'Missing Markdown '+piece+' in '+JSON.stringify(md));
    }
    assert(!/badCode|data-lon-|<script/.test(md),'Unsafe markup exported');
    const alias = ':/'+resource;
    const media = window.LotsMarkdown.fromHTML(
      '<img data-resource-id="'+resource+'" src="file:///private/absolute" alt="Map">'+
      '<span data-lon-image="'+alias+'" data-lon-alt="View">Preview</span>'+
      '<a data-lon-href="'+alias+'">Document</a>'+
      '<audio title="Interview" src="'+alias+'"><source src="'+alias+'"></audio>'+
      '<video><source src="'+alias+'"><source src="javascript:badCode()"></video>');
    assert(media==='![Map]('+alias+')![View]('+alias+')[Document]('+alias+')[Interview]('+alias+')[Video]('+alias+')\n',
      'Markdown lost a local media link or emitted a private path');
    const parsed = document.createElement('template');
    parsed.innerHTML=window.marked.parse(md,{gfm:true});
    assert(parsed.content.querySelector('details[open] summary')?.textContent==='Trip' &&
      parsed.content.querySelectorAll('input[type="checkbox"]').length===2 &&
      parsed.content.querySelector('table td')?.textContent==='A|B','Markdown round trip lost structure');
  } finally { editor.clear();host.remove(); }
}
