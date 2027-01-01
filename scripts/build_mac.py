#!/usr/bin/env python3
"""Build the local macOS app from an installed, known Joplin Desktop release."""
import argparse
import base64
import build_sparkle
import hashlib
import html
import importlib.util
import json
import os
import plistlib
import re
import shutil
import struct
import subprocess
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MAC_NAME = "LotsOfNotes"
PRODUCT_NAME = "LotsOfNotes"
BUNDLE_ID = "net.lotsofnotes.mac-desktop"
VERSION = "3.7.24"
APP_VERSION = "1.1.26"
APP_BUILD = "77"
EXPECTED_HEADER = "d85f871a957954e20d13b017ed8e845097d1a6396a404b72a7afd8bfeb674343"
BLOCK_SIZE = 4 * 1024 * 1024


def run(*args):
    return subprocess.run([str(arg) for arg in args], check=True)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def js_replace(text, before, after):
    if text.count(before) != 1:
        raise ValueError(f"Unexpected Joplin runtime layout at {before[:70]!r}")
    return text.replace(before, after)


def patch_main(data):
    text = data.decode()
    changes = [
        ('Jye.app.setName(dwi.name);', ''),
        ('minWidth:100,minHeight:100,backgroundColor:by.nativeTheme',
         'minWidth:720,minHeight:440,title:"LotsOfNotes",titleBarStyle:"hiddenInset",'
         'trafficLightPosition:{x:16,y:12},backgroundColor:by.nativeTheme'),
        ('net.cozic.joplin${OXe==="dev"?"dev":""}-desktop', BUNDLE_ID),
        ('LXe=OXe==="dev"?"joplindev":"joplin"', 'LXe="lotsofnotes"'),
        ('Jye.app.setAsDefaultProtocolClient("joplin");', ''),
        ('this.electronApp_.on("open-url",(n,o)=>{n.preventDefault(),this.openCallbackUrl(o)})',
         'this.electronApp_.on("open-url",()=>{})'),
        ('${(0,Q0i.default)("",(0,ewi.default)(!0,this.env()==="dev"),"").rootProfileDir}/ipc_secret_key.txt',
         '${this.profilePath_}/ipc_secret_key.txt'),
        ('this.ipcStartPort_=2658', 'this.ipcStartPort_=32851'),
        # Electron closes windows before before-quit during quitAndInstall.
        # Keep Joplin's renderer shutdown handshake instead of hiding the window.
        ('if(process.platform==="darwin")if(this.willQuitApp_)u=!0;',
         'if(process.platform==="darwin")if(this.willQuitApp_||require("./lots/updates-main.js").isRestartPending())u=!0;'),
        ('initializeAutoUpdaterService(t,n,o){', 'initializeAutoUpdaterService(t,n,o){return;'),
        ('this.updaterService_.updateApp()', 'this.updaterService_?.updateApp()'),
        ('this.updaterService_.checkForUpdates(!0)', 'this.updaterService_?.checkForUpdates(!0)'),
    ]
    for before, after in changes:
        text = js_replace(text, before, after)
    return text.encode()


def trim_ocr_copies(resources):
    # The pinned worker imports only self-contained *.wasm.js variants.
    # Keep every SIMD and LSTM fallback, and fail closed on upstream changes.
    base = resources / 'build'
    worker = (base / 'tesseract.js/worker.min.js').read_bytes()
    if sha(worker) != '576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d':
        return
    for wasm in (base / 'tesseract.js-core').glob('tesseract-core*.wasm'):
        wrapper = wasm.with_name(wasm.name + '.js')
        if wrapper.name.encode() in worker and base64.b64encode(wasm.read_bytes()) in wrapper.read_bytes():
            wasm.unlink()


