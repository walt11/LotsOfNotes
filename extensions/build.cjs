// Build browser-specific manifests around the exact same redaction and clipping code as the bookmark.
const fs = require('node:fs');
const path = require('node:path');
const {collectPage} = require('../app/clipper.js');
const {sourceAddress} = require('../scripts/runtime/clipper-main.js');
const root = process.argv[2] || path.resolve(__dirname,'../dist/clippers');
for (const browser of ['chrome','firefox','safari']) {
  const dir = path.join(root,browser);
  fs.mkdirSync(dir,{recursive:true});
  const background = browser==='chrome' ? {service_worker:'clip.js'} : {scripts:['clip.js']};
  const manifest = {manifest_version:3,name:'LotsOfNotes Clipper',version:'1.0.0',
    icons:{1024:'Logo.png'},permissions:['activeTab','scripting'],action:{default_title:'Clip to LotsOfNotes'},background};
  fs.copyFileSync(path.resolve(__dirname,'../assets/Logo.png'),path.join(dir,'Logo.png'));
  fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(manifest,null,2));
  fs.writeFileSync(path.join(dir,'clip.js'),`'use strict';
const api=globalThis.browser||chrome;
api.action.onClicked.addListener(tab=>{
  if (!/^https?:/.test(tab.url||'')) return;
  return api.scripting.executeScript({target:{tabId:tab.id},func:()=>{
    (${collectPage})(${sourceAddress});
  }});
});
`);
}
