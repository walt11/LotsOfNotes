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
                # Chromium may replace the initial document during this readiness probe.
                try:
                    if self.js("document.querySelector('#lots-app')?.dataset.ready === 'true'"):
                        return
                except RuntimeError as error:
                    if 'Inspected target navigated or closed' not in str(error):
                        raise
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
    assert driver.js("document.title") == "LotsOfNotes"
    assert driver.js("document.querySelector('#lots-app').getAttribute('aria-label')") == "LotsOfNotes"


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
        driver.click('.ln-sidebar [data-book-id]')
        driver.wait("!!document.querySelector('.ln-first-note button')","Notebook has no first-note action")
        driver.click('.ln-first-note button')
        driver.set_text(title_selector, note_title)
        driver.set_text(body_selector, body)
        exercise_typing_keys(driver)
        exercise_zoom(driver)
        print(driver.js((ROOT / "tests/image-zoom-browser.js").read_text()))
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
        driver.click('[data-action="pin"]')
        driver.wait("document.querySelector('.ln-row strong .ln-i-pinned') && !document.querySelector('.ln-list-group')",
                    "Pinned note should have a title pin and no separate section")
        driver.click('[data-action="star"]')
        driver.click('[data-action="quick"]')
        driver.wait(note_visible, "The starred note did not appear in Quick Access")
        driver.wait("document.querySelector('.ln-row strong .ln-i-pinned') && !document.querySelector('.ln-row .ln-i-starred')",
                    "Quick Access should preserve only the pin")
        driver.click('.ln-row')
        driver.click('[data-action="pin"]')
        driver.wait("!document.querySelector('.ln-row .ln-i-pinned')", "Unpin left a pin on the note")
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
        driver.click('[data-action="library-menu"]')
        driver.click('.ln-menu [data-action="sync-settings"]')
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

        # All Notes routes new notes to a private Inbox, separate from the starter book.
        for title in ("First Inbox note", "Second Inbox note"):
            driver.click('[data-action="all"]')
            driver.click('[data-action="new-note"]')
            driver.wait(f"document.querySelector({json.dumps(title_selector)})?.value === ''",
                        "New note did not open")
            driver.set_text(title_selector, title)
            driver.wait(f"""(async () => {{
                const {{notes, notebooks}} = await window.notesAPI.snapshot();
                const inbox = notebooks.find(b => b.title === 'Inbox' && !b.shared && !b.readOnly);
                // The organization service may also have written its metadata folder.
                return notebooks.filter(b => b.title === 'Inbox').length === 1 &&
                    notebooks.filter(b => b.title === 'My Notebook').length === 1 &&
                    !!inbox && notes.some(n => n.title === {json.dumps(title)} && n.notebookId === inbox.id);
            }})()""", "All Notes should reuse one private Inbox")


def check_compose_button(driver):
    print(driver.js("""(() => {
        const root = document.querySelector('#lots-app');
        const group = root.querySelector('.ln-compose-group');
        const create = group.querySelector('[data-action=new-note]');
        const more = group.querySelector('[data-action=compose-options]');
        const {skin, appearance, theme, night} = root.dataset;
        const original = {skin, appearance, theme, night};
        try {
            for (const skin of ['classic','studio','editorial','terminal','blueprint','journal']) {
                root.dataset.skin = skin;
                for (const appearance of ['light', 'dark']) {
                    for (const theme of ['blue', 'sage', 'plum', 'graphite']) {
                        Object.assign(root.dataset, {appearance, theme, night:String(appearance === 'dark')});
                        if (getComputedStyle(group).backgroundColor !== 'rgb(66, 117, 173)' ||
                            [create, more, ...group.querySelectorAll('.ln-i')].some(el =>
                                getComputedStyle(el).color !== 'rgb(255, 255, 255)'))
                            throw Error('New Note color changed in ' + [skin, appearance, theme].join('/'));
                    }
                }
                const style = getComputedStyle(group);
                const left = create.getBoundingClientRect(), right = more.getBoundingClientRect();
                const pencil = create.querySelector('.ln-i').getBoundingClientRect();
                if (pencil.width !== 21 || pencil.height !== 21 || left.height !== 29 ||
                    getComputedStyle(create).fontSize !== '15px' || create.scrollWidth > create.clientWidth ||
                    Math.abs(pencil.y + pencil.height/2 - left.y - left.height/2) > 0.5)
                    throw Error('New Note icon or label sizing changed in ' + skin);
                const arrow = more.querySelector('.ln-i').getBoundingClientRect();
                if (!left.width || !right.width || left.right !== right.left ||
                    left.top !== right.top || left.bottom !== right.bottom ||
                    !parseFloat(style.borderTopLeftRadius) || style.borderTopLeftRadius !== style.borderTopRightRadius ||
                    style.overflow !== 'hidden' || Math.abs(arrow.y + arrow.height/2 - right.y - right.height/2) > 0.5)
                    throw Error('New Note split button misaligned in ' + skin);
            }
        } finally {
            Object.assign(root.dataset, original);
        }
        return 'Verified New Note alignment in six styles and fixed colors in all 48 appearance combinations.';
    })()"""))


