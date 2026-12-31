// Exercise the same input handlers on both the touch and desktop toolbars.
async function runEditorBehaviorRegression() {
  let checks = 0;
  for (const compactToolbar of [false,true]) {
    const host = document.createElement('section');
    Object.assign(host.style,{position:'fixed',inset:'8px',zIndex:100});
    document.querySelector('#lots-app').append(host);
    let spoken = null, drawn = null;
    const offline = {localService:true,lang:'en-US'};
    const editor = LotsEditor.mount(host,{compactToolbar,onChange(){},
      pickDroppedAttachment:async(id,file)=>{
        drawn=file;
        return {id:'a'.repeat(32),title:file.name,isImage:true};
      },
      utterance:class {constructor(text){this.text=text;}},
      speech:{getVoices:()=>[{localService:false,lang:navigator.language},offline],
        speak:request=>{spoken=request;},cancel:()=>{spoken=null;}},
      clipboard:{async writeText(){throw Error('Denied');},async readText(){throw Error('Denied');}},
      renderMarkdown:text=>text==='**test**' ? '<p><strong>test</strong></p>' : '<p></p>',
      templates:async()=>[{id:'test',title:'Daily',body:'<p>Tasks {{YYYY}}</p>',markupLanguage:2}]});
    const rich = host.querySelector('.lon-rich'), selection = getSelection();
    function check(ok,description) {
      if (!ok) throw Error(description+' (compact='+compactToolbar+') '+rich.innerHTML.slice(0,300));
      checks++;
    }
    function open(body,selector='p',offset,readOnly=false) {
      editor.open({id:'f'.repeat(32),title:'Typing',markupLanguage:2,body},{readOnly});
      rich.focus();
      const node = rich.querySelector(selector)?.firstChild;
      if (node) selection.collapse(node,offset??node.length);
      document.dispatchEvent(new Event('selectionchange'));
    }
    function key(key,modifiers={}) {
      return !rich.dispatchEvent(new KeyboardEvent('keydown',{key,code:key,bubbles:true,cancelable:true,...modifiers}));
    }
    function input(inputType,data=null,isComposing=false) {
      return !rich.dispatchEvent(new InputEvent('beforeinput',{inputType,data,isComposing,bubbles:true,cancelable:true}));
    }
    const tick = ()=>new Promise(resolve=>setTimeout(resolve,24));
    async function slash(value) {
      open('<p>/'+value+'</p>');
      rich.dispatchEvent(new Event('input',{bubbles:true}));
      await tick();
      const button = host.querySelector('[data-kind=completion] button');
      check(!!button,'Missing /'+value);
      button.click();
      await tick();
    }
    try {
      for (const [prefix,symbol] of [['|^','↑'],['|v','↓'],['<-','←'],['<->','↔'],['--','—']]) {
        open('<p>'+prefix+' </p>');
        rich.dispatchEvent(new InputEvent('input',{inputType:'insertText',data:' ',bubbles:true}));
        check(rich.textContent.trim()===symbol,'Smart punctuation '+prefix);
      }
      open('<p>Line</p>'.repeat(120),'p:last-child');
      document.execCommand('insertText',false,'A');
      rich.firstChild.firstChild.data='Changed';
      document.execCommand('insertText',false,'B');
      check(editor.snapshot().body.startsWith('<p>Changed</p>') && editor.snapshot().body.endsWith('LineAB</p>'),'Immediate long-note save');
      open('<details><summary>Heading</summary><p>Hidden <b>match</b></p></details>','summary');
      const navigation=LotsFindReplace.navigatorFor(rich);
      check(navigation.find('Hidden match',1)==='1 / 1' && rich.querySelector('details').open,'Find hidden inline text');
      navigation.clear();
      check(!rich.querySelector('details').open,'Restore search folds');
      if (compactToolbar) {
        open('<p>One <b>one</b> stone</p><p>One</p>');
        check(key('r',{ctrlKey:true,code:'KeyR'}),'Replace shortcut');
        const bar=host.querySelector('.ln-find'), query=bar.querySelector('input');
        check(!bar.hidden && !bar.querySelector('.lf-replace').hidden,'Replacement controls');
        query.value='one';query.dispatchEvent(new Event('input'));
        check(bar.querySelector('.lf-count').textContent==='1 of 4','Find case insensitive');
        bar.querySelector('[data-find="word"]').click();
        bar.querySelector('[data-find="case"]').click();
        check(bar.querySelector('.lf-count').textContent==='1 of 1','Word and case filters');
        bar.querySelector('.lf-replace input').value='two';
        bar.querySelector('[data-action="replace-one"]').click();
        check(rich.textContent==='One two stoneOne','Replace one');
        bar.querySelector('[data-find="case"]').click();
        bar.querySelector('[data-action="replace-all"]').click();
        check(rich.textContent==='two two stonetwo','Replace all');
        check(editor.undo() && rich.textContent==='One two stoneOne','Undo replace all');
        open('<p>Visible</p><details><summary>Heading</summary><p>Hidden</p></details>');
        key('r',{ctrlKey:true,code:'KeyR'});
        query.value='Hidden';query.dispatchEvent(new Event('input'));
        check(rich.querySelector('details').open,'Reveal search hit');
        bar.querySelector('.lf-replace input').value='Updated';
        bar.querySelector('[data-action="replace-all"]').click();
        check(editor.snapshot().body.includes('Updated') && !editor.snapshot().body.includes('<details open'),'Replace in closed section');
        bar.querySelector('[data-action="close-find"]').click();
        check(!rich.querySelector('details').open && editor.undo() && rich.textContent.includes('Hidden'),'Fold restoration and undo');
        open('<p>Next</p>');
        check(bar.hidden && !query.value,'Clear search on switching notes');
      }
      function more(id) {
        host.querySelector('.lon-tools [data-writer-action="more"]').click();
        const item=host.querySelector('.lon-format-menu [data-writer-action="'+id+'"]');
        check(item,'Missing '+id);
        if (item.hidden) {
          let group=item.previousElementSibling;
          while (group && group.dataset.writerAction!=='group') group=group.previousElementSibling;
          check(group?.getAttribute('aria-expanded')==='false','Missing group for '+id);
          group.click();
          check(!item.hidden && group.getAttribute('aria-expanded')==='true','Group did not expose '+id);
        }
        item.click();
      }
      open('<blockquote>Move safely</blockquote>','blockquote');
      host.querySelector('.lon-block-options').click();
      const buttons=host.querySelectorAll('[data-kind="block-actions"] button');
      check(buttons.length>1,'Block commands');
      buttons[0].focus();
      buttons[0].dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));
      check(document.activeElement===buttons[1],'Block menu arrow navigation');
      buttons[1].dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
      check(!host.querySelector('[data-kind="block-actions"]'),'Dismiss block options');
      open('<p>Paper</p>');
      more('drawing');
      const paper=host.querySelector('.lon-markup canvas') || document.querySelector('.lon-markup canvas');
      check(paper,'Drawing surface');
      const area=paper.getBoundingClientRect();
      for (const [type,t] of [['pointerdown',0.1],['pointerup',0.8]])
        paper.dispatchEvent(new PointerEvent(type,{pointerId:4,button:0,clientX:area.left+area.width*t,clientY:area.top+area.height*t}));
      paper.closest('dialog').querySelector('[aria-label=Save]').click();
      for (let i=0;i<80 && !drawn;i++) await tick();
      check(drawn?.type==='image/png' && drawn.size>0,'PNG drawing bytes '+drawn?.type+' '+drawn?.size);
      check(editor.snapshot().body.includes('a'.repeat(32)),'Drawing attachment '+editor.snapshot().body.slice(0,110));
      more('drawing');
      open('<p>Synced edit</p>');
      check(document.querySelector('dialog.lon-markup')?.open,'Keep drawing when sync replaces the same note');
      editor.open({id:'d'.repeat(32),title:'Other',body:'<p>Switched</p>',markupLanguage:2});
      check(!document.querySelector('dialog.lon-markup'),'Cancel drawing on note switch');
      const fixture=document.createElement('canvas');
      fixture.width=100;fixture.height=50;
      const path='[[0,14,1000,5000,9000,5000]]';
      const rotated=LotsAttachments.framedCanvas(fixture,{turns:1},path);
      const middle=rotated.getContext('2d').getImageData(25,50,1,1).data;
      check(middle[0]>200 && middle[3]>100 && rotated.width===50,'Rotate markup');
      check(!LotsAttachments.strokes('[[0,14,99999,0]]') && !LotsAttachments.strokes('[[99,14,0,0]]'),'Invalid ink rejected');
      const expand=LotsEditor.templateExpander(new Date(2024,0,5,14,3,9));
      check(expand('{{YYYY}}-{{MM}}-{{DD}} {{HH}}:{{mm}}:{{ss}} {{unknown}}')==='2024-01-05 14:03:09 {{unknown}}','Date tokens');
      open('<ol start="4"><li>Four<ul><li>Child</li></ul></li><li>Five</li></ol><p>Gap</p><ol><li>Six</li></ol>','ol:last-child li');
      more('continue-list');
      check(rich.querySelector('ol:last-child').start===6,'Continue list');
      open(editor.snapshot().body,'ol:last-child li');
      more('restart-list');
      check(rich.querySelector('ol:last-child').start===1,'Restart list');
      for (const tag of ['blockquote','details']) {
        const sel=tag==='details'?'summary':tag;
        open(tag==='details'?'<details open><summary>Text</summary><div>Body</div></details>':'<blockquote>Text</blockquote>',sel);
        const options=host.querySelector('.lon-block-options');
        check(!options.hidden && !editor.snapshot().body.includes('block-options'),'Transient menu for '+tag);
        options.click();
        const color=host.querySelector('[data-kind=block-actions] [data-writer-action=group-color]');
        check(color && host.querySelector('[data-kind=block-actions] [data-writer-action=ungroup]'),'Block actions');
        color.click();
        host.querySelector('[data-kind="group-color"] [aria-label="Green"]').click();
        open(editor.snapshot().body,sel);
        check(rich.querySelector(tag).style.backgroundColor,'Persist '+tag+' color');
        more('cut-block'); await tick();
        check(rich.querySelector(tag)?.textContent.includes('Text'),'Denied clipboard must keep block');
      }
      const markers = [['*','ul li'],['+','ul li'],['-','ul li'],['1.','ol li'],['2.','ol[start="2"] li'],['5.','ol[start="5"] li'],
        ['[]','li input:not(:checked)'],['[x]','li input:checked'],['>','blockquote']];
      for (let i=1;i<=6;i++) markers.push(['#'.repeat(i),'h'+i]);
      for (const [marker,selector] of markers) {
        open('<p>'+marker+'</p><div>Keep</div>');
        check(input('insertText',' ') && rich.querySelector(selector),'Space after '+marker);
        check(rich.lastElementChild.textContent==='Keep','Adjacent text');
        const saved=editor.snapshot().body;
        open(saved);
        check(rich.querySelector(selector),'Reopen '+marker);
      }
      for (const marker of ['---','***','___','```js']) {
        open('<p>'+marker+'</p>');
        check(input('insertParagraph') && rich.querySelector(marker.startsWith('`')?'pre.language-js':'hr'),'Return '+marker);
      }
      for (const marker of [' -','text -','1)','#######','C++','a.','i.','[ ]','- [ ]','---','***','___','~~~','>>','|','==','::',':::','$$','```']) {
        open('<p>'+marker+'</p>');
        check(!input('insertText',' '),'Unexpected conversion '+marker);
      }
      open('<p>-</p>');
      check(!input('insertParagraph'),'Hyphen without space must stay literal on Return');
      open('<p>```</p>');
      check(input('insertParagraph') && rich.querySelector('pre'),'Code fence without language');
      for (const marker of ['^x^','::x::','$x$','(c)','[a](https://example.org)','$$x$$','...','-> ']) {
        open('<p>'+marker+'</p>');
        rich.dispatchEvent(new InputEvent('input',{inputType:'insertText',data:marker.at(-1),bubbles:true}));
        if (marker==='$$x$$') check(rich.querySelector('[data-lon-formula]'),'Inline formula');
        else if (marker==='...') check(rich.textContent==='…','Ellipsis');
        else if (marker==='-> ') check(rich.textContent.trim()==='→','Arrow');
        else check(rich.textContent===marker && !rich.querySelector('[data-lon-formula],a,mark,sup'),'Literal inline '+marker);
      }
      open('<pre>*</pre>','pre');
      check(!input('insertText',' '),'Code should stay literal');
      open('<p>*</p>');
      check(!input('insertText',' ',true),'During composition');
      for (const [token,tag] of [['***','em strong'],['___','em strong'],['**','strong'],['__','strong'],['*','em'],['_','em'],['~','s'],['~~','s'],['==','mark'],['`','code']]) {
        open('<p>Before '+token+'test'+token+'</p>');
        rich.dispatchEvent(new InputEvent('input',{inputType:'insertText',data:token.at(-1),bubbles:true}));
        check(rich.querySelector(tag)?.textContent==='test','Inline '+token);
        document.execCommand('insertText',false,'after');
        check(rich.querySelector(tag)?.textContent==='test' && rich.textContent.endsWith('after'),'Inline escape '+token);
        open(editor.snapshot().body);
        check(rich.querySelector(tag)?.textContent==='test','Inline reopen '+token);
      }
      open('<details open><summary>Trip</summary><div>Keep</div></details>','summary',2);
      check(key('Enter') && rich.querySelector('summary').textContent==='Tr' &&
        rich.querySelector('summary+div').textContent==='ipKeep','Title split');
      open('<details open><summary>Trip</summary><div>Keep</div></details>','summary',0);
      check(key('Backspace') && rich.querySelector('summary').contains(selection.anchorNode),'Title boundary');
      for (const tag of ['pre','blockquote']) {
        open('<'+tag+'>Test</'+tag+'>',tag,0);
        check(key('Enter') && rich.querySelector('p+'+tag)?.textContent==='Test' && rich.querySelector(tag).contains(selection.anchorNode),'Before '+tag);
        open('<'+tag+'>Test</'+tag+'>',tag,0);
        check(key('Backspace') && !rich.querySelector(tag) && rich.textContent==='Test','Remove '+tag);
      }
      open('<p>First</p><p>Second</p>');
      check(key('ArrowDown',{metaKey:true,altKey:true}) && rich.lastElementChild.textContent==='First','Move line');
      open('<p>First</p><p>Second</p><p>Third</p>');
      selection.setBaseAndExtent(rich.lastChild.firstChild,3,rich.children[1].firstChild,1);
      const selected = selection.toString();
      check(key('ArrowUp',{metaKey:true,altKey:true}) && rich.textContent==='SecondThirdFirst' &&
        selection.toString()===selected && selection.anchorNode.data==='Third','Move selected lines');
      check(key('ArrowDown',{metaKey:true,altKey:true}) && rich.textContent==='FirstSecondThird' &&
        selection.toString()===selected,'Move selected lines down');
      open('<details open><summary>Trip</summary><div>Keep</div></details>','summary',0);
      editor.menuFormat('collapse-all');
      check(!rich.querySelector('details').open,'Menu collapse all');
      editor.menuFormat('expand-all');
      check(rich.querySelector('details').open,'Menu expand all');
      editor.menuFormat('ungroup-section');
      check(!rich.querySelector('details') && rich.textContent.includes('Keep'),'Menu ungroup keeps content');
      open('<table><tbody><tr><td>A</td><td>B</td></tr></tbody></table>','td',0);
      editor.menuFormat('column-right');
      check(rich.querySelectorAll('td').length===3 && rich.textContent==='AB','Menu add column');
      check(editor.undo() && rich.querySelectorAll('td').length===2,'Undo menu column');
      await slash('table size');
      const option=host.querySelector('[data-writer-action="table-4"]');
      check(option,'Table size menu');
      option.click();
      check(rich.querySelectorAll('tr').length===4 && rich.querySelectorAll('td,th').length===16,'4×4 table');
      open('<table><tbody><tr><td>A</td><td><b>B</b></td></tr><tr><td>C</td><td>D</td></tr></tbody></table>','td',0);
      const cells = rich.querySelectorAll('td');
      selection.setBaseAndExtent(cells[0].firstChild,0,cells[3].firstChild,1);
      document.dispatchEvent(new Event('selectionchange'));
      await tick();
      const tableMenu = ()=>host.querySelector('[data-table-tool="menu"]').click();
      const action = name=>host.querySelector('[data-table-action="'+name+'"]');
      tableMenu();
      check(!action('merge').disabled,'Merge unavailable');
      action('merge').click();
      check(rich.querySelector('td[colspan="2"][rowspan="2"] strong')?.textContent==='B' &&
        rich.textContent.trim()==='ABCD','Merge lost data');
      open(editor.snapshot().body,'td',0);
      await tick();
      tableMenu(); action('background').click();
      action('paint-Green').click();
      open(editor.snapshot().body,'td',0);
      check(rich.querySelector('td').style.backgroundColor,'Cell background lost');
      open('<table><tbody><tr><td>A</td><td>B</td></tr></tbody></table>','td',1);
      check(key('Enter',{metaKey:true}) && rich.querySelectorAll('tr').length===2,'Insert row');
      check(key('Enter',{metaKey:true,altKey:true}) && rich.querySelectorAll('td').length===6,'Insert column');
      open('<p>First</p>');
      selection.setBaseAndExtent(rich.firstChild.firstChild,1,rich.firstChild.firstChild,4);
      document.dispatchEvent(new Event('selectionchange'));
      host.querySelector('.lon-tools [data-writer-action="more"]').click();
      host.querySelector('.lon-format-menu [data-writer-action="speak"]').click();
      check(spoken?.text==='irs' && spoken.voice===offline,'Offline speech selection');
      open('<p>First</p>');
      check(!spoken,'Speech after changing notes');
      const gridHTML='<table><colgroup><col width="120"><col width="130"><col width="140"></colgroup><tbody>'+
        ['ABC','DEF','GHI'].map(row=>'<tr>'+[...row].map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
      open(gridHTML,'td',0);
      const across=rich.querySelectorAll('td');
      selection.setBaseAndExtent(across[0].firstChild,0,across[4].firstChild,1);
      document.dispatchEvent(new Event('selectionchange')); await tick();
      check(rich.querySelectorAll('[data-lon-selected-cell]').length===4 &&
        !editor.snapshot().body.includes('selected-cell'),'Transient rectangular selection');
      check((compactToolbar ? input('deleteContentBackward') : key('Backspace')) &&
        rich.querySelector('table').textContent==='CFGHI' && rich.querySelectorAll('td').length===9,'Clear selected cells');
      check(editor.undo() && rich.querySelector('table').textContent==='ABCDEFGHI','Undo clear cells');
      for (const [op,height,width,content] of [['row-above',5,3,'ABCDEFGHI'],['row-below',5,3,'ABCDEFGHI'],
          ['column-right',3,5,'ABCDEFGHI'],['column-left',3,5,'ABCDEFGHI'],['delete-column',3,1,'CFI'],['delete-row',1,3,'GHI']]) {
        open(gridHTML,'td',0);
        const selected=rich.querySelectorAll('td');
        selection.setBaseAndExtent(selected[4].firstChild,1,selected[0].firstChild,0);
        document.dispatchEvent(new Event('selectionchange')); await tick();
        tableMenu();
        check(action(op).textContent.includes('2 '),'Multiple '+op);
        action(op).click();
        const table=rich.querySelector('table');
        check(table.rows.length===height && table.rows[0].cells.length===width && table.textContent===content,'Batch '+op);
        check(table.querySelectorAll('col').length===width,'Column widths '+op);
        check(editor.undo() && rich.querySelector('table').textContent==='ABCDEFGHI' && rich.querySelectorAll('td').length===9,'Undo '+op);
      }
      open('<p>First</p>');
      const context = new MouseEvent('contextmenu',{bubbles:true,cancelable:true});
      selection.setBaseAndExtent(rich.firstChild.firstChild,0,rich.firstChild.firstChild,5);
      rich.dispatchEvent(context);
      check(context.defaultPrevented===!compactToolbar,'Desktop contextual formatting');
      if (!compactToolbar) {
        host.querySelector('.lon-format-menu [data-writer-action="bold"]').click();
        check(rich.querySelector('b,strong,[style*="bold"]'),'Contextual bold');
      }
      await slash('date');
      check(host.querySelectorAll('[data-kind="dates"] button').length===9,'Date menu');
      host.querySelector('[data-writer-action="date-7"]').click();
      check(/^\d{4}-\d{2}-\d{2}$/.test(rich.textContent.trim()),'Date format');
      await slash('arrange');
      check(host.querySelector('.lon-arrange-tools button'),'Toolbar order');
      host.querySelector('.lon-arrange-tools button:nth-child(2)').click();
      await slash('select from templates');
      const daily=[...host.querySelectorAll('.lon-format-menu button')].find(b=>b.textContent==='Daily');
      check(daily,'Templates');
      daily.click(); await tick();
      check(rich.textContent.includes('Tasks '+new Date().getFullYear()),'Template insertion');
      for (let i=1;i<=8;i++) {
        open('<p>x</p>');
        const selector=i<=6?'h'+i:i===7?'ul li':'ol li';
        check(key(String(i),{code:'Digit'+i,metaKey:true}) && rich.querySelector(selector),'Format shortcut '+i);
        for (const shiftKey of [false,true]) {
          open('<p>ink</p>');
          selection.selectAllChildren(rich.querySelector('p'));
          document.dispatchEvent(new Event('selectionchange'));
          check(key(String(i),{metaKey:true,altKey:true,shiftKey,code:'Digit'+i}),'Color shortcut '+i);
          const stored=editor.snapshot().body;
          open(stored,'p',0);
          check(/color/i.test(stored) && rich.textContent==='ink','Persist shortcut '+i+' '+shiftKey+' '+stored);
        }
      }
      if (!/Android/i.test(navigator.userAgent)) {
        open('<p>x</p>');
        check(!key('ç',{altKey:true,code:'KeyC'}),'Option character input');
      }
      open('<p>x</p>');
      check(key('e',{metaKey:true,shiftKey:true}) && rich.querySelector('[style*="center"]'),'Center');
      for (const [keyName,altKey,tag] of [['u',false,'blockquote'],['c',true,'pre']]) {
        open('<p>world</p>','p',3);
        check(key(keyName,{metaKey:true,shiftKey:true,altKey,code:'Key'+keyName.toUpperCase()}),'Block at caret');
        const block = rich.querySelector(tag);
        check(block?.previousElementSibling.textContent==='wor' && block.nextElementSibling.textContent==='ld' &&
          block.contains(selection.anchorNode),'Insert '+tag+' between text');
      }
      for (const n of [0,1,2,3,4,5]) {
        open('<pre>abcdef</pre>','pre',n);
        check(key('Tab') && rich.textContent.replace(/\u00a0/g,' ')==='abcdef'.slice(0,n)+' '.repeat(4-n%4)+'abcdef'.slice(n),'Tab stop '+n);
      }
      open('<p>task</p>','p',2);
      check(key('9',{metaKey:true,code:'Digit9'}) && rich.querySelector('li')?.textContent==='task','Convert line into task');
      check(key('9',{metaKey:true,code:'Digit9'}) && !rich.querySelector('li') && rich.textContent==='task','Remove task formatting');
      open('<p>/h2</p>');
      rich.dispatchEvent(new Event('input',{bubbles:true})); await tick();
      check(key('Enter') && rich.querySelector('h2'),'Direct heading command');
      open('<p>/2x2</p>');
      rich.dispatchEvent(new Event('input',{bubbles:true})); await tick();
      check(input('insertParagraph') && rich.querySelectorAll('td').length===4,'Software keyboard table command');
      for (const [keyName,altKey,tag] of [['u',false,'blockquote'],['c',false,'code'],['c',true,'pre']]) {
        open('<p>One</p><p>Two</p><p>Three</p>');
        selection.setBaseAndExtent(rich.firstChild.firstChild,0,rich.lastChild.firstChild,5);
        check(key(keyName,{metaKey:true,shiftKey:true,altKey,code:'Key'+keyName.toUpperCase()}),'Multi-line command');
        check(rich.querySelector(tag)?.textContent.replace(/\s/g,'')==='OneTwoThree','Multiline '+tag);
      }
      open('<p>Before</p>');
      check(key('c',{metaKey:true,altKey:true,code:'KeyC'}),'Copy as Markdown');
      await tick();
      const copy=host.querySelector('.lon-clipboard textarea');
      check(copy?.readOnly && copy.value.trim()==='Before','Copy without clipboard permission');
      host.querySelector('.lon-clipboard button').click();
      check(key('v',{metaKey:true,altKey:true,code:'KeyV'}),'Paste as Markdown');
      await tick();
      const paste=host.querySelector('.lon-clipboard textarea');
      check(paste && !paste.readOnly,'Paste without clipboard permission');
      paste.value='**test**';
      paste.dispatchEvent(new Event('input'));
      host.querySelector('.lon-clipboard button:last-child').click();
      await tick();
      check(rich.querySelector('b,strong')?.textContent==='test' && rich.textContent.includes('Before'),'Markdown fallback insert');
      const preferences=()=>{
        more('behavior');
        return host.querySelector('.lon-behavior');
      };
      const form=preferences();
      form.elements.namedItem('markdown').value='Off';
      form.elements.namedItem('wrap').value='Off';
      form.elements.namedItem('sort').value='On';
      form.requestSubmit();
      open('<p>1.</p>');
      check(rich.dataset.wrap==='Off' && !input('insertText',' '),'Editor preferences');
      open('<ul><li><input type="checkbox">One</li><li><input type="checkbox">Two</li></ul>');
      rich.querySelector('input').click();
      check(rich.querySelector('li').textContent==='Two','Completed task order');
      const reset=preferences();
      reset.querySelector('button').click();reset.requestSubmit();
      open('<p>1.</p>');
      check(input('insertText',' '),'Reset preferences');
      open('<p>*</p>','p',1,true);
      check(!input('insertText',' ') && !key('1',{code:'Digit1',metaKey:true}),'Read-only edits');
    } finally { editor.clear(); host.remove(); }
  }
  return checks+' editor behavior assertions passed';
}
