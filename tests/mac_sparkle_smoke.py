"""Exercise Sparkle with disposable app IDs, a loopback feed and a one-use key."""
import http.server
import json
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import threading
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'scripts'))
from build_mac import Archive, patch_main, run

# Only operates on NSButtons inside the throwaway process. No Accessibility access.
BUTTONS = r'''
#define NAPI_VERSION 8
#import <node_api.h>
#import <AppKit/AppKit.h>
static BOOL click(NSView *view) {
    if ([view isKindOfClass:NSButton.class] && !view.hidden && [(NSButton *)view isEnabled]) {
        NSButton *button = (NSButton *)view;
        if ([button.title hasPrefix:@"Install"] || [button.title isEqualToString:@"Update"]) {
            static NSString *last;
            if ([last isEqualToString:button.title]) return NO;
            last = button.title.copy;
            NSLog(@"Fixture clicked %@",button.title);
            [button performClick:nil];
            return YES;
        }
    }
    for (NSView *child in view.subviews) if (click(child)) return YES;
    return NO;
}
NAPI_MODULE_INIT() {
    [NSTimer scheduledTimerWithTimeInterval:0.5 repeats:YES block:^(NSTimer *timer) {
        for (NSWindow *window in NSApp.windows) if (window.visible && click(window.contentView)) break;
    }];
    return exports;
}
'''
FIXTURE = r'''
const {app,BrowserWindow,Menu} = require('electron');
const fs = require('node:fs'), path = require('node:path');
app.setPath('userData',root);
app.whenReady().then(async () => {
  if (app.getVersion()==='1.1.2') {
    fs.writeFileSync(root+'/reopened','ok');
    app.quit();
    return;
  }
  let handle;
  const win = new BrowserWindow({width:400,height:200});
  await win.loadURL('data:text/html,<title>Test</title>Test note');
  await win.webContents.executeJavaScript('window.lotsPrepareUpdate=async()=>true;true');
  const host = {win_:win,appLogger_:console,secondaryWindows_:new Map(),
    trayShown:()=>false,willQuitApp_:false,rendererProcessQuitReply_:null};
  require('./close-handler')(host);
  app.on('before-quit',()=>{host.willQuitApp_=true;});
  win.webContents.send = channel => {
    if (channel !== 'appClose') return;
    setImmediate(()=>{
      host.rendererProcessQuitReply_={canClose:true};
      fs.writeFileSync(root+'/renderer-approved','ok');
      app.quit();
    });
  };
  const panes = new Set(['pending']);
  const runtime = require('./lots/updates-main');
  const check = runtime.install({app,root,ipcMain:{handle(_,fn){handle=fn;}},
    trustedWorkspace:e=>e===win,writingPanes:panes,shellWindows:new Set([win.webContents])});
  await new Promise(resolve=>setImmediate(resolve));
  const status = (...args) => handle(win,...args);
  if (fs.existsSync(root+'/automatic')) {
    if (!status().enabled || !status().automatic || !status().download) throw Error(JSON.stringify(status()));
    panes.clear();
    for (let i=0; i<120; i++) {
      await new Promise(resolve=>setTimeout(resolve,500));
      if (status().staged) {
        console.log('Automatic download staged');
        app.quit();
        return;
      }
    }
    throw Error('Automatic update not staged: '+JSON.stringify(status()));
  }
  if (!status().enabled || status().automatic || status().download || handle({},'check'))
      throw Error(JSON.stringify(status()));
  Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'Fixture',submenu:[check.menu()]}]));
  if (!status('automatic',true).automatic || status('automatic',false).automatic) throw Error('opt-out failed');
  const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function probe() {
    status('check');
    for(let i=0;i<100;i++) {
      await wait(150);
      if(!status().busy && !status().message.startsWith('Checking')) return status();
    }
    throw Error('probe timeout '+JSON.stringify(status()));
  }
  const invalid=await probe();
  if(invalid.available || !invalid.message.includes('could not')) throw Error(JSON.stringify(invalid));
  console.log('Rejected invalid feed signature');
  fs.renameSync(root+'/current.xml',root+'/appcast.xml');
  const result=await probe();
  if(result.available || !result.message.includes('up to date')) throw Error(JSON.stringify(result));
  console.log('Inline up-to-date result');
  fs.renameSync(root+'/valid.xml',root+'/appcast.xml');
  require('electron').dialog.showMessageBox=async () => ({response:0});
  require(path.join(process.resourcesPath,'../Frameworks/ClickFixture.node'));
  status('check');
  let blocked=false;
  for (let i=0;i<160;i++) {
    await wait(500);
    const info=status();
    if(i%10===0) console.log('Sparkle:',info.message);
    if(info.waiting && !blocked) {
      blocked=true;
      await wait(1000);
      if(runtime.isRestartPending()) throw Error('Unsafe relaunch');
      fs.writeFileSync(root+'/blocked','ok');
      panes.clear();
    }
  }
  throw Error('No automatic relaunch: '+JSON.stringify(status()));
}).catch(error=>{ console.error(error);app.exit(1); });
'''
SIGN = r'''
const fs=require('node:fs'),crypto=require('node:crypto');
const [root,bundle,url]=process.argv.slice(1);
const key=crypto.createPrivateKey(fs.readFileSync(root+'/test.pem'));
const bytes=fs.readFileSync(root+'/next.zip');
const item={version:'1.1.2',build:2,url:url+'/next.zip',size:bytes.length};
const feed=require('./scripts/sparkle_feed.cjs');
const metadata={item,bundle,minimum:'12.0',notes:'Test & verify'};
fs.writeFileSync(root+'/valid.xml',feed(metadata,bytes,key));
item.version='1.1.1';
item.build=1;
const current=feed(metadata,bytes,key);
fs.writeFileSync(root+'/current.xml',current);
fs.writeFileSync(root+'/appcast.xml',current.toString().replace('Test &amp; verify','changed'));
'''

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control','no-store')
        super().end_headers()

    def do_GET(self):
        if self.path not in ('/appcast.xml','/next.zip'):
            self.send_error(404)
            return
        super().do_GET()