def exercise_typing_keys(driver):
    def key(name, code):
        for kind in ('keyDown', 'keyUp'):
            driver.command('Input.dispatchKeyEvent', dict(type=kind, key=name, code=name,
                windowsVirtualKeyCode=code, nativeVirtualKeyCode=code,
                text='\r' if kind=='keyDown' and name=='Enter' else ''), session=driver.session)

    def type_text(text):
        driver.command('Input.insertText', {'text':text}, session=driver.session)

    js = driver.js
    js("""(() => {
        const host = document.createElement('section');
        Object.assign(host.style,{position:'fixed',inset:'10px',zIndex:80});
        document.querySelector('#lots-app').append(host);
        const writer=LotsEditor.mount(host,{onChange(){}});
        const area=host.querySelector('.lon-rich');
        window.keyTest={host,writer,area,open(body,readOnly=false){
            writer.open({id:'f'.repeat(32),notebookId:'a'.repeat(32),title:'Keys',body,markup_language:2},{readOnly});
            area.focus();
            const r=document.createRange();
            r.selectNodeContents(area.querySelector('td,p,pre') || area);
            r.collapse(false);
            const selection=getSelection();
            selection.removeAllRanges();
            selection.addRange(r);
        }};
    })()""")
    try:
        js("keyTest.open('')")
        type_text('Sample')
        for _ in range(2):
            key('Enter',13)
            type_text('Sample')
        for family in ['', 'Georgia', 'monospace']:
            assert js("""(() => {
                const {area}=keyTest;
                area.style.setProperty('--writing-font',%s);
                const first=getComputedStyle(area);
                return area.textContent==='SampleSampleSample' && area.children.length>=2 &&
                    [...area.children].every(el=>['fontFamily','fontSize','fontWeight','lineHeight']
                        .every(key=>getComputedStyle(el)[key]===first[key]));
            })()""" % json.dumps(family)), js('keyTest.area.innerHTML')
        js("keyTest.area.style.removeProperty('--writing-font'); keyTest.open('<p>Left</p>')")
        key('Tab',9)
        type_text('Right')
        assert js('keyTest.area.textContent') == 'Left\tRight', js('keyTest.area.innerHTML')
        js('keyTest.open(keyTest.writer.snapshot().body)')
        assert js('keyTest.area.textContent') == 'Left\tRight'
        assert js('document.activeElement===keyTest.area')
        js("keyTest.open('')")
        type_text('-')
        type_text(' ')
        type_text('Start')
        assert js("keyTest.area.querySelector('li')?.textContent==='Start'"), js('keyTest.area.innerHTML')
        # Drag across three body lines with the real Chromium selection engine.
        points = js("""(() => {
            keyTest.open('<details open><summary>Trip</summary><div>Alpha</div><div>Bravo</div><div>Charlie</div></details>');
            const section = keyTest.area.querySelector('details');
            section.scrollIntoView({block:'nearest'});
            const texts = document.createTreeWalker(section,NodeFilter.SHOW_TEXT);
            const points = [];
            while (texts.nextNode()) {
                const node = texts.currentNode;
                if (!['Alpha','Charlie'].includes(node.data)) continue;
                const r = document.createRange();
                r.selectNodeContents(node);
                const box = r.getBoundingClientRect();
                points.push([node.data==='Alpha' ? box.left+1 : box.right-1, box.top+box.height/2]);
            }
            return points;
        })()""")
        for start, end in [points, points[::-1]]:
            js("getSelection().removeAllRanges()")
            for kind, (x,y) in [('mousePressed',start), ('mouseMoved',[(a+b)/2 for a,b in zip(start,end)]), ('mouseMoved',end), ('mouseReleased',end)]:
                driver.command('Input.dispatchMouseEvent', dict(type=kind,x=x,y=y,button='left',
                    buttons=0 if kind=='mouseReleased' else 1,clickCount=1),session=driver.session)
            selected = js('getSelection().toString()')
            assert ''.join(selected.split()) == 'AlphaBravoCharlie', (selected,points,js('keyTest.area.innerHTML'))
        for marker in ['*', '+', '-']:
            js("keyTest.open('')")
            type_text(marker)
            type_text(' ')
            type_text('Item')
            assert js("keyTest.area.querySelector('ul > li')?.textContent==='Item'"), js('keyTest.area.innerHTML')
        js("keyTest.open('<details open><summary>Trip</summary><div>Plan</div></details><p>Next</p>'); getSelection().collapse(keyTest.area.querySelector('summary+div').firstChild,4)")
        key('Enter',13)
        key('Enter',13)
        type_text('Inside')
        assert js("keyTest.area.querySelector('details').textContent==='TripPlanInside' && keyTest.area.textContent.endsWith('InsideNext')"), js('keyTest.area.innerHTML')
        js("keyTest.open('<p>Before</p>')")
        key('Enter',13)
        type_text('-')
        type_text(' ')
        assert js("!!keyTest.area.querySelector('ul > li')"), js('keyTest.area.innerHTML')
        js('keyTest.writer.undo()')
        assert js("!keyTest.area.querySelector('ul') && keyTest.area.textContent.endsWith('-')")
        js('keyTest.writer.redo()')
        type_text('First')
        key('Enter',13)
        type_text('Second')
        key('Enter',13)
        key('Enter',13)
        type_text('After')
        js('keyTest.open(keyTest.writer.snapshot().body)')
        assert js("Array.from(keyTest.area.querySelectorAll('li'),li=>li.textContent)") == ['First','Second'], js('keyTest.area.innerHTML')
        assert js("getComputedStyle(keyTest.area.querySelector('li')).listStyleType") == 'disc'
        assert js("keyTest.area.textContent==='BeforeFirstSecondAfter'")
        js("keyTest.open('<table><tbody><tr><td>One</td><td>Two</td></tr></tbody></table>')")
        key('Tab',9)
        assert js("keyTest.area.querySelectorAll('td')[1].contains(getSelection().anchorNode)")
        js("keyTest.open('<p>Not a list-</p>')")
        key('Enter',13)
        assert js("!keyTest.area.querySelector('li')")
        js("keyTest.open('<pre>-</pre>')")
        key('Enter',13)
        assert js("!keyTest.area.querySelector('li')")
        print('Mac Tab insertion, table navigation, bullet list continuation, exit, undo and reopen passed')
        clipped = js("""(() => {
          const bar=keyTest.host.querySelector('.lon-tools'), bad=[];
          for (let w=190; w<=920; w+=5) {
            keyTest.host.style.width=w+'px';
            if (bar.scrollWidth>bar.clientWidth+1) bad.push([w,bar.clientWidth,bar.scrollWidth]);
          }
          return bad;
        })()""")
        assert not clipped, clipped[:10]
        def font(family, size):
            js("""(() => {
              const host=keyTest.host;
              const tool=host.querySelector('.lon-tools [data-writer-action="font"]');
              if (!tool.offsetWidth) host.querySelector('[data-writer-action="more"]').click();
              (tool.offsetWidth ? tool : host.querySelector('.lon-format-menu [data-writer-action="font"]')).click();
              const panel=host.querySelector('.lon-font-dialog');
              panel.querySelector('select').value=%s;
              panel.querySelector('input').value=%s;
              panel.dispatchEvent(new Event('input'));
              panel.requestSubmit();
            })()""" % (json.dumps(family),json.dumps(size)))
        js("""keyTest.open('<p>Start <strong>bold</strong></p><p>End</p>');
            getSelection().setBaseAndExtent(keyTest.area.firstChild.firstChild,2,keyTest.area.lastChild.firstChild,2);
            document.dispatchEvent(new Event('selectionchange'))""")
        font('Georgia','22')
        assert js("keyTest.area.querySelectorAll('span').length===3 && !!keyTest.area.querySelector('strong')"), js('keyTest.area.innerHTML')
        js('keyTest.writer.undo()')
        assert js("!keyTest.area.querySelector('span')")
        js("keyTest.writer.redo(); keyTest.open(keyTest.writer.snapshot().body)")
        assert js("""[...keyTest.area.querySelectorAll('span')].every(el=>el.style.fontFamily==='Georgia' &&
            el.style.fontSize==='22px') && keyTest.area.textContent==='Start boldEnd'"""), js('keyTest.area.innerHTML')
        js("keyTest.open('<p>Original</p>'); keyTest.host.style.width='360px'")
        font('Menlo','18')
        assert js("keyTest.writer.snapshot().body==='<p>Original</p>'")
        type_text('New')
        type_text(' text')
        assert js("""keyTest.area.textContent==='OriginalNew text' &&
            keyTest.area.querySelector('span')?.textContent==='New text'"""), js('keyTest.area.innerHTML')
        js('keyTest.open(keyTest.writer.snapshot().body)')
        assert js("keyTest.area.querySelector('span')?.style.fontSize==='18px'")
        print('Mac font selection, narrow menu, undo, redo, next typing and persistence passed')
    finally:
        js('keyTest.writer.clear(); keyTest.host.remove(); delete window.keyTest')


