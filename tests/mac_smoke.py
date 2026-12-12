#!/usr/bin/env python3
"""Exercise the packaged Mac app in an isolated, throwaway Joplin profile."""

import argparse
import contextlib
import json
import os
from pathlib import Path
import plistlib
import select
import signal
import sqlite3
import subprocess
import sys
import tempfile
import time


ROOT = Path(__file__).resolve().parents[1]
# Attach two anonymous pipes as Chromium's fd 3 / 4. No debug port is exposed.
BOOTSTRAP = """
import fcntl, os, sys
read_fd, write_fd = map(int, sys.argv[1:3])
write_copy = fcntl.fcntl(write_fd, fcntl.F_DUPFD, 10)
os.dup2(read_fd, 3, inheritable=True)
os.dup2(write_copy, 4, inheritable=True)
for fd in {read_fd, write_fd, write_copy} - {3, 4}:
    os.close(fd)
os.execv(sys.argv[3], sys.argv[3:])
"""


class Browser:
    def __init__(self, executable, directory, logfile):
        browser_read, self.send_fd = os.pipe()
        self.read_fd, browser_write = os.pipe()
        env = dict(os.environ, LOTSOFNOTES_TEST_HOME=str(directory))
        try:
            self.process = subprocess.Popen(
                [sys.executable, "-c", BOOTSTRAP, str(browser_read),
                 str(browser_write), str(executable), "--remote-debugging-pipe"],
                env=env, stdout=logfile, stderr=logfile, stdin=subprocess.DEVNULL,
                pass_fds=(browser_read, browser_write), start_new_session=True,
            )
        finally:
            os.close(browser_read)
            os.close(browser_write)
        self.message_id = 0
        self.buffer = b""
        self.session = None

    def command(self, method, params=None, session=None, timeout=15):
        self.message_id += 1
        request = {"id": self.message_id, "method": method, "params": params or {}}
        if session:
            request["sessionId"] = session
        os.write(self.send_fd, json.dumps(request).encode() + b"\0")
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if b"\0" not in self.buffer:
                remaining = max(0, deadline - time.monotonic())
                if not select.select([self.read_fd], [], [], remaining)[0]:
                    break
                part = os.read(self.read_fd, 65536)
                if not part:
                    raise RuntimeError(f"App closed its debug pipe (exit {self.process.poll()})")
                self.buffer += part
                continue
            message, self.buffer = self.buffer.split(b"\0", 1)
            entry = json.loads(message)
            if entry.get("id") != self.message_id:
                continue
            if "error" in entry:
                raise RuntimeError(f"{method}: {entry['error']}")
            return entry.get("result", {})
        raise TimeoutError(method)

    def js(self, expression, timeout=15):
        response = self.command("Runtime.evaluate", {
            "expression": expression, "returnByValue": True, "awaitPromise": True,
            "userGesture": True,
        }, session=self.session, timeout=timeout)
        if response.get("exceptionDetails"):
            raise RuntimeError(response["exceptionDetails"].get("exception", {}).get(
                "description", response["exceptionDetails"]["text"]))
        return response["result"].get("value")

    def connect(self):
        sessions = {}
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            for page in self.command("Target.getTargets")["targetInfos"]:
                if page["type"] != "page":
                    continue
                target = page["targetId"]
                if target not in sessions:
                    sessions[target] = self.command("Target.attachToTarget", {
                        "targetId": target, "flatten": True,
                    })["sessionId"]
                self.session = sessions[target]
                if self.js("document.querySelector('#lots-app')?.dataset.ready === 'true'"):
                    return
            time.sleep(0.2)
        raise TimeoutError("The writing interface did not open")

    def wait(self, predicate, description, timeout=12):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if self.js(predicate):
                return
            time.sleep(0.15)
        raise AssertionError(description)

    def click(self, selector):
        query = f"document.querySelector({json.dumps(selector)})"
        self.wait(f"Boolean({query}?.getClientRects().length && !{query}.disabled)",
                  f"Unavailable control: {selector}")
        position = self.js(f"""(() => {{
            const el = {query};
            el.scrollIntoView({{block:'nearest', inline:'nearest'}});
            const box = el.getBoundingClientRect();
            return {{x:box.x + box.width / 2, y:box.y + box.height / 2}};
        }})()""")
        for phase in ("mousePressed", "mouseReleased"):
            self.command("Input.dispatchMouseEvent", {
                "type": phase, **position, "button": "left", "clickCount": 1,
            }, session=self.session)

    def set_text(self, selector, text):
        """Select existing contents and type through the embedded Chromium editor."""
        escaped = json.dumps(selector)
        self.wait(f"Boolean(document.querySelector({escaped})?.getClientRects().length)",
                  f"Cannot type into {selector}")
        self.js(f"""(() => {{
            const el = document.querySelector({escaped});
            el.focus();
            if (typeof el.select === 'function') el.select();
            else {{
                const range = document.createRange();
                range.selectNodeContents(el);
                const selection = getSelection();
                selection.removeAllRanges();
                selection.addRange(range);
            }}
        }})()""")
        self.command("Input.insertText", {"text": text}, session=self.session)

    def close(self):
        try:
            if self.process.poll() is None:
                try:
                    self.command("Browser.close", timeout=3)
                except (OSError, RuntimeError, TimeoutError):
                    pass
                try:
                    self.process.wait(4)
                except subprocess.TimeoutExpired:
                    os.killpg(self.process.pid, signal.SIGTERM)
                    try:
                        self.process.wait(4)
                    except subprocess.TimeoutExpired:
                        os.killpg(self.process.pid, signal.SIGKILL)
                        self.process.wait(4)
        finally:
            os.close(self.send_fd)
            os.close(self.read_fd)


