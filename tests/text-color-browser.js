// Exercise both routes to the palette in a private, temporary editor.
async function runTextColorRegression(compactToolbar) {
    const assert=(value,why)=>{if (!value) throw Error(why);};
    const host=document.createElement('div');
    Object.assign(host.style,{position:'fixed',inset:'5px',zIndex:'50'});
    host.style.setProperty('--ink','#27292d');
    document.querySelector('#lots-app').append(host);
    const editor=window.LotsEditor.mount(host,{compactToolbar,onChange(){}});
    const rich=host.querySelector('.lon-rich');
    const open=body=>editor.open({id:'a'.repeat(32),title:'Color test',body,markupLanguage:2},{});
    function select(node,a,b) {
        rich.focus();
        getSelection().setBaseAndExtent(node,a,node,b);
        rich.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
    }
    function click(selector) {
        const b=host.querySelector(selector);
        assert(b,'Missing color control '+selector);
        b.scrollIntoView({block:'nearest',inline:'nearest'});
        b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true}));
        b.click();
    }
    function reset() {
        if (compactToolbar && !host.querySelector('.lon-tools [data-writer-action="ink"]').offsetWidth)
            click('.lon-tools [data-writer-action="next"]');
        if (!host.querySelector('.lon-tools [data-writer-action="ink"]').offsetWidth)
            click('.lon-tools [data-writer-action="more"]');
        click('[data-writer-action="ink"]');
        click('.lon-palette [data-color="inherit"]');
    }
    function styleAt(offset) {
        const walker=document.createTreeWalker(rich,NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            if (offset<walker.currentNode.length) return getComputedStyle(walker.currentNode.parentElement);
            offset-=walker.currentNode.length;
        }
        throw Error('Text missing after color reset');
    }
    const normal=i=>styleAt(i).color===getComputedStyle(rich).color;
    const initial='<p><span style="background-color:yellow;color:red"><strong>ABC</strong></span></p>';
    try {
        open(initial);
        select(rich.querySelector('strong').firstChild,1,2);
        reset();
        assert(normal(1) && !normal(0) && !normal(2),'Only the selected letter should reset: '+rich.innerHTML);
        assert(Number(styleAt(1).fontWeight)>=600 && getComputedStyle(rich.querySelector('[style*="background"]')).backgroundColor==='rgb(255, 255, 0)','Lost bold or highlight');
        const saved=editor.snapshot().body;
        assert(document.execCommand('undo') && !normal(1),'Undo did not restore red');
        assert(document.execCommand('redo') && normal(1),'Redo did not restore default');
        open(saved);
        host.style.setProperty('--ink','#e0e7ed');
        assert(normal(1) && !normal(0),'Reset color did not follow the theme after reopening: '+saved);
        open('<p><span style="color:#c6504b">Start</span></p>');
        select(rich.querySelector('span').firstChild,5,5);
        reset();
        assert(document.execCommand('insertText',false,' next') && normal(6) && !normal(1),'Default did not apply to new text: '+rich.innerHTML);
        assert(rich.textContent==='Start next','Text was lost');
    } finally {editor.clear();host.remove();}
}