class Archive:
    """Repack reachable files and keep original file integrity records."""
    def __init__(self, stream):
        self.stream = stream
        tag, header_len, _, json_len = struct.unpack('<4I', stream.read(16))
        header = stream.read(json_len)
        if tag != 4 or sha(header) != EXPECTED_HEADER:
            raise ValueError(f"This build requires the stock Apple Silicon Joplin {VERSION} archive.")
        self.header = json.loads(header)
        self.base = 8 + header_len
        self.end = stream.seek(0, os.SEEK_END) - self.base
        self.additions = {}

    def read(self, name):
        entry = self.header['files'][name]
        self.stream.seek(self.base + int(entry['offset']))
        return self.stream.read(entry['size'])

    def put(self, name, data):
        parts = name.split('/')
        directory = self.header['files']
        for part in parts[:-1]:
            directory = directory.setdefault(part, {'files': {}})['files']
        blocks = [sha(data[i:i + BLOCK_SIZE]) for i in range(0, len(data), BLOCK_SIZE)]
        directory[parts[-1]] = {
            'offset': str(self.end), 'size': len(data),
            'integrity': {'algorithm': 'SHA256', 'hash': sha(data),
                          'blockSize': BLOCK_SIZE, 'blocks': blocks or [sha(b'')]},
        }
        self.additions[self.end] = data
        self.end += max(1, len(data))

    def write(self, dest):
        # Only physical packed entries have offsets. Keep unpacked and link metadata.
        def entries(folder, prefix=''):
            for name, item in list(folder.items()):
                path = prefix + name
                if 'files' in item:
                    yield from entries(item['files'], path + '/')
                elif 'offset' in item:
                    yield int(item['offset']), path, item, folder, name

        diagnostics = ROOT / '.build' / 'mac-symbols'
        diagnostics.mkdir(parents=True, exist_ok=True)
        payload = []
        offsets = {}
        end = 0
        with tempfile.TemporaryDirectory(dir=diagnostics) as tmp:
            maps = Path(tmp) / 'maps.zip'
            with zipfile.ZipFile(maps, 'w', zipfile.ZIP_DEFLATED) as symbols:
                for old, path, item, folder, name in sorted(entries(self.header['files']), key=lambda x:x[0]):
                    if name.endswith('.map') and old not in self.additions:
                        self.stream.seek(self.base + old)
                        data = self.stream.read(item['size'])
                        if len(data) != item['size']:
                            raise ValueError(f'Truncated source map {path}')
                        symbols.writestr(path, data)
                        del folder[name]
                        continue
                    # Both plugin paths must still resolve. Entries with the
                    # same verified bytes may share one immutable packed range.
                    integrity = item.get('integrity', {})
                    if item['size'] and integrity.get('algorithm') == 'SHA256' and integrity.get('hash'):
                        key = (item['size'], integrity['hash'])
                        if key in offsets:
                            item['offset'] = offsets[key]
                            continue
                        offsets[key] = str(end)
                    item['offset'] = str(end)
                    end += item['size']
                    payload.append((old, item['size']))
            maps.replace(diagnostics / f'joplin-{VERSION}-{EXPECTED_HEADER[:12]}.zip')
        header = json.dumps(self.header, ensure_ascii=False, separators=(',', ':')).encode()
        pad = (-len(header)) % 4
        header_len = len(header) + pad + 8
        with dest.open('wb') as out:
            out.write(struct.pack('<4I', 4, header_len, header_len - 4, len(header)))
            out.write(header)
            out.write(b'\0' * pad)
            for offset, size in payload:
                if offset in self.additions:
                    out.write(self.additions[offset])
                    continue
                self.stream.seek(self.base + offset)
                while size:
                    chunk = self.stream.read(min(size, 2 * 1024 * 1024))
                    if not chunk:
                        raise ValueError('Truncated upstream archive')
                    out.write(chunk)
                    size -= len(chunk)
        return sha(header)


