"""Check the packaged APK without starting the Android runtime."""
import re
import sys
from pathlib import Path
from zipfile import ZipFile

with ZipFile(sys.argv[1]) as apk:
    files = set(apk.namelist())
    assert {'AndroidManifest.xml', 'classes.dex', 'resources.arsc'} <= files
    for icon in ("logo", "notebook_background", "notebook_foreground", "notebook_monochrome"):
        assert f"res/drawable/{icon}.xml" in files, icon
    assert not any(name.endswith("/logo.png") for name in files)
    css = apk.read('assets/mobile.css').decode()
    assert css.lstrip().startswith(':root {') and '#sheet .version' in css and '.conflictShortcut' in css
    assert css.count('{') == css.count('}') and 'use strict' not in css
    assets = {name[7:] for name in files if name.startswith('assets/')}
    html = apk.read('assets/index.html').decode()
    refs = re.findall(r'(?:href|src)="([^"]+)"', html)
    assert all(ref in assets for ref in refs)
    assert "default-src 'none'" in html and "script-src 'self'" in html
    assert not any(name.endswith(('.jks', '.key', '.p8', '.env', '.db')) for name in files)
    ios = Path('ios/LotsOfNotes/Editor')
    paths = [*Path('android/web').glob('*'), *ios.glob('PhoneWriter.*'), *ios.joinpath('Vendor').glob('*'),
             *Path('app/vendor').glob('*'), Path('app/privacy-policy.txt')]
    paths += [Path('app') / ref for ref in refs if (Path('app') / ref).is_file() and ref != 'portable.js']
    assert Path('android/web/shell.html').read_text() in html
    import json
    assert json.dumps(Path('app/privacy-policy.txt').read_text()) in apk.read('assets/config.js').decode()
    assert len([n for n in assets if n.startswith('covers/')]) == 48
    for path in paths:
        if path.name in ('shell.html','privacy-policy.txt'): continue
        assert apk.read('assets/' + path.name) == path.read_bytes(), path
    used = set(re.findall(r"'covers/' \+ key \+ '([.]\w+)'", apk.read('assets/mobile.js').decode()))
    assert used == {Path(n).suffix for n in assets if n.startswith('covers/')}, used
    for cover in Path('app/covers').glob('*.webp'):
        assert apk.read('assets/covers/' + cover.name) == cover.read_bytes(), cover
    print('Verified Android assets, iOS writer, shared editor, licenses and notebook covers.')
