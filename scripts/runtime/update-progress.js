'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');

// Only a visible workspace in the requested build should dismiss the helper.
const marker = (root, build) => path.join(root, 'restart-' + build + '.pending');
function finish(root, build) {
  try { fs.rmSync(marker(root,build),{force:true}); } catch { /* The helper also times out. */ }
}
function start(root, release) {
  const stop = () => finish(root,release.build);
  try {
    const file = marker(root,release.build);
    fs.rmSync(file,{force:true});
    fs.writeFileSync(file,'',{flag:'wx',mode:0o600});
    const helper = path.join(path.dirname(process.execPath),'../Helpers/LotsUpdateProgress.app/Contents/MacOS/LotsUpdateProgress');
    const child = spawn(helper,[String(process.pid),file,release.version,path.resolve(process.execPath,'../../..')],
      {detached:true,stdio:'ignore',cwd:root});
    child.once('error',stop);
    child.unref();
  } catch { stop(); } // An unavailable progress window must not prevent an update.
  return stop;
}
module.exports = {start,finish};
