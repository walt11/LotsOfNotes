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
    rich.focus(); sel.collapse(rich.querySelector('summary').firstChild,4); key('Enter');
    assert(rich.querySelector('summary+div').contains(sel.anchorNode),'Hardware Return missed section body');
    sel.collapse(rich.querySelector('summary+div').firstChild,0);
    key('Backspace');
    assert(rich.querySelector('summary').contains(sel.anchorNode),'Backspace missed the section title');
    key('Enter');
    assert(rich.querySelector('summary+div').contains(sel.anchorNode) && editor.snapshot().body===saved,
        'Backspace and Return changed the original section');
    open('<details open><summary>Trip</summary><div><br></div></details>');
    rich.focus(); sel.collapse(rich.querySelector('summary+div'),0);
    const back=new InputEvent('beforeinput',{inputType:'deleteContentBackward',bubbles:true,cancelable:true});
    rich.dispatchEvent(back);
    assert(back.defaultPrevented && rich.querySelector('summary').contains(sel.anchorNode),'Empty body was merged into summary');
    rich.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertParagraph',bubbles:true,cancelable:true}));
    document.execCommand('insertText',false,'Back again');
    assert(rich.querySelector('summary+div').textContent==='Back again','Could not type after re-entering body');
    open('<details open><summary>Trip</summary></details><p>Outside</p>');
    rich.focus(); sel.collapse(rich.querySelector('summary').firstChild,4); key('Enter');
    document.execCommand('insertText',false,'Recovered');
    assert(rich.querySelector('summary+div')?.textContent==='Recovered' && rich.lastChild.textContent==='Outside',
        'Return failed to rebuild the deleted body');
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