@contextlib.contextmanager
def launch(executable, profile):
    with tempfile.TemporaryFile() as log:
        driver = Browser(executable, profile, log)
        try:
            driver.connect()
            yield driver
        except Exception:
            log.seek(0)
            tail = log.read().decode(errors="replace").splitlines()[-12:]
            print("Disposable app log:", *tail, sep="\n", file=sys.stderr)
            raise
        finally:
            driver.close()


def assert_workspace(driver):
    driver.wait("""(() => {
        const shell = document.querySelector('#lots-app');
        const upstream = document.querySelector('#react-root');
        return shell?.getClientRects().length && upstream &&
            (upstream.hidden || !upstream.getClientRects().length ||
             getComputedStyle(upstream).visibility === 'hidden');
    })()""", "The stock workspace is visible or the custom shell is missing")


def persisted_note(profile, title):
    database = profile / "profile/database.sqlite"
    with contextlib.closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
        return db.execute("SELECT id, markup_language, body FROM notes WHERE title = ?",
                          (title,)).fetchone()


def check_import_fidelity(driver):
    """Use a temporary editor mount. Nothing is written to the user's notebooks."""
    script = (ROOT / "tests/edit-in-place-browser.js").read_text()
    print(driver.js(script + "\nrunEditInPlaceBrowserRegression(false)"))


