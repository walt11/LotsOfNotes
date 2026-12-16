'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {EventEmitter} = require('node:events');
const {parseClip, install} = require('../scripts/runtime/clipper-main.js');
const {bookmarkURL, clipBody} = require('../app/clipper.js');
const prefix = 'lotsofnotes://clip/#v1.';
const fixture = {
  kind: 'selection',
  text: 'One paragraph\n\n<img src=x>\n☕',
  title: 'Summer reading',
  source: 'https://example.org/a?secret=test#selection',
  truncated: false
};
const encode = data => prefix + Buffer.from(JSON.stringify(data)).toString('base64url');
function page(
    {selection = '', elements = [], page = 'https://example.org/article?private=test', activeForm = false,
     activeEditor = false} = {}) {
  const ctx = {
    URL,
    TextEncoder,
    TextDecoder,
    btoa,
    NodeFilter: {SHOW_TEXT: 4},
    location: new URL(page),
    window: {getSelection: () => selection},
    alerts: []
  };
  const block = {};
  const nodes = elements.map(({text, form, visible = true}) => ({
                               textContent: text,
                               parentElement: {
                                 getClientRects: () => visible ? [{}] : [],
                                 closest: selector => selector.includes('nav,') ? form : block
                               }
                             }));
  ctx.getComputedStyle = () => ({visibility: 'visible', display: 'block'});
  ctx.document = {
    title: 'Fixture',
    activeElement: {closest: () => activeForm, isContentEditable:activeEditor},
    querySelector: () => nodes.length ? {} : null,
    createTreeWalker() {
      let i = 0;
      return {
        nextNode() {
          this.currentNode = nodes[i++];
          return !!this.currentNode;
        }
      };
    }
  };
  ctx.alert = text => ctx.alerts.push(text);
  vm.runInNewContext(decodeURIComponent(bookmarkURL().slice('javascript:'.length)), ctx);
  return {url: ctx.location.href, alerts: ctx.alerts};
}
const selected = parseClip(page({selection: fixture.text}).url);
const routing = parseClip(page({page:'https://www.youtube.com/watch?v=Q12345&t=6&utm_source=mail&access_token=abc&fbclid=private'}).url);
assert.equal(routing.source,'https://www.youtube.com/watch?v=Q12345&t=6');
assert.ok(clipBody('',routing.source).includes('v=Q12345&amp;t=6'));
const longArticle = parseClip(page({elements:[{text:'a'.repeat(7000)},{text:'b'.repeat(7000)},{text:'tail'}]}).url);
assert.equal(longArticle.kind,'article');assert.equal(longArticle.truncated,true);
assert.equal(selected.kind, 'selection');
assert.equal(selected.text, fixture.text);
assert.equal(selected.source, 'https://example.org/article');
assert.equal(
    parseClip(
        page({
          elements:
              [{text: 'Shown '}, {text: 'draft', form: true}, {text: 'secret', visible: false}, {text: 'words'}]
        }).url)
        .text,
    'Shown words');
assert.equal(parseClip(page().url).kind, 'link');
assert.equal(parseClip(page({selection: '你好🌷'.repeat(4000)}).url).truncated, true);
assert.ok(Buffer.byteLength(parseClip(page({selection: '你好🌷'.repeat(4000)}).url).text) <= 12000);
assert.equal(page({activeForm: true}).alerts.length, 1);
assert.equal(page({activeEditor:true, selection:'Private draft'}).alerts.length, 1);
assert.equal(page({selection:{anchorNode:{parentElement:{isContentEditable:true}},
    toString:()=>'Private draft'}}).alerts.length, 1);
assert.equal(parseClip(page({page: 'file:///tmp/private'}).url), null);
assert.equal(parseClip(encode(fixture)).source, 'https://example.org/a');
for (const bad
         of [null, {}, 'lotsofnotes://unrecognized', prefix + '!!!', prefix + 'A'.repeat(50000),
             encode({...fixture, text: 'x'.repeat(12001)}), encode({...fixture, source: 'file:///etc/shadow'}),
             encode({...fixture, source: 'https://me:pwd@example.org'}),
             encode({...fixture, source: 'javascript:alert(1)'}), encode({...fixture, kind: 'save'}),
             encode({...fixture, text: 42})])
  assert.equal(parseClip(bad), null);
assert.match(clipBody(fixture.text, selected.source), /<p>&lt;img src=x&gt;<br>☕<\/p>/);
assert.throws(() => clipBody('hello', 'javascript:fail()'), /Invalid/);
const app = new EventEmitter(), ipcMain = {
  handle(_c, listener) {
    this.take = listener;
  }
};
let ready = false, focused = 0, notified = 0;
app.isReady = () => ready;
const frame = {
  url: 'file:///sandbox/app.asar/index.html'
},
      sender = {
        mainFrame: frame,
        send() {
          notified++;
        }
      },
      workspace = {
        isDestroyed: () => false,
        isFocused: () => false,
        isMinimized: () => false,
        show() {},
        focus() {
          focused++;
        },
        webContents: sender
      };
