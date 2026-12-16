// Disposable packaged app only. Use the real Joplin store, native filter and editor.
async function verifyXPS(files) {
    const api = window.notesAPI;
    const notebookId = await api.createNotebook('Offline XPS previews');
    const id = await api.createNote(notebookId,'Printed pages');
    const host = document.createElement('section');
    Object.assign(host.style,{position:'fixed',inset:'12px',zIndex:31});
    document.querySelector('#lots-app').append(host);
    let opens = 0, edits = 0;
    const editor = window.LotsEditor.mount(host,{onOpenResource:()=>opens++,onChange:()=>edits++});
    const find = sel => host.querySelector(sel);
    async function until(fn,what) {
        for(let n=0;n<300;n++) {
            if(fn()) return;
            await new Promise(resolve=>setTimeout(resolve,25));
        }
        throw Error('Missing '+what+' in XPS preview: '+(find('.lon-file-transfer')?.textContent || 'no widget'));
    }
    try {
        for (const [filename,data] of Object.entries(files)) {
            const bytes = Uint8Array.from(atob(data),c=>c.charCodeAt(0));
            const resource = await api.pickDroppedAttachment(id,new File([bytes],filename));
            const body = '<p><a href=":/'+resource.id+'">'+filename+'</a></p>';
            await api.saveNote(id,{body});
            editor.open({id,notebookId,title:'Printed pages',markupLanguage:2,body},{});
            await until(()=>find('.lon-file-open'),'filename');
            if (filename === 'Damaged.xps') {
                await until(()=>find('.lon-file-transfer:not([hidden])')?.textContent.includes('retry'),'retry hint');
                find('.lon-file-open').click();
                await new Promise(resolve=>setTimeout(resolve,350));
                if (opens || find('.lon-file-picture')) throw Error('Invalid XPS opened externally or appeared as a preview');
                continue;
            }
            await until(()=>find('.lon-file-picture')?.naturalWidth === 896,'inline first page');
            const ctx = document.createElement('canvas').getContext('2d');
            ctx.drawImage(find('.lon-file-picture'),0,0);
            const rgb = (x,y)=>Array.from(ctx.getImageData(x,y,1,1).data.slice(0,3));
            if (rgb(1,1).join()!=='255,0,0' || rgb(55,60)[0]>=rgb(200,60)[0]) throw Error('Resource dictionary or gradient missing');
            find('.lon-file-open').click();
            await until(()=>find('.lon-file-picture')?.naturalWidth === 1500,'inline enlargement');
            find('[aria-label="Next XPS page"]').click();
            await until(()=>find('.lon-file-picture')?.naturalHeight === 1500 &&
                find('.lon-file-count')?.textContent==='2 / 2','second page');
            ctx.drawImage(find('.lon-file-picture'),0,0);
            if (rgb(1,1).join()!=='0,0,255' || edits || opens || editor.snapshot().body!==body)
                throw Error('Paging or clicking XPS changed the note, opened externally or rendered wrong page');
        }
    } finally {editor.clear();host.remove();}
    return 'Verified XPS and OXPS insertion, persisted references, inline pixels, enlargement, paging and damaged-file handling.';
}
