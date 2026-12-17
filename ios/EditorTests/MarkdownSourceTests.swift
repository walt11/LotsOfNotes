import UIKit
import SwiftUI
import WebKit
import Combine
import XCTest
@testable import LotsOfNotes

@MainActor
final class MarkdownSourceTests: XCTestCase {
    private func widgetSample(_ body: String, markup: Int = 2) throws -> WidgetNote {
        let sample = LibraryNote(id:String(repeating:"a",count:32),title:"Weekend",body:body,notebookID:"test",
            shareID:"",createdAt:1,updatedAt:1,deletedAt:0,markupLanguage:markup,tagIDs:[],notebookIDs:[],
            pinned:false,shortcut:false,locked:false,readOnly:false,isConflict:false)
        var completed = [Int](), tasks = [Int](), spans = [WidgetSpan]()
        let formatted = MobileNoteText.widgetPreview(sample,completed:&completed,tasks:&tasks,spans:&spans)
        let note = WidgetNote(id:sample.id,title:sample.title,excerpt:"",formatted:formatted,
                              completedLines:completed,taskLines:tasks,revision:"sample",spans:spans)
        let data = try JSONEncoder().encode(note)
        XCTAssertFalse(String(decoding:data,as:UTF8.self).contains("private.example"))
        return try JSONDecoder().decode(WidgetNote.self,from:data)
    }

    func testWidgetFormatting() throws {
        let note = try widgetSample("""
        <h1>Lake weekend</h1><p>Meet at <mark>8:30 AM</mark> by <a href="https://private.example">the dock</a>.</p>
        <blockquote>Bring <em>waterproof</em> shoes.</blockquote>
        <ul><li>Gear<ul><li><u>Paddles</u> and <strong>life jackets</strong></li></ul></li></ul>
        <p style="text-align:center"><span style="color:rgb(21, 106, 92);font-weight:700">Saturday</span></p>
        <ul><li><input type="checkbox" checked>Book the cabin</li><li><input type="checkbox">Pack <mark>snacks</mark> for everyone</li></ul>
        <pre><code>if ready {\n    go()\n}</code></pre>
        """)
        let doc = WidgetDocument(note:note,hideCompleted:false,points:15,compact:false)
        let bounds = CGSize(width:320,height:360)
        let rows = doc.rows(in:bounds,dark:false)
        XCTAssertEqual(rows.count,11)
        guard rows.count == 11 else { return }
        XCTAssertGreaterThan(rows[0].height,rows[1].height)
        XCTAssertEqual(rows[0].style.heading,1)
        let highlight = try XCTUnwrap(rows[1].text.runs.first { $0.backgroundColor != nil })
        XCTAssertEqual(String(rows[1].text[highlight.range].characters),"8:30 AM")
        XCTAssertTrue(rows[1].text.runs.contains { $0.underlineStyle != nil })
        XCTAssertEqual(rows[2].style.quote,true)
        XCTAssertGreaterThan(rows[4].inset,rows[3].inset)
        XCTAssertEqual(rows[5].alignment,.center)
        XCTAssertEqual(rows[5].style.ink,0x156a5c)
        XCTAssertEqual(rows[6].checked,true)
        XCTAssertTrue(rows[6].text.runs.contains { $0.strikethroughStyle != nil })
        XCTAssertEqual(rows[7].checked,false)
        XCTAssertEqual(String(rows[9].text.characters),"    go()")
        XCTAssertEqual(rows[9].style.codeBlock,true)
        let filtered = WidgetDocument(note:note,hideCompleted:true,points:15,compact:false).rows(in:bounds,dark:true)
        XCTAssertEqual(filtered.filter { $0.checked != nil }.map(\.id),[7])
        let openTask = try XCTUnwrap(filtered.first { $0.id == 7 })
        XCTAssertTrue(openTask.text.runs.contains { $0.backgroundColor != nil })
        for dark in [false,true] {
            let renderer = ImageRenderer(content:doc.frame(width:bounds.width,height:bounds.height)
                .padding(12).background(dark ? Color.black : Color.white).environment(\.colorScheme,dark ? .dark : .light))
            renderer.scale = 2
            let image = try XCTUnwrap(renderer.uiImage)
            let attachment = XCTAttachment(image:image)
            attachment.name = dark ? "Widget-night" : "Widget-day"
            attachment.lifetime = .keepAlways
            add(attachment)
        }
    }