def exercise_zoom(driver):
    def send(method, **params):
        driver.command("Input." + method, params, session=driver.session)

    def key(value, code, modifiers=8):
        for kind in ("keyDown", "keyUp"):
            send("dispatchKeyEvent", type=kind, key=value, code=code, modifiers=modifiers)

    driver.js("document.activeElement.blur()")
    key("0", "Digit0", 4)
    scale = "Number(getComputedStyle(document.querySelector('.ln-write .lon-page')).zoom)"
    base = 1
    chrome = """[devicePixelRatio, ...['.ln-sidebar','.ln-results','.ln-editorbar','.ln-write .lon-tools'].map(
        s=>document.querySelector(s).getBoundingClientRect().height)]"""
    fixed = driver.js(chrome)
    title = "document.querySelector('.ln-write .lon-title').getBoundingClientRect().height"
    original = driver.js(title)
    assert original > 0
    key("+", "Equal")
    driver.wait(f"{scale} > {base}", "Shift plus did not zoom in")
    driver.wait("document.querySelector('.ln-zoom-reset').innerText.includes('110%')", "Missing zoom indicator")
    assert driver.js(title) > original and driver.js(chrome) == fixed, "Zoom must affect only the note"
    driver.click('.ln-zoom-reset')
    driver.wait(f"{scale} === {base}", "Zoom reset button did not work")
    key("+", "Equal")
    driver.wait(f"{scale} > {base}", "Could not zoom after resetting")
    key("_", "Minus")
    driver.wait(f"{scale} === {base}", "Shift minus did not zoom out")
    send("dispatchMouseEvent", type="mouseWheel", x=200, y=200, deltaX=0, deltaY=-100, modifiers=8)
    driver.wait(f"{scale} > {base}", "Shift wheel did not zoom in")
    key("0", "Digit0", 4)
    driver.wait(f"{scale} === {base}", "Command zero did not reset zoom")
    send("synthesizePinchGesture", x=200, y=200, scaleFactor=1.25, gestureSourceType="mouse")
    driver.wait(f"{scale} > {base}", "Trackpad pinch did not zoom in")
    key("0", "Digit0", 4)
    driver.wait(f"{scale} === {base}", "Pinch zoom did not reset")
    send("synthesizePinchGesture", x=200, y=200, scaleFactor=0.8, gestureSourceType="mouse")
    driver.wait(f"{scale} < {base}", "Trackpad pinch did not zoom out")
    key("0", "Digit0", 4)
    driver.wait(f"{scale} === {base}", "Pinch out did not reset")
    send("dispatchMouseEvent", type="mouseWheel", x=200, y=200, deltaX=0, deltaY=100, modifiers=8)
    driver.wait(f"{scale} < {base}", "Shift wheel did not zoom out")
    key("0", "Digit0", 4)
    driver.wait(f"{scale} === {base}", "Wheel zoom did not reset")
    assert driver.js("""(() => {
        const field = document.querySelector('input[data-action="search"]');
        field.focus();
        const typed = ['+', '_'].every(key => field.dispatchEvent(new KeyboardEvent('keydown',
            {key, bubbles:true, cancelable:true, shiftKey:true})));
        field.blur();
        return typed;
    })()"""), "Zoom interfered with typing in search"
    driver.click('#lots-app [data-action="settings"]')
    driver.click('[data-page="appearance"]')
    driver.js("""(() => {
        const preference=document.querySelector('[data-pref=horizontalScroll]');
        preference.value="true";
        preference.dispatchEvent(new Event("input",{bubbles:true}));
    })()""")
    driver.click('[data-page="updates"]')
    driver.wait("document.querySelector('[data-update-status]')?.textContent.includes('distribution build')",
                "Test profiles must never contact the update server")
    assert driver.js("document.querySelector('[data-check]').disabled")
    driver.click('[data-page="writing"]')
    driver.wait("document.querySelector('#ln-writing-font').options.length > 20", "Mac font catalog missing")
    assert driver.js("""(() => {
        const picker=document.querySelector('#ln-writing-font');
        const names=LotsFonts.list();
        if (!names.includes('Courier New') || names.some(name=>![...picker.options].some(o=>o.value===name))) return false;
        picker.value='Courier New';
        picker.dispatchEvent(new Event('input',{bubbles:true}));
        return getComputedStyle(document.querySelector('.lon-rich')).fontFamily.includes('Courier New');
    })()"""), "Writing font was not applied"
    driver.click('.ln-settings-panel [data-close]')
    driver.click('#lots-app [data-action="settings"]')
    driver.click('[data-page="writing"]')
    assert driver.js("document.querySelector('#ln-writing-font').value==='Courier New'")
    driver.js("(()=>{const picker=document.querySelector('#ln-writing-font'); picker.value='system'; picker.dispatchEvent(new Event('input',{bubbles:true}))})()")
    driver.click('.ln-settings-panel [data-close]')
    assert driver.js("""document.querySelector('#lots-app').dispatchEvent(
        new WheelEvent('wheel',{bubbles:true,cancelable:true,shiftKey:true,deltaX:80}))"""), "Shift horizontal scroll was intercepted"
    assert driver.js(f"{scale} === {base}"), "Shift horizontal scrolling zoomed the app"
    print("Note-only keyboard, Shift wheel, horizontal scroll preference and pinch zoom passed")


