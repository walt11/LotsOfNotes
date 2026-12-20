// Measure text itself: the prompt can lose a space without moving its container.
(() => {
    const root=document.querySelector('#lots-app'), host=document.createElement('div');
    const compact=root.classList.contains('compact-list');
    const {skin,appearance,night,theme}=root.dataset;
    host.style.cssText='position:fixed;top:0;left:0;width:240px;visibility:hidden';
    root.querySelector('.ln-results').append(host);
    const skins=['classic','terminal','editorial','journal','studio','blueprint'];
    const long='<span class="ln-title-start">Sample title with a very long prefix</span><span class="ln-title-end"> 2026-12-20</span>';
    const variants=['Sample','Sample title with a very long prefix 2026-12-20','<mark>Sample</mark> title'];
    function textX(el) {
        const range=document.createRange();
        range.selectNodeContents(el.firstChild.nodeType===3 ? el.firstChild : el.firstChild.firstChild);
        return range.getBoundingClientRect().left;
    }
    try {
        for (const density of [true,false]) {
            root.classList.toggle('compact-list',density);
            variants[1]=density ? long : 'Sample title that wraps to a second line when space is limited';
            host.innerHTML=['','selected'].flatMap(state=>variants.map(title=>
                '<button class="ln-row '+state+'"><strong>'+title+'</strong><div class="ln-meta">Today</div></button>'
            )).join('');
            const titles=[...host.querySelectorAll('strong')];
            for (const skin of skins) for (const appearance of ['light','dark']) {
                Object.assign(root.dataset,{skin,appearance,night:String(appearance==='dark')});
                const x=textX(titles[0]);
                if (!(titles[0].clientWidth>0) || (skin==='terminal' && x-titles[0].getBoundingClientRect().left<13))
                    throw Error('Missing prompt spacing in '+skin);
                for (const title of titles) {
                    if (Math.abs(textX(title)-x)>.5) throw Error('Shifted title in '+skin+' '+title.outerHTML);
                    const base=getComputedStyle(title);
                    for (const part of title.children) {
                        const font=getComputedStyle(part);
                        for (const key of ['fontFamily','fontSize','fontStyle','letterSpacing','lineHeight','fontWeight']) {
                            if (part.tagName==='MARK' && key==='fontWeight') continue;
                            if (font[key]!==base[key]) throw Error(skin+' '+part.className+' '+key+' mismatch');
                        }
                    }
                }
                if (density && host.querySelector('.ln-title-end').clientWidth===0) throw Error('Missing title suffix');
            }
        }
        return 'Verified compact and comfortable title alignment, typography and selection in six light and dark themes.';
    } finally {
        host.remove();
        Object.assign(root.dataset,{skin,appearance,night,theme});
        root.classList.toggle('compact-list',compact);
    }
})()
