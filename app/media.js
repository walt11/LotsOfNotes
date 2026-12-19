// Presentation only. The editor serializes the underlying resource link.
(() => {
  'use strict';
  const MB = 1024 * 1024;
  const clock = t => Math.floor(t/60) + ':' + String(Math.floor(t%60)).padStart(2,'0');
  let active, recording, prefetch=Promise.resolve();
  function fromBase64(data) {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(data);
    const text=atob(data), result=new Uint8Array(text.length);
    for(let i=0;i<text.length;i++) result[i]=text.charCodeAt(i);
    return result;
  }
  function type(info) {
    const ext = info.title?.split('.').pop().toLowerCase();
    const mime = (info.mime || '').split(';')[0].toLowerCase();
    if (ext==='amr' || ext==='awb' || /^audio\/(?:x-)?amr(?:-wb)?$/.test(mime.trim())) return 'audio/amr';
    if (/^(audio|video)\//.test(mime)) return mime;
    const format = {m4a:'audio/mp4',mp3:'audio/mpeg',wav:'audio/wav',aac:'audio/aac',flac:'audio/flac',
      oga:'audio/ogg',ogg:'audio/ogg',opus:'audio/ogg',mp4:'video/mp4',m4v:'video/mp4',mov:'video/quicktime',webm:'video/webm'};
    return Object.hasOwn(format,ext) ? format[ext] : '';
  }
  function wavHeader(bytes,sampleRate) {
    const header=new DataView(new ArrayBuffer(44));
    const text=(index,s)=>Array.from(s).forEach((c,i)=>header.setUint8(index+i,c.charCodeAt(0)));
    const word=(i,v)=>header.setUint32(i,v,true);
    text(0,'RIFF');word(4,bytes+36);text(8,'WAVEfmt ');word(16,16);
    word(20,65537);word(24,sampleRate);word(28,2*sampleRate);
    word(32,2+(16<<16));text(36,'data');word(40,bytes);
    return header;
  }
  // AMR files use a magic header followed by 20 ms mono speech frames.
  // Decode into a temporary PCM WAV. Never replace the original attachment.
  async function decodeAMR(bytes,valid,progress) {
    const magic=String.fromCharCode(...bytes.subarray(0,9));
    const wide=magic.startsWith('#!AMR-WB\n');
    if (!wide && !magic.startsWith('#!AMR\n')) throw Error('Invalid AMR header');
    const first=wide?9:6, samples=wide?320:160, rate=samples*50;
    const sizes=wide?[18,24,33,37,41,47,51,59,61,6,0,0,0,0,1,1]:
      [13,14,16,18,20,21,27,32,6,0,0,0,0,0,0,1];
    let frames=0;
    for (let i=first;i<bytes.length;) {
      const size=sizes[(bytes[i]>>3)&15];
      if (bytes[i]&0x83 || !size || i+size>bytes.length) throw Error('Invalid AMR frame');
      if (++frames*samples*2>96*MB) throw Error('AMR duration');
      i+=size;
    }
    if (!frames) throw Error('Empty AMR file');
    const core=window.LotsAMRCore(), codec=wide?core.wb:core.nb;
    const handle=codec.init(), input=core.alloc(64);
    if (!handle || !input) throw Error('AMR allocation');
    const heap=new Uint8Array(core.buffer), parts=[wavHeader(frames*samples*2,rate)];
    let offset=first, last=performance.now();
    try {
      for (let i=0;i<frames;) {
        if (!valid()) return null;
        const block=new Int16Array(Math.min(50,frames-i)*samples);
        for (let j=0;j<block.length;j+=samples,i++) {
          const size=sizes[(bytes[offset]>>3)&15];
          heap.fill(0,input,input+64);
          heap.set(bytes.subarray(offset,offset+size),input);
          if (codec.decode(handle,input,size)!==samples) throw Error('AMR decoding');
          const pcm=new Float32Array(core.buffer,codec.output(),samples);
          for (let k=0;k<samples;k++) block[j+k]=Math.max(-32768,Math.min(32767,Math.round(pcm[k]*32768)));
          offset+=size;
        }
        parts.push(block);
        if (performance.now()-last>15) {
          progress(Math.floor(100*i/frames));
          await new Promise(resolve=>setTimeout(resolve,0));
          last=performance.now();
        }
      }
      return new Blob(parts,{type:'audio/wav'});
    } finally {codec.close(handle);core.free(input);}
  }
  function node(parent,tag,label,text) {
    const el = document.createElement(tag);
    if (label) { el.title = label; el.setAttribute('aria-label',label); }
    if (text) el.textContent = text;
    if (tag==='button') el.type='button';
    parent.append(el);
    return el;
  }
  function exclusive(controller) {
    if (active !== controller) active?.pause();
    active = controller;
  }
  async function waveform(blob,canvas) {
    if (blob.size > 12*MB || !canvas.isConnected) return;
    try {
      const ctx = new OfflineAudioContext(1,1,8000);
      const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
      if (!canvas.isConnected) return;
      const data = decoded.getChannelData(0), draw = canvas.getContext('2d');
      draw.fillStyle = getComputedStyle(canvas).color;
      const step = Math.ceil(data.length/100);
      for (let i=0;i<100;i++) {
        let peak=0;
        for (let j=i*step;j<Math.min(data.length,(i+1)*step);j++) peak=Math.max(peak,Math.abs(data[j]));
        const h = Math.max(2,Math.sqrt(peak)*canvas.height);
        draw.fillRect(i*4,(canvas.height-h)/2,3,h);
      }
      canvas.hidden=false;
    } catch { /* The system player can support more formats than Web Audio. */ }
  }
  function mount(parent,info,note,live) {
    const api = window.notesAPI, id=info.id, mime=type(info), video=mime.startsWith('video/');
    const amr=mime==='audio/amr';
    const native = !video && !amr && api.audio;
    const box=node(parent,'span'); box.className='lon-av-player';
    box.contentEditable='false';
    const valid=()=>!disposed && box.isConnected && live();
    let url, pending, timer, disposed=false, playing=false, time=0, duration=0, speed=1, volume=1, saved=-1;
    // Keep media gestures out of the surrounding contenteditable and its drag handler.
    for (const event of ['pointerdown','mousedown','touchstart','touchend','keydown','keyup','contextmenu'])
      box.addEventListener(event,e=>e.stopPropagation());
    const token=Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    const send=(action,params={})=>api.audio({id,note,action,token,...params});
    const screen=node(box,'span'); screen.className='lon-screen';
    const player=native ? null : node(screen,video?'video':'audio');
    if (video) {
      player.setAttribute('aria-label',info.title || 'Video');
      player.playsInline=true;
      player.controls=true;
      player.preload='auto';
    }
    const wave=video ? null : node(screen,'canvas');
    if (wave) {wave.width=400;wave.height=52;wave.hidden=true;}
    const row=node(box,'span'); row.className='lon-transport';
    const timeline=node(row,'span');timeline.className='lon-timeline';
    const seek=node(timeline,'input','Playback position');
    seek.type='range'; seek.min=0; seek.max=1; seek.step=0.1; seek.value=0; seek.disabled=true;
    const stamp=node(timeline,'span');
    const back=node(row,'button','Back 10 seconds','↶10');
    const play=node(video?screen:row,'button','Play','▶');
    play.className='lon-play';
    const forward=node(row,'button','Forward 10 seconds','10↷');
    const rate=node(row,'button','Playback speed','1×');
    const mute=node(row,'button','Mute','Mute');
    let previousVolume=1;
    const gain=node(row,'input','Volume');
    gain.type='range'; gain.min=0;gain.max=1;gain.step=0.05;gain.value=1;
    // iOS video uses system volume. Muting is supported independently.
    if (!native && api.audio && !api.pip) gain.hidden=true;
    // Repeat settings belong to this player only. Never serialize them to the note.
    let start=null, end=null, whole=false, loopTimer;
    const repeat=node(timeline,'button','Repeat options','Repeat');
    const panel=node(box,'span');panel.className='lon-repeat';
    panel.hidden=true;
    const all=node(panel,'button','Repeat entire file','Entire file');
    const mark=node(panel,'button','Set start at current position','Set start');
    const finish=node(panel,'button','Set end at current position','Set end');
    const clear=node(panel,'button','Turn repeat off','Off');
    const hint=node(panel,'span');hint.setAttribute('role','status');
    const precise=t=>clock(t)+'.'+Math.floor(t*10)%10;
    function loopOptions() {
      return {repeat:whole || end!==null,loopStart:start??0,loopEnd:end??0};
    }
    // Chromium can stall on an A → B → A seek in the same event turn.
    // Keep only the newest target until the decoder finishes the current seek.
    let queuedTime;
    function seekPlayer(target) {
      if (player.seeking) {queuedTime=target;return;}
      if (Math.abs(player.currentTime-target)>.001) player.currentTime=target;
    }
    function checkRange() {
      if (end!==null && !player.paused && !player.seeking &&
          (player.currentTime>=end || player.currentTime<start-0.04)) seekPlayer(start);
    }
    function trackRange() {
      clearInterval(loopTimer);
      if (end!==null && !player.paused) {
        checkRange();
        loopTimer=setInterval(checkRange,80);
      }
    }
    function setRepeat(a,b,entire=false) {
      start=a;end=b;whole=entire;
      const enabled=whole || end!==null;
      repeat.textContent=whole?'Repeat all':end!==null?'Repeat part':'Repeat';
      repeat.classList.toggle('lon-repeating',enabled);
      all.setAttribute('aria-pressed',String(whole));
      clear.disabled=!whole && start===null;
      finish.disabled=start===null;
      hint.textContent=whole?'Repeating the entire file.':end!==null?
        'Repeating '+precise(start)+' – '+precise(end):start!==null?
        'Start '+precise(start)+'. Move ahead and set the end.':
        'For a passage, move to its beginning and choose Set start.';
      if (player) {
        player.loop=enabled;
        if (end!==null) seekPlayer(start);
        trackRange();
      } else if (duration) {
        audio('repeat',loopOptions()).catch(fail);
      }
    }
    repeat.setAttribute('aria-expanded','false');
    repeat.onclick=()=>{
      panel.hidden=!panel.hidden;
      repeat.setAttribute('aria-expanded',String(!panel.hidden));
    };
    all.onclick=()=>setRepeat(null,null,!whole);
    clear.onclick=()=>setRepeat(null,null);
    mark.onclick=()=>{
      if (duration-time<0.5) {hint.textContent='Choose a start at least half a second before the end.';return;}
      setRepeat(time,null);
    };
    finish.onclick=()=>{
      if (start===null || time-start<0.5) {
        hint.textContent='Move at least half a second past the start.';
        return;
      }
      setRepeat(start,time);
    };
    setRepeat(null,null);
    const message=node(box,'span'); message.setAttribute('role','status');
    function fail(error) {
      if (!valid()) return;
      if (error?.message==='AMR duration') message.textContent='This recording is too long to decode here. Use … to save the original.';
      else if (error?.name==='NotAllowedError') message.textContent='Tap Play to start playback.';
      else message.textContent='Cannot play this format here. Use … to save the original.';
    }
    function paint() {
      seek.disabled=back.disabled=forward.disabled=mark.disabled=!duration;
      seek.setAttribute('aria-valuetext',clock(time)+' of '+clock(duration));
      if (wave) screen.style.setProperty('--played',(duration?100*time/duration:0)+'%');
      seek.max=duration||1; seek.value=time;
      stamp.textContent=duration ? clock(time)+' / '+clock(duration) : '–:––';
      play.textContent=playing?'Ⅱ':'▶';
      play.title=playing?'Pause':'Play';
      play.setAttribute('aria-label',play.title+' '+info.title);
      play.hidden=video && playing;
    }
    function remember(force=false) {
      if (!duration || !Number.isFinite(time)) return;
      const pos = time >= duration-0.25 ? 0 : time;
      if (force || Math.abs(saved-pos)>=3) {
        saved=pos;
        api.mediaPosition(id,pos).catch(()=>{});
      }
    }
    function update() {
      if (disposed) return;
      time=queuedTime??player.currentTime;
      duration=Number.isFinite(player.duration)?player.duration:0;
      playing=!player.paused;
      paint(); remember();
    }
    async function audio(action,extra) {
      const state = await send(action,extra);
      if (!valid()) {if (action==='play') send('stop').catch(()=>{});return;}
      if (!state) {playing=false;paint();return;}
      // Android seeks asynchronously and can return the old position until
      // the decoder catches up. Keep the requested time visible while paused.
      if (action==='repeat' && end!==null) time=start;
      else if (action==='seek') time=extra.time;
      else if (action!=='volume' && action!=='rate') time=state.time;
      duration=state.duration;playing=state.playing;
      clearTimeout(timer);
      if (playing && active!==controller) return audio('pause');
      if (playing) timer=setTimeout(()=>audio('status').catch(fail),400);
      paint();remember(!playing);
    }
    function pause() {
      if (native) { if (playing) audio('pause').catch(fail); }
      else {player.pause();update();}
    }
    const controller={pause};
    if (player) {
      player.onplay=()=>{ exclusive(controller);trackRange();update(); };
      player.onseeked=()=>{
        if (queuedTime!==undefined) {
          const target=queuedTime;
          queuedTime=undefined;
          seekPlayer(target);
        }
        update();remember(true);
      };
      player.onpause=()=>{if (player.paused) clearInterval(loopTimer);update();remember(true);};
      player.onended=player.ontimeupdate=update;
      player.onerror=fail;
    }
    async function read() {
      if (pending) return pending;
      pending=(async()=>{
        if (!info.size || info.size>256*MB) throw Error('size');
        const parts=[];
        for(let offset=0;offset<info.size;) {
          if (!valid()) return;
          const length=Math.min(262144,info.size-offset);
          const data=await api.mediaRange(id,note,info.size,offset,length);
          const bytes=typeof data==='string'?fromBase64(data):data;
          if (bytes?.length!==length) throw Error('size');
          parts.push(bytes);offset+=length;
          if (!native) message.textContent='Loading '+Math.floor(100*offset/info.size)+'%';
        }
        if (!valid()) return;
        const blob=amr ? await decodeAMR(new Uint8Array(await new Blob(parts).arrayBuffer()),valid,
          percent=>{message.textContent='Decoding audio '+percent+'%';}) : new Blob(parts,{type:mime});
        if (!valid() || !blob) return;
        if (wave) void waveform(blob,wave);
        if (!player) return;
        const resume=await api.mediaPosition(id).catch(()=>0);
        if (!valid()) return;
        url=URL.createObjectURL(blob);
        player.onloadedmetadata=()=>{
          if (resume>0 && resume<player.duration) player.currentTime=resume;
          player.playbackRate=speed;
          update();
        };
        player.src=url;
        message.textContent='';
      })();
      try { await pending; } catch (error) {pending=null;throw error;}
    }
    play.onclick=async()=>{
      if (native ? playing : !player.paused) return pause();
      message.textContent='';
      exclusive(controller);
      play.disabled=true;
      try {
        if (native) {
          const resume=await api.mediaPosition(id).catch(()=>0);
          if (valid() && active===controller) await audio('play',{speed,volume,resume,...loopOptions()});
        } else {
          if (!url) await read();
          if (valid() && active===controller) await player.play();
        }
      } catch (error) {fail(error);} finally {play.disabled=false;}
    };
    seek.oninput=()=>{
      time=+seek.value;
      if (end!==null && (time<start || time>=end)) setRepeat(null,null);
      paint();
      if (native) audio('seek',{time}).catch(fail);
      else seekPlayer(time);
    };
    function skip(seconds) {
      if (!duration) return;
      seek.value=Math.min(duration,Math.max(0,time+seconds));
      seek.oninput();
    }
    back.onclick=()=>skip(-10);
    forward.onclick=()=>skip(10);
    if (wave) wave.onclick=e=>{
      if (!duration) return;
      seek.value=duration*e.offsetX/wave.clientWidth; seek.oninput();
    };
    rate.onclick=()=>{
      const list=[1,1.25,1.5,1.75,2,0.5,0.75];
      speed=list[(list.indexOf(speed)+1)%list.length];rate.textContent=speed+'×';
      if (native) { if (duration) audio('rate',{speed}).catch(fail); }
      else player.playbackRate=speed;
    };
    function showVolume(value) {
      if (value>0) previousVolume=value;
      volume=value;
      gain.value=value;
      gain.setAttribute('aria-valuetext',Math.round(value*100)+'%');
      mute.textContent=mute.title=value?'Mute':'Unmute';
      mute.setAttribute('aria-label',mute.title);
    }
    if (player) player.onvolumechange=()=>showVolume(player.muted?0:player.volume);
    mute.onclick=()=>{
      gain.value=volume?0:previousVolume;
      gain.oninput();
    };
    gain.oninput=()=>{
      showVolume(+gain.value);
      if (native) { if (duration) audio('volume',{volume}).catch(fail); }
      else {player.muted=!volume;if (!gain.hidden && volume) player.volume=volume;}
    };
    if (video) {
      const full=node(row,'button','Full screen','⛶');
      full.onclick=()=> {
        if (player.webkitEnterFullscreen) player.webkitEnterFullscreen();
        else player.requestFullscreen?.().catch(fail);
      };
      if (document.pictureInPictureEnabled || player.webkitSetPresentationMode || api.pip) {
        node(row,'button','Picture in picture','▣').onclick=async()=>{
          try {
            if (api.pip) {
              await player.requestFullscreen();
              await api.pip();
            }
            else if (document.pictureInPictureEnabled) await player.requestPictureInPicture();
            else player.webkitSetPresentationMode('picture-in-picture');
          } catch {message.textContent='Start the video first, then try picture in picture.';}
        };
      }
    }
    paint();
    let observer;
    if (info.size<=(amr?0.5:12)*MB) {
      const schedule=()=>{
        observer?.disconnect();
        prefetch=prefetch.then(()=>{if(valid() && !pending) return read();}).catch(error=>{if(!native)fail(error);});
      };
      if (typeof IntersectionObserver==='function') {
        observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)) schedule();});
        observer.observe(box);
      } else schedule();
    } else if (amr && info.size>10*MB) {
      fail(Error("AMR duration")); play.disabled=true;
    } else if (!native && info.size>256*MB) {
      message.textContent='Over the 256 MiB playback limit. Use … to save the original.';
      play.disabled=true;
    }
    return {play:()=>play.click(),destroy(){
      observer?.disconnect();
      disposed=true;clearTimeout(timer);clearInterval(loopTimer);
      if (!native) remember(true);
      if (active===controller) active=null;
      if (native && (duration || playing)) send('stop').catch(()=>{});
      if (player) {
        player.onvolumechange=player.onpause=player.onerror=player.onplay=player.ontimeupdate=player.onended=player.onloadedmetadata=player.onseeked=null;
        player.pause();player.removeAttribute('src');player.load();
      }
      if (url) URL.revokeObjectURL(url);
      box.remove();
    }};
  }
  function record(root,note,valid,insert,status) {
    if (recording) return;
    active?.pause();
    const panel=node(root,'div');panel.className='lon-recording';
    const label=node(panel,'span',null,'Waiting for microphone…');
    const save=node(panel,'button','Stop and attach voice memo','Stop & attach');
    const toggle=node(panel,'button','Pause recording','Pause');
    toggle.disabled=save.disabled=true;
    const cancel=node(panel,'button','Discard recording','Cancel');
    const api=window.notesAPI;
    let timer,started=false,closed=false;
    const done=()=>{
      closed=true;
      clearInterval(timer);panel.remove();
      if (recording===abort) recording=null;
      window.removeEventListener('lots-privacy-change',abort);
    };
    const abort=()=>{
      if (closed) return;
      if (started) api.voice('cancel',note).catch(()=>{});
      done();
    };
    recording=abort;
    window.addEventListener('lots-privacy-change',abort);
    cancel.onclick=abort;
    save.onclick=async()=>{
      if (!valid()) return abort();
      clearInterval(timer);
      cancel.disabled=toggle.disabled=save.disabled=true;
      try {
        const file=await api.voice('finish',note);
        if (file && valid() && panel.isConnected) insert(file);
      } catch (e) {status.textContent=e.message;}
      finally {if(panel.isConnected) done();}
    };
    api.voice('start',note).then(()=>{
      started=true;
      if (!panel.isConnected || !valid()) {
        if (panel.isConnected) done();
        return api.voice('cancel',note);
      }
      toggle.disabled=save.disabled=false;
      let paused=false, elapsed=0, start=performance.now();
      const seconds=()=>elapsed+(paused?0:(performance.now()-start)/1000);
      toggle.onclick=async()=>{
        if (!valid()) return abort();
        toggle.disabled=save.disabled=true;
        try {
          await api.voice(paused?'resume':'pause',note);
          if (closed) return;
          elapsed=seconds();
          start=performance.now();
          paused=!paused;
          toggle.textContent=paused?'Resume':'Pause';
          toggle.title=toggle.textContent+' recording';
          toggle.setAttribute('aria-label',toggle.title);
        } catch (e) {status.textContent=e.message;}
        finally {if (!closed) {toggle.disabled=save.disabled=false;tick();}}
      };
      const tick=()=>{
        if (!panel.isConnected || !valid()) return abort();
        const sec=seconds();
        label.textContent=(paused?'Ⅱ Paused ':'● Recording ')+clock(sec);
        if(sec>=1800) save.click();
      };
      tick();timer=setInterval(tick,500);
    }).catch(e=>{if(panel.isConnected){done();status.textContent=e.message;}});
  }
  // The Mac web runtime records mono PCM. WAV also plays in AVAudioPlayer
  // and Android MediaPlayer without requiring a cloud conversion service.
  let capture;
  async function voice(action,id,attach) {
    if (action==='start') {
      if (capture) throw Error('A voice memo is already in progress.');
      const stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
      let ctx;
      try {
        ctx=new AudioContext({sampleRate:16000});
        const input=ctx.createMediaStreamSource(stream);
        const processor=ctx.createScriptProcessor(4096,1,1);
        const chunks=[];
        processor.onaudioprocess=e=>{
          const samples=e.inputBuffer.getChannelData(0);
          const pcm=new Int16Array(samples.length);
          for (let i=0;i<pcm.length;i++) pcm[i]=Math.round(Math.max(-1,Math.min(samples[i],1))*32767);
          chunks.push(pcm);
        };
        input.connect(processor);processor.connect(ctx.destination);
        await ctx.resume();
        capture={ctx,stream,processor,chunks,id};
      } catch(e) {
        stream.getTracks().forEach(t=>t.stop());
        await ctx?.close();
        throw e;
      }
      return;
    }
    if (!capture || capture.id!==id) return;
    const {ctx,stream,processor,chunks}=capture;
    if (action==='pause' || action==='resume') {
      const pause=action==='pause';
      for (const track of stream.getAudioTracks()) track.enabled=!pause;
      if (pause) await ctx.suspend(); else await ctx.resume();
      return;
    }
    capture=null;
    processor.disconnect();processor.onaudioprocess=null;
    stream.getTracks().forEach(t=>t.stop());
    await ctx.close();
    if (action!=='finish') return;
    const bytes=chunks.reduce((sum,part)=>sum+part.byteLength,0);
    if (!bytes) throw Error('Record a little longer before saving.');
    const header=wavHeader(bytes,ctx.sampleRate);
    return attach(id,new File([header,...chunks],'Voice memo '+Date.now()+'.wav',{type:'audio/wav'}));
  }
  window.LotsMedia={type,decodeAMR,mount,record,voice,cancel:()=>recording?.(),pause:()=>active?.pause()};
})();