def add_app_files(archive, runtime_only):
    # The sandboxed detached editor cannot call the main renderer for Markdown paste.
    for asset in ('marked.min.js', 'Editor-Licenses.txt'):
        archive.put('lots/vendor/' + asset, (ROOT / 'ios/LotsOfNotes/Editor/Vendor' / asset).read_bytes())
    folder = ROOT / 'app'
    for entry in sorted(folder.rglob('*')):
        if entry.is_file() and not entry.name.startswith('.'):
            archive.put(f"lots/{entry.relative_to(folder).as_posix()}", entry.read_bytes())
    for name in ['main-entry.js', 'stable-update.js', 'updates-main.js', 'sparkle-main.js', 'update-progress.js', 'stable-public.pem', 'menu-keys.js', 'privacy-main.js', 'export-main.js', 'clipper-main.js', 'sync-policy.js', 'backup-codec.js', 'reliability.js', 'attachment-cache.js', 'upnote-index.js']:
        archive.put('lots/' + name, (ROOT / 'scripts/runtime' / name).read_bytes())
    markup = archive.read('index.html').decode()
    if not runtime_only:
        # Install the visibility rule in the HTML head, before Chromium can draw
        # the backing React tree or its stock portal dialogs on first launch.
        markup = js_replace(markup, '<html>', '<html data-lots-window>')
        markup = js_replace(markup, '<div id="react-root"></div>', '<div id="react-root" inert aria-hidden="true"></div>')
        markup = js_replace(markup, '</head>', '''<style>
html[data-lots-window] body > :not(#lots-app) { display:none !important }
</style>
</head>''')
    for name in ['editor.css', 'style.css', 'account.css', 'writing-settings.css', 'inspector.css',
                 'note-tools.css', 'organization.css', 'privacy.css', 'history.css', 'templates.css',
                 'move-tree.css', 'export.css', 'find-replace.css', 'attachments.css', 'table-editor.css']:
        if (folder / name).exists():
            markup = markup.replace('</head>', f'<link rel="stylesheet" href="lots/{name}">\n</head>')
    policy = html.escape((folder / 'privacy-policy.txt').read_text())
    tags = [f'<template id="lots-privacy-policy">{policy}</template>']
    if (folder / 'view.html').exists():
        tags.append((folder / 'view.html').read_text())
    for name in ['menu-keys.js', 'privacy.js', 'publish.js', 'account.js', 'templates.js', 'history.js',
                 'organization.js', 'import-upnote.js', 'markdown.js', 'portable-format.js', 'portable.js', 'export.js', 'adapter.js', 'formula.js', 'popovers.js',
                 'xps.js', 'vendor/amr-core.min.js', 'media.js', 'attachments.js', 'table-editor.js', 'vendor/highlight.min.js', 'code-syntax.js', 'editor.js',
                 'library-state.js', 'note-tools.js', 'inspector.js', 'writing-settings.js', 'tutorial.js',
                 'move-tree.js', 'saved-searches.js', 'conflict-compare.js', 'find-replace.js', 'clipper.js', 'notebook-covers.js', 'app.js']:
        if name == 'menu-keys.js' or (folder / name).exists():
            tags.append(f'<script src="lots/{html.escape(name)}"></script>')
    markup = markup.replace('</body>', '\n'.join(tags) + '\n</body>')
    markup = markup.replace('<title>Joplin</title>', '<title>LotsOfNotes</title>')
    archive.put('index.html', markup.encode())


