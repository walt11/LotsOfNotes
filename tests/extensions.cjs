'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');
const {parseClip} = require('../scripts/runtime/clipper-main.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'lots-webextensions-'));
try {
  execFileSync(process.execPath,[path.resolve(__dirname,'../extensions/build.cjs'),dir]);
  for (const browser of ['chrome','firefox','safari']) {
    const file = name => fs.readFileSync(path.join(dir,browser,name),'utf8');
    const manifest = JSON.parse(file('manifest.json'));
    assert.deepEqual(manifest.permissions,['activeTab','scripting']);
    let clicked, clip;
    const api = {action:{onClicked:{addListener(listener){clicked=listener;}}},
      scripting:{executeScript({func,target}){
        assert.equal(target.tabId,7);
        const location = new URL('https://example.com/doc?token=secret#mark');
        vm.runInNewContext('('+func.toString()+')()',{location,URL,TextEncoder,TextDecoder,btoa,
          document:{title:'Useful',querySelector:()=>null},window:{getSelection:()=> 'Selection'}});
        clip = parseClip(location.href);
      }}};
    vm.runInNewContext(file('clip.js'),{[browser==='chrome'?'chrome':'browser']:api});
    clicked({id:7,url:'file:///private'});
    assert.equal(clip,undefined);
    clicked({id:7,url:'https://example.com'});
    assert.equal(clip.source,'https://example.com/doc');
    assert.equal(clip.text,'Selection');
  }
  console.log('PASS: three extension builds, explicit click, origin checks, text selection and source redaction.');
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