def exercise_wide_workspace(executable, profile):
    script = (ROOT / "tests/workspace-regression.js").read_text()
    for phase in (1, 2):
        with launch(executable, profile) as driver:
            driver.command("Emulation.setDeviceMetricsOverride", {
                "width": 1950, "height": 930, "deviceScaleFactor": 1, "mobile": False,
            }, session=driver.session)
            messages = driver.js(script + f"\nrunWorkspaceRegression({phase})", timeout=120)
            print(*messages, sep="\n")


def exercise_xps(driver):
    import base64
    from xps_fixture import fixture
    files = {name: base64.b64encode(data).decode() for name, data in [
        ("Plan.XPS", fixture()), ("Plan.oxps", fixture(True)), ("Damaged.xps", b"PK\x03\x04broken")]}
    script = (ROOT / "tests/xps-browser.js").read_text()
    print(driver.js(script + "\nverifyXPS(" + json.dumps(files) + ")", timeout=60))


def exercise_backup_schedule(exe, profile):
    # Stub just the native directory picker. Run the packaged scheduler and
    # export path on a disposable library, then simulate an overdue launch.
    dest=profile/'test destination'
    dest.mkdir()
    selector={'folder':str(dest),'inode':dest.stat().st_ino,'device':dest.stat().st_dev}
    key="'lots-ui-v1.'+encodeURIComponent(window.lotsDraftNamespace||'primary')"
    prefs="JSON.parse(localStorage.getItem("+key+"))"
    with launch(exe, profile) as driver:
        assert_workspace(driver)
        driver.js("""(async()=>{
            const first=await notesAPI.createNotebook('Schedule test')
            await notesAPI.createNote(first,'First note','First body',1)
            window.LotsExport={...window.LotsExport,chooseBackupFolder:async()=>("""+json.dumps(selector)+""")}
        })()""")
        driver.click('#lots-app [data-action="settings"]')
        driver.click('[data-page="privacy"]')
        driver.click('.ln-policy summary')
        assert driver.js("document.querySelector('.ln-policy').open")
        assert driver.js("document.querySelector('.ln-policy article').innerText.includes('Retention and deletion')")
        assert driver.js("document.querySelector('.ln-policy [data-open=public-policy]').getClientRects().length > 0")
        print("Verified offline privacy policy and public link in Mac Settings")
        driver.click('[data-page="backups"]')
        driver.click('[data-open="library-health"]')
        driver.wait("document.querySelector('.ln-dialog')?.innerText.includes('Database check passed')","Health report unavailable")
        driver.click('.ln-dialog button[type=submit]')
        driver.click('[data-open="library-backups"]')
        driver.click('.ln-dialog input[name=encrypt]')
        assert driver.js("!document.querySelector('.ln-dialog [data-password]').hidden")
        driver.click('.ln-dialog input[name=encrypt]')
        assert driver.js("document.querySelector('.ln-dialog select[name=hours]').value")=='24'
        assert driver.js("document.querySelector('.ln-dialog button[type=submit]').disabled")
        driver.js("window.realFolderPicker=window.LotsExport.chooseBackupFolder; window.LotsExport.chooseBackupFolder=async()=>null")
        driver.click('.ln-dialog [data-folder]')
        assert driver.js("document.querySelector('.ln-dialog button[type=submit]').disabled")
        driver.js("window.LotsExport.chooseBackupFolder=window.realFolderPicker")
        driver.click('.ln-dialog [data-folder]')
        driver.wait("document.querySelector('.ln-dialog [data-destination]').innerText.includes('test destination')","No destination preview")
        # Hold the first export open to simulate a slow attachment download.
        driver.js("""(()=>{
            const original=window.LotsExport.backup;
            window.LotsExport.backup=async (...args)=>{
                window.LotsExport.backup=original;
                await new Promise(resolve=>{ window.resumeBackup=resolve; });
                const progress=args[1].progress;
                window.backupStages=[];
                args[1].progress=(...step)=>{window.backupStages.push(step[0]);progress(...step);};
                return original(...args);
            };
        })()""")
        driver.click('.ln-dialog button[type=submit]')
        driver.wait("!!window.resumeBackup","Initial backup did not start")
        driver.wait("!document.querySelector('.ln-backup-settings')","Save trapped the user in the backup dialog",3)
        driver.wait("document.querySelector('[data-backup-status]').innerText.includes('Backup in progress')","Missing progress")
        assert driver.js("document.querySelector('[data-open=backup-now]').disabled")
        driver.click('.ln-settings-panel [data-close]')
        driver.wait("!document.querySelector('.ln-settings-overlay')","Cannot close Settings during backup")
        driver.click('#lots-app [data-action="settings"]')
        driver.click('[data-page="backups"]')
        assert driver.js("document.querySelector('[data-open=library-backups]').disabled")
        driver.js("window.resumeBackup()")
        driver.wait(prefs+"?.backups?.library?.last","Missing first backup",20)
        driver.wait("document.querySelector('[data-backup-status]').innerText.includes('Last backup')","Missing status")
        assert driver.js("['Checking note','Writing note','Verifying backup','Finishing backup'].every(s=>window.backupStages.includes(s))")
        assert len(list(dest.glob('Snapshot *')))==1
        driver.js("""(async()=>{
            const second=await notesAPI.createNotebook('Later')
            await notesAPI.createNote(second,'Added later','Second body',1)
        })()""")
        # Advance the schedule without changing the machine clock.
        driver.js("(()=>{const k="+key+",p=JSON.parse(localStorage[k]); p.backups.library.last=1;p.backups.library.attempt=1;localStorage[k]=JSON.stringify(p)})()")
    with launch(exe, profile) as driver:
        driver.wait(prefs+"?.backups?.library?.last>1","Overdue backup not run on launch",25)
        copies=sorted(dest.glob('Snapshot *'))
        assert len(copies)==2, len(copies)
        manifest=json.loads((copies[-1]/'LotsOfNotes.json').read_text())
        assert {'First note','Added later'} <= {r['title'] for r in manifest['notes']}
        driver.click('#lots-app [data-action="settings"]')
        driver.click('[data-page="backups"]')
        # Exercise verification through Settings without restoring a copy.
        driver.js("""(()=>{
            const portable=window.LotsPortable;
            window.LotsPortable={...portable,choosePortable:core=>portable.choosePortable({
                ...core,bridge:{showOpenDialog:async()=>["""+json.dumps(str(copies[-1]))+"""]}
            })};
        })()""")
        count=driver.js("notesAPI.snapshot().then(s=>s.notes.length)")
        driver.click('[data-open="verify-backup"]')
        driver.wait("document.querySelector('.ln-dialog')?.innerText.includes('Test restore and checksums passed')","Backup verification failed",20)
        assert driver.js("notesAPI.snapshot().then(s=>s.notes.length)")==count
        driver.click('.ln-dialog button[type=submit]')
        driver.click('[data-open="backup-now"]')
        driver.wait(prefs+".backups.library.history.length===3","Manual backup failed",20)
        moved=dest.rename(dest.with_name('moved destination'))
        driver.click('[data-open="backup-now"]')
        driver.wait("document.querySelector('.ln-backup-settings [role=alert]')?.innerText.includes('Backup folder not found')",
                    "Missing backup folder should open the folder picker settings",20)
        assert not dest.exists()
        assert driver.js("document.querySelector('.ln-dialog [data-folder]').disabled === false")
        moved.rename(dest)
        driver.js("window.LotsExport={...window.LotsExport,chooseBackupFolder:async()=>("+json.dumps(selector)+")}")
        driver.click('.ln-dialog [data-folder]')
        driver.js("document.querySelector('.ln-dialog select[name=hours]').value='0'")
        driver.click('.ln-dialog button[type=submit]')
        driver.wait(prefs+".backups.library.hours===0","Could not turn off schedule")
        assert driver.js(prefs+".backups.library.history?.length===3 && !!"+prefs+".backups.library.last"), "Reselecting the backup folder lost snapshot history"
        assert len(list(dest.glob('Snapshot *')))==3
        driver.click('[data-open="library-backups"]')
        driver.click('.ln-dialog input[name=now]')
        moved=dest.rename(dest.with_name('disconnected'))
        driver.click('.ln-dialog button[type=submit]')
        driver.wait("!document.querySelector('.ln-dialog') && !document.querySelector('[data-open=library-backups]').disabled && document.querySelector('[data-backup-status]').innerText.includes('Backup folder not found')",
                    "Background failure should leave Manage backups accessible")
        assert not dest.exists() and len(list(moved.glob('Snapshot *')))==3
        print('PASS: Dismissible setup, progress, initial backup, relaunch catch-up, manual backup, disabling schedule and disconnected drive')