def add_changes(archive, runtime_only, developer_id=False):
    archive.put('lots/mac-version.json', json.dumps(dict(
        version=APP_VERSION, build=int(APP_BUILD), distribution=developer_id, sparkle=True)).encode())
    package = json.loads(archive.read('package.json'))
    # Electron derives the Safe Storage Keychain service from the startup name.
    # Keep the QA profile separate and restore the public name at ready.
    startup_name = 'Lots of Notes' if BUNDLE_ID == 'net.lotsofnotes.mac-desktop' else PRODUCT_NAME
    package.update(name='lotsofnotes', productName=startup_name, main='lots/main-entry.js')
    archive.put('package.json', json.dumps(package, indent=2).encode())
    archive.put('main.bundle.js', patch_main(archive.read('main.bundle.js')))
    code = archive.read('main-html.bundle.js')
    if not runtime_only:
        for p in ['app/app.js', 'app/style.css', 'app/move-tree.js', 'app/move-tree.css', 'app/adapter.js', 'app/editor.js',
                  'app/vendor/highlight.min.js', 'app/vendor/highlight-LICENSE.txt', 'app/code-syntax.js',
                  'app/editor.css', 'app/library-state.js', 'app/account.js', 'app/account.css',
                  'app/organization.js', 'app/privacy.js', 'app/writing-settings.js', 'app/tutorial.js',
                  'app/templates.js', 'app/import-upnote.js', 'app/history.js',
                  'app/note-tools.js', 'app/inspector.js', 'app/export.js',
                  'scripts/joplin-hook.py', 'scripts/account-hook.py', 'scripts/history-hook.py',
                  'scripts/runtime/privacy-auth.swift', 'scripts/runtime/preview-attachment.swift',
                  'app/popovers.js', 'app/xps.js', 'app/attachments.js', 'app/attachments.css', 'app/table-editor.js', 'app/table-editor.css', 'assets/Logo.png']:
            if not (ROOT / p).is_file():
                raise ValueError(f"Required source is missing: {p}")
        for script in ['joplin-hook', 'account-hook', 'history-hook']:
            spec = importlib.util.spec_from_file_location(script, ROOT / f'scripts/{script}.py')
            hook = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(hook)
            code = hook.patch_renderer(code)
    text = code.decode()
    text = js_replace(text, '.windowById(n)?.setTitle(t)', '.windowById(n)?.setTitle("LotsOfNotes")')
    # This invocation is already guarded by upstream's welcome.wasBuilt flag.
    # Existing notes and folders never need to be renamed or removed.
    text = js_replace(text, 'let r=await e.createWelcomeItems(t,this.detectPlatform_());',
                      'const first=(await pVo.default.all({includeDeleted:false}))[0]||'
                      'await pVo.default.save({title:"My Notebook"});let r={defaultFolderId:first.id};')
    text = js_replace(text, 'Co.default.value("autoUpdateEnabled")&&', 'false&&')
    text = js_replace(text, 'function te(){Dd.default.value("featureFlag.autoUpdaterServiceEnabled")',
                      'function te(){return;Dd.default.value("featureFlag.autoUpdaterServiceEnabled")')
    text = js_replace(text, 'settings:{path:`${WRl.default.value("homeDir")}`,createSubfolderPerProfile',
                      'settings:{path:`${WRl.default.value("profileDir")}/../Backups`,createSubfolderPerProfile')
    text = js_replace(text, 'build:{appId:"net.cozic.joplin-desktop"}',
                      f'build:{{appId:"{BUNDLE_ID}"}}')
    archive.put('main-html.bundle.js', text.encode())
    add_app_files(archive, runtime_only)


def make_icon(output, temporary):
    source = ROOT / 'assets/Logo.png'
    # Let Icon Services encode the legacy small sizes as well as Retina
    # representations. Raw PNGs tagged icp4/icp5/icp6 can decode as noise.
    iconset = temporary / 'LotsOfNotes.iconset'
    iconset.mkdir()
    for points in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            size = points * scale
            suffix = '@2x' if scale == 2 else ''
            destination = iconset / f'icon_{points}x{points}{suffix}.png'
            if size == 1024:
                shutil.copyfile(source, destination)
            else:
                subprocess.run(['/usr/bin/sips', '-s', 'format', 'png', '-z', str(size), str(size),
                                source, '--out', destination], check=True, stdout=subprocess.DEVNULL)
    run('/usr/bin/iconutil', '-c', 'icns', iconset, '-o', output)


