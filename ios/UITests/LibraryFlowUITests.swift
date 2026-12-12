import XCTest
import GameController

final class LibraryFlowUITests: XCTestCase {
    @MainActor private func newLibrary() -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["LOTS_UI_TEST_LIBRARY"] = UUID().uuidString
        app.launchArguments += ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launch()
        return app
    }

    @MainActor private func navigateBack(_ app: XCUIApplication) {
        let buttons = app.navigationBars.buttons
        let back = buttons.matching(NSPredicate(format:
            "identifier IN %@ OR label IN %@", ["BackButton", "Back"],
            ["Back", "Library", "All Notes", "Fieldwork", "Equipment", "Quick Access", "Show Sidebar"]
        )).firstMatch
        if back.exists && back.isHittable { back.tap(); return }
        let first = buttons.firstMatch
        XCTAssertTrue(first.exists && first.isHittable, app.debugDescription)
        first.tap()
    }

    @MainActor private func showScope(_ id: String, in app: XCUIApplication) {
        let target = app.buttons["library.scope." + id]
        for _ in 0..<3 {
            if target.exists && target.isHittable { target.tap(); return }
            navigateBack(app)
        }
        XCTAssertTrue(target.exists && target.isHittable, app.debugDescription)
        target.tap()
    }

    @MainActor private func waitForNotebook(_ title: String, in app: XCUIApplication) -> Bool {
        // The principal sync menu adds the current status to its accessibility label.
        let header = app.navigationBars.descendants(matching: .any).matching(NSPredicate(
            format: "label == %@ OR label BEGINSWITH %@", title, title + ", "
        )).firstMatch
        return header.waitForExistence(timeout: 6) || app.navigationBars[title].exists
    }

    @MainActor private func showList(_ app: XCUIApplication) {
        let options = app.buttons["library.listOptions"]
        if options.exists && options.isHittable { return }
        navigateBack(app)
        XCTAssertTrue(options.waitForExistence(timeout: 6))
    }

    @MainActor
    func testRefreshAndAppLinks() throws {
        let app = newLibrary()
        let compose = app.buttons["library.newNote"]
        XCTAssertTrue(compose.waitForExistence(timeout: 15))
        // An isolated library has no account. Both sync entry points should offer Settings.
        let top = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.27))
        top.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.87)))
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 6))
        app.buttons["Done"].tap()
        compose.tap()
        let title = app.webViews.descendants(matching: .any).matching(NSPredicate(format:"label == %@", "Note title")).firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 12))
        title.tap()
        XCTAssertEqual(app.buttons.matching(identifier: "library.noteActions").count, 1)
        XCTAssertFalse(app.buttons["More editor actions"].exists)
        XCTAssertFalse(app.navigationBars.buttons["Insert"].exists)
        for label in ["Find", "Note information"] {
            XCTAssertTrue(app.navigationBars.buttons[label].isHittable, label)
        }
        title.typeText("Linked field note")
        app.buttons["library.noteActions"].tap()
        XCTAssertTrue(app.buttons["Focus mode"].exists)
        XCTAssertTrue(app.buttons["Export"].exists)
        XCTAssertTrue(app.buttons["Add to Quick Access"].exists)
        app.buttons["Copy App Link"].tap()
        // The menu dismissal uses most of the banner lifetime. Query immediately.
        XCTAssertTrue(app.staticTexts["Note link copied"].exists)
        showList(app)
        let row = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "library.note.")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        let noteID = row.identifier.dropFirst("library.note.".count)
        navigateBack(app)
        let book = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "library.book.")).firstMatch
        XCTAssertTrue(book.waitForExistence(timeout: 5))
        let bookID = book.identifier.dropFirst("library.book.".count)
        book.press(forDuration: 0.8)
        app.buttons["Copy App Link"].tap()
        XCTAssertTrue(app.staticTexts["Notebook link copied"].exists)
        app.open(URL(string: "lotsofnotes://note/\(noteID)")!)
        XCTAssertTrue(title.waitForExistence(timeout: 10))
        XCTAssertEqual(title.value as? String, "Linked field note")
        app.open(URL(string: "lotsofnotes://notebook/\(bookID)")!)
        XCTAssertTrue(waitForNotebook("Inbox", in: app))
        XCTAssertTrue(row.waitForExistence(timeout: 6))
    }

    @MainActor
    func testWriteStarAndReopenNote() throws {
        let app = newLibrary()
        let compose = app.buttons["library.newNote"]
        XCTAssertTrue(compose.waitForExistence(timeout: 15))
        compose.tap()

        let content = app.webViews.descendants(matching: .any)
        let title = content.matching(NSPredicate(format: "label == %@", "Note title")).firstMatch
        let body = content.matching(NSPredicate(format: "label == %@", "Note contents")).firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 15))
        title.tap()
        title.typeText("Field journal")
        XCTAssertTrue(body.waitForExistence(timeout: 5))
        body.tap()
        body.typeText("The tide was low.")

        app.buttons["library.noteActions"].tap()
        app.buttons["Add to Quick Access"].tap()
        showScope("quick", in: app)
        let row = app.buttons.matching(NSPredicate(
            format: "identifier BEGINSWITH %@ AND label CONTAINS %@", "library.note.", "Field journal"
        )).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        XCTAssertTrue(row.label.contains("The tide was low."), row.label)

        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["library.listOptions"].waitForExistence(timeout: 15))
        showScope("quick", in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 12))
        row.tap()
        XCTAssertTrue(title.waitForExistence(timeout: 15))
        XCTAssertEqual(title.value as? String, "Field journal")
        XCTAssertTrue(body.waitForExistence(timeout: 5))
        let stored = (body.value as? String ?? "") + body.descendants(matching: .staticText).allElementsBoundByIndex.map(\.label).joined()
        XCTAssertTrue(stored.contains("The tide was low."), stored)
    }
    @MainActor
    func testOnePaperclipOpensAllInsertChoices() {
        let app = newLibrary()
        let compose = app.buttons["library.newNote"]
        XCTAssertTrue(compose.waitForExistence(timeout: 15))
        compose.tap()
        let web = app.webViews.firstMatch
        let body = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Note contents")).firstMatch
        XCTAssertTrue(body.waitForExistence(timeout: 12))
        body.tap()
        body.typeText("Keep this paragraph")
        let clips = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Insert file, photo, scan or drawing"))
        XCTAssertTrue(clips.firstMatch.waitForExistence(timeout: 5))
        XCTAssertEqual(clips.count, 1)
        XCTAssertFalse(app.navigationBars.buttons["Insert"].exists)
        clips.firstMatch.tap()
        let sheet = app.navigationBars["Insert"]
        XCTAssertTrue(sheet.waitForExistence(timeout: 5))
        for choice in ["Choose file", "Take photo", "Photo library", "Scan document", "Draw"] {
            XCTAssertTrue(app.buttons[choice].exists, choice)
        }
        sheet.buttons["Cancel"].tap()
        XCTAssertTrue(sheet.waitForNonExistence(timeout: 5))
        XCTAssertTrue(body.waitForExistence(timeout: 5))
        let text = (body.value as? String ?? "") + body.descendants(matching: .staticText).allElementsBoundByIndex.map(\.label).joined()
        XCTAssertTrue(text.contains("Keep this paragraph"), text)
    }

    @MainActor
    func testTappingLastLineRevealsCaretAboveKeyboard() throws {
        let app = newLibrary()
        let compose = app.buttons["library.newNote"]
        XCTAssertTrue(compose.waitForExistence(timeout: 15))
        compose.tap()
        let web = app.webViews.firstMatch
        let content = web.descendants(matching: .any)
        let title = content.matching(NSPredicate(format: "label == %@", "Note title")).firstMatch
        let body = content.matching(NSPredicate(format: "label == %@", "Note contents")).firstMatch
        let marker = content.matching(NSPredicate(format: "label == %@", "Checklist item")).firstMatch
        let toolbarButton = web.buttons["Checklist"]
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 12))
        let lineCount = Int(web.frame.height / 20) + 6
        title.tap()
        try XCTSkipUnless(keyboard.waitForExistence(timeout: 4) && keyboard.frame.width >= web.frame.width * 0.8,
                          "This test requires the docked software keyboard.")
        title.typeText("Keyboard viewport")
        body.tap()
        body.typeText(String(repeating: "A\n", count: lineCount))
        // Use one checkbox as a stable, independently measurable landmark on
        // the final line. The web view exposes the body as a single text view.
        toolbarButton.tap()
        app.typeText("55555")
        XCTAssertTrue(marker.waitForExistence(timeout: 5))
        showList(app)
        XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
        let note = app.buttons.matching(NSPredicate(
            format: "identifier BEGINSWITH %@ AND label CONTAINS %@", "library.note.", "Keyboard viewport"
        )).firstMatch
        XCTAssertTrue(note.waitForExistence(timeout: 6))
        note.tap()
        XCTAssertTrue(body.waitForExistence(timeout: 12))
        XCTAssertFalse(keyboard.exists)
        for _ in 0..<3 {
            if marker.exists && marker.isHittable { break }
            web.swipeUp()
        }
        XCTAssertTrue(marker.exists && marker.isHittable, web.debugDescription)
        let line = marker.frame
        // A coordinate tap in the text avoids XCUI scrolling the element into view.
        app.coordinate(withNormalizedOffset: .zero)
            .withOffset(CGVector(dx: line.maxX + 28, dy: line.midY)).tap()
        XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
        XCTAssertGreaterThan(line.midY, keyboard.frame.minY, "The test line must begin beneath the keyboard.")
        // Check before typing. A keystroke can cause a separate WebKit scroll.
        let visible = expectation(for: NSPredicate(value: true), evaluatedWith: marker) {
            guard keyboard.exists, marker.isHittable else { return false }
            let frame = marker.frame
            return frame.minY >= web.frame.minY &&
                frame.maxY <= min(keyboard.frame.minY, toolbarButton.frame.minY)
        }
        wait(for: [visible], timeout: 5)
        app.typeText("5")
        let text = (body.value as? String ?? "") + body.descendants(matching: .staticText).allElementsBoundByIndex.map(\.label).joined()
        XCTAssertTrue(text.contains("555555"), "The caret moved away from the tapped line.")
    }

    @MainActor
    func testMoreWithTextSelection() {
        let app = newLibrary()
        let compose = app.buttons["library.newNote"]
        XCTAssertTrue(compose.waitForExistence(timeout: 15))
        compose.tap()
        let web = app.webViews.firstMatch
        let body = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Note contents")).firstMatch
        XCTAssertTrue(body.waitForExistence(timeout: 12))
        body.tap()
        body.typeText("Selected words")
        // Select by touch so a simulated hardware shortcut cannot close the software keyboard.
        let keyboard = app.keyboards.firstMatch
        let keyboardVisible = keyboard.waitForExistence(timeout: 3)
        body.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 35, dy: 14)).doubleTap()
        // WebKit can expose aria-haspopup controls as popup buttons.
        let more = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "More formatting")).firstMatch
        if !more.isHittable {
            let checklist = web.buttons["Checklist"]
            XCTAssertTrue(checklist.waitForExistence(timeout: 5))
            let left = app.coordinate(withNormalizedOffset: .zero)
                .withOffset(CGVector(dx: web.frame.minX + 20, dy: checklist.frame.midY))
            let right = left.withOffset(CGVector(dx: web.frame.width - 50, dy: 0))
            for _ in 0..<2 where !more.isHittable {
                right.press(forDuration: 0.05, thenDragTo: left)
            }
        }
        XCTAssertTrue(more.waitForExistence(timeout: 5))
        XCTAssertTrue(more.isHittable)
        for label in ["Text color", "Highlight color"] {
            let color = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
            XCTAssertTrue(color.exists && color.isHittable, label)
        }
        if keyboardVisible { XCTAssertTrue(keyboard.exists) }
        more.tap()
        let strike = web.descendants(matching: .any).matching(NSPredicate(format:"label == %@", "Strikethrough")).firstMatch
        XCTAssertTrue(strike.waitForExistence(timeout: 5))
        if keyboardVisible { XCTAssertTrue(keyboard.exists) }
        strike.tap()
        XCTAssertTrue(strike.waitForNonExistence(timeout: 5))
        if keyboardVisible { XCTAssertTrue(keyboard.exists) }
    }

    @MainActor
    func testDeleteAndRestoreNotebook() {
        let app = newLibrary()
        let options = app.buttons["library.listOptions"]
        XCTAssertTrue(options.waitForExistence(timeout: 12))
        options.tap()
        app.buttons["New notebook"].tap()
        let field = app.textFields["Notebook name"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText("Fieldwork")
        app.buttons["Save"].tap()
        XCTAssertTrue(waitForNotebook("Fieldwork", in: app))
        options.tap()
        app.buttons["Delete Notebook"].tap()
        app.buttons["Cancel"].tap()
        navigateBack(app)
        let book = app.buttons.matching(NSPredicate(format:
            "identifier BEGINSWITH %@ AND label CONTAINS %@", "library.book.", "Fieldwork")).firstMatch
        XCTAssertTrue(book.waitForExistence(timeout: 5))
        book.swipeLeft()
        app.buttons["Delete Notebook"].tap()
        app.buttons["Move to Trash"].tap()
        showScope("trash", in: app)
        let restore = app.buttons["Restore"]
        XCTAssertTrue(restore.waitForExistence(timeout: 5))
        let empty = app.buttons["library.emptyTrash"]
        XCTAssertTrue(empty.waitForExistence(timeout: 5))
        empty.tap()
        app.buttons["Cancel"].tap()
        restore.tap()
        XCTAssertTrue(restore.waitForNonExistence(timeout: 5))
        navigateBack(app)
        XCTAssertTrue(book.waitForExistence(timeout: 5))
        book.swipeLeft()
        app.buttons["Delete Notebook"].tap()
        app.buttons["Move to Trash"].tap()
        showScope("trash", in: app)
        XCTAssertTrue(restore.waitForExistence(timeout: 5))
        empty.tap()
        app.buttons["Delete Permanently"].tap()
        XCTAssertTrue(restore.waitForNonExistence(timeout: 5))
        XCTAssertFalse(empty.isEnabled)
    }

    @MainActor
    func testCreateNotebookAndMoveNote() throws {
        let app = newLibrary()
        func addNotebook(_ name: String) {
            let options = app.buttons["library.listOptions"]
            XCTAssertTrue(options.waitForExistence(timeout: 12))
            options.tap()
            app.buttons["New notebook"].tap()
            let field = app.textFields["Notebook name"]
            XCTAssertTrue(field.waitForExistence(timeout: 5))
            field.tap()
            field.typeText(name)
            app.buttons["Save"].tap()
        }
        addNotebook("Fieldwork")
        app.buttons["library.newNote"].tap()
        let title = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Note title")).firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 15))
        title.tap()
        title.typeText("Site sample")
        showList(app)
        let row = app.buttons.matching(NSPredicate(
            format: "identifier BEGINSWITH %@ AND label CONTAINS %@", "library.note.", "Site sample"
        )).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        XCTAssertTrue(row.label.contains("Fieldwork"), row.label)
        addNotebook("Equipment")
        showScope("all", in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        row.tap()
        app.buttons["library.noteActions"].tap()
        app.buttons["Move note"].tap()
        let target = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Equipment")).firstMatch
        XCTAssertTrue(target.waitForExistence(timeout: 10))
        target.tap()
        showList(app)
        let moved = app.buttons.matching(NSPredicate(
            format: "identifier BEGINSWITH %@ AND label CONTAINS %@ AND label CONTAINS %@", "library.note.", "Site sample", "Equipment"
        )).firstMatch
        XCTAssertTrue(moved.waitForExistence(timeout: 10))
    }

    @MainActor
    func testChecklistReturnAndReopen() throws {
        let app = newLibrary()
        let compose = app.buttons["library.newNote"]
        XCTAssertTrue(compose.waitForExistence(timeout: 15))
        compose.tap()
        let content = app.webViews.descendants(matching: .any)
        let title = content.matching(NSPredicate(format: "label == %@", "Note title")).firstMatch
        let body = content.matching(NSPredicate(format: "label == %@", "Note contents")).firstMatch
        let boxes = content.matching(NSPredicate(format: "label == %@", "Checklist item"))
        XCTAssertTrue(title.waitForExistence(timeout: 15))
        title.tap()
        title.typeText("Packing list")
        body.tap()
        app.webViews.buttons["Checklist"].tap()
        app.typeText("Passport")
        let keyboardReturn = app.keyboards.descendants(matching: .any)
            .matching(NSPredicate(format: "label ==[c] %@ OR identifier ==[c] %@", "return", "return")).firstMatch
        func pressReturn() {
            if keyboardReturn.exists && keyboardReturn.isHittable { keyboardReturn.tap() }
            else { app.typeText("\n") }
        }
        pressReturn()
        app.typeText("Charger")
        pressReturn()
        XCTAssertEqual(boxes.count, 3)
        app.typeText(XCUIKeyboardKey.delete.rawValue)
        XCTAssertEqual(boxes.count, 2)
        app.typeText("Ready to leave.")
        showList(app)
        let row = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label CONTAINS %@",
                                                   "library.note.", "Packing list")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        app.terminate()
        app.launch()
        XCTAssertTrue(row.waitForExistence(timeout: 12))
        row.tap()
        XCTAssertTrue(body.waitForExistence(timeout: 12))
        let saved = (body.value as? String ?? "") + body.descendants(matching: .staticText).allElementsBoundByIndex.map(\.label).joined()
        for text in ["Passport", "Charger", "Ready to leave."] {
            XCTAssertTrue(saved.contains(text), saved)
        }
        XCTAssertEqual(boxes.count, 2, app.webViews.debugDescription)
        let firstBox = boxes.element(boundBy: 0)
        let initialValue = String(describing: try XCTUnwrap(firstBox.value))
        firstBox.tap()
        let checkedValue = String(describing: try XCTUnwrap(firstBox.value))
        XCTAssertNotEqual(initialValue, checkedValue)
        showList(app)
        row.tap()
        XCTAssertTrue(firstBox.waitForExistence(timeout: 10))
        XCTAssertEqual(String(describing: try XCTUnwrap(firstBox.value)), checkedValue)
    }

    @MainActor
    func testFindAndExitFocusWithKeyboard() {
        checkFindAndFocus(shortcuts: false)
    }

    @MainActor
    func testHardwareKeyboardFindAndEscape() throws {
        // XCUI can synthesize regular text without a hardware keyboard, but
        // the keyboard responder chain may never receive modified presses.
        try XCTSkipUnless(GCKeyboard.coalesced != nil, "Connect a hardware keyboard to test physical key routing.")
        checkFindAndFocus(shortcuts: true)
    }

    @MainActor
    private func checkFindAndFocus(shortcuts: Bool) {
        let app = newLibrary()
        let compose = app.buttons["library.newNote"]
        XCTAssertTrue(compose.waitForExistence(timeout: 15))
        compose.tap()
        let actions = app.buttons["library.noteActions"]
        XCTAssertTrue(actions.waitForExistence(timeout: 12))
        let body = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@", "Note contents")).firstMatch
        XCTAssertTrue(body.waitForExistence(timeout: 12))
        body.tap()
        body.typeText("Field journal")
        if shortcuts { body.typeKey("f", modifierFlags: .command) }
        else { app.buttons["Find"].tap() }
        let field = app.textFields["editor.findField"]
        XCTAssertTrue(field.waitForExistence(timeout: 6))
        XCTAssertLessThan(field.frame.height, 80)
        field.typeText("journal")
        app.buttons["Next result"].tap()
        field.tap()
        field.typeText("xyz")
        app.buttons["Next result"].tap()
        let noMatch = app.staticTexts["No match"]
        XCTAssertTrue(noMatch.waitForExistence(timeout: 5))
        field.tap()
        field.typeText(XCUIKeyboardKey.delete.rawValue)
        XCTAssertTrue(noMatch.waitForNonExistence(timeout: 5))
        if shortcuts { field.typeKey(XCUIKeyboardKey.escape, modifierFlags: []) }
        else { app.buttons["Close find"].tap() }
        XCTAssertTrue(field.waitForNonExistence(timeout: 6))
        actions.tap()
        app.buttons["Focus mode"].tap()
        let leave = app.buttons["Leave focus mode"]
        XCTAssertTrue(leave.waitForExistence(timeout: 6))
        body.tap()
        if shortcuts { body.typeKey(XCUIKeyboardKey.escape, modifierFlags: []) }
        else { leave.tap() }
        XCTAssertTrue(actions.waitForExistence(timeout: 6))
        XCTAssertFalse(leave.exists)
    }

}
