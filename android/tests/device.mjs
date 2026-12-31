// Use an explicitly selected disposable emulator. Never clear an app's data.
import { execFileSync } from 'node:child_process';
import { strict as assert } from 'node:assert';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
const serial = process.env.ANDROID_SERIAL;
assert.match(serial || '', /^emulator-\d+$/);
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8' }).trim();
assert.equal(adb('shell', 'getprop', 'ro.kernel.qemu'), '1');
assert.match(adb('emu', 'avd', 'name'), /^LotsNotesAPI35\b/);
const pkg = 'net.lotsofnotes.android';
const apk = fileURLToPath(new URL('../../.build/android/LotsOfNotes-test.apk', import.meta.url));
const xps = execFileSync('python3', [
    fileURLToPath(new URL('../../tests/xps_fixture.py', import.meta.url)),
]).toString('base64');
adb('install', '--no-incremental', '-r', apk);
let socket,
    seq = 0,
    port,
    offset;
async function start() {
    adb('shell', 'am', 'start', '-S', '-n', pkg + '/.MainActivity');
    await wait(2000);
    const pid = adb('shell', 'pidof', pkg);
    assert.match(pid, /^\d+$/);
    port = adb('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid);
    // A cold emulator can publish the process before WebView opens its debugging socket.
    let page;
    const expected = 'https://appassets.androidplatform.net/index.html';
    for (let i = 0; i < 60 && !page; i++) {
        try {
            const pages = await (
                await fetch('http://127.0.0.1:' + port + '/json', { signal: AbortSignal.timeout(1000) })
            ).json();
            page = pages.find((p) => p.url === expected);
        } catch (error) {
            if (i === 59) throw error;
        }
        if (!page) await wait(200);
    }
    assert.equal(page?.url, expected);
    // The asset URL is published before the first WebView navigation commits.
    if (process.env.LOTS_MEDIA_ONLY) await wait(5500);
    offset = JSON.parse(page.description);
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = reject;
    });
    await until('window.mobile && !!lib.db && !!document.querySelector(".tree")');
    assert.equal(await js('prefs.connected||!!prefs.base'), false, 'Use a disposable, offline emulator.');
}
function stop() {
    socket?.close();
    if (port) adb('forward', '--remove', 'tcp:' + port);
    port = null;
}
async function js(expression, timeout = 14000) {
    return new Promise((resolve, reject) => {
        const id = ++seq;
        const timer = setTimeout(() => reject(Error('WebView timeout')), timeout);
        socket.onmessage = (e) => {
            const m = JSON.parse(e.data);
            if (id !== m.id) return;
            clearTimeout(timer);
            if (m.result?.exceptionDetails) reject(Error(m.result.exceptionDetails.exception.description));
            else if (m.error) reject(Error(m.error.message));
            else resolve(m.result.result.value);
        };
        socket.send(
            JSON.stringify({
                id,
                method: 'Runtime.evaluate',
                params: { expression, returnByValue: true, userGesture: true, awaitPromise: true },
            }),
        );
    });
}
async function until(expression) {
    for (let i = 0; i < 70; i++) {
        if (await js(expression)) return;
        await wait(150);
    }
    throw Error('Did not reach ' + expression);
}
const run = (body, timeout) => js('(async()=>{' + body + '})()', timeout);
try {
    await start();
    if (process.env.LOTS_MEDIA_ONLY) {
        console.log('Offline WebView ready');
        await run("const book=await lib.notebook('Audio test');await go(book.id);await create('','Audio playback');",30000);
        console.log('Opened disposable note');
        // A silent twelve-second PCM file. Never record from the host microphone.
        await run(`
            const bytes=new Uint8Array(192044), view=new DataView(bytes.buffer);
            for(const [o,label] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])
                Array.from(label).forEach((c,i)=>bytes[o+i]=c.charCodeAt(0));
            [192036,16,65537,8000,16000,1048578,192000].forEach((v,i)=>view.setUint32([4,16,20,24,28,32,40][i],v,true));
            const handle=await native('temporary'),id=uid(),size=bytes.length;
            const chunk=btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''));
            await native('append',{handle,chunk});
            await native('commit',{id,handle,size});
            await attach([{id,size,title:'Silent.wav',mime:'audio/wav'}]);
            await flush();
        `,30000);
        console.log('Saved synthetic audio');
        await until("!!$('.lon-av-player canvas:not([hidden])')");
        await js("$('.lon-play').click()");
        await until("$('.lon-play')?.title==='Pause'");
        await js("$('.lon-play').click()");
        await until("$('.lon-play')?.title==='Play'");
        await js("$('.lon-av-player [title=\"Forward 10 seconds\"]').click()");
        await until("+$('.lon-av-player input').value>=10");
        await js("$('.lon-av-player [title=\"Back 10 seconds\"]').click()");
        await until("+$('.lon-av-player input').value<2");
        await run(`
            const seek=$('.lon-av-player input');
            if (+seek.max<11.9) throw Error('Native media duration unavailable');
            seek.value=2;seek.dispatchEvent(new Event('input',{bubbles:true}));
            $('.lon-av-player [title="Playback speed"]').click();
            if (lib.get(current.note).body.includes('lon-av-player')) throw Error('Playback controls leaked into note');
        `);
        await until("$('.lon-transport span').textContent.startsWith('0:02') && $('.lon-transport button[title=\"Playback speed\"]').textContent==='1.25×'");
        await js("$('.lon-play').click()");
        await until("$('.lon-play')?.title==='Pause'");
        adb('shell','input','keyevent','HOME');
        await wait(1100);
        assert.match(adb('shell','dumpsys','activity','services',pkg),/AudioService/);
        adb('shell','am','start','-n',pkg+'/.MainActivity');
        await until("+$('.lon-av-player input').value>3");
        await js("$('.lon-play').click()");
        await until("$('.lon-play')?.title==='Play'");
        await run(`
            const control=title=>$('.lon-av-player [title="'+title+'"]').click();
            const seek=$('.lon-av-player input');
            const go=t=>{seek.value=t;seek.dispatchEvent(new Event('input',{bubbles:true}));};
            control('Repeat options');
            go(1);control('Set start at current position');
            go(2);control('Set end at current position');
        `);
        await wait(500);
        await js("$('.lon-play').click()");
        await until("$('.lon-play')?.title==='Pause'");
        await wait(2100);
        assert.ok(await js("+$('.lon-av-player input').value>=.9 && +$('.lon-av-player input').value<2.2"),'Passage playback escaped the loop');
        await js("$('.lon-av-player [title=\"Turn repeat off\"]').click()");
        await until("+$('.lon-av-player input').value>2.5");
        await js("$('.lon-play').click()");
        console.log('PASS local audio waveform, playback, pause, seek, rate, background service and repeat');
        stop();
        process.exit(0);
    }
    await run(`
        const original=server, previous={connected:!!prefs.connected,upload:!!prefs.upload,cursor:prefs.cursor||'',unreadable:prefs.unreadable||[],lastDownloadCheck:prefs.lastDownloadCheck||0,lastSync:prefs.lastSync||0};
        const book=make(2,'Progressive '+uid().slice(0,5));
        const note=make(1,'Open while syncing',{parent_id:book.id,markup_language:'2'},'<p>Initial</p>');
        const extra=make(1,'Later',{parent_id:book.id,markup_language:'2'},'<p>Later</p>');
        const first=[book,note],second=[extra,edit(note,{body:'<p>Remote edit</p>'})];
        let page,release,show;
        const waiting=new Promise(r=>release=r),seen=new Promise(r=>show=r);
        let pass;
        try{
            server=async(op,data)=>{
                if(op==='info')return {status:200,body:JSON.stringify({version:3,e2ee:{value:false}})};
                if(op==='delta'){
                    if(data.cursor==='first'){show();await waiting;page=second}else page=first;
                    return {status:200,body:JSON.stringify({items:page.map(r=>({item_name:r.id+'.md',type:2})),cursor:page===first?'first':'second',has_more:page===first})};
                }
                if(op==='read')return {status:200,body:encode(page.find(r=>r.id===data.id))};
                throw Error('Unexpected sync call '+op);
            };
            Object.assign(prefs,{connected:true,upload:false,cursor:'',unreadable:[],lastDownloadCheck:0,lastSync:0});
            pass=sync();
            await Promise.race([seen,pass.then(()=>{throw Error('Missing second page')})]);
            if(!library.textContent.includes(book.title)||!autoRunning||busy)throw Error('Progressive refresh blocked');
            if(!initialSync.offsetHeight || !initialSync.textContent.includes('Loading batch 2') || !initialSync.textContent.includes('on device'))throw Error('Missing initial counts');
            await initialSync.onclick();
            if(!sheet.querySelector('.syncPhase')?.textContent.includes('batch 2'))throw Error('Missing sync details');
            close();
            lib.org['pin.'+note.id]='1';
            await go(book.id);
            const entry=library.querySelector('.entry');
            if(!entry?.querySelector('svg.notePin') || !entry.ariaLabel.startsWith('Pinned, ') || entry.textContent.includes('◆'))throw Error('Missing pin');
            const wasQuick=prefs.showQuick;
            prefs.showQuick=true;
            lib.org['star.'+note.id]='1';
            refresh();
            function checkQuickPin(expected){
                const quickTree=el('section');tree(el('header'),quickTree);
                const shortcut=[...quickTree.querySelectorAll('.label')].find(b=>b.textContent===note.title);
                for(const row of [shortcut,library.querySelector('.entry strong')]){
                    if(!row || row.textContent!==note.title || row.querySelectorAll('svg,img').length!==expected || row.querySelectorAll('svg.notePin').length!==expected)throw Error('Incorrect Quick Access pin');
                }
            }
            checkQuickPin(1);
            delete lib.org['pin.'+note.id];refresh();checkQuickPin(0);
            delete lib.org['star.'+note.id];prefs.showQuick=wasQuick;
            if(!library.textContent.includes(note.title)||!$('.syncStatus')?.textContent.includes('Syncing'))throw Error('First page unavailable');
            await openNote(lib.get(note.id));
            const editor=$('.lon-rich');editor.focus();editor.innerHTML='<p>Local text typed during sync</p>';editor.dispatchEvent(new InputEvent('input',{bubbles:true}));
            await flush();
            release();await pass;
            if(!initialSync.hidden)throw Error('Sync panel remained after failure');
            if(current.note!==note.id||$('.lon-rich')!==editor||!lib.get(note.id).body.includes('Local text typed')||!prefs.unreadable.includes(note.id))throw Error('Open edit was lost');
            if(!lib.get(extra.id)||prefs.cursor!=='second')throw Error('Second page missing');
        }finally{
            release();await pass;clearTimeout(idleTimer);needsSync=false;
            await lib.configure({...previous,error:'',issues:[]});server=original;
            await back();await back();
        }
    `);
    console.log(
        'PASS initial sync progress, details, pinned note, navigation and typing during a simulated second page',
    );
    await run(`
        const original=server,oldRows=lib.rows,oldDB=lib.db,previous={...prefs};
        const remote=new Map(),click=label=>sheet.querySelector('[aria-label="'+label+'"]').onclick();
        let saved;
        try{
            lib.rows=new Map();lib.index();
            lib.db={commit:batch=>{for(const [id,raw] of JSON.parse(batch))if(id==='settings')saved=JSON.parse(raw);return true}};
            Object.assign(prefs,{base:'https://example.invalid',email:'test@example.invalid',upload:false,connected:true,cursor:'',unreadable:[],lastSync:1,error:'',offline:[]});
            server=async(op,{id,body}={})=>{
                if(op==='info')return {status:200,body:JSON.stringify({version:3,e2ee:{value:false}})};
                if(op==='delta')return {status:200,body:JSON.stringify({items:[],cursor:'1'})};
                if(op==='read')return remote.has(id)?{status:200,body:remote.get(id)}:{status:404};
                if(op==='write'){remote.set(id,body);return {status:200}}
                throw Error('Unexpected call '+op);
            };
            const note=await lib.note((await lib.notebook('Queued')).id,'Offline','sample');
            await sync();
            if(syncLabel()!=='Download only · 2 waiting'||remote.size)throw Error('Misleading sync label '+syncLabel());
            if(!sheet.querySelector('.syncSummary'))throw Error('Manual sync hid pending changes');
            close();connection();await click('Enable uploads and sync');await click('Cancel');
            if(prefs.upload||remote.size)throw Error('Cancellation failed');
            recovery();await click('Enable uploads and sync');await click('Enable uploads');
            if(!saved.upload||syncLabel()!=='Synced'||remote.get(note.id)!==encode(lib.get(note.id)))throw Error('Enable failed '+syncLabel());
            await lib.change(note.id,'Later','auto',2);
            connection();clearTimeout(idleTimer);await automatic(false);
            if(!needsSync||!lib.get(note.id).dirty)throw Error('Missing deferred edit');
            close();
            for(let i=0;i<60 && (autoRunning||lib.get(note.id).dirty);i++)await new Promise(r=>setTimeout(r,100));
            if(syncLabel()!=='Synced'||decode(remote.get(note.id),note.id).body!=='auto')throw Error('Deferred upload did not resume');
            remote.set(note.id,remote.get(note.id).replaceAll(String.fromCharCode(10),String.fromCharCode(13,10)));
            await lib.change(note.id,'Later','normalized',2);
            await sync();
            if(syncLabel()!=='Synced'||decode(remote.get(note.id),note.id).body!=='normalized')throw Error('Equivalent server data caused conflict');
            remote.set(note.id,encode({...lib.get(note.id),body:'remote version'}));
            await lib.change(note.id,'Mine','local version',2);
            await sync();
            const copy=lib.all(1).find(row=>row.conflict===note.id);
            if(!copy||copy.body!=='local version')throw Error('Genuine conflict lost');
            if(!library.querySelector('.conflictShortcut'))throw Error('Missing conflict shortcut');
            const shortcut=library.querySelector('.conflictShortcut');
            if(getComputedStyle(shortcut).display!=='flex'||shortcut.offsetHeight<44||shortcut!==library.firstElementChild)throw Error('Conflict shortcut layout');
            await shortcut.onclick();
            if(getComputedStyle(sheet.querySelector('.version strong')).display!=='block'||sheet.scrollWidth>sheet.clientWidth+1)throw Error('Conflict comparison layout');
            const [localCard,serverCard]=sheet.querySelectorAll('.version');
            if(!localCard.textContent.includes('local version')||!localCard.querySelector('[aria-label="Keep local"]')||!serverCard.textContent.includes('remote version')||!serverCard.querySelector('[aria-label="Keep server"]'))throw Error('Conflict choices separated from note text');
            await click('Keep local');
            if(syncLabel()!=='Synced'||decode(remote.get(note.id),note.id).body!=='local version'||lib.get(note.id).history[0].body!=='remote version'||!lib.trash(lib.get(copy.id)))throw Error('Conflict recovery failed '+syncLabel());
            for(const choice of ['Keep server','Attempt to merge','Delete both']){
                const n=await lib.note(note.f.parent_id,choice+' example','<p>A</p><p>B</p>',2);
                await sync();
                remote.set(n.id,encode({...lib.get(n.id),body:'<p>A</p><p>remote</p>'}));
                await lib.change(n.id,n.title,'<p>local</p><p>B</p>',2);
                await sync();recovery();await click(n.title);
                for(const action of ['Keep local','Keep server','Attempt to merge','Delete both']){
                    if(!sheet.querySelector('[aria-label="'+action+'"]'))throw Error('Missing '+action);
                }
                if(sheet.querySelectorAll('.version mark').length!==2)throw Error('Missing changed line');
                await click(choice);
                if(choice==='Attempt to merge'){
                    if(!sheet.querySelector('.mergePreview')?.textContent.includes('remote'))throw Error('Missing preview');
                    await click('Save merge');
                }
                if(choice==='Delete both'){
                    await click('Cancel');
                    if(!lib.syncQueue().conflicts||lib.trash(lib.get(n.id)))throw Error('Cancel lost a version');
                    recovery();await click(n.title);await click(choice);await click('Move both to Trash');
                }
                const result=decode(remote.get(n.id),n.id);
                if(!!+result.f.deleted_time!==(choice==='Delete both')||!result.body.includes('remote')||result.body.includes('local')!==(choice==='Attempt to merge')||lib.syncQueue().conflicts)throw Error('Choice failed '+choice+' '+sheet.textContent);
            }
            remote.set(note.id,encode({...lib.get(note.id),body:'another device'}));
            await lib.change(note.id,'Keep me','second edit',2);
            await sync();
            recovery();await click('Keep me');await click('Keep both');await sync();
            const kept=lib.all(1).find(r=>r.title==='Keep me (recovered)');
            if(!kept?.base)throw Error('Keep both did not sync');
            const originalNote=lib.get(note.id);
            remote.set(note.id,encode(edit(originalNote)));
            await moveToTrash([originalNote]);await sync();await sync();
            if(lib.syncQueue().conflicts||!+decode(remote.get(note.id),note.id).f.deleted_time||decode(remote.get(kept.id),kept.id).body!=='second edit')throw Error('Conflict after Keep both');
            remote.set(kept.id,encode(edit(kept,{body:'concurrent edit'})));
            await moveToTrash([kept]);await sync();
            recovery();await click(kept.title);await click('Delete both');await click('Move both to Trash');
            const trashed=decode(remote.get(kept.id),kept.id);
            if(syncLabel()!=='Synced'||!+trashed.f.deleted_time||trashed.body!=='concurrent edit')throw Error('Deletion review failed');
            const settingsRow=lib.organization('pin.a',1);
            await lib.save(settingsRow);await sync();
            const stale=lib.get(settingsRow.id);
            await lib.save(lib.organization('star.b',1));
            remote.set(stale.id,encode(edit(stale)));
            const message='Concurrent changes to '+stale.title;
            await lib.configure({error:message,issues:[{id:stale.id,message,time:Date.now()}]});
            recovery();
            if(sheet.textContent.includes('Protected item')||sheet.querySelectorAll('.organizationIssue').length!==2)throw Error('Missing organization buttons');
            await click('Organization settings');await click('Back to recovery');
            await click('Review organization settings');await click('Repair and sync');
            if(syncLabel()!=='Synced'||lib.org['star.b']!=='1'||lib.org['pin.a']!=='1'||prefs.issues.length||sheet.querySelector('.organizationIssue'))throw Error('Settings repair failed '+syncLabel());
            if(recoveredTitle('Example (recovered) (recovered)')!=='Example (recovered)'||noteLabel({...note,id:'b',title:'⭐ Example'})!=='Example')throw Error('Repeated recovery or star label');
            close();connection();await click('Switch to download only');await click('Pause uploads');
            if(saved.upload||!syncLabel().startsWith('Download only'))throw Error('Pause failed');
        }finally{
            clearTimeout(idleTimer);needsSync=false;close();server=original;lib.rows=oldRows;lib.db=oldDB;
            for(const key of Object.keys(prefs))delete prefs[key];
            Object.assign(prefs,previous);lib.index();refresh();
        }
    `);
    console.log(
        'PASS download-only status, cancel, enable queued uploads without login, resume, conflict and organization repair, pause',
    );
    const id = await run(`
        const root=await lib.notebook('Device test '+uid().slice(0,6));
        const sub=await lib.notebook('Trips',root.id);
        const leaf=await lib.notebook('Plans',sub.id);
        await lib.configure({opened:[root.id,sub.id]});render();
        document.querySelector('[aria-label="Collapse '+root.title+'"]').click();
        await new Promise(resolve=>setTimeout(resolve,100));
        if(prefs.opened.includes(sub.id))throw Error('Nested disclosure retained');
        for(const skin of ['studio','journal','terminal','blueprint','editorial','classic']){
            await lib.configure({skin});appearance();
            if(writer.dataset.skin!==skin)throw Error('Writer theme');
        }
        for(const tree of ['color','native','premium','minimal','explorer','classic']){
            await lib.configure({tree});appearance();render();
            if(document.documentElement.dataset.tree!==tree)throw Error('Tree style');
            const art=[...library.querySelectorAll('.tree img')];
            if(['classic','premium'].includes(tree)&&!art.length)throw Error('Missing notebook covers');
            await Promise.all(art.map(img=>img.decode()));
        }
        await go(sub.id);await create('','Golden path','<h2>Trail</h2><ul class="joplin-checklist"><li><input type="checkbox">Pack</li></ul>');
        $('.lon-rich input').click();await flush();
        const r=lib.get(current.note);
        if(!r.body.includes('checked'))throw Error('Checklist lost its state');
        await lib.tag(r.id,'trips');await setOrg('star.'+r.id,1);
        await back();current.query='is:starred #trips';render();
        if(!results().some(row=>row.id===r.id))throw Error('Search failed');
        return r.id;
    `);
    console.log('PASS tree folding, six themes, six tree styles, checklist, tag, save and search');
    await run(`
        await create('', 'Column drag', '<table><tbody><tr><td>Left</td><td>Right</td></tr></tbody></table>');
        const cell=$('.lon-rich td');
        const range=document.createRange();
        range.selectNodeContents(cell);range.collapse(true);
        getSelection().removeAllRanges();getSelection().addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
    `);
    await until("document.querySelector('[data-lon-column-grip]')?.getClientRects().length");
    await wait(700);
    const drag = await js(`(()=>{
        const r=$('[data-lon-column-grip]').getBoundingClientRect();
        return {x:Math.round((r.x+r.width/2)*devicePixelRatio),y:Math.round((r.y+r.height/2)*devicePixelRatio),
            delta:Math.round(60*devicePixelRatio),before:$('.lon-rich td').getBoundingClientRect().width};
    })()`);
    // The first debugging socket can appear before Android applies the status bar inset.
    offset = JSON.parse((await (await fetch('http://127.0.0.1:' + port + '/json')).json())[0].description);
    const sx=offset.screenX+drag.x, sy=offset.screenY+drag.y;
    adb('shell','input','swipe',String(sx),String(sy),String(sx+drag.delta),String(sy),'450');
    await until("$('.lon-rich col[width]')");
    await run(`
        await flush();
        const saved=lib.get(current.note);
        if(!saved.body.includes('<col width='))throw Error('Missing column width');
        await back();await openNote(saved);
        if(Math.abs($('.lon-rich td').getBoundingClientRect().width-${drag.before}-60)>3)
            throw Error('Changed column width after reopen');
        await back();
    `);
    console.log('PASS touch drag resizes a table column and persists its width');
    stop();
    await start();
    assert.ok(await js("lib.get('" + id + "').body.includes('checked')"));
    console.log('PASS durable note after process restart');
    await run(`
        await openNote(lib.get('${id}'));
        const canvas=el('canvas');canvas.width=300;canvas.height=200;
        const photo=await native('drawing',{png:canvas.toDataURL().split(',')[1]});
        await attach([photo]);await flush();
        async function action(label) {
            for(let i=0;i<100;i++) {
                const card=$('.lon-rich .lon-file');
                if(card?.querySelector('img')){
                    card.querySelector('img').click();
                    card.querySelector('.lon-file-more').click();
                    card.querySelector('[aria-label="'+label+'"]').click();
                    return;
                }
                await new Promise(resolve=>setTimeout(resolve,30));
            }
            throw Error('Missing photo');
        }
        await action('Crop & Rotate…');
        for(let i=0;i<100&&!$('dialog.lon-crop');i++)await new Promise(resolve=>setTimeout(resolve,30));
        $('dialog.lon-crop [aria-label="Rotate right"]').click();
        $('dialog.lon-crop [aria-label="Save"]').click();
        await new Promise(resolve=>setTimeout(resolve,250));await flush();
        const edited=lib.get(current.note);
        if(!edited.body.includes('1,0,0,1000000,1000000')||!edited.body.includes(photo.id))throw Error('Missing rotation');
        if(!(await renderedNoteHTML(edited)).includes('data:image/png'))throw Error('Missing export');
        await action('Revert to original');
        await new Promise(resolve=>setTimeout(resolve,250));await flush();
        if(lib.get(current.note).body.includes('data-lon-framing'))throw Error('Revert failed');
        await back();
    `);
    console.log('PASS non-destructive photo editing, HTML rendering and revert');
    await run(`
        const r=lib.get('${id}');
        await lib.configure({widgets:[r.id]});await snapshots();
        const device=native;
        try{
            let fake={[r.id+'/'+(+r.f.updated_time-10)+'/0']:false};
            native=(action,data)=>action==='tasks'?Promise.resolve(fake):device(action,data);
            await applyTasks();
            if(lib.get(r.id)!==r)throw Error('Stale widget overwrote note');
            fake={[r.id+'/'+r.f.updated_time+'/0']:false};
            await applyTasks();
            if(!lib.get(r.id).body.includes('checkbox')||lib.get(r.id).body.includes('checked'))throw Error('Widget did not toggle task');
        }finally{native=device}
        await lib.configure({widgets:[]});await snapshots();
    `);
    console.log('PASS widget snapshot, simulated current and stale task updates');
    await run(`
        const canvas=el('canvas');canvas.width=600;canvas.height=800;const ctx=canvas.getContext('2d');ctx.fillStyle='#222';ctx.fillRect(0,0,600,800);ctx.fillStyle='#fff';ctx.fillRect(50,50,500,700);ctx.fillStyle='blue';ctx.font='80px sans-serif';ctx.fillText('Test',140,300);const {id}=await native('drawing',{png:canvas.toDataURL().split(',')[1],scan:true});
const corners=scanBounds(canvas);
const pdf=await native('scanPdf',{pages:[{id,corners},{id,corners,gray:true,turns:1}]});
const info=await native('preview',{kind:'pdf',id:pdf.id,page:1,side:500});
if(info.pageCount!==2||corners[0]===0)throw Error('Scan failed');
        await native('discardScan',{ids:[id]});
        await sharedIntent('Test <b>capture</b>',[pdf]);
        close();
    `);
    stop();
    await start();
    await run(`
        const item=prefs.inboxQueue.at(-1);
        await saveCapture(item);
        const note=lib.get(current.note);
        if(!note.body.includes('&lt;b&gt;')||!note.body.includes(item.files[0].id)||prefs.inboxQueue.includes(item))throw Error('Capture recovery failed');
        await back();await moveToTrash([lib.get(note.id)]);
        if(!lib.trash(lib.get(note.id)))throw Error('Trash failed');
        $('#toast button').click();
    `);
    await until("$('#toast').hidden&&!lib.all(1).some(n=>n.body.includes('&lt;b&gt;capture')&&lib.trash(n))");
    console.log('PASS local multipage PDF, crop, capture recovery after restart, Trash undo');
    await run(`
        const fence=String.fromCharCode(96).repeat(3);
        const body=[fence,'- [ ] code',fence,'- [ ] real'].join('\\n');
        if(!toggleBody({body,f:{}},new Map([[0,true]])).endsWith('- [x] real'))throw Error('Code block task changed');
        const n=lib.get('${id}');await lib.configure({widgetDefault:n.id,widgets:[n.id]});widgetSettings();
        if(!sheet.textContent.includes('Default note · Golden path'))throw Error('Widget selection');
        close();await lib.configure({widgets:[],widgetDefault:''});await snapshots();
    `);
    console.log('PASS widget default note and fenced code exclusion');
    await run(`
        const row=await lib.note(lib.get('${id}').f.parent_id,'Markdown test','Alpha beta beta',1);
        await openNote(row);await markdownSource(row);
        const input=$('.sourceDraft');
        input.value='Alpha beta beta revised';input.oninput();close();
        await lib.commitDraft(row,lib.draft(row),false);render();
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        findInNote();
        const find=$('#noteFind input');find.value='beta';find.oninput();
        if($('#noteFind span').textContent!=='1 / 2')throw Error('Editor find');
        find.value='none';find.oninput();
        if($('#noteFind span').textContent!=='No match')throw Error('No match');
        find.value='revised';find.oninput();
        if($('#noteFind span').textContent!=='1 / 1')throw Error('Stale find result');
        endFind();await back();
        if(!(await fileSchedule()).bytes)throw Error('Storage stats failed');
        const key='search.'+uid(),value={name:'Local search '+uid(),scope:'book:'+row.f.parent_id,query:'beta',spaceId:prefs.space};
        await saveSearch(key,value);
        if(savedScope(JSON.parse(lib.org[key]).scope)!==row.f.parent_id)throw Error('Saved book search');
        let duplicate=false;try{await saveSearch('search.'+uid(),value)}catch{duplicate=true}
        if(!duplicate)throw Error('Duplicate search');
        if(!results(row.f.parent_id,'beta revised',true).some(n=>n.id===row.id))throw Error('Smart membership missing');
        if(!lib.get(row.id).activity?.some(e=>e.action==='Saved locally'))throw Error('Missing saved activity');
        syncActivity(lib.get(row.id));
        if(!sheet.textContent.includes('Saved locally'))throw Error('Sync activity sheet');
        close();
        const diff=LotsConflict.changesView(row,lib.get(row.id),'Saved version');
        if(!diff.textContent.includes('revised')||!diff.textContent.includes('Saved version'))throw Error('Compare changes');
        await setOrg(key,null);
    `);
    console.log('PASS Markdown source editing, scoped Find, storage and saved searches');
    await run(`
        const note=lib.get('${id}'),book=lib.get(note.f.parent_id);
        const other=await lib.note(book.id,'Hike','**Supplies**',1);
        await mergeSelected([note,other],'Combined');
        const merged=lib.get(current.note);
        if(!merged.body.includes('Pack')||!merged.body.includes('Supplies')||!lib.tags(merged.id).some(t=>t.title==='trips'))throw Error('Merge lost content');
        await back();
        await setOrg('muted.'+book.id,'1');
        if(shown(book))throw Error('Sidebar hidden item');
        await setOrg('muted.'+book.id,null);
        if(!shown(book))throw Error('Sidebar visible item');
        const branches=[book,lib.get(book.f.parent_id)];
        await setOrg('tree.'+book.id,branches.map(r=>r.id).reverse().join(','));
        if(ordered(branches,'tree.'+book.id)[0]!==branches[1])throw Error('Sidebar ordering');
        await setOrg('tree.'+book.id,null);
    `);
    console.log('PASS mixed-format note merge, tags and sidebar organization');
    await run(`
        // A noisy photo is the largest case. Covers share one synced record.
        const source=el('canvas');source.width=380;source.height=285;
        const ctx=source.getContext('2d'),noise=ctx.createImageData(380,285);
        for(let i=0;i<noise.data.length;i++)noise.data[i]=i%4===3?255:Math.random()*255;
        ctx.putImageData(noise,0,0);
        const photo=coverData(source);
        if(!photo.startsWith('data:image/jpeg;base64,')||photo.length>90000)throw Error('Photo cover size '+photo.length);
        ctx.clearRect(0,0,380,120);
        const art=new Image();art.src=coverData(source);await art.decode();
        if(!art.src.startsWith('data:image/png;base64,')||art.width!==220||art.height!==165)throw Error('Artwork cover');
        const book=lib.all(2)[0];await setOrg('cover.'+book.id,photo);
        const shown=cover(book);await shown.decode();
        if(shown.naturalWidth!==220||shown.naturalHeight!==270)throw Error('Cover not shown');
        await setOrg('cover.'+book.id,null);
    `);
    console.log('PASS custom cover size and format');
    await run(`
        const handle=await native('temporary'),id=uid(),chunk='${xps}',size=atob(chunk).length;
        await native('append',{handle,chunk});await native('commit',{id,handle,size});
        await create('','Map');await attach([{id,size,title:'Map.xps',mime:'application/oxps'}]);
    `);
    await until("$('.lon-file-count')?.textContent.includes('1 / 2')");
    await js('document.activeElement.blur()');
    await wait(900);
    const [x, y] = await js(
        `(()=>{const r=$('[title="Next XPS page"]').getBoundingClientRect();return [Math.round((r.x+r.width/2)*devicePixelRatio+screenX),Math.round((r.y+r.height/2)*devicePixelRatio+screenY)]})()`,
    );
    const viewport = await js('innerHeight');
    offset = JSON.parse((await (await fetch('http://127.0.0.1:' + port + '/json')).json())[0].description);
    console.log('Tap', x, y, offset.screenY);
    adb('shell', 'input', 'tap', String(x + offset.screenX), String(y + offset.screenY));
    await until("$('.lon-file-count')?.textContent.includes('2 / 2')");
    await wait(800);
    assert.equal(await js('innerHeight'), viewport);
    console.log('PASS local XPS render, page 2 and keyboard suppression');
    await run(`
        await flush();const n=lib.get(current.note),h=await pack([n]);
        const id=uid();await native('commit',{handle:h,id,size:await native('length',{handle:h})});
        const before=lib.rows.size;
        const verified=await native('unpack',{id,verify:true});
        if(lib.rows.size!==before||verified.files.some(f=>f.key)||verified.notes.some(n=>n.source!==undefined))
            throw Error('Verification staged data or changed the library');
        const restored=await restorePackage(id),copy=lib.all(1).find(r=>lib.ancestors(r).includes(restored));
        if(!copy||copy.id===n.id||links(n)[0]===links(copy)[0]||!await native('exists',{id:links(copy)[0]}))throw Error('ZIP round trip failed');
        for(const selected of [n.id,verified.files[0].id,n.f.parent_id]){
            const parent=await restorePackage(id,undefined,selected);
            const subset=lib.all(1).filter(r=>lib.ancestors(r).includes(parent));
            if(subset.length!==1||!await native('exists',{id:links(subset[0])[0]}))throw Error('Partial restore omitted file');
            if(selected===verified.files[0].id&&!subset[0].body.startsWith('[Open attachment]'))throw Error('File selection');
        }
        const count=lib.rows.size;
        let rejected=false;
        try{await restorePackage(links(n)[0])}catch{rejected=true}
        if(!rejected||lib.rows.size!==count)throw Error('Invalid archive accepted');
        await back();current={scope:'home',query:''};stack=[];render();
    `);
    console.log('PASS portable verification without import, restore, fresh IDs and rejection of non-backup ZIP');
    await run(`
        const n=lib.get(current.note)||lib.all(1).find(r=>lib.writable(r)&&lib.visible(r));
        await openNote(n);await flush();
        const h=await pack([lib.get(n.id)]),id=uid();
        await native('commit',{handle:h,id,size:await native('length',{handle:h})});
        localStorage.setItem('lots.pickedBackup',id);
        await openBackup(false,id);
        if(!await native('exists',{id}))throw Error('Backup removed while its dialog is open');
        close();
        for(let i=0;i<40&&await native('exists',{id});i++)await new Promise(r=>setTimeout(r,50));
        if(await native('exists',{id})||localStorage.getItem('lots.pickedBackup'))throw Error('Cancelled import kept the picked backup');

        await openNote(lib.get(n.id));
        const before=links(lib.get(n.id)).length;
        await drawing();
        const canvas=sheet.querySelector('canvas');canvas.setPointerCapture=()=>{};
        const box=canvas.getBoundingClientRect();
        for(const [type,x] of [['pointerdown',30],['pointermove',90]])
            canvas.dispatchEvent(new PointerEvent(type,{pointerId:7,clientX:box.x+x,clientY:box.y+40}));
        canvas.dispatchEvent(new PointerEvent('lostpointercapture',{pointerId:7}));
        renderNote();
        [...sheet.querySelectorAll('button')].find(b=>b.textContent==='Insert drawing').click();
        for(let i=0;i<80&&links(lib.get(n.id)).length===before;i++){await new Promise(r=>setTimeout(r,50));await flush();}
        const added=links(lib.get(n.id));
        if(added.length!==before+1)throw Error('Drawing lost when sync redrew the note');
        const shown=await native('preview',{id:added.find(id=>lib.get(id)?.title==='Drawing.png'),kind:'image',side:400});
        const img=new Image();img.src=shown.dataUrl;await img.decode();
        const pen=el('canvas').getContext('2d');pen.drawImage(img,0,0);
        if([...pen.getImageData(200,140,1,1).data].join()!=='255,255,255,255')throw Error('Drawing has no paper');
        await back();current={scope:'home',query:''};stack=[];render();
    `);
    console.log('PASS cancelled import cleanup and drawing kept across a sync redraw');
    if (process.env.LOTS_TEST_LARGE_BACKUP === '1') {
        // Two sparse 257 MiB inputs compress to a small ZIP. Exercise the
        // aggregate restore limit without allocating half a GiB in WebView.
        const ids = await run('return [uid(),uid(),uid()]');
        const created = [];
        try {
            for (const id of ids) {
                assert.match(id, /^[a-f0-9]{32}$/);
                assert.equal(await run("return await native('exists',{id:'" + id + "'})"), false);
                if (id !== ids[2]) adb('shell', 'run-as', pkg, 'truncate', '-s', '269484032', 'files/' + id);
                created.push(id);
            }
            await run(`
                const [first,second,id]=${JSON.stringify(ids)},book=uid(),text='large backup',before=lib.rows.size;
                const pkg={format:'LotsOfNotes/1',books:[{id:book,title:'Large',parent:''}],external:[],
                    notes:[{id:uid(),title:'Test',books:[book],tags:[],language:1,source:text,markdown:text,
                        sourceHash:await hash(text),hash:await hash(text)}],
                    files:[first,second].map(id=>({id,title:id+'.dat',hash:'0'.repeat(64)}))};
                LotsPortableFormat.paths(pkg);
                LotsPortableFormat.validate(pkg);
                const handle=await native('pack',{pkg});
                await native('commit',{handle,id,size:await native('length',{handle})});
                const check=await native('unpack',{id,verify:true});
                if(check.files.length!==2||lib.rows.size!==before)throw Error('Large backup verification failed');
            `, 120000);
            console.log('PASS 514 MiB attachment backup and streamed verification');
        } finally {
            for (const id of created) adb('shell', 'run-as', pkg, 'rm', '-f', 'files/' + id);
        }
    }
    const checkpoint = await run(`
        await link('lotsofnotes://action/new-note?title=Travel&text=%3Cb%3Etest');
        if(!sheet.open||sheet.querySelector('input').value!=='Travel'||sheet.querySelector('textarea').value!=='<b>test')throw Error('Capture route');
        close();
        settings();
        if(!sheet.querySelector('.sampleTree')||!sheet.querySelector('.sampleWriting'))throw Error('Preferences previews');
        const fonts=[...sheet.querySelector('select[aria-label=Font]').options].map(option=>option.value);
        if(new Set(fonts.map(name=>name.toLowerCase())).size!==fonts.length)throw Error('Repeated font '+fonts);
        const measure=name=>{const pen=document.createElement('canvas').getContext('2d');pen.font='40px "'+name+'"';return pen.measureText('Width of iiii').width};
        if(measure('Courier New')!==measure('courier new')||measure('Courier New')===measure('sans-serif'))throw Error('Font names depend on case');
        close();
        await link('lotsofnotes://capture/quick-access');
        if(current.scope!=='quick')throw Error('Quick Access route');
        await back();
        const note=await lib.note(lib.get('${id}').f.parent_id,'Chunk boundary','☕'.repeat(710000),1);
        return [note.id,prefs.lastJob||0,prefs.client,lib.rows.size];
    `);
    stop();
    adb('shell', 'input', 'keyevent', 'HOME');
    await wait(1500);
    adb('shell', 'am', 'kill', pkg);
    await wait(1200);
    adb('shell', 'cmd', 'jobscheduler', 'run', '-f', pkg, '5101');
    await wait(6000);
    await start();
    await run(`
        const [id,last,client,count]=${JSON.stringify(checkpoint)};
        if(prefs.lastJob<=last||prefs.client!==client||lib.rows.size!==count||lib.get(id)?.body!=='☕'.repeat(710000))throw Error('Background job or multi-chunk restore failed');
        await lib.save({id,remove:true});
    `);
    console.log(
        'PASS capture routes, settings previews, scheduled background job and multi-chunk SQLite restart',
    );
    await run(`
        const root=await lib.notebook('Long list '+uid().slice(0,5)),other=await lib.notebook('Second home');
        const rows=Array.from({length:400},(_,i)=>make(1,'Row '+i,{parent_id:root.id},'Text '+i));
        await lib.save(...rows);
        await setOrg('member.'+rows[0].id+'.'+other.id,1);
        const counts=noteCounts(notes());
        if(counts.get(root.id)!==400||counts.get(other.id)!==1)throw Error('Notebook counts');
        const paint=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r)));
        const drawn=()=>[...library.querySelectorAll('.entry strong')].map(row=>row.textContent);
        await go(root.id);
        if(drawn().length>=400)throw Error('Long list was not paged');
        for(let i=0;i<60&&drawn().length<400;i++){library.scrollTop=library.scrollHeight;await paint()}
        if(JSON.stringify(drawn())!==JSON.stringify(results().map(noteLabel)))throw Error('Missing or misplaced rows '+drawn().length);
        library.scrollTop=9000;const place=library.scrollTop;
        refresh();
        if(library.scrollTop!==place)throw Error('Refresh moved the list '+library.scrollTop);
        await openNote(results()[150]);await back();
        if(library.scrollTop!==place)throw Error('Back moved the list '+library.scrollTop);
        await back();
        await lib.save(...rows.map(row=>({id:row.id,remove:true})));
    `, 40000);
    console.log('PASS long list paging, order, notebook counts and scroll position');
    const nightMode = adb('shell', 'cmd', 'uimode', 'night').split(': ')[1];
    try {
        const brightness = await js('prefs.brightness');
        await run("await lib.configure({brightness:'System'});appearance();");
        for (const night of ['yes', 'no']) {
            adb('shell', 'cmd', 'uimode', 'night', night);
            await until(`document.documentElement.classList.contains('night')===${night === 'yes'}`);
        }
        await run(`await lib.configure({brightness:'${brightness}'});appearance();`);
    } finally {
        adb('shell', 'cmd', 'uimode', 'night', nightMode);
    }
    console.log('PASS System brightness follows the phone while the app is open');
    const originalSize = adb('shell', 'wm', 'size').match(/Override size: (\d+x\d+)/)?.[1] || 'reset';
    // Three columns need 1,060 CSS pixels. A density change would restart the activity.
    const density = +adb('shell', 'wm', 'density').match(/(\d+)\s*$/)[1];
    const tablet = [1180, 760].map((n) => Math.ceil((n * density) / 160)).join('x');
    await run(`await link('lotsofnotes://note/${id}');`);
    try {
        adb('shell', 'wm', 'size', tablet);
        await until("document.body.classList.contains('triple')&&!$('#column').hidden");
        assert.equal(await js('current.note'), id);
    } finally {
        adb('shell', 'wm', 'size', originalSize);
    }
    await until("!document.body.classList.contains('triple')");
    assert.equal(await js('current.note'), id);
    console.log('PASS phone to tablet resize preserves the open note and three-column navigation');
} finally {
    stop();
}