def signing_identity(destination, temporary):
    # The designated requirement of an ad hoc signature changes on every build.
    # Keep the same certificate for Keychain access across local updates.
    requested = os.environ.get("LOTSOFNOTES_SIGN_IDENTITY", "").strip().upper()
    if requested == "-":
        return "-"
    if not requested and destination.exists():
        # codesign exports the public certificate chain only.
        subprocess.run(['/usr/bin/codesign', '-d', '--extract-certificates', destination.resolve()],
                       cwd=temporary, capture_output=True, check=True)
        leaf = temporary / 'codesign0'
        if leaf.exists():
            requested = hashlib.sha1(leaf.read_bytes()).hexdigest().upper()
    # Cleaning dist should not cause a new app identity. The project-local
    # cache contains only the public certificate fingerprint.
    saved = ROOT / '.build' / 'mac-signing-identity'
    if not requested and saved.is_file():
        requested = saved.read_text().strip().upper()
    if requested and not re.fullmatch(r"[0-9A-F]{40}", requested):
        raise ValueError("Expected a SHA-1 certificate fingerprint for the Mac signing identity.")
    identities = subprocess.check_output(
        ['/usr/bin/security', 'find-identity', '-v', '-p', 'codesigning'], text=True)
    valid = re.findall(r'^\s*\d+\) ([0-9A-F]{40}) "([^"]+)"', identities, re.MULTILINE)
    if requested:
        if requested not in {fingerprint for fingerprint, _ in valid}:
            raise ValueError("The previous or requested signing identity is unavailable. "
                             "Select a valid certificate with LOTSOFNOTES_SIGN_IDENTITY.")
        return requested
    developers = [fingerprint for fingerprint, name in valid if name.startswith('Apple Development:')]
    if len(developers) == 1:
        return developers[0]
    if developers:
        print("Several development identities found. Set LOTSOFNOTES_SIGN_IDENTITY to select one "
              "for the first signed build.")
    raise ValueError("Select a valid certificate with LOTSOFNOTES_SIGN_IDENTITY. For a disposable ad hoc build only, choose LOTSOFNOTES_SIGN_IDENTITY=- explicitly.")


def developer_id_identity():
    identities = subprocess.check_output(
        ['/usr/bin/security', 'find-identity', '-v', '-p', 'codesigning'], text=True)
    candidates = set(re.findall(
        r'^\s*\d+\) ([0-9A-F]{40}) "Developer ID Application: [^"]+ \(76BJCJ4Q7X\)"',
        identities, re.MULTILINE))
    requested = os.environ.get("LOTSOFNOTES_SIGN_IDENTITY", "").strip().upper()
    if requested:
        candidates &= {requested}
    if len(candidates) != 1:
        raise ValueError("Expected one valid Developer ID Application identity for team 76BJCJ4Q7X. "
                         "Install the matching certificate and key, or select its fingerprint with LOTSOFNOTES_SIGN_IDENTITY.")
    return candidates.pop()