def exercise(app, profile):
    note_title = "Packing list for a rainy hike"
    body = "Remember the map and waterproof matches."
    title_selector = '.lon-editor [aria-label="Note title"]'
    body_selector = '.lon-editor [aria-label="Note contents"]'
    search = 'input[data-action="search"]'
    note_visible = f"Array.from(document.querySelectorAll('.ln-row')).some(x => x.innerText.includes({json.dumps(note_title)}))"
    formatted = """(() => {
        const body = document.querySelector('.lon-rich');
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            const node = walker.currentNode;
            if (node.textContent.includes('waterproof') &&
                Number(getComputedStyle(node.parentElement).fontWeight) >= 600) return true;
        }
        return false;
    })()"""

    with launch(app, profile) as driver:
        assert_workspace(driver)
        check_import_fidelity(driver)
        single_default = """(async () => {
            const books = (await window.notesAPI.snapshot()).notebooks;
            return books.length === 1 && books[0].title === 'My Notebook';
        })()"""
        driver.wait(single_default, "The new profile did not open with a single default notebook")
        driver.click('[data-action="all"]')
        driver.click('[data-action="new-note"]')
        driver.set_text(title_selector, note_title)
        driver.set_text(body_selector, body)
        driver.wait(note_visible, "The new note did not appear in the note list")
        driver.wait(single_default, "Creating the first note unexpectedly created another default notebook")
        driver.js("""(() => {
            const body = document.querySelector('.lon-rich');
            const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
                const offset = walker.currentNode.textContent.indexOf('waterproof');
                if (offset < 0) continue;
                const range = document.createRange();
                range.setStart(walker.currentNode, offset);
                range.setEnd(walker.currentNode, offset + 'waterproof'.length);
                const selection = getSelection();
                selection.removeAllRanges();
                selection.addRange(range);
                return;
            }
            throw Error('Sample text is missing from the visual writing area');
        })()""")
        driver.click('.lon-editor [data-writer-action="bold"]')
        driver.wait(formatted, "Applying Bold did not visually format the selected word")
        driver.wait("""!document.querySelector('#lots-app [aria-label="Markdown source"]')""",
                    "A source editor was exposed")
        driver.click('[data-action="find"]')
        driver.set_text('.ln-find input', 'matches')
        driver.click('[data-action="find-next"]')
        driver.wait("getSelection().toString() === 'matches'",
                    "Find in note did not select text in the writing surface")
        driver.click('[data-action="close-find"]')
        driver.click('[data-action="star"]')
        driver.click('[data-action="quick"]')
        driver.wait(note_visible, "The starred note did not appear in Quick Access")
        driver.click('[data-action="shelf"]')
        driver.wait("document.querySelector('.ln-shelf .ln-book-grid [data-book-id]')?.getClientRects().length",
                    "The notebook gallery did not open")
        driver.click('.ln-shelf .ln-book-grid [data-book-id]')
        driver.click('[data-action="all"]')
        driver.set_text(search, "rainy hike")
        driver.wait(note_visible, "Search did not find the title")
        driver.set_text(search, "Nothing matches this search 42")
        driver.wait("document.querySelectorAll('.ln-row').length === 0",
                    "Search did not exclude unrelated notes")
        driver.click('[data-action="settings"]')
        driver.click('[data-open="sync-settings"]')
        sheet = '.la-sheet[role="dialog"][aria-label="Sync settings"]'
        driver.wait(f"document.querySelector({json.dumps(sheet)})?.getClientRects().length",
                    "Sync settings did not open in the custom sheet")
        assert_workspace(driver)
        driver.click(sheet + ' [aria-label="Close sheet"]')
        driver.wait(f"!document.querySelector({json.dumps(sheet)})?.getClientRects().length",
                    "Sync settings did not dismiss")
        # Account for the editor's normal debounce before testing a cold database reopen.
        driver.wait(f"""(async () => {{
            const note = (await window.notesAPI.snapshot()).notes.find(n=>n.title==={json.dumps(note_title)});
            if (note?.markupLanguage !== 2) return false;
            const template = document.createElement('template');
            template.innerHTML = note.body;
            return [...template.content.querySelectorAll('strong,b,[style]')].some(el=>
                el.textContent.includes('waterproof') &&
                (['B','STRONG'].includes(el.tagName) || /bold|[6-9]00/.test(el.style.fontWeight)));
        }})()""", "The formatted edit did not reach Joplin's note model")
        print("Passed visual formatting, notebook browsing, search and custom sync settings")

    saved = persisted_note(profile, note_title)
    if not saved or saved[1] != 2 or "waterproof" not in saved[2]:
        raise AssertionError("The visual edit did not persist as a Joplin HTML note")
    with launch(app, profile) as driver:
        assert_workspace(driver)
        driver.click('[data-action="all"]')
        driver.wait(note_visible, "The saved note was missing after relaunch")
        driver.click(f'.ln-row[data-note-id="{saved[0]}"]')
        driver.wait(f"document.querySelector({json.dumps(body_selector)})?.innerText.includes({json.dumps(body)})",
                    "The saved note body was missing after relaunch")
        driver.wait(formatted, "The bold word did not retain its appearance after relaunch")
        print("Passed persistence of a formatted HTML note through a full app relaunch")


def exercise_wide_workspace(executable, profile):
    script = (ROOT / "tests/workspace-regression.js").read_text()
    for phase in (1, 2):
        with launch(executable, profile) as driver:
            driver.command("Emulation.setDeviceMetricsOverride", {
                "width": 1950, "height": 930, "deviceScaleFactor": 1, "mobile": False,
            }, session=driver.session)
            messages = driver.js(script + f"\nrunWorkspaceRegression({phase})", timeout=120)
            print(*messages, sep="\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path, nargs="?", default=ROOT / "dist/LotsOfNotes.app")
    args = parser.parse_args()
    with (args.bundle / "Contents/Info.plist").open("rb") as stream:
        info = plistlib.load(stream)
    if info["CFBundleIdentifier"] != "net.lotsofnotes.mac-desktop":
        raise SystemExit("The smoke test requires the Lots of Notes development bundle")
    exe = (args.bundle / "Contents/MacOS" / info["CFBundleExecutable"]).resolve()
    with tempfile.TemporaryDirectory(prefix="lotsofnotes-smoke-") as directory:
        profile = Path(directory).resolve()
        (profile / ".lotsofnotes-test-home").touch()
        exercise(exe, profile)
    with tempfile.TemporaryDirectory(prefix="lotsofnotes-wide-") as directory:
        profile = Path(directory).resolve()
        (profile / ".lotsofnotes-test-home").touch()
        exercise_wide_workspace(exe, profile)


if __name__ == "__main__":
    main()
