import UIKit
import WebKit
import Combine
import XCTest
@testable import LotsOfNotes

@MainActor
final class MarkdownSourceTests: XCTestCase {
    func testWidgetRecovery() throws {
        let snapshot = WidgetNotes(list: [], selected: WidgetNote(id: "test", title: "Home", excerpt: "Sample"))
        let data = try JSONEncoder().encode(snapshot)
        let denied = WidgetNotes.read { throw CocoaError(.fileReadNoPermission) }
        XCTAssertNil(denied)
        XCTAssertEqual(WidgetNotes.refreshInterval(for: denied), 300)
        let restored = WidgetNotes.read { data }
        XCTAssertEqual(restored, snapshot)
        XCTAssertEqual(WidgetNotes.refreshInterval(for: restored), 1800)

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