    func testWidgetLineBreaksAndWrapping() throws {
        let note = try widgetSample("<p>A<br><br>B</p><table><tr><th>Day</th><th>Time</th></tr></table><ul><li><input type='checkbox'>Open</li></ul>")
        XCTAssertEqual(String(note.preview.characters),"A\n \nB\nDay  │  Time\n☐ Open")
        XCTAssertEqual(note.taskLines,[4])
        let long = try widgetSample("<p>First paragraph with several words that wrap across lines.</p><ul><li><input type='checkbox'>Open</li></ul>")
        let doc = WidgetDocument(note:long,hideCompleted:false,points:15,compact:false)
        let narrow = doc.rows(in:CGSize(width:130,height:300),dark:false)
        let wide = doc.rows(in:CGSize(width:320,height:300),dark:false)
        XCTAssertGreaterThan(try XCTUnwrap(narrow.first).height,try XCTUnwrap(wide.first).height)
        XCTAssertEqual(narrow.last?.checked,false)
    }

    func testWidgetChecklistDensity() throws {
        let note = try widgetSample("""
        <p>To Dos</p><ul><li><input type="checkbox">Pack towels</li>
        <li><input type="checkbox">Take photos of the lake house</li>
        <li><input type="checkbox">Bring keys</li><li><input type="checkbox">Get milk</li></ul>
        """)
        for compact in [true,false] {
            let document = WidgetDocument(note:note,hideCompleted:false,points:compact ? 12 : 13,compact:compact)
            let bounds = CGSize(width:142,height:124)
            let rows = document.rows(in:bounds,dark:true)
            XCTAssertEqual(rows.filter { $0.checked != nil }.map(\.id),[1,2,3])
            let short = try XCTUnwrap(rows.first { $0.id == 1 })
            let wrapped = try XCTUnwrap(rows.first { $0.id == 2 })
            XCTAssertEqual(short.height,compact ? 26 : 28)
            XCTAssertGreaterThan(wrapped.height,short.height)
            XCTAssertLessThanOrEqual(rows.reduce(CGFloat.zero) { $0 + $1.height },bounds.height)
            let renderer = ImageRenderer(content:VStack(alignment:.leading,spacing:2) {
                Text("Weekend").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                document.frame(width:bounds.width,height:bounds.height)
            }.padding(.horizontal,10).padding(.vertical,8).background(Color(white:0.18))
                .environment(\.colorScheme,.dark))
            renderer.scale = 3
            let attachment = XCTAttachment(image:try XCTUnwrap(renderer.uiImage))
            attachment.name = compact ? "Checklist-compact" : "Checklist-standard"
            attachment.lifetime = .keepAlways
            add(attachment)
        }
    }

    func testWidgetMarkdownLayout() throws {
        let note = try widgetSample("## Plan\n\n> Check [directions](https://private.example)\n\n- [ ] Bring **boots**\n- [x] Pack `GPS`\n\n```\n    test\n```",markup:1)
        let doc = WidgetDocument(note:note,hideCompleted:false,points:13,compact:false)
        let full = doc.rows(in:CGSize(width:300,height:360),dark:false)
        XCTAssertEqual(full.first?.style.heading,2)
        XCTAssertTrue(full.contains { $0.style.quote == true })
        XCTAssertEqual(full.compactMap(\.checked),[false,true])
        XCTAssertEqual(full.last.map { String($0.text.characters) },"    test")
        for points: CGFloat in [12,13,15,17,20,28] {
            let body = WidgetDocument(note:note,hideCompleted:false,points:points,compact:points == 12)
            let rows = body.rows(in:CGSize(width:135,height:120),dark:false)
            XCTAssertFalse(rows.isEmpty)
            XCTAssertLessThanOrEqual(rows.reduce(CGFloat.zero) { $0 + $1.height },120)
            XCTAssertTrue(rows.filter { $0.checked != nil }.allSatisfy { $0.height >= (points == 12 ? 26 : 28) })
        }
    }

