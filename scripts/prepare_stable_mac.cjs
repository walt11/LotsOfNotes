// Local only. Never create a tag, upload a file or publish a release here.
'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const stable = require('./runtime/stable-update');
process.chdir(path.join(__dirname,'..'));
const run = (cmd,...args) => execFileSync(cmd,args,{stdio:'inherit'});
const app = 'dist/developer-id/LotsOfNotes.app';
run('python3','scripts/verify_bundle.py','--developer-id');
run('/usr/bin/xcrun','stapler','validate',app);
run('/usr/sbin/spctl','--assess','--type','execute',app);
const info = JSON.parse(execFileSync('/usr/bin/plutil',['-convert','json','-o','-',app+'/Contents/Info.plist']));
const item = stable.artifact(info.CFBundleShortVersionString,Number(info.CFBundleVersion));
const dir = fs.mkdtempSync('dist/stable-');
const zip = path.join(dir,item.name);
run('/usr/bin/ditto','-c','-k','--keepParent',app,zip);
async function seal() {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(zip)) hash.update(chunk);
  item.sha256 = hash.digest('hex');
  item.size = fs.statSync(zip).size;
  const key = fs.readFileSync(path.join(require('node:os').homedir(),'.config/lotsofnotes/stable-ed25519.pem'));
  const signature = crypto.sign(null,stable.payload(item),key).toString('base64url');
  const body = '<!-- lots-stable-v1 ' + item.sha256 + ' ' + signature + ' -->';
  const selected = stable.select([{tag_name:item.tag,draft:false,prerelease:false,body,
    assets:[{name:item.name,state:'uploaded',size:item.size,browser_download_url:item.url}]}],
    {version:'0.0.0',build:0});
  if (!selected) throw Error('Invalid stable version');
  const notes = process.argv[2] ? fs.readFileSync(process.argv[2],'utf8') : 'A new stable release of Lots of Notes is available.';
  const feed = require('./sparkle_feed.cjs')({item,bundle:info.CFBundleIdentifier,
    minimum:info.LSMinimumSystemVersion,notes},fs.readFileSync(zip),key);
  fs.writeFileSync(path.join(dir,'appcast.xml'),feed);
  fs.writeFileSync(path.join(dir,'release-notes.md'),body+'\n');
  console.log('Prepared local release',item.tag,zip);
}
seal().catch(err => { console.error(err.message); process.exitCode = 1; });
