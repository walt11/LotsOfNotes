// Disposable packaged app, using a silent stream in place of any real microphone.
async function exerciseMacMedia() {
    const api=window.notesAPI;
    const notebookId=await api.createNotebook('Player checks');
    const id=await api.createNote(notebookId,'Local media');
    const host=document.createElement('section');
    Object.assign(host.style,{position:'fixed',inset:'8px',zIndex:31});
    document.querySelector('#lots-app').append(host);
    const editor=window.LotsEditor.mount(host,{onChange:()=>{}});
    const find=sel=>host.querySelector(sel);
    const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    async function until(fn,description) {
        for(let n=0;n<200;n++) {
            if(fn()) return;
            await sleep(50);
        }
        throw Error('Missing '+description+' '+(find('.lon-file')?.innerText||'no attachment'));
    }
    const ctx=new AudioContext(), silent=ctx.createMediaStreamDestination();
    const oscillator=ctx.createOscillator(), mute=ctx.createGain();
    mute.gain.value=0;oscillator.connect(mute);mute.connect(silent);oscillator.start();
    const old=navigator.mediaDevices.getUserMedia;
    navigator.mediaDevices.getUserMedia=async()=>silent.stream;
    try {
        await ctx.resume();
        editor.open({id,notebookId,title:'Local media',markupLanguage:2,body:'<p>Memo</p>'},{readOnly:false});
        editor.focusBody();
        find('[data-writer-action="more"]').click();
        find('.lon-format-menu [data-writer-action="group"][aria-label="Insert"]').click();
        find('[data-writer-action="voice"]').click();
        await until(()=>find('.lon-recording button:enabled')?.textContent==='Stop & attach','recording start');
        await sleep(950);
        find('[title="Pause recording"]').click();
        await until(()=>find('[title="Resume recording"]'),'paused recording');
        if (silent.stream.getAudioTracks()[0].enabled) throw Error('Microphone live during pause');
        const paused=find('.lon-recording span').textContent;
        await sleep(1400);
        if (paused!==find('.lon-recording span').textContent) throw Error('Timer advanced during pause');
        find('[title="Resume recording"]').click();
        await until(()=>find('[title="Pause recording"]:enabled'),'resumed recording');
        if (!silent.stream.getAudioTracks()[0].enabled) throw Error('Microphone failed to resume');
        await sleep(950);
        find('.lon-recording button').click();
        await until(()=>find('audio')?.duration>0,'recorded audio');
        if (silent.stream.getTracks().some(t=>t.readyState!=='ended')) throw Error('Microphone not released');
        const body=editor.snapshot().body;
        if (!body.includes('.wav') || body.includes('lon-av-player')) throw Error('Invalid memo serialization');
        await api.saveNote(id,{body});
        const toggle=find('.lon-play');
        toggle.click();
        await until(()=>find('audio').currentTime>.1,'audio progress');
        toggle.click();
        if (!find('audio').paused) throw Error('Audio pause');
        const audio=find('audio');
        const seek=find('[title="Playback position"]');
        const go=t=>{seek.value=t;seek.dispatchEvent(new Event('input',{bubbles:true}));};
        find('[title="Repeat options"]').click();
        go(.2);
        find('[title="Set start at current position"]').click();
        go(.9);
        find('[title="Set end at current position"]').click();
        toggle.click();
        await until(()=>audio.currentTime>.55,'progress within passage');
        await until(()=>audio.currentTime<.5 && !audio.paused,'return to start');
        find('[title="Turn repeat off"]').click();
        await until(()=>audio.currentTime>1,'playing beyond previous end');
        toggle.click();
        const canvas=document.createElement('canvas');
        canvas.width=160;canvas.height=90;
        const paint=canvas.getContext('2d');
        const stream=canvas.captureStream(12);
        const capture=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});
        const chunks=[];
        capture.ondataavailable=e=>chunks.push(e.data);
        const done=new Promise(resolve=>capture.onstop=resolve);
        capture.start();
        for(let i=0;i<20;i++){
            paint.fillStyle=i%2?'#1558bf':'#35a47e';
            paint.fillRect(0,0,160,90);
            await sleep(105);
        }
        capture.stop();
        await done;
        stream.getTracks().forEach(t=>t.stop());
        const resource=await api.pickDroppedAttachment(id,new File(chunks,'Synthetic.webm',{type:'video/webm'}));
        const videoNote='<p><a href=":/'+resource.id+'">Synthetic.webm</a></p>';
        await api.saveNote(id,{body:videoNote});
        editor.open({id,notebookId,title:'Local media',markupLanguage:2,body:videoNote},{readOnly:true});
        await until(()=>find('video')?.videoWidth===160,'video frame');
        find('.lon-play').click();
        await until(()=>find('video').currentTime>.1,'video progress');
        const video=find('video');
        editor.clear();
        if (!video.paused || video.hasAttribute('src')) throw Error('Video remained active after close');
        for (const wide of [false,true]) {
            const magic=new TextEncoder().encode(wide?'#!AMR-WB\n':'#!AMR\n');
            const size=wide?18:13, bytes=new Uint8Array(magic.length+100*size);
            bytes.set(magic);
            for(let i=magic.length;i<bytes.length;i+=size) bytes[i]=4;
            const title=wide?'Recording.awb':'Recording.amr';
            const file=await api.pickDroppedAttachment(id,new File([bytes],title,{type:'application/octet-stream'}));
            const body='<p><a href=":/'+file.id+'">'+title+'</a></p>';
            await api.saveNote(id,{body});
            editor.open({id,notebookId,title:'Local media',markupLanguage:2,body},{readOnly:false});
            await until(()=>find('audio')?.duration>1,'AMR duration');
            find('[title="Mute"]').click();
            const clip=find('audio');
            find('.lon-file-more').click();
            find('[title="Compact"]').click();
            find('.lon-play').click();
            await until(()=>clip.currentTime>.1,'Compact AMR playback');
            find('.lon-play').click();
            if (!clip.paused) throw Error('Compact AMR pause');
            const position=clip.currentTime;
            find('.lon-file-more').click();
            find('[title="Player"]').click();
            if (find('audio')!==clip || clip.currentTime!==position) throw Error('Lost AMR position');
            find('.lon-file-more').click();
            find('[title="Text link"]').click();
            const saved=editor.snapshot().body;
            if (find('audio') || !saved.includes('data-lon-attachment-style="compact"')) throw Error('AMR link');
            await api.saveNote(id,{body:saved});
            const original=await api.mediaRange(file.id,id,bytes.length,0,bytes.length);
            if (!bytes.every((v,i)=>original[i]===v)) throw Error('Original AMR changed');
            editor.clear();
        }
        return 'PASS: voice memos, audio controls, video, AMR-NB/WB playback, text links and original bytes';
    } finally {
        navigator.mediaDevices.getUserMedia=old;
        await ctx.close();
        editor.clear();host.remove();
    }
}