def customize_bundle(app, temporary, archive_hash, identity, developer_id=False):
    signing = ['--timestamp', '--options', 'runtime'] if developer_id else ['--timestamp=none']
    preserve = '--preserve-metadata=entitlements' if developer_id else '--preserve-metadata=entitlements,flags'
    contents = app / 'Contents'
    plist = contents / 'Info.plist'
    info = plistlib.loads(plist.read_bytes())
    info.update(NSMicrophoneUsageDescription='Record voice memos to attach to your notes.',
                CFBundleName=PRODUCT_NAME, CFBundleDisplayName=PRODUCT_NAME,
                CFBundleIdentifier=BUNDLE_ID, CFBundleExecutable=PRODUCT_NAME,
                CFBundleShortVersionString=APP_VERSION, CFBundleVersion=APP_BUILD,
                LSApplicationCategoryType='public.app-category.productivity')
    info.update(build_sparkle.settings())
    build_sparkle.embed(contents, temporary, identity, signing)
    info.pop('CFBundleURLTypes', None)
    if BUNDLE_ID == 'net.lotsofnotes.mac-desktop':
        info['CFBundleURLTypes'] = [dict(CFBundleURLName=BUNDLE_ID + '.clip',
                                         CFBundleTypeRole='Viewer', CFBundleURLSchemes=['lotsofnotes'])]
    info['ElectronAsarIntegrity']['Resources/app.asar']['hash'] = archive_hash
    plist.write_bytes(plistlib.dumps(info))
    (contents / 'MacOS/Joplin').rename(contents / 'MacOS' / PRODUCT_NAME)
    for helper in sorted((contents / 'Frameworks').glob('Joplin Helper*.app')):
        new_helper = helper.with_name(helper.name.replace('Joplin', PRODUCT_NAME, 1))
        helper.rename(new_helper)
        meta = new_helper / 'Contents/Info.plist'
        values = plistlib.loads(meta.read_bytes())
        exe = values['CFBundleExecutable']
        values['CFBundleExecutable'] = exe.replace('Joplin', PRODUCT_NAME, 1)
        (new_helper / 'Contents/MacOS' / exe).rename(new_helper / 'Contents/MacOS' / values['CFBundleExecutable'])
        values['CFBundleIdentifier'] = values['CFBundleIdentifier'].replace('net.cozic.joplin-desktop', BUNDLE_ID)
        values['CFBundleDisplayName'] = values['CFBundleExecutable']
        meta.write_bytes(plistlib.dumps(values))
        run('/usr/bin/codesign', '--force', '--sign', identity, *signing,
            preserve, new_helper)
    for filename, executable in [('privacy-auth.swift', 'LotsPrivacyAuth'),
                                 ('preview-attachment.swift', 'LotsAttachmentPreview')]:
        helper = contents / 'MacOS' / executable
        run('/usr/bin/xcrun', 'swiftc', '-O', '-target', 'arm64-apple-macos12.0',
            '-module-cache-path', temporary / 'swift-module-cache',
            ROOT / 'scripts/runtime' / filename, '-o', helper)
        run('/usr/bin/codesign', '--force', '--sign', identity, *signing, helper)
    # ShipIt waits for processes with the host bundle identifier to quit.
    # The restart panel must have its own identity to survive the replacement.
    progress = contents / 'Helpers/LotsUpdateProgress.app'
    binary = progress / 'Contents/MacOS/LotsUpdateProgress'
    binary.parent.mkdir(parents=True)
    (progress / 'Contents/Info.plist').write_bytes(plistlib.dumps(dict(
        CFBundleIdentifier=BUNDLE_ID + '.update-progress', CFBundleExecutable=binary.name,
        CFBundleName='LotsOfNotes Update', CFBundlePackageType='APPL', LSUIElement=True,
        CFBundleShortVersionString=APP_VERSION, CFBundleVersion=APP_BUILD)))
    run('/usr/bin/xcrun', 'swiftc', '-O', '-target', 'arm64-apple-macos12.0',
        '-module-cache-path', temporary / 'swift-module-cache',
        ROOT / 'scripts/runtime/update-progress.swift', '-o', binary)
    run('/usr/bin/codesign', '--force', '--sign', identity, *signing, progress)
    xps = contents / 'MacOS/LotsXPSPreview'
    run('python3', ROOT / 'scripts/build_xps.py', xps)
    run('/usr/bin/codesign', '--force', '--sign', identity, *signing, xps)
    make_icon(contents / 'Resources/icon.icns', temporary)
    (contents / 'Resources/app-update.yml').unlink(missing_ok=True)
    # Library validation requires Electron and its nested libraries to share a team.
    # Deep signing alone can leave upstream signatures on these files.
    for pattern in ('*.dylib', '*.node'):
        for library in sorted(contents.rglob(pattern)):
            if library.is_file() and not library.is_symlink():
                run('/usr/bin/codesign', '--force', '--sign', identity, *signing,
                    preserve, library)
    # The notarization ticket covers the unmodified upstream binary only.
    (contents / 'CodeResources').unlink(missing_ok=True)
    entitlements = plistlib.loads(subprocess.check_output(
        ['/usr/bin/codesign', '-d', '--entitlements', '-', '--xml', app], stderr=subprocess.DEVNULL))
    entitlements['com.apple.security.device.audio-input'] = True
    permissions = temporary / 'media-entitlements.plist'
    permissions.write_bytes(plistlib.dumps(entitlements))
    run('/usr/bin/codesign', '--force', '--deep', '--sign', identity, *signing, preserve, app)
    run('/usr/bin/codesign', '--force', '--sign', identity, *signing,
        *([] if developer_id else ['--preserve-metadata=flags']), '--entitlements', permissions, app)
    run('/usr/bin/codesign', '--verify', '--deep', '--strict', app)


