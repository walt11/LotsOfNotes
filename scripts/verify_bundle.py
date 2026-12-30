"""Check signed release assets and optionally emit a machine-readable build manifest."""
import argparse
import build_sparkle
import hashlib
import json
from pathlib import Path
import plistlib
import re
import struct
import subprocess
import tempfile

from build_mac import APP_VERSION, APP_BUILD, BUNDLE_ID, EXPECTED_HEADER, VERSION

ROOT = Path(__file__).resolve().parents[1]


def check_app(app, identifier, version, build, desktop=False):
    location = app / 'Contents' if desktop else app
    info = plistlib.loads((location / 'Info.plist').read_bytes())
    expected = {'CFBundleIdentifier': identifier, 'CFBundleShortVersionString': version,
                'CFBundleVersion': build,
                'CFBundleDisplayName': 'LotsOfNotes Widgets' if identifier.endswith('.widget') else 'LotsOfNotes'}
    if desktop:
        expected.update(CFBundleName='LotsOfNotes', CFBundleExecutable='LotsOfNotes')
    for key, value in expected.items():
        if info.get(key) != value:
            raise ValueError(f'{app.name} has an unexpected {key}. Expected {value}.')
    subprocess.run(['/usr/bin/codesign', '--verify', '--deep', '--strict', app], check=True)
    return info


def sha(data):
    return hashlib.sha256(data).hexdigest()


def check_developer_id(app):
    # Check the signing policy separately from notarization. These builds
    # remain local until a specific release has been approved.
    requirement = ('anchor apple generic and certificate leaf[subject.OU] = "76BJCJ4Q7X" '
                   'and certificate leaf[field.1.2.840.113635.100.6.1.13] exists')
    subprocess.run(['/usr/bin/codesign', '--verify', '--strict', '-R', '=' + requirement, app], check=True)
    details = subprocess.check_output(['/usr/bin/codesign', '-dvvv', app],
                                      stderr=subprocess.STDOUT, text=True)
    if 'Timestamp=' not in details or '(runtime)' not in details:
        raise ValueError('Missing secure timestamp or hardened runtime.')


def desktop_assets(developer_id=False):
    directory = ROOT / 'dist'
    if developer_id:
        directory /= 'developer-id'
    app = directory / 'LotsOfNotes.app'
    info = check_app(app, BUNDLE_ID, APP_VERSION, APP_BUILD, desktop=True)
    if any(info.get(k) != v for k,v in build_sparkle.settings().items()):
        raise ValueError('Unexpected Sparkle trust or scheduling settings')
    for name in ['Sparkle.framework', 'LotsUpdates.node']:
        subprocess.run(['codesign','--verify','--strict','--deep',app/'Contents/Frameworks'/name],check=True)
    if developer_id:
        check_developer_id(app)
    icon = app / 'Contents/Resources' / info['CFBundleIconFile']
    with tempfile.TemporaryDirectory() as temporary:
        rasters = Path(temporary) / 'decoded.iconset'
        subprocess.run(['/usr/bin/iconutil', '-c', 'iconset', icon, '-o', rasters], check=True)
        subprocess.run(['/usr/bin/xcrun', 'swift', ROOT / 'scripts/verify_icon.swift',
                        ROOT / 'assets/Logo.png', icon, rasters], check=True)
    paths = [p for p in (ROOT / 'app').rglob('*') if p.is_file() and not p.name.startswith('.')]
    paths.extend((ROOT / 'scripts/runtime').glob('*.js'))
    paths.append(ROOT / 'scripts/runtime/stable-public.pem')
    writer_vendor = ROOT / 'ios/LotsOfNotes/Editor/Vendor'
    paths.extend(writer_vendor / name for name in ('marked.min.js','Editor-Licenses.txt'))
    hashes = {}
    with (app / 'Contents/Resources/app.asar').open('rb') as archive:
        tag, size, _, length = struct.unpack('<4I', archive.read(16))
        header = archive.read(length)
        if tag != 4 or sha(header) != info['ElectronAsarIntegrity']['Resources/app.asar']['hash']:
            raise ValueError('The packaged resource index does not match the signed bundle.')
        files = json.loads(header)['files']
        def packed(tree):
            for name, item in tree.items():
                if 'files' in item:
                    yield from packed(item['files'])
                elif 'offset' in item and item['size']:
                    yield int(item['offset']), name, item
        end = 0
        seen = {}
        for start, name, item in sorted(packed(files), key=lambda e:e[0]):
            expected = item.get('integrity', {}).get('hash')
            if start in seen:
                if not expected or seen[start] != (item['size'], expected):
                    raise ValueError(f'Conflicting packed range for {name}')
                continue
            if start != end or name.endswith('.map'):
                raise ValueError(f'Unexpected ASAR layout at {name}')
            archive.seek(8 + size + start)
            data = archive.read(item['size'])
            if len(data) != item['size'] or (expected and sha(data) != expected):
                raise ValueError(f'Corrupt packed file {name}')
            seen[start] = (item['size'], expected)
            end += item['size']
        if archive.seek(0, 2) != 8 + size + end:
            raise ValueError('Unreferenced trailing data in ASAR')
        entries = files['lots']
        config = entries['files']['mac-version.json']
        archive.seek(8 + size + int(config['offset']))
        if json.loads(archive.read(config['size'])) != dict(version=APP_VERSION, build=int(APP_BUILD), distribution=developer_id, sparkle=True):
            raise ValueError('Incorrect stable updater configuration')
        for path in sorted(paths):
            entry = entries
            relative = path.relative_to(ROOT / 'app') if path.is_relative_to(ROOT / 'app') else Path(path.name)
            if path.parent == writer_vendor:
                relative = Path('vendor') / path.name
            for part in relative.parts:
                entry = entry['files'][part]
            archive.seek(8 + size + int(entry['offset']))
            packaged = archive.read(entry['size'])
            if packaged != path.read_bytes() or sha(packaged) != entry['integrity']['hash']:
                raise ValueError(f'Packaged asset differs from source: {relative}')
            hashes[str(path.relative_to(ROOT))] = sha(packaged)
    return {'version': APP_VERSION, 'build': APP_BUILD, 'joplin': VERSION,
            'upstreamHeaderSHA256': EXPECTED_HEADER, 'assets': hashes}