install({
  app,
  ipcMain,
  BrowserWindow: {getAllWindows: () => [workspace]},
  shellWindows: new WeakSet([sender]),
  indexFile: '/sandbox/app.asar/index.html'
});
function deliver(payload) {
  let consumed = false;
  app.emit(
      'open-url', {
        preventDefault() {
          consumed = true;
        }
      },
      payload);
  return consumed;
}
assert.equal(deliver('https://unrelated.example'), false);
assert.equal(deliver(encode(fixture)), true);
assert.equal(focused, 0);
assert.throws(() => ipcMain.take({sender, senderFrame: {url: frame.url}}));
assert.throws(() => ipcMain.take({sender: {mainFrame: frame}, senderFrame: frame}));
assert.equal(
    ipcMain.take({sender, senderFrame: frame}).text, fixture.text,
    'Cold-start URL is queued for the trusted workspace');
ready = true;
deliver(encode(fixture));
assert.equal(focused, 1);
assert.equal(notified, 1);
assert.equal(ipcMain.take({sender, senderFrame: frame}).title, fixture.title);
assert.equal(ipcMain.take({sender, senderFrame: frame}), null);
for (let i = 0; i < 10; i++) deliver(encode(fixture));
const clips = [];
for (;;) {
  const clip = ipcMain.take({sender, senderFrame: frame});
  if (!clip) break;
  clips.push(clip);
}
assert.equal(clips.length, 3);
for (const action of ['new-note','new-notebook','tag','filter']) {
  const url='lotsofnotes://action/'+action+'?title=Example';
  deliver(url);
  assert.deepEqual(ipcMain.take({sender,senderFrame:frame}),{appLink:'action',id:url});
}
deliver('lotsofnotes://action/delete?title=Bad');
assert.equal(ipcMain.take({sender,senderFrame:frame}),null);
const id = 'a'.repeat(32);
for (const bad of ['note/'+id+'/', 'note/'+id+'?x', 'note/'+id+'#x','note/'+id+'0','user@note/'+id, 'trash/'+id]) {
  deliver('lotsofnotes://'+bad);
  assert.equal(ipcMain.take({sender,senderFrame:frame}), null);
}
for (const appLink of ['note','notebook']) {
  deliver('lotsofnotes://'+appLink+'/'+id.toUpperCase());
  assert.throws(()=>ipcMain.take({sender,senderFrame:{url:frame.url}}));
  assert.deepEqual(ipcMain.take({sender,senderFrame:frame}),{appLink,id});
}
const now = Date.now;
deliver(encode(fixture));
Date.now = () => now() + 360000;
assert.equal(ipcMain.take({sender, senderFrame: frame}), null);
Date.now = now;
app.emit('will-quit');
console.log(
    'PASS: clicked bookmarklet, article/selection/link capture, bounded Unicode text, protocol validation, cold delivery, trust gates, escaping, queue bounds and expiry.');

// Exercise queue gating in the real renderer code with just a sheet and IPC probe.
// The Electron/browser test separately verifies editable previews and persisted notes.
async function verifyRendererGate() {
  const window = new EventTarget();
  window.LotsPrivacy = {status:()=>({appLocked:false})};
  let otherSheet=true, privacyMask=true, takes=0, observed=null;
  const sheet={getClientRects:()=>[{}],closest:()=>false};
  const host={querySelectorAll:selectors=>{
    assert.ok(selectors.includes('[aria-modal="true"]') && selectors.includes('[role="dialog"]'));
    return otherSheet?[sheet]:[];
  }};
  const document={body:{},baseURI:'file:///fixture/Contents/Resources/app.asar/index.html',
    getElementById:id=>id==='lots-app'?host:privacyMask?{}:null};
  const ipcRenderer={on(){},async invoke(name){assert.equal(name,'lotsofnotes:clip-take');takes++;return null;}};
  const scope={window,document,URL,queueMicrotask,require(id){
    if(id==='electron')return {ipcRenderer};
    if(id==='/fixture/Contents/Resources/app.asar/lots/clipper-main.js')return require('../scripts/runtime/clipper-main.js');
    return require(id);
  }, MutationObserver:class {
    constructor(fn){this.fn=fn;}
    observe(target,options){assert.equal(target,document.body);assert.equal(options.subtree,true);observed=this.fn;}
    disconnect(){observed=null;}
  }};
  vm.runInNewContext(require('node:fs').readFileSync(require.resolve('../app/clipper.js'),'utf8'),scope);
  window.LotsClipper.start({getNotebooks:()=>[]}); assert.equal(takes,0);
  privacyMask=false; observed();assert.equal(takes,0,'A second active sheet still blocks the preview');
  otherSheet=false;observed();await Promise.resolve();assert.equal(takes,1);assert.equal(observed,null);
  console.log('PASS: during a privacy mask and nested workspace modal, incoming clips remain in the main-process queue until all sheets close.');
}
assert.equal(parseClip(page({selection:'\\'.repeat(12000)}).url).truncated,true);
verifyRendererGate().catch(error=>{console.error(error);process.exitCode=1;});
