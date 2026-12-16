// Run against the same contenteditable implementation in Electron and WebKit.
async function runLinkEditingRegression() {
  const assert = (ok,message)=>{if (!ok) throw Error(message);};
  const host = document.createElement('section');
  host.style.cssText='position:fixed;inset:10px;z-index:100';
  document.getElementById('lots-app').append(host);
  const opened=[], changes=[];
  const editor=window.LotsEditor.mount(host,{onOpenExternal:url=>opened.push(url),onChange:n=>changes.push(n)});
  const body=host.querySelector('.lon-rich');
  const link=()=>body.querySelector('a[data-lon-href]');
  const place=(node,offset)=>{
    body.focus();
    getSelection().collapse(node,offset);
    document.dispatchEvent(new Event('selectionchange'));
  };
  function start(html='<p>Try&nbsp;</p>',readOnly=false) {
    editor.open({id:'b'.repeat(32),title:'Links',body:html,markupLanguage:2},{readOnly});
    changes.length=0;
    if (!readOnly) place(body.firstChild,body.firstChild.childNodes.length);
  }
  function paste(text,rich='') {
    const ev=new Event('paste',{bubbles:true,cancelable:true});
    Object.defineProperty(ev,'clipboardData',{value:{getData:type=>type==='text/plain'?text:rich}});
    body.dispatchEvent(ev);
  }
  const action=name=>{
    const b=Array.from(host.querySelectorAll('.lon-link-actions button')).find(el=>el.textContent===name);
    assert(b,'Missing '+name);
    b.click();
  };
  try {
    start();
    paste('See (https://example.org/A_(B)), www.example.com.\nWrite to me+notes@example.org!');
    const links=Array.from(body.querySelectorAll('a'),a=>a.dataset.lonHref);
    assert(links.join('|')==='https://example.org/A_(B)|https://www.example.com/|mailto:me+notes@example.org','Wrong pasted URLs: '+links.join('|'));
    assert(body.textContent.includes(')), www.example.com.') && !opened.length,'Detection changed punctuation or opened a URL');
    const saved=editor.snapshot().body;
    assert(saved.includes('href="mailto:me+notes@example.org"') && !saved.includes('data-lon-href'),'Link serialization');
    start(saved);
    link().click(); action('Open link');
    assert(opened.length===1 && opened[0]===links[0],'Open did not dispatch');
    link().click(); action('Edit link');
    const form=host.querySelector('.lon-link-dialog');
    const [label,url]=form.querySelectorAll('input');
    assert(url.value===links[0] && label.value===links[0],'Edit did not prefill');
    url.value='javascript:alert(1)'; form.requestSubmit();
    assert(form.isConnected && !changes.length,'Unsafe target accepted');
    url.value='https://example.net/changed'; label.value='Reference'; form.requestSubmit();
    assert(link().textContent==='Reference' && link().dataset.lonHref===url.value && body.querySelectorAll('a').length===3,'Edit failed');
    const after=editor.snapshot().body;
    assert(editor.undo() && editor.snapshot().body===saved && editor.redo() && editor.snapshot().body===after,'Edit history');
    link().click(); action('Remove link');
    assert(body.textContent.includes('Reference') && body.querySelectorAll('a').length===2,'Unlink lost label');
    assert(editor.undo() && editor.snapshot().body===after,'Undo unlink');
    start();
    document.execCommand('insertText',false,'https://example.org');
    document.execCommand('insertText',false,' ');
    document.execCommand('insertText',false,'more');
    assert(link()?.textContent==='https://example.org' && body.textContent.endsWith('more') && !link().textContent.includes('more'),'Space detection or caret ');
    start();
    document.execCommand('insertText',false,'www.example.net');
    document.execCommand('insertParagraph');
    assert(link()?.dataset.lonHref==='https://www.example.net/','Return detection');
    start('<p><a href="https://example.org"><b>Visit</b></a></p>');
    place(body.querySelector('b,strong').firstChild,2);
    body.dispatchEvent(new KeyboardEvent('keydown',{key:'k',metaKey:true,bubbles:true,cancelable:true}));
    const edit=host.querySelector('.lon-link-dialog');
    assert(edit?.getAttribute('aria-label')==='Edit link','Command-K failed');
    edit.querySelectorAll('input')[1].value='me@example.net';
    edit.requestSubmit();
    assert(link()?.dataset.lonHref==='mailto:me@example.net' && link().querySelector('b,strong'),'Link edit lost formatting');
    start();
    paste('https://example.org');
    document.execCommand('insertText',false,' next');
    assert(link()?.textContent==='https://example.org' && body.textContent.endsWith(' next'),'Typing continued inside pasted link '+body.innerHTML);
    start('<pre>code </pre>');
    paste('https://example.net');
    assert(!link(),'Code should stay literal');
    start();
    paste('','<p><a href="https://example.org">www.example.net</a> <code>www.example.com</code> www.example.edu</p>');
    assert(body.querySelectorAll('a').length===2 && !body.querySelector('a a,code a'),'Rich paste nested links');
    start('<p><a href="https://example.net">Reference</a></p>',true);
    link().click();
    assert(!host.querySelector('.lon-link-actions') && !changes.length && opened.at(-1)==='https://example.net/','Read-only link');
    return 'Verified typed and pasted links, balanced punctuation, email, edit, unlink, undo, code and read-only handling.';
  } finally {editor.clear();host.remove();}
}