with tempfile.TemporaryDirectory(prefix='lots-sparkle-') as tmp:
    root = Path(tmp).resolve()
    app = root/'Fixture.app'
    contents = app/'Contents'
    identity = (ROOT/'.build/mac-signing-identity').read_text().strip()
    identifier = 'net.lotsofnotes.sparkle-test-' + uuid.uuid4().hex
    run('ditto', ROOT/'dist/LotsOfNotes.app/Contents', contents)
    server = http.server.ThreadingHTTPServer(('127.0.0.1',0),
        lambda *args:Handler(*args,directory=str(root)))
    url = f'http://127.0.0.1:{server.server_port}'
    public = subprocess.check_output(['node','-e',"""
      const fs=require('node:fs'),{publicKey,privateKey}=require('node:crypto').generateKeyPairSync('ed25519');
      fs.writeFileSync(process.argv[1],privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600});
      process.stdout.write(publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('base64'));
    """, root/'test.pem'],text=True)
    automatic = '--automatic' in sys.argv
    if automatic:
        (root/'automatic').touch()
    (root/'software-updates.json').write_text(json.dumps(dict(automatic=automatic,download=automatic)))
    (root/'click.m').write_text(BUTTONS)
    addon = contents/'Frameworks/ClickFixture.node'
    headers = Path(subprocess.check_output(['node','-p','process.execPath'],text=True).strip()).parents[1]/'include/node'
    run('xcrun','clang','-bundle','-fobjc-arc','-undefined','dynamic_lookup','-framework','AppKit',
        '-I',headers,root/'click.m','-o',addon)
    run('codesign','--force','--sign',identity,'--timestamp=none',addon)
    plist = contents/'Info.plist'
    info = plistlib.loads(plist.read_bytes())
    info.update(CFBundleIdentifier=identifier,SUFeedURL=url+'/appcast.xml',SUPublicEDKey=public)
    info.pop('CFBundleURLTypes',None)
    with Path('/Applications/Joplin.app/Contents/Resources/app.asar').open('rb') as stock:
        archive = Archive(stock)
        main = patch_main(archive.read('main.bundle.js')).decode()
        handler = main[main.index('this.win_.on("close",d=>{this.appLogger_.info("[appClose]'):]
        handler = handler[:handler.index(',P3.ipcMain.on("secondary-window-added"')]
        archive.header = {'files':{}}
        archive.base = stock.seek(0,2)
        archive.end = 0
        archive.put('close-handler.js', ('module.exports=function(host){(function(){'+handler+'}).call(host)}').encode())
        archive.put('package.json',json.dumps(dict(name=identifier,main='fixture.js')).encode())
        archive.put('fixture.js',('const root='+json.dumps(str(root))+';'+FIXTURE).encode())
        for name in ['updates-main.js','sparkle-main.js','stable-update.js','stable-public.pem']:
            archive.put('lots/'+name,(ROOT/'scripts/runtime'/name).read_bytes())
        archive.put('lots/mac-version.json',b'{"sparkle":true,"distribution":true,"version":"1.1.1","build":1}')
        info['ElectronAsarIntegrity']['Resources/app.asar']['hash'] = archive.write(contents/'Resources/app.asar')
    for build in [2,1]:
        info.update(CFBundleVersion=str(build),CFBundleShortVersionString=f'1.1.{build}')
        plist.write_bytes(plistlib.dumps(info))
        run('codesign','--force','--sign',identity,'--timestamp=none','--preserve-metadata=entitlements,flags',app)
        if build == 2:
            run('ditto','-c','-k','--keepParent',app,root/'next.zip')
    subprocess.run(['node','-e',SIGN,root,identifier,url],cwd=ROOT,check=True)
    (root/'test.pem').unlink()
    if automatic:
        (root/'valid.xml').replace(root/'appcast.xml')
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        subprocess.run([contents/'MacOS'/info['CFBundleExecutable']],cwd=root,check=True,timeout=110)
        for _ in range(120):
            if automatic and plist.exists() and plistlib.loads(plist.read_bytes())['CFBundleVersion']=='2': break
            if (root/'reopened').exists(): break
            time.sleep(.25)
        assert (root/'renderer-approved').exists()
        if automatic:
            assert not (root/'reopened').exists()
        else:
            assert (root/'blocked').exists() and (root/'reopened').exists()
        assert plistlib.loads(plist.read_bytes())['CFBundleVersion']=='2'
        run('codesign','--verify','--deep','--strict',app)
        if automatic:
            print('PASS: Sparkle downloaded the update automatically and installed it on normal quit.')
        else:
            print('PASS: Sparkle installed signed local release after detached writer closed and relaunched.')
    finally:
        server.shutdown()
        server.server_close()
