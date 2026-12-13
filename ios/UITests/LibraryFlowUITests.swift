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
            // Stay clear of the fixed hide-keyboard button at the trailing edge.
            let right = left.withOffset(CGVector(dx: web.frame.width - 90, dy: 0))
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
    func testSelectionMenuFormatsText() {
        let app = newLibrary()
        let compose = app.buttons["library.newNote"]
        XCTAssertTrue(compose.waitForExistence(timeout: 15))
        compose.tap()
        let web = app.webViews.firstMatch
        let body = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Note contents")).firstMatch
        XCTAssertTrue(body.waitForExistence(timeout: 12))
        body.tap()
        body.typeText("Selected words")
        let word = body.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 35, dy: 14))
        // The menu is native, so its items are outside the web view.
        func item(_ label: String) -> XCUIElement {
            app.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND elementType IN %@", label,
                [XCUIElement.ElementType.menuItem.rawValue, XCUIElement.ElementType.button.rawValue])).firstMatch
        }
        func reveal(_ label: String) {
            let next = app.buttons["Show more items"].exists ? app.buttons["Show more items"] : app.buttons["Forward"]
            for _ in 0..<3 where !item(label).isHittable && next.exists { next.tap() }
            XCTAssertTrue(item(label).waitForExistence(timeout: 5), app.debugDescription)
        }
        word.doubleTap()
        reveal("Highlight")
        item("Highlight").tap()
        XCTAssertTrue(item("Yellow").waitForExistence(timeout: 5))
        item("Yellow").tap()
        XCTAssertTrue(item("Yellow").waitForNonExistence(timeout: 5))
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
    private func createNestedNotebook(in app: XCUIApplication) -> XCUIElement {
        let options = app.buttons["library.listOptions"]
        let field = app.textFields["Notebook name"]
        func book(_ title: String) -> XCUIElement {
            app.buttons.matching(NSPredicate(format:
                "identifier BEGINSWITH %@ AND label CONTAINS %@", "library.book.", title)).firstMatch
        }
        XCTAssertTrue(options.waitForExistence(timeout: 12))
        options.tap()
        app.buttons["New notebook"].tap()
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText("Fieldwork")
        app.buttons["Save"].tap()
        XCTAssertTrue(waitForNotebook("Fieldwork", in: app))
        navigateBack(app)
        XCTAssertTrue(book("Fieldwork").waitForExistence(timeout: 5))
        book("Fieldwork").press(forDuration: 1)
        app.buttons["New subnotebook"].tap()
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText("Soil samples")
        app.buttons["Save"].tap()
        // Creating it from the tree stays there. Open it for the tests that follow.
        XCTAssertTrue(book("Soil samples").waitForExistence(timeout: 5))
        book("Soil samples").tap()
        XCTAssertTrue(waitForNotebook("Soil samples", in: app))
        return book("Soil samples")
    }

    @MainActor
    func testClosedNotebooksStayClosedAfterRelaunch() {
        let app = newLibrary()
        let child = createNestedNotebook(in: app)
        navigateBack(app)
        XCTAssertTrue(child.waitForExistence(timeout: 5))
        app.buttons["Collapse Fieldwork"].tap()
        XCTAssertTrue(child.waitForNonExistence(timeout: 5))
        app.terminate()
        app.launch()
        let expand = app.buttons["Expand Fieldwork"]
        XCTAssertTrue(expand.waitForExistence(timeout: 12), app.debugDescription)
        XCTAssertFalse(child.exists)
        expand.tap()
        XCTAssertTrue(child.waitForExistence(timeout: 5))
    }

    @MainActor
    func testChangingNotebooksReturnsToTree() throws {
        let app = newLibrary()
        let child = createNestedNotebook(in: app)
        navigateBack(app)
        let settings = app.buttons["Settings"]
        try XCTSkipUnless(settings.waitForExistence(timeout: 5) && app.buttons["library.home.search"].exists,
                          "Requires compact library navigation.")
        func organize(_ action: String) {
            child.press(forDuration: 1)
            app.buttons["Organize"].tap()
            app.buttons[action].tap()
        }
        func expectTree(_ step: String) {
            XCTAssertTrue(settings.waitForExistence(timeout: 5), step)
            // A list would slide in after the sheet closes.
            XCTAssertFalse(app.buttons["library.listOptions"].waitForExistence(timeout: 2), step)
        }
        organize("Move notebook")
        let top = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Top level")).firstMatch
        XCTAssertTrue(top.waitForExistence(timeout: 5))
        top.tap()
        expectTree("Moving left the tree.")
        XCTAssertTrue(app.buttons["Collapse Fieldwork"].waitForNonExistence(timeout: 5))
        XCTAssertTrue(child.exists)
        organize("Move notebook")
        let parent = app.buttons.matching(NSPredicate(format:
            "label BEGINSWITH %@ AND NOT identifier BEGINSWITH %@", "Fieldwork", "library.book.")).firstMatch
        XCTAssertTrue(parent.waitForExistence(timeout: 5))
        parent.tap()
        expectTree("Moving back left the tree.")
        XCTAssertTrue(app.buttons["Collapse Fieldwork"].exists)
        XCTAssertTrue(child.exists)
        organize("Rename")
        XCTAssertTrue(app.buttons["Save"].waitForExistence(timeout: 5))
        app.buttons["Save"].tap()
        expectTree("Renaming left the tree.")
        child.swipeLeft()
        app.buttons["Delete Notebook"].tap()
        app.buttons["Move to Trash"].tap()
        expectTree("Deleting left the tree.")
        XCTAssertFalse(child.exists)
    }

    /// Rows low on the Library screen once ignored touches when it was opened soon after launch.
    @MainActor
    func testLibraryRowsRespondSoonAfterLaunch() throws {
        let app = newLibrary()
        for id in ["templates", "trash", "trash"] {
            XCTAssertTrue(app.buttons["library.listOptions"].waitForExistence(timeout: 12))
            try XCTSkipUnless(app.buttons["BackButton"].exists, "Requires compact library navigation.")
            navigateBack(app)
            let row = app.buttons["library.scope." + id]
            XCTAssertTrue(row.waitForExistence(timeout: 5))
            row.tap()
            XCTAssertTrue(app.buttons["Settings"].waitForNonExistence(timeout: 3), id + " did not open.")
            app.terminate()
            app.launch()
        }
    }

    @MainActor
    func testNotebookFilterAndLinkReveal() {
        let app = newLibrary()
        let child = createNestedNotebook(in: app)
        navigateBack(app)
        XCTAssertTrue(child.waitForExistence(timeout: 5))
        let childID = child.identifier.dropFirst("library.book.".count)
        app.buttons["Collapse Fieldwork"].tap()
        XCTAssertTrue(child.waitForNonExistence(timeout: 5))
        let filter = app.textFields["library.notebookFilter"]
        XCTAssertFalse(filter.exists, "The filter should stay hidden until it is opened.")
        let open = app.buttons["library.filterNotebooks"]
        if open.exists { open.tap() } else {
            app.buttons["library.notebookOptions"].tap()
            app.buttons["Filter notebooks"].tap()
        }
        XCTAssertTrue(filter.waitForExistence(timeout: 5))
        filter.tap()
        filter.typeText("soil")
        XCTAssertTrue(child.waitForExistence(timeout: 5))
        child.tap()
        XCTAssertTrue(waitForNotebook("Soil samples", in: app))
        navigateBack(app)
        XCTAssertTrue(filter.waitForExistence(timeout: 5))
        XCTAssertEqual(filter.value as? String, "soil")
        app.buttons["library.clearNotebookFilter"].tap()
        XCTAssertTrue(child.waitForNonExistence(timeout: 5), "Filtering must not permanently open a branch.")
        app.open(URL(string: "lotsofnotes://notebook/\(childID)")!)
        XCTAssertTrue(waitForNotebook("Soil samples", in: app))
        navigateBack(app)
        XCTAssertTrue(child.waitForExistence(timeout: 5), "Opening a notebook link should reveal its path.")
    }

    @MainActor
    func testOpeningSearchResultRevealsNotebookAndKeepsQuery() throws {
        let app = newLibrary()
        let child = createNestedNotebook(in: app)
        app.buttons["library.newNote"].tap()
        let title = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@", "Note title")).firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 12))
        title.tap()
        title.typeText("Sediment profile")
        showList(app)
        navigateBack(app)
        XCTAssertTrue(child.waitForExistence(timeout: 5))
        app.buttons["Collapse Fieldwork"].tap()
        XCTAssertTrue(child.waitForNonExistence(timeout: 5))
        let start = app.buttons["library.home.search"]
        try XCTSkipUnless(start.exists, "Requires compact library navigation.")
        start.tap()
        let search = app.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        search.tap()
        search.typeText("Sediment")
        let hit = app.buttons.matching(NSPredicate(format:
            "identifier BEGINSWITH %@ AND label CONTAINS %@", "library.note.", "Sediment profile")).firstMatch
        XCTAssertTrue(hit.waitForExistence(timeout: 5))
        hit.tap()
        XCTAssertTrue(title.waitForExistence(timeout: 10))
        navigateBack(app)
        XCTAssertTrue(hit.waitForExistence(timeout: 5))
        XCTAssertEqual(search.value as? String, "Sediment")
        // The search field's dismiss button is named Cancel or Close, depending on the iOS version.
        for name in ["Cancel", "Close"] where app.buttons[name].exists { app.buttons[name].tap(); break }
        navigateBack(app)
        XCTAssertTrue(child.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Collapse Fieldwork"].exists)
    }

    @MainActor
    func testNotebookTreeControlsAndManualOrder() {
        let app = newLibrary()
        let child = createNestedNotebook(in: app)
        app.buttons["library.listOptions"].tap()
        app.buttons["New notebook"].tap()
        let field = app.textFields["Notebook name"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText("Wildlife")
        app.buttons["Save"].tap()
        XCTAssertTrue(waitForNotebook("Wildlife", in: app))
        navigateBack(app)
        let options = app.buttons["library.notebookOptions"]
        XCTAssertTrue(options.waitForExistence(timeout: 5))
        func option(_ title: String) {
            options.tap()
            let item = app.buttons[title]
            XCTAssertTrue(item.waitForExistence(timeout: 5))
            item.tap()
        }
        func notebook(_ name: String) -> XCUIElement {
            app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label CONTAINS %@",
                                              "library.book.", name)).firstMatch
        }
        option("Collapse all")
        XCTAssertTrue(child.waitForNonExistence(timeout: 5))
        option("Expand all")
        XCTAssertTrue(child.waitForExistence(timeout: 5))
        option("Manual order")
        let first = notebook("Fieldwork"), last = notebook("Wildlife")
        let firstID = first.identifier.dropFirst("library.book.".count)
        let lastID = last.identifier.dropFirst("library.book.".count)
        option("Arrange…")
        let all = app.descendants(matching: .any)
        let source = all["library.arrangeBook." + lastID]
        let target = all["library.arrangeBook." + firstID]
        XCTAssertTrue(source.waitForExistence(timeout: 5))
        XCTAssertTrue(target.exists)
        // Drag the native reorder handle, aligned with the trailing edge of the list.
        let screen = app.coordinate(withNormalizedOffset: .zero)
        let list = app.collectionViews.containing(.any, identifier: source.identifier).firstMatch
        let right = (list.exists ? list.frame.maxX : app.frame.maxX) - 26
        let handle = screen.withOffset(CGVector(dx: right, dy: source.frame.midY))
        handle.press(forDuration: 0.5, thenDragTo: screen.withOffset(CGVector(dx: right, dy: target.frame.minY + 5)))
        app.buttons["library.arrangeBooksDone"].tap()
        XCTAssertTrue(last.waitForExistence(timeout: 5))
        XCTAssertLessThan(last.frame.midY, first.frame.midY)
        XCTAssertGreaterThan(child.frame.midY, first.frame.midY)
        option("Alphabetical")
        XCTAssertTrue(first.waitForExistence(timeout: 5))
        XCTAssertLessThan(first.frame.midY, last.frame.midY)
        option("Manual order")
        XCTAssertTrue(last.waitForExistence(timeout: 5))
        XCTAssertLessThan(last.frame.midY, first.frame.midY)
        option("Alphabetical")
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
        // Moving from a list stays in that list instead of opening the note.
        moved.press(forDuration: 0.8)
        app.buttons["Move note"].tap()
        let back = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Fieldwork")).firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 10))
        back.tap()
        XCTAssertTrue(app.staticTexts["Moved to Fieldwork"].waitForExistence(timeout: 4))
        let returned = app.buttons.matching(NSPredicate(
            format: "identifier BEGINSWITH %@ AND label CONTAINS %@ AND label CONTAINS %@", "library.note.", "Site sample", "Fieldwork"
        )).firstMatch
        XCTAssertTrue(returned.waitForExistence(timeout: 6))
        XCTAssertTrue(app.buttons["library.listOptions"].isHittable)
        if app.windows.firstMatch.horizontalSizeClass == .compact { XCTAssertFalse(title.exists) }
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
    func testDeletingJoiningAndPastingLines() throws {
        let app = newLibrary()
        let compose = app.buttons["library.newNote"]
        XCTAssertTrue(compose.waitForExistence(timeout: 15))
        compose.tap()
        let content = app.webViews.descendants(matching: .any)
        let title = content.matching(NSPredicate(format: "label == %@", "Note title")).firstMatch
        let body = content.matching(NSPredicate(format: "label == %@", "Note contents")).firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 15))
        title.tap()
        title.typeText("Trip")
        body.tap()
        func expect(_ lines: [String], bullets: Int, _ step: String) {
            let texts = body.descendants(matching: .staticText)
            let expected = lines.map { $0.lowercased() }
            func shown() -> [String] { texts.allElementsBoundByIndex.map { $0.label.lowercased() }.filter { $0 != "•" && !$0.isEmpty } }
            let matches = NSPredicate { _, _ in
                shown() == expected && body.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "•")).count == bullets
            }
            let result = XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: matches, object: nil)], timeout: 8)
            XCTAssertEqual(result, .completed, "\(step): \(shown())")
        }
        let delete = XCUIKeyboardKey.delete.rawValue
        app.webViews.buttons["Bulleted list"].tap()
        app.typeText("one\ntwo\nthree")
        expect(["one", "two", "three"], bullets: 3, "type bullets")
        // Backspace removes the bullet first, then joins the line above.
        for _ in 0..<5 { app.typeKey(.leftArrow, modifierFlags: []) }
        app.typeText(delete)
        expect(["one", "two", "three"], bullets: 2, "remove a bullet")
        app.typeText(delete)
        expect(["one", "twothree"], bullets: 2, "join a line")
        app.typeText("x")
        expect(["one", "twoxthree"], bullets: 2, "keep the cursor at the join")
        // Return on an empty bullet ends the list and stays on that line.
        for _ in 0..<5 { app.typeKey(.rightArrow, modifierFlags: []) }
        app.typeText("\n\nafter")
        expect(["one", "twoxthree", "after"], bullets: 2, "leave the list")
        // A selection across lines is replaced by what is typed.
        app.typeKey("a", modifierFlags: .command)
        app.typeKey("c", modifierFlags: .command)
        app.typeKey(.rightArrow, modifierFlags: [])
        app.typeText("\n")
        app.typeKey("v", modifierFlags: .command)
        expect(["one", "twoxthree", "after", "one", "twoxthree", "after"], bullets: 4, "copy and paste")
        app.typeKey("a", modifierFlags: .command)
        app.typeText("z")
        expect(["z"], bullets: 0, "type over everything")
        app.webViews.buttons["Undo"].tap()
        expect(["one", "twoxthree", "after", "one", "twoxthree", "after"], bullets: 4, "undo")
        showList(app)
        let row = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label CONTAINS %@", "library.note.", "Trip")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        row.tap()
        XCTAssertTrue(body.waitForExistence(timeout: 12))
        expect(["one", "twoxthree", "after", "one", "twoxthree", "after"], bullets: 4, "reopen")
    }

    @MainActor
    func testReturnsToTheOpenNote() throws {
        let app = newLibrary()
        let compose = app.buttons["library.newNote"]
        XCTAssertTrue(compose.waitForExistence(timeout: 15))
        compose.tap()
        let content = app.webViews.descendants(matching: .any)
        let title = content.matching(NSPredicate(format: "label == %@", "Note title")).firstMatch
        let body = content.matching(NSPredicate(format: "label == %@", "Note contents")).firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 15))
        title.tap()
        title.typeText("Long note")
        body.tap()
        app.typeText((1...40).map { "line \($0)" }.joined(separator: "\n"))
        // Leave and return while typing. The cursor is where it was.
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10) || app.state == .runningBackgroundSuspended)
        app.activate()
        XCTAssertTrue(body.waitForExistence(timeout: 10))
        let focused = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hasKeyboardFocus == true"), object: body)
        XCTAssertEqual(XCTWaiter().wait(for: [focused], timeout: 8), .completed)
        app.typeText("x")
        let last = body.staticTexts["line 40x"]
        XCTAssertTrue(last.waitForExistence(timeout: 5), body.debugDescription)
        XCTAssertTrue(last.isHittable)
        RunLoop.current.run(until: Date().addingTimeInterval(1.5))
        app.terminate()
        app.launch()
        XCTAssertTrue(last.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertEqual(title.value as? String, "Long note")
        XCTAssertTrue(last.isHittable)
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

    @MainActor
    func testBulkRestoreSwitchesIPadTrashDetail() throws {
        let app = newLibrary()
        let compose = app.buttons["library.newNote"]
        XCTAssertTrue(compose.waitForExistence(timeout: 15))
        let title = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format:"label == %@", "Note title")).firstMatch
        func row(_ text: String) -> XCUIElement {
            app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label BEGINSWITH %@",
                                             "library.note.", text)).firstMatch
        }
        func selectNotes() {
            app.buttons["library.listOptions"].tap()
            app.buttons["Select notes"].tap()
            XCTAssertTrue(app.buttons["library.selectDone"].waitForExistence(timeout: 5))
        }
        func waitForTitle(_ text: String) {
            let titleChanged = expectation(for: NSPredicate(format: "value == %@", text), evaluatedWith: title)
            wait(for: [titleChanged], timeout: 8)
        }
        for text in ["Draft one", "Draft two", "Draft three"] {
            compose.tap()
            XCTAssertTrue(title.waitForExistence(timeout: 12))
            try XCTSkipUnless(compose.exists && compose.isHittable,
                              "Requires the iPad list and detail panes side by side.")
            title.tap()
            title.typeText(text)
            XCTAssertTrue(row(text).waitForExistence(timeout: 6))
        }
        selectNotes()
        app.buttons["Select all"].tap()
        app.buttons["library.trashSelected"].tap()
        XCTAssertTrue(row("Draft one").waitForNonExistence(timeout: 6))
        showScope("trash", in: app)
        XCTAssertTrue(row("Draft one").waitForExistence(timeout: 6))
        row("Draft one").tap()
        waitForTitle("Draft one")
        selectNotes()
        row("Draft one").tap()
        row("Draft two").tap()
        app.buttons["Restore"].tap()
        XCTAssertTrue(row("Draft one").waitForNonExistence(timeout: 6))
        XCTAssertFalse(row("Draft two").exists)
        waitForTitle("Draft three")
        XCTAssertFalse(app.staticTexts["Note unavailable"].exists)
    }

    @MainActor
    func testSelectTrashAndUndoNotes() {
        let app = newLibrary()
        let compose = app.buttons["library.newNote"]
        let web = app.webViews.descendants(matching: .any)
        let title = web.matching(NSPredicate(format: "label == %@", "Note title")).firstMatch
        let body = web.matching(NSPredicate(format: "label == %@", "Note contents")).firstMatch
        let rows = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "library.note."))
        XCTAssertTrue(compose.waitForExistence(timeout: 15))
        compose.tap()
        XCTAssertTrue(title.waitForExistence(timeout: 12))
        // A note nobody wrote in leaves nothing behind.
        showList(app)
        XCTAssertTrue(compose.waitForExistence(timeout: 6))
        XCTAssertTrue(rows.firstMatch.waitForNonExistence(timeout: 6))
        for text in ["Buy stamps", "Call the venue"] {
            compose.tap()
            XCTAssertTrue(body.waitForExistence(timeout: 12))
            body.tap()
            body.typeText(text)
            showList(app)
            let named = rows.matching(NSPredicate(format: "label BEGINSWITH %@", text)).firstMatch
            XCTAssertTrue(named.waitForExistence(timeout: 8), app.debugDescription)
        }
        app.buttons["library.listOptions"].tap()
        app.buttons["Select notes"].tap()
        XCTAssertTrue(app.buttons["library.selectDone"].waitForExistence(timeout: 5))
        app.buttons["Select all"].tap()
        app.buttons["Move to Trash"].tap()
        XCTAssertTrue(rows.firstMatch.waitForNonExistence(timeout: 5))
        let undo = app.buttons["Undo"]
        XCTAssertTrue(undo.waitForExistence(timeout: 4))
        undo.tap()
        XCTAssertTrue(rows.firstMatch.waitForExistence(timeout: 5))
        XCTAssertEqual(rows.count, 2)
    }
}