def verify_manual_sync(executable):
    """Exercise Joplin's real completion reports with an isolated filesystem target."""
    with tempfile.TemporaryDirectory(prefix="lots-sync-") as directory:
        home = Path(directory).resolve()
        (home / ".lotsofnotes-test-home").touch()
        target = home / "sync-target"
        target.mkdir()
        with launch(executable, home) as driver:
            assert driver.js("(async()=>!(await notesAPI.snapshot()).sync.configured)()")
        path = home / "profile/settings.json"
        settings = json.loads(path.read_text())
        settings.update({"sync.target": 2, "sync.2.path": str(target), "sync.2.context": ""})
        path.write_text(json.dumps(settings))
        with launch(executable, home) as driver:
            receipt = driver.js("""(async()=>{
                const api=window.notesAPI;
                const book=await api.createNotebook('Sync checkpoint');
                const id=await api.createNote(book,'Confirmed upload','Local sync fixture',1);
                const account=window.LotsAccount;
                let edit;
                window.LotsAccount={...account,synchronize:pending=>account.synchronize(()=>{
                    edit=api.saveNote(id,{body:'Saved during sync'});
                    return pending();
                })};
                try { await api.sync(); await edit; }
                finally { window.LotsAccount=account; }
                return {id, first:(await api.snapshot()).sync.lastComplete};
            })()""", timeout=100)
            assert "Saved during sync" in (target / (receipt["id"] + ".md")).read_text()
            receipt = driver.js("""(async()=>{
                const api=window.notesAPI;
                const first=(await api.snapshot()).sync.lastComplete;
                await Promise.all([api.sync(),api.sync(),api.sync()]);
                const last=(await api.snapshot()).sync;
                return {first, last:last.lastComplete, failed:last.failed};
            })()""", timeout=100)
            assert not receipt["failed"] and 0 < receipt["first"] < receipt["last"], receipt

        print("Passed real Mac sync, queued refresh and confirmed upload on a disposable filesystem target")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path, nargs="?", default=ROOT / "dist/LotsOfNotes.app")
    args = parser.parse_args()
    with (args.bundle / "Contents/Info.plist").open("rb") as stream:
        info = plistlib.load(stream)
    if info["CFBundleIdentifier"] != "net.lotsofnotes.mac-desktop":
        raise SystemExit("The smoke test requires the LotsOfNotes development bundle")
    exe = (args.bundle / "Contents/MacOS" / info["CFBundleExecutable"]).resolve()
    verify_manual_sync(exe)
    with tempfile.TemporaryDirectory(prefix="lotsofnotes-smoke-") as directory:
        profile = Path(directory).resolve()
        (profile / ".lotsofnotes-test-home").touch()
        exercise(exe, profile)
    with tempfile.TemporaryDirectory(prefix="lotsofnotes-features-") as directory:
        profile = Path(directory).resolve()
        (profile / ".lotsofnotes-test-home").touch()
        with launch(exe, profile) as driver:
            assert_workspace(driver)
            check_compose_button(driver)
            print(driver.js((ROOT / "tests/title-alignment-browser.js").read_text()))
            code = (ROOT / "tests/code-block-browser.js").read_text()
            print(driver.js(code + "\nrunCodeBlockBrowserRegression(false)", timeout=60))
            for module, check in [("editor-behavior", "runEditorBehaviorRegression"),
                                  ("link-editing", "runLinkEditingRegression"),
                                  ("table-edit", "runTableEditBrowserRegression"),
                                  ("checklist-return", "runChecklistReturnBrowserRegression"),
                                  ("attachment-tail", "runAttachmentTailBrowserRegression"),
                                  ("select-spacing", "runSelectSpacingBrowserRegression"),
                                  ("attachments", "runAttachmentsBrowserRegression")]:
                script = (ROOT / f"tests/{module}-browser.js").read_text()
                print(driver.js(script + "\n" + check + "()", timeout=60))
            media = (ROOT / "tests/attachment-tail-browser.js").read_text()
            print(driver.js(media + "\nrunMediaRegression()", timeout=30))
            script = (ROOT / 'tests/media-browser.js').read_text()
            print(driver.js(script + "\nexerciseMacMedia()",timeout=60))
            exercise_xps(driver)
            script = (ROOT / "tests/library-features-browser.js").read_text()
            print(driver.js(script + "\nverifyLibraryFeatures()", timeout=100))
    with tempfile.TemporaryDirectory(prefix="lotsofnotes-wide-") as directory:
        profile = Path(directory).resolve()
        (profile / ".lotsofnotes-test-home").touch()
        exercise_wide_workspace(exe, profile)
    with tempfile.TemporaryDirectory(prefix="lotsofnotes-backups-") as directory:
        profile = Path(directory).resolve()
        (profile / ".lotsofnotes-test-home").touch()
        exercise_backup_schedule(exe, profile)


if __name__ == "__main__":
    main()
