'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const repo = 'walt11/LotsOfNotes';
const key = fs.readFileSync(path.join(__dirname, 'stable-public.pem'));
const limit = 1024 ** 3;

// Electron presents app.asar as a directory. Recursive cleanup must unlink
// the actual archive file, including when an earlier verification step failed.
const disk = process.versions.electron ? require('original-fs') : fs;
function removeTemporaryTree(folder) {
  disk.rmSync(folder,{recursive:true,force:true,maxRetries:3,retryDelay:100});
}

function artifact(version, build) {
  const tag = 'mac-v' + version + '-build' + build;
  const name = 'LotsOfNotes-Mac-' + version + '-build' + build + '.zip';
  return {version, build, tag, name, url:'https://github.com/' + repo + '/releases/download/' + tag + '/' + name};
}
function payload(item) {
  return Buffer.from(['stable-mac-arm64-v1', item.url, item.size, item.sha256].join('\n'));
}
function newer(version, current) {
  const next = version.split('.').map(Number), old = current.split('.').map(Number);
  const index = next.findIndex((n,i) => n !== old[i]);
  return index >= 0 && next[index] > old[index];
}
function select(releases, current, publicKey = key) {
  if (!Array.isArray(releases)) throw Error('Invalid release list');
  let best;
  for (const release of releases) {
    if (release.draft !== false || release.prerelease !== false) continue;
    const match = /^mac-v(\d{1,6}\.\d{1,6}\.\d{1,6})-build([1-9]\d{0,8})$/.exec(release.tag_name);
    if (!match || !newer(match[1],current.version) || +match[2] <= current.build) continue;
    const item = artifact(match[1], +match[2]);
    const asset = release.assets.find(a => a.name === item.name && a.state === 'uploaded');
    const seal = /<!-- lots-stable-v1 ([a-f0-9]{64}) ([a-zA-Z0-9_-]{86}) -->/.exec(release.body);
    if (!asset || asset.browser_download_url !== item.url || !seal ||
        !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > limit) throw Error('Incomplete release');
    item.size = asset.size;
    item.sha256 = seal[1];
    if (!crypto.verify(null,payload(item),publicKey,Buffer.from(seal[2],'base64url'))) throw Error('Invalid release signature');
    if (!best || newer(item.version,best.version)) best = item;
  }
  return best;
}
async function latest(current) {
  const response = await fetch('https://api.github.com/repos/' + repo + '/releases?per_page=100', {
    redirect:'error', signal:AbortSignal.timeout(20000), headers:{'User-Agent':'LotsOfNotes-Mac'}
  });
  if (!response.ok) throw Error('Cannot check releases');
  return select(await response.json(),current);
}
async function download(item, file, progress) {
  const response = await fetch(item.url, {signal:AbortSignal.timeout(900000)});
  if (!response.ok || !response.url.startsWith('https://')) throw Error('Download failed');
  let bytes = 0;
  const hash = crypto.createHash('sha256');
  await pipeline(response.body, new Transform({transform(chunk,enc,done) {
    bytes += chunk.length;
    if (bytes > item.size) return done(Error('Oversized update'));
    hash.update(chunk);
    progress(Math.floor(100 * bytes / item.size));
    done(null,chunk);
  }}), fs.createWriteStream(file,{flags:'wx',mode:0o600}));
  if (bytes !== item.size || hash.digest('hex') !== item.sha256) throw Error('Invalid update');
}

// Electron 42.11.18's optional downgrade flag rejects even valid numeric
// versions. Bind both monotonic checks to the actual signed bundle here.
async function verifyBundle(item, file, current) {
  const run = require('node:util').promisify(require('node:child_process').execFile);
  const folder = path.join(path.dirname(file),'inspect');
  const app = path.join(folder,'LotsOfNotes.app');
  const options = {timeout:120000};
  await run('/usr/bin/ditto',['-x','-k',file,folder],options);
  if (fs.readdirSync(folder).join() !== 'LotsOfNotes.app' || !fs.lstatSync(app).isDirectory())
    throw Error('Unexpected archive contents');
  const requirement = '=identifier "net.lotsofnotes.mac-desktop" and anchor apple generic and ' +
    'certificate leaf[subject.OU] = "76BJCJ4Q7X" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists';
  await run('/usr/bin/codesign',['--verify','--deep','--strict','-R',requirement,app],options);
  const {stdout} = await run('/usr/bin/plutil',['-convert','json','-o','-',path.join(app,'Contents/Info.plist')],options);
  const info = JSON.parse(stdout);
  if (info.CFBundleShortVersionString !== item.version || info.CFBundleVersion !== String(item.build) ||
      !newer(item.version,current.version) || item.build <= current.build) throw Error('Unexpected bundle version');
  await run('/usr/sbin/spctl',['--assess','--type','execute',app],options);
}

// Squirrel needs a URL. Expose only the already authenticated bytes on a
// short-lived, random loopback endpoint. Squirrel checks the app signature.
function stage(updater, item, file) {
  return new Promise((resolve,reject) => {
    const route = '/' + crypto.randomBytes(32).toString('hex');
    const server = http.createServer((req,res) => {
      if (req.method !== 'GET') return res.writeHead(405).end();
      if (req.url === route) {
        res.writeHead(200, {'Content-Type':'application/json'});
        return res.end(JSON.stringify({url:base + route + '.zip', name:item.version, notes:'Lots of Notes'}));
      }
      if (req.url !== route + '.zip') return res.writeHead(404).end();
      res.writeHead(200, {'Content-Type':'application/zip','Content-Length':item.size});
      pipeline(fs.createReadStream(file),res).catch(fail);
    });
    let base, finished = false;
    const timer = setTimeout(() => fail(Error('Staging timeout')),300000);
    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
      updater.off('error', fail);
      updater.off('update-downloaded', ready);
      updater.off('update-not-available', unavailable);
      if (error) reject(error); else resolve();
    }
    const fail = err => finish(err || Error('Update failed'));
    const ready = () => finish();
    const unavailable = () => fail(Error('Update refused'));
    server.once('error',fail);
    server.listen(0,'127.0.0.1',() => {
      base = 'http://127.0.0.1:' + server.address().port;
      updater.once('error',fail);
      updater.once('update-downloaded',ready);
      updater.once('update-not-available',unavailable);
      try {
        updater.setFeedURL({url:base + route});
        updater.checkForUpdates();
      } catch (err) { fail(err); }
    });
  });
}
module.exports = {removeTemporaryTree,artifact,payload,select,latest,download,verifyBundle,stage,key};