def build(source, runtime_only, developer_id=False):
    if developer_id and runtime_only:
        raise ValueError("Developer ID signing requires a full app build.")
    identity = developer_id_identity() if developer_id else None
    dist = ROOT / 'dist'
    if developer_id:
        dist = dist / 'developer-id'
    dist.mkdir(parents=True, exist_ok=True)
    destination = dist / ('RuntimeTest.app' if runtime_only else MAC_NAME + '.app')
    if destination.exists():
        plist = destination / 'Contents/Info.plist'
        if not plist.is_file() or plistlib.loads(plist.read_bytes()).get('CFBundleIdentifier') != BUNDLE_ID:
            raise ValueError(f"Refusing to replace an unrelated app at {destination}.")
    with tempfile.TemporaryDirectory(prefix='.mac-build-', dir=dist) as temporary_name:
        temporary = Path(temporary_name)
        if not developer_id:
            identity = signing_identity(destination, temporary)
        app = temporary / (MAC_NAME + '.app')
        source_asar = source / 'Contents/Resources/app.asar'
        with source_asar.open('rb') as upstream:
            archive = Archive(upstream)
            add_changes(archive, runtime_only, developer_id)
            # ditto preserves framework symlinks and code signature metadata.
            run('/usr/bin/ditto', source, app)
            asar = app / 'Contents/Resources/app.asar'
            archive_hash = archive.write(asar)
        trim_ocr_copies(app / 'Contents/Resources')
        customize_bundle(app, temporary, archive_hash, identity, developer_id)
        if developer_id:
            details = subprocess.check_output(
                ['/usr/bin/codesign', '-dvvv', app], stderr=subprocess.STDOUT, text=True)
            if not all(marker in details for marker in (
                    'TeamIdentifier=76BJCJ4Q7X', 'Authority=Developer ID Application:',
                    'Timestamp=', '(runtime)')):
                raise ValueError("Expected a timestamped, hardened Developer ID Application signature.")
        if not runtime_only:
            environment = dict(os.environ, ELECTRON_RUN_AS_NODE='1')
            executable = app / 'Contents/MacOS' / PRODUCT_NAME
            for source_js in sorted((ROOT / 'app').glob('*.js')) + sorted((ROOT / 'scripts/runtime').glob('*.js')):
                result = subprocess.run([executable, '--check', source_js], env=environment, capture_output=True)
                if result.returncode != 0:
                    raise ValueError(f"JavaScript syntax check failed for {source_js.name}:\n{result.stderr.decode()}")
        if not developer_id and not runtime_only and identity != '-':
            saved = ROOT / '.build' / 'mac-signing-identity'
            saved.parent.mkdir(exist_ok=True)
            pending = temporary / 'identity'
            pending.write_text(identity + '\n')
            pending.replace(saved)
        backup = temporary / 'previous.app'
        if destination.exists():
            destination.rename(backup)
        try:
            app.rename(destination)
        except OSError:
            if backup.exists():
                backup.rename(destination)
            raise
    print(destination)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--joplin', type=Path, default=Path('/Applications/Joplin.app'))
    parser.add_argument('--runtime-only', action='store_true', help=argparse.SUPPRESS)
    parser.add_argument('--developer-id', action='store_true',
                        help='Sign a separate hardened, timestamped app in dist/developer-id without uploading it.')
    args = parser.parse_args()
    build(args.joplin, args.runtime_only, args.developer_id)
