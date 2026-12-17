'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {execFile,execFileSync} = require('node:child_process');
let helper, visibleNote, pdfId, blockNext;

function render(kind,page,side,bytes,frame) {
  if (blockNext) {const barrier=blockNext;blockNext=null;return barrier.then(()=>render(kind,page,side,bytes));}
  return new Promise((resolve,reject)=>{
    const child=execFile(helper,[kind,String(page),String(side),...(frame?[frame]:[])],{encoding:null,timeout:9000,maxBuffer:12*1024*1024},(err,out)=>err?reject(err):resolve(out));
    child.stdin.on('error',()=>{});child.stdin.end(bytes);
  });
}
function pdf() {
  let text='%PDF-1.4\n';const starts=[0];
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 5 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /CropBox [50 25 230 115] /Rotate 90 /Contents 6 0 R >>'];
  const paints=['1 0 0 rg 0 0 100 100 re f',
    '0 1 0 rg 0 0 400 300 re f 0 0 1 rg 50 25 180 90 re f 1 0 0 rg 50 95 30 20 re f'];
  for(const paint of paints) objects.push('<< /Length '+paint.length+' >>\nstream\n'+paint+'\nendstream');
  objects.forEach((obj,i)=>{starts.push(text.length);text+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';});
  const xref=text.length;
  text+='xref\n0 '+starts.length+'\n0000000000 65535 f \n'+starts.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+
    'trailer\n<< /Size '+starts.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  return Buffer.from(text);
}

async function checkPagePixels(tmp, result, width, height, expected) {
  const source=path.join(tmp,'read-page.png'), destination=path.join(tmp,'read-page.bmp');
  await fs.writeFile(source,Buffer.from(result.dataUrl.split(',')[1],'base64'));
  execFileSync('/usr/bin/sips',['-s','format','bmp',source,'--out',destination],{stdio:'ignore'});
  const bmp=await fs.readFile(destination), offset=bmp.readUInt32LE(10);
  const storedHeight=bmp.readInt32LE(22);
  assert.equal(bmp.readInt32LE(18),width);
  assert.equal(Math.abs(storedHeight),height);
  assert.equal(bmp.readUInt16LE(28),24);
  const stride=(width*3+3)&~3;
  const probes=[[0,0],[width-1,0],[0,height-1],[width-1,height-1],[width>>1,height>>1]];
  for(const [i,[x,y]] of probes.entries()) {
    const row=storedHeight<0 ? y : height-y-1;
    const start=offset+row*stride+3*x;
    assert.deepEqual([...bmp.subarray(start,start+3)].reverse(),expected[i],
      'Incorrect PDF crop, scale or rotation at pixel '+x+','+y+' in '+width+'×'+height);
  }
}
async function verifyAttachments(core,api) {
  const tmp=core.Setting.value('profileDir'), folder=await api.createNotebook('Preview fixtures');
  helper=path.join(tmp,'LotsAttachmentPreview');
  execFileSync('/usr/bin/swiftc',['-O','-module-cache-path',path.join(tmp,'swift-preview-cache'),
    path.join(__dirname,'../scripts/runtime/preview-attachment.swift'),'-o',helper]);
  async function add(name,bytes) {
    const file=path.join(tmp,name);await fs.writeFile(file,bytes);
    return core.Shim.createResourceFromPath(file,null,{resizeLargeImages:'never',userSideValidation:true});
  }
  const resource=await add('Rotated.pdf',pdf()), image=await add('pixel.png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jc7sAAAAASUVORK5CYII=','base64'));
  const text=await add('Readme.txt','UTF-8 attachment\n<literal>'),other=await add('Other.bin',Buffer.from([0,255]));
  const large=await add('large.txt',Buffer.alloc(260*1024,97));
  const archive=Buffer.from([0x50,0x4b,3,4,0,1]), xps=await add('Plan.XPS',archive);
  const fake=await add('Not-a-preview.png','<svg><script>ignored</script></svg>');
  const body='<p><a data-lon-attachment-mode="large" href=":/'+resource.id+'">Rotated page</a></p><img src=":/'+image.id+'">'+
    [text,other,large,fake,xps].map(r=>'<a href=":/'+r.id+'">File</a>').join('');
  visibleNote=await api.createNote(folder,'Document previews',body);pdfId=resource.id;
  assert.equal((await api.attachmentInfo(xps.id,visibleNote)).kind,'xps');
  assert.equal((await api.previewAttachment(xps.id,visibleNote)).state,'unsupported');
  const destination=path.join(tmp,'saved-original.xps');
  core.testBridge.showSaveDialog=async options=>{assert.equal(options.defaultPath,'Plan.XPS');return destination;};
  assert.equal(await api.saveAttachment(xps.id,visibleNote),true);
  assert.deepEqual(await fs.readFile(destination),archive);
  await fs.unlink(destination);
  core.testBridge.showSaveDialog=async()=>null;
  assert.equal(await api.saveAttachment(xps.id,visibleNote),false);
  core.testBridge.showSaveDialog=async()=>{window.dispatchEvent(new Event('lots-privacy-change'));return destination;};
  await assert.rejects(api.saveAttachment(xps.id,visibleNote),/unavailable/);
  await assert.rejects(fs.stat(destination),{code:'ENOENT'});
  delete core.testBridge.showSaveDialog;
  const info=await api.attachmentInfo(resource.id,visibleNote);
  assert.equal(info.title,'Rotated.pdf');assert.equal(info.state,'ready');assert.equal(info.kind,'pdf');assert.equal(info.size,pdf().length);
  function png(result){assert.match(result.dataUrl,/^data:image\/png;base64,/);return Buffer.from(result.dataUrl.split(',')[1],'base64');}
  const red=[255,0,0], blue=[0,0,255];
  for(const side of [128,256,512,896,1500,1600]) {
    const first=await api.previewAttachment(resource.id,visibleNote,1,side);
    const second=await api.previewAttachment(resource.id,visibleNote,2,side);
    assert.equal(first.pageCount,2);assert.equal(second.page,2);
    await checkPagePixels(tmp,first,side,side,[red,red,red,red,red]);
    if (side===128) {
      const rotated = await render('image',1,128,png(second),'1,0,0,500000,1000000');
      assert.equal(rotated.readUInt32BE(20),64);
      assert.equal(rotated.readUInt32BE(24),64);
      await assert.rejects(render('image',1,128,png(second),'2,200,100,10,1000000'));
    }
    // The crop's top-left marker moves to the top right at 90° clockwise.
    // No green from outside its nonzero crop box or white margin may remain.
    await checkPagePixels(tmp,second,side/2,side,[blue,red,blue,blue,blue]);
  }
  assert.equal((await api.previewAttachment(resource.id,visibleNote,7)).state,'unsupported');
  assert.ok(png(await api.previewAttachment(image.id,visibleNote)).length>40);
  assert.ok((await api.resourceURL(image.id,visibleNote,320)).startsWith('data:image/png;'));
  assert.equal((await api.previewAttachment(text.id,visibleNote)).text,'UTF-8 attachment\n<literal>');
  assert.equal((await api.previewAttachment(large.id,visibleNote)).state,'too-large');
  assert.equal((await api.previewAttachment(other.id,visibleNote)).state,'unsupported');
  assert.equal((await api.previewAttachment(fake.id,visibleNote)).state,'unsupported');
  assert.equal(await api.attachmentInfo(visibleNote,visibleNote),null);
  assert.equal(await api.attachmentInfo('../etc/passwd',visibleNote),null);
  const plain=await api.createNote(folder,'Plain mentioned ID',':/'+resource.id+'\n<script><a href=":/'+resource.id+'">no</a></script><a href=":/'+resource.id+'extra">bad</a>');
  assert.equal(await api.previewAttachment(resource.id,plain),null);await assert.rejects(api.openResource(resource.id,plain),/unavailable/);
  const legacy=await api.createNote(folder,'Legacy example','\x60[hidden](:/'+resource.id+')\x60\n\n[PDF](:/'+resource.id+')',1);
  assert.equal((await api.attachmentInfo(resource.id,legacy)).kind,'pdf');
  await api.saveNote(legacy,{body:'\x60[hidden](:/'+resource.id+')\x60'});assert.equal(await api.attachmentInfo(resource.id,legacy),null);
  // Use the real resource picker to verify authorize-until-save behavior for an unsaved insertion.
  core.testBridge.showOpenDialog=async()=>[path.join(tmp,'Readme.txt')];
  const dropped=await api.pickDroppedAttachment(plain,new File(['clipboard text'],'../clipboard.txt',{type:'text/plain'}));
  assert.equal((await api.previewAttachment(dropped.id,plain)).text,'clipboard text');
  assert.equal(await api.previewAttachment(dropped.id,legacy),null);
  assert.ok(!dropped.title.includes('/'));
  await assert.rejects(api.pickDroppedAttachment(plain,new File([],'empty.txt')),/non-empty/);
  const picked=await api.pickRichAttachment(plain);
  assert.equal((await api.previewAttachment(picked.id,plain)).text,'UTF-8 attachment\n<literal>');
  await api.saveNote(plain,{body:'Picker insertion removed'});
  assert.equal(await api.previewAttachment(picked.id,plain),null);
  const pickedAgain=await api.pickRichAttachment(plain);window.dispatchEvent(new Event('lots-privacy-change'));
  assert.equal(await api.attachmentInfo(pickedAgain.id,plain),null);
  const nativeFile=core.Resource.fullPath(text), moved=nativeFile+'.staged';await fs.rename(nativeFile,moved);
  try{
    assert.equal((await api.attachmentInfo(text.id,visibleNote)).state,'missing');
    await fs.symlink(path.join(tmp,'Rotated.pdf'),nativeFile);
    assert.equal((await api.previewAttachment(text.id,visibleNote)).state,'unsupported');
    await assert.rejects(api.openResource(text.id,visibleNote),/unavailable/);
  }finally{await fs.rm(nativeFile,{force:true});await fs.rename(moved,nativeFile);}
  let release,start;const running=new Promise(r=>{start=r;});
  blockNext={then(f){start();return new Promise(r=>{release=r;}).then(f);}};
  const inFlight=api.previewAttachment(resource.id,visibleNote);await running;
  window.dispatchEvent(new Event('lots-privacy-change'));release();assert.equal(await inFlight,null);
  const old=window.LotsPrivacy;window.LotsPrivacy={canAccessFolder:()=>true,canAccessNote:id=>id!==visibleNote};
  try{assert.equal(await api.attachmentInfo(resource.id,visibleNote),null);}finally{window.LotsPrivacy=old;}
  console.log('PASS: native PDF rotation/crop and page controls, image rasterization, text/size rejection, guarded links, missing files, picker and relock revocation.');
}
async function verifySyncedAttachments(core) {
  const note=await core.Note.load(visibleNote);
  assert.ok(note.body.includes('data-lon-attachment-mode="large"'));assert.ok(note.body.includes(':/'+pdfId));
  assert.equal((await core.Resource.load(pdfId)).mime,'application/pdf');
}
async function verifySharedPicker(core, api, noteId) {
  const note=await core.Note.load(noteId);
  assert.ok(note.share_id);
  core.testBridge.showOpenDialog=async()=>[path.join(core.Setting.value('profileDir'),'Readme.txt')];
  const picked=await api.pickRichAttachment(noteId);
  assert.equal((await core.Resource.load(picked.id)).share_id || '', '', 'Picking alone keeps the resource private');
  assert.equal((await api.previewAttachment(picked.id,noteId)).state,'ready');
  const body=note.body+'<p><a href=":/'+picked.id+'">New attachment</a></p>';
  await api.saveNote(noteId,{body},note.updated_time);
  assert.equal((await core.Resource.load(picked.id)).share_id,note.share_id);
  window.dispatchEvent(new Event('lots-privacy-change'));
  assert.equal((await api.previewAttachment(picked.id,noteId)).text,'UTF-8 attachment\n<literal>');
  const cancelled=await api.pickRichAttachment(noteId);
  await api.saveNote(noteId,{body});
  assert.equal((await core.Resource.load(cancelled.id)).share_id || '', '');
  assert.equal(await api.attachmentInfo(cancelled.id,noteId),null);
  console.log('PASS: writable shared-notebook attachment is private until referenced by a saved note, then previews after transient grants are cleared.');
}
module.exports={render,verifyAttachments,verifySyncedAttachments,verifySharedPicker};
