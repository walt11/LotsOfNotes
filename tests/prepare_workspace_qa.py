#!/usr/bin/env python3
"""Build a self-testing, disposable Mac bundle for machines with no terminal GUI session."""

import argparse
import json
from pathlib import Path
import shutil
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import build_mac


# Test-only Electron main process harness. Run twice to prove preferences survive
# process shutdown. All paths are bound at build time to a marked throwaway profile.
MONITOR = r"""
{
  const testRoot = process.env.LOTSOFNOTES_TEST_HOME;
  const report = path.join(testRoot, 'results.json');
  const script = fs.readFileSync(path.join(testRoot, 'workspace-regression.js'), 'utf8');
  ipcMain.handle('lots:qa:clip', (event, uri) => {
    if (event.senderFrame !== event.sender.mainFrame || !shellWindows.has(event.sender)) throw Error('Test window required');
    app.emit('open-url', {preventDefault() {}}, uri);
  });
  const previous = fs.existsSync(report) ? JSON.parse(fs.readFileSync(report, 'utf8')) : {};
  const writingOnly = fs.existsSync(path.join(testRoot, 'writing-only'));
  const phase = previous.status === 'relaunching' ? 2 : 1;
  if (phase === 2) {
    // Exercise an upgrade before the second Electron process opens the disposable profile.
    const file = path.join(testRoot, 'profile', 'settings.json');
    const settings = JSON.parse(fs.readFileSync(file,'utf8'));
    settings['sync.resourceDownloadMode'] = 'always';
    settings['sync.interval'] = 0;
    fs.writeFileSync(file, JSON.stringify(settings));
  }
  const log = {phase, status:'starting', pid:process.pid, previous:phase === 2 ? previous : undefined, checks:[]};
  const save = () => fs.writeFileSync(report, JSON.stringify(log,null,2));
  save();
  let started = false;
  app.on('web-contents-created', (_event, contents) => {
    contents.on('did-finish-load', async () => {
      if (started || !contents.getURL().endsWith('/index.html') || contents.getType() !== 'window') return;
      started = true;
      log.status = 'running';save();
      contents.on('console-message', (_event, ...args) => {
        const text = args.find(a => typeof a === 'string' && a.startsWith('[Lots regression] '));
        if(text){log.checks.push(text.slice(18));save();}
      });
      try {
        contents.debugger.attach('1.3');
        await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
          width:1950,height:930,deviceScaleFactor:1,mobile:false
        });
        const waitForNotes = "(async()=>{for(let n=0;n<900;n++){if(document.querySelector('#lots-app')?.dataset.ready==='true')return;await new Promise(r=>setTimeout(r,100))}throw Error('Profile did not open')})()";
        await contents.executeJavaScript(waitForNotes);
        const prefs = await contents.executeJavaScript('window.lotsQASyncPreferences()');
        if (prefs.download !== 'manual' || prefs.interval !== 300)
          throw Error('Incorrect sync policy on launch ' + phase + ': ' + JSON.stringify(prefs));
        if (!writingOnly) log.checks = await contents.executeJavaScript(script + '\nrunWorkspaceRegression(' + phase + ')', true);
        log.checks.push((phase === 1 ? 'Fresh' : 'Upgraded') + ' profile uses automatic note sync and explicit attachment downloads.');
        if (writingOnly || phase === 2) {
          log.pending = 'workspace-writing-input.cjs'; save();
          await contents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
          const nativeWriting = require(path.join(testRoot, 'workspace-writing-input.cjs'));
          await nativeWriting(contents, message => { log.checks.push(message); save(); });
          delete log.pending;
        }
        if (!writingOnly && phase === 2) {
          await contents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
            width:1950,height:930,deviceScaleFactor:1,mobile:false
          });
          for (const [file, fn] of [
            ['notebook-covers-browser.js','runNotebookCoversBrowserRegression()'],
            ['popovers-browser.js','runPopoversBrowserRegression()'],
            ['code-block-browser.js','runCodeBlockBrowserRegression()'],
            ['editor-undo-browser.js','runEditorUndoRegression()'],
            ['edit-in-place-browser.js','runEditInPlaceBrowserRegression()'],
            ['attachment-tail-browser.js','runAttachmentTailBrowserRegression()'],
            ['checklist-return-browser.js','runChecklistReturnBrowserRegression()'],
            ['table-edit-browser.js','runTableEditBrowserRegression()'],
            ['select-spacing-browser.js','runSelectSpacingBrowserRegression()'],
            ['attachments-browser.js','runAttachmentsBrowserRegression()'],
            ['files-in-notes-browser.js','runFilesInNotesBrowserRegression()'],
            ['export-browser.js','runExportRegression()'],
            ['formula-browser.js','runFormulaBrowserRegression()'],
            ['find-replace-browser.js','runFindReplaceRegression()'],
            ['clipper-browser.js',"verifyClipperBrowser(uri=>require('electron').ipcRenderer.invoke('lots:qa:clip',uri))"],
            ['auto-sync-browser.js','runAutoSyncBrowserRegression()'],
          ]) {
            log.pending = file; save();
            const test = fs.readFileSync(path.join(testRoot, file),'utf8');
            // One failing suite must not hide the results of the others.
            try { log.checks.push(file + ': ' + await contents.executeJavaScript(test + '\n' + fn,true)); }
            catch (error) { (log.failures ||= []).push(file + ': ' + String(error?.stack || error)); }
          }
          delete log.pending;
          if (log.failures) throw Error(log.failures.length + ' suites failed');
        }
        log.status = !writingOnly && phase === 1 ? 'relaunching' : 'passed';
        save();
        contents.debugger.detach();
        if (log.status === 'relaunching') app.relaunch();
        app.quit();
      } catch(error) {
        log.status='failed';log.error=String(error?.stack || error);save();
        app.quit();
      }
    });
  });
}
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--joplin', type=Path, default=Path('/Applications/Joplin.app'))
    parser.add_argument('--writing-only', action='store_true', help='Run only the native-input workspace editor regressions.')
    args = parser.parse_args()
    destination = Path(tempfile.mkdtemp(prefix='lots-workspace-qa-', dir='/tmp')).resolve()
    profile = destination / 'qa-home'
    profile.mkdir(mode=0o700)
    (profile / '.lotsofnotes-test-home').touch()
    if args.writing_only:
        (profile / 'writing-only').touch()
    for name in ['workspace-regression.js', 'notebook-covers-browser.js', 'formula-browser.js', 'find-replace-browser.js',
                 'clipper-browser.js', 'export-browser.js', 'popovers-browser.js', 'editor-undo-browser.js',
                 'code-block-browser.js', 'edit-in-place-browser.js', 'attachment-tail-browser.js', 'text-color-browser.js', 'checklist-return-browser.js', 'table-edit-browser.js', 'select-spacing-browser.js', 'attachments-browser.js', 'files-in-notes-browser.js',
                 'auto-sync-browser.js', 'workspace-writing-input.cjs']:
        shutil.copyfile(ROOT / 'tests' / name, profile / name)
    for folder in ['app', 'scripts', 'assets', 'ios/LotsOfNotes/Editor/Vendor']:
        shutil.copytree(ROOT / folder, destination / folder, ignore=shutil.ignore_patterns('__pycache__'))
    # Run the export fixture in Chromium's renderer realm. A node:vm context
    # has a separate microtask queue and cannot reliably await native DOM work.
    app_dir = destination / 'app'
    (app_dir / 'qa-export.js').write_text(
        'window.lotsQAExport = function(window) {\n' + (app_dir / 'export.js').read_text()
        + '\nreturn window.LotsExport; };\n'
        + 'function capturePicker() { if(!window.lotsRuntime) return; const {bridge,Setting,store} = window.lotsRuntime;\n'
        + 'window.lotsQASyncRuntime={settings:Setting,reg:window.lotsAccountRuntime.reg,store};\n'
        + 'window.lotsQAFileBridge=bridge; window.lotsQASyncPreferences = () => ({\n'
        + 'download:Setting.value("sync.resourceDownloadMode"), interval:Setting.value("sync.interval")}); }\n'
        + 'window.addEventListener("lots-runtime-ready",capturePicker,{once:true}); capturePicker();')
    with (app_dir / 'view.html').open('a') as markup:
        markup.write('<script src="lots/qa-export.js"></script>\n')
    path = destination / 'scripts/runtime/main-entry.js'
    entry = path.read_text()
    anchor = "require('../main.bundle.js');"
    assert entry.count(anchor) == 1
    entry = entry.replace(anchor, MONITOR + '\n' + anchor)
    entry = 'process.env.LOTSOFNOTES_TEST_HOME = ' + json.dumps(str(profile)) + ';\n' + entry
    path.write_text(entry)
    build_mac.ROOT = destination
    # A new bundle ID for every launch breaks the designated requirement of
    # the QA app and can make macOS ask again for its Safe Storage item.
    # Keep the signed test identity separate from the real app.
    build_mac.BUNDLE_ID = 'net.lotsofnotes.workspaceqa.local'
    build_mac.MAC_NAME = 'WorkspaceQA'
    build_mac.PRODUCT_NAME = 'Lots of Notes Local QA'
    build_mac.build(args.joplin, False)
    print('QA report:', profile / 'results.json')


if __name__ == '__main__':
    main()
