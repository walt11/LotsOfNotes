"""Exercise the actual Electron updater on two disposable, uniquely identified apps."""
from pathlib import Path
import json
import plistlib
import subprocess
import sys
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
from build_mac import Archive

source = ROOT / 'dist/LotsOfNotes.app/Contents'
identity = (ROOT / '.build/mac-signing-identity').read_text().strip()
identifier = 'net.lotsofnotes.update-test-' + uuid.uuid4().hex
with tempfile.TemporaryDirectory(prefix='lots-update-') as tmp:
    root = Path(tmp).resolve()
    app = root / 'Fixture.app'
    contents = app / 'Contents'
    subprocess.run(['ditto', source, contents], check=True)
    info = plistlib.loads((source / 'Info.plist').read_bytes())
    info.update(CFBundleIdentifier=identifier)
    info.pop('CFBundleURLTypes', None)
    exe = contents / 'MacOS' / info['CFBundleExecutable']
    with Path('/Applications/Joplin.app/Contents/Resources/app.asar').open('rb') as stock:
        archive = Archive(stock)
        archive.header = {'files': {}}
        archive.end = 0
        archive.base = stock.seek(0, 2)
        archive.put('package.json', json.dumps(dict(name=identifier, main='fixture.js',version='1.1.1')).encode())
        for name in ['stable-update.js','stable-public.pem','update-progress.js']:
            archive.put(name,(ROOT / 'scripts/runtime' / name).read_bytes())
        archive.put('fixture.js', ('''const {app,autoUpdater} = require('electron');
const root = ''' + json.dumps(str(root)) + ''';
app.setPath('userData',root);
app.whenReady().then(async () => {
  const progress = require('./update-progress');
  if (require('node:fs').existsSync(root+'/staged')) {
    if (!require('node:fs').existsSync(root+'/restart-2.pending')) throw Error('Progress ended too early');
    // Simulate the workspace becoming visible after renderer startup.
    setTimeout(() => {
      progress.finish(root,2);
      require('node:fs').writeFileSync(root+'/reopened','ok');
      app.quit();
    },1500);
    return;
  }
  const fs = require('node:fs');
  const stable = require('./stable-update');
  // Exercise the packaged runtime's ASAR handling, which differs from Node.
  const temp = fs.mkdtempSync(root+'/update-');
  const resources = temp+'/inspect/Fixture.app/Contents/Resources';
  fs.mkdirSync(resources,{recursive:true});
  require('original-fs').copyFileSync(app.getAppPath(), resources+'/app.asar');
  if (!fs.existsSync(resources+'/app.asar/fixture.js')) throw Error('Missing test archive');
  stable.removeTemporaryTree(temp);
  if (fs.existsSync(temp)) throw Error('Temporary app not removed');
  console.log('Removed the temporary ASAR bundle in Electron.');
  await stable.stage(autoUpdater,{version:'1.1.2',size:require('node:fs').statSync(root+'/next.zip').size},root+'/next.zip');
  require('node:fs').writeFileSync(root+'/staged','ok');
  progress.start(root,{version:'1.1.2',build:2});
  autoUpdater.quitAndInstall();
}).catch(err => { console.error(err); app.exit(1); });
''').encode())
        info['ElectronAsarIntegrity']['Resources/app.asar']['hash'] = archive.write(contents / 'Resources/app.asar')
    for build in [2,1]:
        info.update(CFBundleVersion=str(build),CFBundleShortVersionString='1.1.'+str(build))
        (contents/'Info.plist').write_bytes(plistlib.dumps(info))
        subprocess.run(['codesign','--force','--sign',identity,'--timestamp=none',
                        '--preserve-metadata=entitlements,flags',app],check=True)
        if build == 2:
            subprocess.run(['ditto','-c','-k','--keepParent',app,root/'next.zip'],check=True)
    subprocess.run([exe],check=True,timeout=100,cwd=root)
    exited = time.monotonic()
    def running():
        processes = subprocess.check_output(['ps','-axww','-o','command='],text=True)
        return str(contents/'Helpers/LotsUpdateProgress.app/Contents/MacOS/LotsUpdateProgress') in processes
    saw_progress = False
    for _ in range(240):
        saw_progress |= running()
        plist = contents / 'Info.plist'
        if (root/'reopened').exists() and not running() and plist.exists() and plistlib.loads(plist.read_bytes())['CFBundleVersion'] == '2':
            subprocess.run(['codesign','--verify','--deep','--strict',app],check=True)
            assert saw_progress and not (root/'restart-2.pending').exists()
            print(f'Verified restart, progress helper and dismissal in {time.monotonic()-exited:.1f}s.')
            break
        time.sleep(.25)
    else:
        raise RuntimeError('The disposable app was not updated on quit.')
