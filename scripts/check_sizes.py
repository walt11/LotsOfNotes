#!/usr/bin/env python3
"""Check distribution payload growth locally after building the requested platforms."""
import argparse
from pathlib import Path
from zipfile import ZipFile

MIB = 1024 * 1024


def size(path):
    if not path.exists():
        raise FileNotFoundError(path)
    if path.is_file():
        return path.stat().st_size
    return sum(f.stat().st_size for f in path.rglob('*') if f.is_file() and not f.is_symlink())


def check(label, measured, limit):
    print(f'{label}: {measured / MIB:.2f} MiB (budget {limit} MiB)')
    if measured > limit * MIB:
        raise ValueError(f'Review the increase in {label} before distribution')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mac', type=Path, help='Local or distribution Mac .app')
    parser.add_argument('--ios', type=Path, help='Stripped, device Release .app')
    parser.add_argument('--android', type=Path, help='Signed APK')
    args = parser.parse_args()
    artwork = Path(__file__).resolve().parents[1] / 'app/covers'
    if len(list(artwork.glob('*.webp'))) != 48:
        raise ValueError('Check notebook artwork inventory')
    check('Built-in artwork', size(artwork), 2.1)
    if args.mac:
        check('Mac bundle', size(args.mac), 590)
        resources = args.mac / 'Contents/Resources'
        check('Mac ASAR', size(resources / 'app.asar'), 198)
        check('Offline OCR', size(resources / 'build/tesseract.js-core'), 28)
    if args.ios:
        check('iOS Release bundle', size(args.ios), 12)
        check('iOS executable', size(args.ios / 'LotsOfNotes'), 5)
        check('iOS extensions', size(args.ios / 'PlugIns'), 1)
    if args.android:
        check('Android APK', size(args.android), 2.7)
        with ZipFile(args.android) as apk:
            check('Android artwork', sum(f.compress_size for f in apk.infolist()
                                          if f.filename.startswith('assets/covers/')), 2.1)


if __name__ == '__main__':
    main()