    func testWidgetTransientReadRecovery() async {
        let visible = WidgetNotes(list: [], selected: WidgetNote(id:"one",title:"Example",excerpt:"Visible"))
        for expected in [visible, .locked, .empty] {
            var attempts = 0
            let recovered = await WidgetNotes.readForDisplay {
                attempts += 1
                return attempts == 1 ? nil : expected
            }
            XCTAssertEqual(recovered, expected)
            XCTAssertEqual(attempts, 2)
            XCTAssertNil(WidgetNotes.retryDelay(for: recovered))
            let immediate = await WidgetNotes.readForDisplay {
                attempts += 1
                return expected
            }
            XCTAssertEqual(immediate, expected)
            XCTAssertEqual(attempts, 3)
        }
        var failures = 0
        let unavailable = await WidgetNotes.readForDisplay {
            failures += 1
            return nil
        }
        XCTAssertNil(unavailable)
        XCTAssertEqual(failures, 3)
        XCTAssertEqual(WidgetNotes.retryDelay(for: unavailable), 60)
    }

    func testWidgetRecovery() throws {
        let snapshot = WidgetNotes(list: [], selected: WidgetNote(id: "test", title: "Home", excerpt: "Sample"))
        let data = try JSONEncoder().encode(snapshot)
        let denied = WidgetNotes.read { throw CocoaError(.fileReadNoPermission) }
        XCTAssertNil(denied)
        XCTAssertEqual(WidgetNotes.retryDelay(for: denied), 60)
        let restored = WidgetNotes.read { data }
        XCTAssertEqual(restored, snapshot)
        XCTAssertNil(WidgetNotes.retryDelay(for: restored))

        var reloads: [String] = []
        WidgetTaskHandler.publish(recovering: false, write: { restored != snapshot }) { reloads.append($0) }
        WidgetTaskHandler.publish(recovering: true, write: { throw CocoaError(.fileWriteNoPermission) }) { reloads.append($0) }
        XCTAssertTrue(reloads.isEmpty)
        WidgetTaskHandler.publish(recovering: true, write: { restored != snapshot }) { reloads.append($0) }
        XCTAssertEqual(reloads, ["LotsRecentNotes", "LotsSelectedNote"])
        let locked = WidgetNotes.read { try JSONEncoder().encode(WidgetNotes.locked) }
        XCTAssertEqual(locked, .locked)
        XCTAssertTrue(locked?.choices.isEmpty == true)
    }