def mobile_assets(app, expected_build=None):
    project = (ROOT / 'ios/project.yml').read_text()
    def setting(key):
        match = re.search(r'^\s*' + key + r':\s*"([^"]+)"', project, re.M)
        if not match:
            raise ValueError(f'Missing iOS setting {key}')
        return match.group(1)
    version, build = setting('MARKETING_VERSION'), expected_build or setting('CURRENT_PROJECT_VERSION')
    identifier = 'net.lotsofnotes.ios'
    check_app(app, identifier, version, build)
    for name, suffix in [('NotesShare', 'share'), ('NotesWidget', 'widget')]:
        check_app(app / 'PlugIns' / (name + '.appex'), identifier + '.' + suffix, version, build)
    # Xcode flattens individual resources, including app/vendor, into the app root.
    paths = [ROOT / 'app' / name for name in re.findall(
        r'^\s*- path: \.\./app/((?:[\w-]+/)*[\w.-]+\.(?:js|css|txt))\s*$', project, re.M)]
    suffixes = ('.html', '.css', '.js', '.txt')
    paths.extend(p for p in (ROOT / 'ios/LotsOfNotes/Editor').rglob('*')
                 if p.suffix in suffixes)
    expected = {p.name for p in paths}
    shipped = {p.name for p in app.iterdir() if p.suffix in suffixes}
    if len(paths) != len(expected) or expected != shipped:
        raise ValueError(f'Unexpected or missing mobile files: {sorted(expected ^ shipped)}')
    hashes = {}
    for path in sorted(paths):
        packaged = (app / path.name).read_bytes()
        if packaged != path.read_bytes():
            raise ValueError(f'Mobile asset differs from source: {path.name}')
        hashes[str(path.relative_to(ROOT))] = sha(packaged)
    covers = ROOT / 'app/covers'
    designs = {path.name for path in covers.glob('*.webp')}
    if len(designs) != 48 or designs != {path.name for path in (app / 'covers').glob('*.webp')}:
        raise ValueError('Unexpected or missing iOS notebook covers.')
    for name in sorted(designs):
        path = covers / name
        packaged = (app / 'covers' / name).read_bytes()
        if packaged != path.read_bytes():
            raise ValueError(f'Mobile cover differs from source: {name}')
        hashes[str(path.relative_to(ROOT))] = sha(packaged)
    return {'version': version, 'build': build, 'assets': hashes}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--developer-id', action='store_true',
                        help='Verify the separate Developer ID build and its distribution signature.')
    parser.add_argument('--ios-app', type=Path, help='Also verify a signed iOS release app and both extensions.')
    parser.add_argument('--ios-build', help='Expected build number when packaging overrides CURRENT_PROJECT_VERSION.')
    parser.add_argument('--manifest', type=Path, help='Create a JSON file of verified versions and asset hashes.')
    args = parser.parse_args()
    if args.ios_build is not None and (not args.ios_app or not re.fullmatch(r'[1-9][0-9]*', args.ios_build)):
        parser.error('--ios-build requires --ios-app and a positive integer build number')
    release = {'macOS': desktop_assets(args.developer_id)}
    if args.ios_app:
        release['iOS'] = mobile_assets(args.ios_app, args.ios_build)
    for platform, data in release.items():
        print(f"Verified {platform} build {data['build']}, local signatures and {len(data['assets'])} packaged files.")
    if args.manifest:
        with args.manifest.open('x') as output:
            json.dump(release, output, sort_keys=True, indent=2)
            output.write('\n')


if __name__ == '__main__':
    main()
