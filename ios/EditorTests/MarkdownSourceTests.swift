import UIKit
import WebKit
import Combine
import XCTest
@testable import LotsOfNotes

@MainActor
final class MarkdownSourceTests: XCTestCase {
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