    func testWidgetTaskActions() throws {
        let suite = "widget-checks." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(suite)
        defer {
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: directory)
        }
        let store = try LibraryStore(directory: directory)
        let book = try store.createNotebook(title:"Checklist")
        defaults.set(true, forKey:"widgets.showTitles")
        for (format, body) in [
            (1, "## Tasks\n\n- [ ] Same\n- [ ] Same\n- [X] Done"),
            (2, "<h2>Tasks</h2><ul><li><input type='checkbox'>Same</li><li><input type='checkbox'>Same</li><li><input type='checkbox' checked>Done</li></ul>"),
            (2, "<h2>Tasks</h2><ul><li data-checked='false'>Same</li><li data-checked='false'>Same</li><li data-checked='true'>Done</li></ul>")
        ] {
            let new = try store.createNote(notebookID: book.id, title: "Packing")
            let note = try store.saveNote(id: new.id,title:new.title,body:body,expectedUpdatedAt:new.updatedAt,markupLanguage:format)
            defaults.set(note.id, forKey:"widgets.additionalNotes")
            func action(_ item: LibraryNote, _ line: Int, _ checked: Bool) -> SetWidgetTask {
                SetWidgetTask(noteID:item.id,revision:WidgetTaskHandler.revision(item),line:line,checked:checked)
            }
            func apply(_ intent: SetWidgetTask) throws {
                try WidgetTaskHandler.apply(intent,store:store,defaults:defaults)
            }
            let tap = action(note,2,true)
            XCTAssertThrowsError(try apply(action(note,0,true)))
            try apply(tap)
            let saved = try XCTUnwrap(store.note(id:note.id))
            XCTAssertEqual(String(MobileNoteText.widgetPreview(saved).characters),"Tasks\n☐ Same\n☑ Same\n☑ Done")
            XCTAssertThrowsError(try apply(tap))
            try apply(action(saved,2,false))
            let restored = try XCTUnwrap(store.note(id:note.id))
            XCTAssertEqual(restored.body, body)
            try apply(action(restored,3,false))
            let open = try XCTUnwrap(store.note(id:note.id))
            XCTAssertEqual(String(MobileNoteText.widgetPreview(open).characters),"Tasks\n☐ Same\n☐ Same\n☐ Done")
            let next = action(open,1,true)
            defaults.set(true, forKey:"mobile.appLockEnabled")
            XCTAssertThrowsError(try apply(next))
            defaults.set(false, forKey:"mobile.appLockEnabled")
            defaults.removeObject(forKey:"widgets.additionalNotes")
            XCTAssertThrowsError(try apply(next))
            defaults.set(note.id, forKey:"widgets.selectedNote")
            try store.setLocked(noteID:note.id, locked:true)
            XCTAssertThrowsError(try apply(next))
            store.setUnlocked(true)
            XCTAssertThrowsError(try apply(next))
            try store.setLocked(noteID:note.id, locked:false)
            store.setUnlocked(false)
            try store.trashNote(id:note.id)
            XCTAssertThrowsError(try apply(next))
        }
    }

    func testWidgetPreviewTaskFilter() throws {
        var sample = LibraryNote(id:"sample",title:"Packing",body:"",notebookID:"test",
            shareID:"",createdAt:1,updatedAt:1,deletedAt:0,markupLanguage:2,tagIDs:[],notebookIDs:[],
            pinned:false,shortcut:false,locked:false,readOnly:false,isConflict:false)
        for markup in [2,1] {
            sample.markupLanguage = markup
            sample.body = markup == 2
                ? "<ul><li><input type='checkbox' checked>Done</li><li><input type='checkbox'><strong>Water</strong></li><li data-checked='true'>Done</li></ul><p>☑ Literal</p>"
                : "- [x] Done\n- [ ] **Water**\n- [x] Done\n\n☑ Literal"
            var completed = [99]
            let body = MobileNoteText.widgetPreview(sample, completed: &completed)
            XCTAssertEqual(completed, [0,2])
            let note = WidgetNote(id:sample.id,title:sample.title,excerpt:"",formatted:body,completedLines:completed)
            let copy = try JSONDecoder().decode(WidgetNote.self, from:JSONEncoder().encode(note))
            let open = copy.displayPreview(hideCompleted:true)
            XCTAssertEqual(String(open.characters), "☐ Water\n☑ Literal")
            XCTAssertTrue(open.runs.contains { $0.inlinePresentationIntent == .stronglyEmphasized })
            XCTAssertEqual(copy.displayPreview(hideCompleted:false), body)
        }
        let done = WidgetNote(id:"done",title:"Done",excerpt:"☑ Only task",completedLines:[0])
        XCTAssertTrue(done.displayPreview(hideCompleted:true).characters.isEmpty)
    }

    func testWidgetPreview() throws {
        var sample = LibraryNote(id:"sample",title:"Trip",body:"",notebookID:"test",
            shareID:"",createdAt:1,updatedAt:1,deletedAt:0,markupLanguage:2,tagIDs:[],notebookIDs:[],
            pinned:false,shortcut:false,locked:false,readOnly:false,isConflict:false)
        sample.body = """
        <head><style>hidden</style></head><h2>Pack &amp; go</h2>
        <ul><li><input type="checkbox" checked> Tent</li><li><input type="checkbox"> <b>Water</b></li></ul>
        <p>Meet <em>early</em>.<br>Bring <a href="https://example.org">tickets</a></p><script>hidden</script>
        """
        let rich = MobileNoteText.widgetPreview(sample)
        XCTAssertEqual(String(rich.characters), "Pack & go\n☑ Tent\n☐ Water\nMeet early.\nBring tickets")
        XCTAssertTrue(rich.runs.contains { $0.inlinePresentationIntent == .emphasized })
        let note = WidgetNote(id:sample.id, title:sample.title, excerpt:String(rich.characters), formatted:rich)
        let encoded = try JSONEncoder().encode(WidgetNotes(list:[],selected:note))
        XCTAssertEqual(try JSONDecoder().decode(WidgetNotes.self, from:encoded).selected, note)
        XCTAssertFalse(String(decoding:encoded, as:UTF8.self).contains("example.org"))
        sample.body = "<ol start='2'><li>One</li><li>Two</li></ol><ul><li>Three</li></ul>"
        XCTAssertEqual(String(MobileNoteText.widgetPreview(sample).characters), "2. One\n3. Two\n• Three")
        sample.body = "<img src=':/1234' alt='private.jpg'>"
        XCTAssertEqual(String(MobileNoteText.widgetPreview(sample).characters), "Image attachment")
        sample.body = "<img src='data:image/png;base64," + String(repeating:"a", count:10000) + "'>"
        XCTAssertEqual(String(MobileNoteText.widgetPreview(sample).characters), "Image attachment")
        sample.markupLanguage = 1
        sample.body = "## Gear\n\n- [x] Tent\n- [ ] **Water**\n\nLeave\nsoon"
        let markdown = MobileNoteText.widgetPreview(sample)
        XCTAssertEqual(String(markdown.characters), "Gear\n☑ Tent\n☐ Water\nLeave\nsoon")
        XCTAssertTrue(markdown.runs.contains { $0.inlinePresentationIntent == .stronglyEmphasized })
        sample.body = String(repeating:"🌻", count:800)
        XCTAssertEqual(MobileNoteText.widgetPreview(sample).characters.count, 720)
        var selected = note
        XCTAssertTrue(selected.showsTitle)
        selected.title = "Pack & go"
        XCTAssertFalse(selected.showsTitle)
        selected.title = "Trip"
        selected.formatted = nil
        selected.excerpt = ""
        XCTAssertTrue(selected.showsTitle)
        let legacy = try JSONDecoder().decode(WidgetNote.self, from:Data(#"{"id":"old","title":"Trip","excerpt":"Pack"}"#.utf8))
        XCTAssertTrue(legacy.showsTitle)
        XCTAssertEqual(String(legacy.preview.characters), "Pack")
    }

    func testSourceTypingHistoryAndDraftIsolation() async throws {
        let scene = try await foregroundScene()
        let previous = scene.windows.first(where: \.isKeyWindow)
        let window = UIWindow(windowScene:scene)
        let controller = UIViewController()
        window.rootViewController = controller
        let editor = MarkdownSourceEditor(text:"# Draft\n🌻 note")
        let field = editor.field
        field.frame = controller.view.bounds
        controller.view.addSubview(field)
        window.makeKeyAndVisible()
        defer {
            field.resignFirstResponder()
            window.isHidden = true
            previous?.makeKey()
        }
        XCTAssertTrue(field.becomeFirstResponder())
        let other = MarkdownSourceEditor(text:"Other note")
        XCTAssertFalse(editor.canUndo)
        XCTAssertFalse(editor.canRedo)
        XCTAssertFalse(field.undoManager === other.field.undoManager)

        let range = (editor.text as NSString).range(of:"note")
        field.selectedRange = NSRange(location:range.location,length:0)
        field.insertText("new ")
        await Task.yield()
        XCTAssertEqual(editor.text,"# Draft\n🌻 new note")
        XCTAssertTrue(editor.canUndo)
        editor.undo()
        XCTAssertEqual(editor.text,"# Draft\n🌻 note")
        XCTAssertEqual(field.text,editor.text)
        XCTAssertTrue(editor.canRedo)
        editor.redo()
        XCTAssertEqual(editor.text,"# Draft\n🌻 new note")
        XCTAssertFalse(editor.canRedo)

        // The responder chain uses the same manager for native keyboard undo.
        field.undoManager?.undo()
        XCTAssertTrue(editor.canRedo)
        XCTAssertEqual(editor.text,"# Draft\n🌻 note")
        field.selectedRange = range
        field.insertText("branch")
        await Task.yield()
        XCTAssertFalse(editor.canRedo)
        editor.redo()
        XCTAssertEqual(editor.text,"# Draft\n🌻 branch")
        XCTAssertEqual(other.text,"Other note")
        XCTAssertFalse(other.canUndo)
    }

    func testFindFocusEscapeCommandsWithNativeAndWebResponders() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let store = try LibraryStore(directory:root)
        let folder = try store.createNotebook(title:"Shortcut test")
        let note = try store.createNote(notebookID:folder.id,title:"Journal",body:"<p>Field journal</p>")
        let suite = "keyboard-tests." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName:suite))
        defer { defaults.removePersistentDomain(forName:suite) }
        let privacy = MobilePrivacy(store:store,defaults:defaults)
        let writer = MobileWriter()
        writer.store = store
        writer.privacy = privacy
        var received = [WriterKeyboardAction]()
        let observer = writer.keyboardActions.sink { received.append($0) }
        let scene = try await foregroundScene()
        let previous = scene.windows.first(where: \.isKeyWindow)
        let window = UIWindow(windowScene:scene)
        let controller = UIViewController()
        window.rootViewController = controller
        let web = writer.makeWebView()
        web.frame = controller.view.bounds
        controller.view.addSubview(web)
        window.makeKeyAndVisible()
        defer { observer.cancel(); writer.detach(web); window.isHidden = true; previous?.makeKey() }
        writer.update(note:note,settings:[:])
        let deadline = Date().addingTimeInterval(10)
        while Date() < deadline {
            if (try? await web.evaluateJavaScript("document.querySelector('.lon-rich')?.textContent")) as? String == "Field journal" { break }
            try await Task.sleep(nanoseconds:30_000_000)
        }
        func run(_ input: String, _ flags: UIKeyModifierFlags, on target: UIResponder) throws {
            let command = try XCTUnwrap(target.keyCommands?.first { $0.input == input && $0.modifierFlags == flags })
            XCTAssertTrue(command.wantsPriorityOverSystemBehavior)
            XCTAssertTrue(UIApplication.shared.sendAction(try XCTUnwrap(command.action), to:target, from:command, for:nil))
        }
        try run("f", .command, on:web)
        try run("f", [.command,.shift], on:web)
        writer.handlesEscape = true
        try run(UIKeyCommand.inputEscape, [], on:web)
        XCTAssertEqual(received, [.find,.focus,.escape])
        received.removeAll()
        _ = try await web.callAsyncJavaScript("""
            const body = document.querySelector('.lon-rich');
            body.focus();
            for (const options of [{key:'f',metaKey:true},{key:'F',metaKey:true,shiftKey:true},{key:'Escape'}])
                body.dispatchEvent(new KeyboardEvent('keydown',{...options,bubbles:true,cancelable:true}));
            """,arguments:[:],in:nil,contentWorld:.page)
        for _ in 0..<50 where received.count < 3 { try await Task.sleep(nanoseconds:20_000_000) }
        XCTAssertEqual(received, [.find,.focus,.escape])
        let field = NoteFindField.Field(frame:CGRect(x:0,y:20,width:240,height:40))
        var closed = 0
        field.close = { closed += 1 }
        controller.view.addSubview(field)
        XCTAssertTrue(field.becomeFirstResponder())
        field.insertText("journal")
        try run(UIKeyCommand.inputEscape, [], on:field)
        XCTAssertEqual(closed, 1)
        XCTAssertEqual(field.text, "journal")
        XCTAssertTrue(field.accessibilityPerformEscape())
        XCTAssertEqual(closed, 2)
    }

    private func foregroundScene() async throws -> UIWindowScene {
        let deadline = Date().addingTimeInterval(5)
        while Date() < deadline {
            if let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
                .first(where:{ $0.activationState == .foregroundActive && !$0.windows.isEmpty }) {
                return scene
            }
            try await Task.sleep(nanoseconds:50_000_000)
        }
        throw XCTSkip("Native text input requires a foreground window")
    }
}
