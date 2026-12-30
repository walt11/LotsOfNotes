"""Run synthetic, read-only project diagnostics from the LotsOfNotes source root."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

BUNDLE = Path(__file__).resolve().parent
ROOT = Path.cwd()
IOS = ROOT / "ios/LotsOfNotes"


def part(src, left, right):
    start = src.index(left)
    return src[start:src.index(right, start)]


def run(args, tmp):
    p = subprocess.run(args, cwd=ROOT, env={**os.environ, "TMPDIR": str(tmp)},
                       text=True, capture_output=True, timeout=240)
    if p.returncode:
        raise RuntimeError(p.stdout + p.stderr)
    return p.stdout.strip()


def browser(tmp):
    src = (ROOT / "ios/Tests/EditorWebKitChecks.js").read_text()
    src = src.replace("'ios/LotsOfNotes/Editor/PhoneWriter.js'", "'ios/LotsOfNotes/Editor/PhoneWriter.js','tests/attachment-tail-browser.js','tests/code-block-browser.js','tests/checklist-return-browser.js','tests/table-edit-browser.js','tests/attachments-browser.js'")
    start = src.index("    execute(`(async()=>{")
    end = src.index("    const until", start)
    js = (BUNDLE / "editor.js").read_text()
    case = "(async()=>{\n" + js + "\n})().catch(e=>window.testResult='ERROR '+String(e));"
    path = tmp / "webkit.js"
    path.write_text(src[:start] + "    execute(" + json.dumps(case) + ");\n" + src[end:])
    result = run(["osascript", "-l", "JavaScript", path], tmp)
    print("WebKit observations")
    print(json.dumps(json.loads(result.split("PASS: ", 1)[1]), indent=2))


def swift(tmp):
    # Reuse the project's URLProtocol double. Never instantiate the real network client.
    original = (ROOT / "ios/Tests/JoplinProtocolChecks.swift").read_text()
    fixture = original[:original.index("  @MainActor private final class FixtureStore")]
    selection = part((IOS/"UI/LibraryView.swift").read_text(), "    func activeNotebook(", "    func newNote(")
    fixture += "\nstruct Selection { let scope: LibraryScope\n" + selection + "}\n"
    path = tmp / "Review.swift"
    path.write_text(fixture + (BUNDLE / "sync.swift").read_text() + "\n#endif\n")
    shutil.copyfile(IOS / "Editor/Vendor/marked.min.js", tmp / "marked.min.js")
    run(["swiftc", "-parse-as-library", "-swift-version", "5", "-D", "JOPLIN_PROTOCOL_CHECKS",
         "-module-cache-path", tmp/"modules", *sorted((IOS/"Sync").glob("*.swift")),
         IOS/"Encryption/JoplinE2EE.swift", *sorted((IOS/"Model").glob("*.swift")),
         IOS/"Integrations/CaptureRoute.swift", IOS/"Integrations/WidgetNotes.swift", IOS/"UI/LibraryCatalog.swift", path, "-o", tmp/"probe"], tmp)
    print("Swift and SQLite observations")
    print(run([tmp / "probe"], tmp))


def desktop(tmp):
    src = (ROOT / "tests/joplin-backend.cjs").read_text()
    head = src[:src.index("async function verifyEditor(")]
    # The generated script lives in a disposable directory. Resolve imports
    # (including require.resolve) and hook paths beside the original fixture.
    head = """'use strict';
__dirname = require('node:path').resolve('tests');
require = require('node:module').createRequire(__dirname + '/joplin-backend.cjs');
""" + head
    helpers = (ROOT/"tests/library-state.cjs").read_text()
    head += """\nconst vm = require('node:vm');
const source = fs.readFileSync("app/library-state.js","utf8");\n"""
    head += part(helpers, "class Storage {", "function note(")
    head += part((ROOT/"app/account.js").read_text(), "    function serverAddress(", "    function account(")
    expr = part((ROOT/"app/app.js").read_text(), "  function accessibleDrafts(", "  async function recover(")
    case = (BUNDLE / "desktop.cjs").read_text().replace("/* recovery filter */", expr)
    path = tmp / "mac.cjs"
    path.write_text(head + case)
    print("Mac Joplin observations")
    print(run(["node", path], tmp))


def benchmark(tmp):
    run(["swiftc", "-O", "-parse-as-library", "-swift-version", "5",
         "-module-cache-path", tmp/"modules", IOS/"Sync/JoplinItem.swift",
         *sorted((IOS/"Model").glob("*.swift")), BUNDLE/"bench.swift", "-o", tmp/"bench"], tmp)
    print("Local timing observations")
    print(run([tmp / "bench"], tmp))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", nargs="?", default="all", choices=("all","swift","browser","desktop","benchmark"))
    mode = parser.parse_args().mode
    if not (IOS / "Sync/JoplinSync.swift").is_file():
        parser.error("Run this from the LotsOfNotes project root.")
    failures = []
    for group in (swift, browser, desktop, benchmark):
        if mode not in ("all", group.__name__):
            continue
        with tempfile.TemporaryDirectory(prefix="lon-review-") as temp:
            try:
                group(Path(temp))
            except Exception as exc:
                failures.append(group.__name__)
                print("Diagnostic run error in", group.__name__, str(exc)[-1800:])
    if failures:
        raise SystemExit("Could not complete " + ", ".join(failures))
