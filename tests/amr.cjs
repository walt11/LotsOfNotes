'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
global.window=global;
require('../app/vendor/amr-core.min.js');
require('../app/media.js');
const decode=bytes=>LotsMedia.decodeAMR(bytes,()=>true,()=>{});
for (const wide of [false,true]) {
  test(wide?'AMR wideband':'AMR narrowband',async()=>{
    const sizes=wide?[18,24,33,37,41,47,51,59,61]:[13,14,16,18,20,21,27,32];
    const data=[...Buffer.from(wide?'#!AMR-WB\n':'#!AMR\n')];
    for (let i=0;i<100;i++) {
      const ft=i%sizes.length;
      data.push((ft<<3)|4);
      for (let j=1;j<sizes[ft];j++) data.push((i*11+j*17)&255);
    }
    const bytes=Uint8Array.from(data);
    const wav=Buffer.from(await (await decode(bytes)).arrayBuffer());
    assert.deepEqual([...bytes],data);
    assert.equal(wav.toString('ascii',0,4),'RIFF');
    assert.equal(wav.readUInt32LE(24),wide?16000:8000);
    assert.equal(wav.readUInt32LE(40),wav.length-44);
    // PCM reference from the original OpenCORE WebAssembly module.
    assert.equal(crypto.createHash('sha256').update(wav.subarray(44)).digest('hex'),wide?
      '0de75903354d6f316c1e5be77f45297bce0a47fd14d9532a97c857dee63fe6a7':
      '2a96f1edad1f00f48ba8845aba2f391d4c00e7466fb6875f488a9cffeca4b47d');
    await assert.rejects(decode(bytes.slice(0,-1)),/frame/);
    assert.equal(await LotsMedia.decodeAMR(bytes,()=>false,()=>{}),null);
  });
}
test('recognize AMR files and reject malformed recordings',async()=>{
  assert.equal(LotsMedia.type({title:'Memo.AMR',mime:'application/octet-stream'}),'audio/amr');
  assert.equal(LotsMedia.type({title:'Memo',mime:'audio/AMR-WB'}),'audio/amr');
  await assert.rejects(decode(Buffer.from('Not audio')),/header/);
  await assert.rejects(decode(Buffer.from('#!AMR\n')),/Empty/);
  await assert.rejects(decode(Buffer.from('#!AMR\n\x7f')),/frame/);
});
