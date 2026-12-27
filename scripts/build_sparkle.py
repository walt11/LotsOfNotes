"""Install the pinned Sparkle binary and its main-process Node-API adapter."""
import base64
import hashlib
import os
from pathlib import Path
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
VERSION = '2.11.1'
DIGEST = 'd1ab0b72bb04127d1bc3c530a65521a69399149c772d18937e4b5a18a73ade98'
FEED = 'https://github.com/walt11/LotsOfNotes/releases/latest/download/appcast.xml'


def settings():
    data = subprocess.check_output(['openssl', 'pkey', '-pubin', '-in',
        ROOT/'scripts/runtime/stable-public.pem', '-outform', 'DER'])
    if len(data) != 44 or data[:-32].hex() != '302a300506032b6570032100':
        raise ValueError('Invalid update public key')
    return dict(SUFeedURL=FEED, SUPublicEDKey=base64.b64encode(data[-32:]).decode(),
                SURequireSignedFeed=True, SURequireFeedBundleIdentifier=True,
                SUVerifyUpdateBeforeExtraction=True, SUScheduledCheckInterval=86400,
                SUEnableAutomaticChecks=True, SUAllowsAutomaticUpdates=True)


def embed(contents, temporary, identity, signing):
    def run(*args):
        subprocess.run(args, check=True)
    cache = ROOT/'.build/sparkle'
    cache.mkdir(exist_ok=True, parents=True)
    archive = cache/'sparkle.tar.xz'
    if not archive.exists():
        url = f'https://github.com/sparkle-project/Sparkle/releases/download/{VERSION}/Sparkle-{VERSION}.tar.xz'
        run('curl', '-fsSL', '--proto', '=https', '--proto-redir', '=https',
            '--retry', '3', url, '-o', temporary/'sparkle.tar.xz')
        shutil.copyfile(temporary/'sparkle.tar.xz', archive)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != DIGEST:
        raise ValueError('Unexpected Sparkle archive')
    run('tar', '-xf', archive, '-C', temporary, './Sparkle.framework', './LICENSE')
    frameworks = contents/'Frameworks'
    framework = frameworks/'Sparkle.framework'
    run('ditto', temporary/'Sparkle.framework', framework)
    shutil.copyfile(temporary/'LICENSE', contents/'Resources/Sparkle-LICENSE.txt')
    headers = Path(os.environ.get('NODE_INCLUDE_DIR', Path(shutil.which('node')).resolve().parents[1]/'include/node'))
    run('xcrun', 'clang', '-fobjc-arc', '-arch', 'arm64', '-mmacosx-version-min=12.0',
        '-bundle', '-undefined', 'dynamic_lookup', '-I', headers, '-F', frameworks,
        '-framework', 'AppKit', '-framework', 'Sparkle', '-Wl,-rpath,@loader_path',
        ROOT/'scripts/runtime/sparkle.m', '-o', frameworks/'LotsUpdates.node')
    version = framework/'Versions/B'
    for obj in [version/'Autoupdate', *sorted((version/'XPCServices').glob('*.xpc')),
                version/'Updater.app', framework]:
        run('/usr/bin/codesign', '--force', '--sign', identity, *signing, obj)
