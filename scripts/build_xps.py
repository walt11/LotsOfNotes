#!/usr/bin/env python3
"""Build the standalone, offline arm64 XPS-to-PNG filter. No Python on the receiving Mac."""
# SPDX-License-Identifier: AGPL-3.0-or-later
import hashlib
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

VERSION = "1.28.7"
URL = f"https://mupdf.com/downloads/archive/mupdf-{VERSION}-source.tar.gz"
DIGEST = "4052527c5064dc15033f8c2d842665afd409be520c9f52945ef703e5dec9d3ea"
CACHE = Path.home() / "Library/Caches/LotsOfNotes" / f"mupdf-{VERSION}-arm64"
FLAGS = "-mmacosx-version-min=12.0 -DFZ_ENABLE_JS=0 -DFZ_ENABLE_HYPHEN=0"


def build(destination):
    CACHE.mkdir(parents=True, exist_ok=True)
    source = CACHE / "src"
    if not source.exists():
        with tempfile.TemporaryDirectory(dir=CACHE) as temp:
            archive = Path(temp) / "source.tar.gz"
            subprocess.run(["/usr/bin/curl", "--proto", "=https", "--proto-redir", "=https",
                            "-fsSL", "--retry", "2", URL, "-o", archive], check=True)
            if hashlib.sha256(archive.read_bytes()).hexdigest() != DIGEST:
                raise ValueError("Unexpected MuPDF source digest")
            tree = Path(temp) / "src"
            tree.mkdir()
            subprocess.run(["/usr/bin/tar", "xzf", archive, "-C", tree, "--strip-components", "1"], check=True)
            tree.rename(source)
    subprocess.run(["/usr/bin/make", "-j3", "libs", "build=release", "HAVE_X11=no", "HAVE_GLUT=no",
                    "HAVE_CURL=no", "HAVE_TESSERACT=no", "HAVE_LEPTONICA=no", "HAVE_ZXINGCPP=no",
                    "XCFLAGS=" + FLAGS], cwd=source, check=True)
    wrapper = Path(__file__).resolve().parent / "runtime/xps-preview.c"
    subprocess.run(["/usr/bin/xcrun", "clang", "-arch", "arm64", "-O2", *FLAGS.split(),
                    "-Iinclude", wrapper, "-Lbuild/release", "-lmupdf", "-lmupdf-third", "-lc++",
                    "-Wl,-dead_strip", "-Wl,-x", "-o", destination.resolve()], cwd=source, check=True)
    notices = destination.parent.parent / "Resources/XPS"
    notices.mkdir(parents=True, exist_ok=True)
    for path in [source / "COPYING", source / "README", wrapper, Path(__file__).resolve()]:
        shutil.copyfile(path, notices / path.name)
    (notices / "SOURCE.txt").write_text(
        f"LotsXPSPreview uses MuPDF {VERSION} by Artifex Software, Inc.\n"
        f"Unmodified source including bundled dependencies: {URL}\nSHA-256: {DIGEST}\n"
        "See COPYING for the GNU Affero General Public License. The filter source and build script are included.\n"
        "To rebuild on Apple Silicon, place xps-preview.c in runtime/ beside build_xps.py, then run\n"
        "mkdir -p Contents/MacOS && python3 build_xps.py Contents/MacOS/LotsXPSPreview\n")


if __name__ == "__main__":
    build(Path(sys.argv[1]))
