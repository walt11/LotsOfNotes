import XCTest
import GameController

final class LibraryFlowUITests: XCTestCase {
    @MainActor private func newLibrary(arguments: [String] = []) -> XCUIApplication {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["LOTS_UI_TEST_LIBRARY"] = UUID().uuidString
        app.launchArguments += ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launchArguments += arguments
        app.launch()
        return app
    }

    // XCTest can finish dispatching keys before WebKit commits their text.
    // Require the complete value before the next tap can take keyboard focus.
    // Never retype missing characters or alter the checks after reopening.
    @MainActor private func typeTitle(_ expected: String, into title: XCUIElement,
                                     file: StaticString = #filePath, line: UInt = #line) {
        title.typeText(expected)
        let committed = XCTNSPredicateExpectation(predicate: NSPredicate(format:"value == %@",expected), object:title)
        XCTAssertEqual(XCTWaiter.wait(for:[committed],timeout:25), .completed,
                       "Incomplete title before leaving the editor. Expected \(expected), got \(title.value as? String ?? "<missing>").",
                       file:file,line:line)
    }

    @MainActor func testSidebarOrganizer() throws {
        let app = newLibrary(arguments: ["-workspaceTheme", "studio", "-notebookTree", "Premium Library"])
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
        navigateBack(app)
        let book = app.buttons.matching(NSPredicate(format:
            "identifier BEGINSWITH %@ AND label CONTAINS %@", "library.book.", "Fieldwork")).firstMatch
        XCTAssertTrue(book.waitForExistence(timeout:10))
        for scope in ["all", "quick", "shelf"] {
            let link = app.buttons["library.scope." + scope]
            XCTAssertTrue(link.exists)
            XCTAssertEqual(link.frame.height, book.frame.height, accuracy: 1, scope)
        }
        let actions = app.buttons["library.actions"]
        XCTAssertTrue(actions.waitForExistence(timeout:10))
        XCTAssertFalse(app.buttons["Organize sidebar"].exists)
        XCTAssertFalse(app.buttons["Manage tags"].exists)
        func libraryAction(_ name: String) {
            actions.tap()
            let item = app.buttons[name].firstMatch
            XCTAssertTrue(item.waitForExistence(timeout:5))
            item.tap()
        }
        // The selection has a five-point inset. Sample the gutter outside it,
        // where the notebook, shortcut and scope should all show the desk.
        let screen = XCUIScreen.main.screenshot().image
        let bitmap = try XCTUnwrap(screen.cgImage)
        let scale = CGFloat(bitmap.width) / app.frame.width
        func gutter(_ row: XCUIElement) throws -> Data {
            let rect = CGRect(x: floor(2 * scale), y: floor(row.frame.midY * scale), width: 1, height: 1)
            let pixel = try XCTUnwrap(bitmap.cropping(to: rect))
            return try XCTUnwrap(UIImage(cgImage: pixel).pngData())
        }
        let scope = app.buttons["library.scope.all"]
        XCTAssertTrue(scope.exists)
        XCTAssertEqual(try gutter(book), try gutter(scope))
        XCTAssertEqual(try gutter(app.buttons["library.scope.quick"]), try gutter(scope))
        libraryAction("Manage tags")
        XCTAssertTrue(app.textFields["New tag"].waitForExistence(timeout:10))
        app.buttons["Cancel"].firstMatch.tap()
        libraryAction("Organize sidebar")
        let hide = app.buttons["Hide"].firstMatch
        XCTAssertTrue(hide.waitForExistence(timeout:10))
        hide.tap()
        let show = app.buttons["Show"].firstMatch
        XCTAssertTrue(show.waitForExistence(timeout:10))
        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(actions.waitForExistence(timeout:10))
        XCTAssertTrue(book.waitForNonExistence(timeout:10))
        libraryAction("Organize sidebar")
        XCTAssertTrue(show.waitForExistence(timeout:10))
        show.tap()
        XCTAssertTrue(show.waitForNonExistence(timeout:10))
        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(actions.waitForExistence(timeout:10))
        XCTAssertTrue(book.waitForExistence(timeout:10))
    }

    @MainActor func testNestedNotebookList() {
        let app = newLibrary(arguments: ["-notebookTree", "Premium Library"])
        func create(_ name: String, nested: Bool) {
            let menu = app.buttons["library.listOptions"]
            XCTAssertTrue(menu.waitForExistence(timeout:20))
            menu.tap()
            if nested {
                app.buttons["Notebook actions"].tap()
                app.buttons["Organize"].tap()
            }
            app.buttons[nested ? "New subnotebook" : "New notebook"].tap()
            let field = app.textFields["Notebook name"]
            XCTAssertTrue(field.waitForExistence(timeout:8))
            field.tap()
            typeTitle(name, into:field)
            field.typeText("\n")
            XCTAssertTrue(field.waitForNonExistence(timeout:15))
            XCTAssertTrue(waitForNotebook(name,in:app))
        }
        create("Fieldwork",nested:false)
        create("Equipment",nested:true)
        create("Lenses",nested:true)
        navigateBack(app)
        let root = app.buttons.matching(NSPredicate(format:
            "identifier BEGINSWITH %@ AND label CONTAINS %@", "library.book.", ", Fieldwork,")).firstMatch
        XCTAssertTrue(root.waitForExistence(timeout:8))
        let closeRoot = app.buttons["Collapse Fieldwork"]
        let openRoot = app.buttons["Expand Fieldwork"]
        let openChild = app.buttons["Expand Equipment"]
        XCTAssertTrue(closeRoot.waitForExistence(timeout:8))
        closeRoot.tap()
        XCTAssertTrue(openRoot.waitForExistence(timeout:8))
        openRoot.tap()
        XCTAssertTrue(openChild.waitForExistence(timeout:8))
        XCTAssertFalse(app.buttons["Collapse Equipment"].exists)
        // Keep the same test profile and verify a mixed tree after relaunch.
        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["library.newNote"].waitForExistence(timeout:20))
        navigateBack(app)
        XCTAssertTrue(closeRoot.waitForExistence(timeout:8))
        XCTAssertTrue(openChild.waitForExistence(timeout:8))
        XCTAssertFalse(app.buttons["Collapse Equipment"].exists)
        root.tap()
        let children = app.buttons.matching(NSPredicate(format:"identifier BEGINSWITH %@", "library.subnotebook."))
        let child = children.firstMatch
        XCTAssertTrue(child.waitForExistence(timeout:8))
        XCTAssertEqual(children.count,1)
        XCTAssertEqual(child.label,"Equipment")
        let header = app.buttons["library.subnotebooks"]
        XCTAssertFalse(header.exists)
        app.buttons["library.listOptions"].tap()
        app.buttons["Hide subnotebooks"].tap()
        XCTAssertTrue(child.waitForNonExistence(timeout:5))
        app.buttons["library.listOptions"].tap()
        app.buttons["Show subnotebooks"].tap()
        XCTAssertTrue(child.waitForExistence(timeout:5))
        child.tap()
        XCTAssertTrue(waitForNotebook("Equipment",in:app))
        XCTAssertEqual(child.label,"Lenses")
        child.tap()
        XCTAssertTrue(waitForNotebook("Lenses",in:app))
        XCTAssertFalse(header.exists)
        navigateBack(app)
        XCTAssertTrue(waitForNotebook("Equipment",in:app))
        XCTAssertEqual(child.label,"Lenses")
        navigateBack(app)
        XCTAssertTrue(waitForNotebook("Fieldwork",in:app))
        XCTAssertEqual(child.label,"Equipment")
        navigateBack(app)
        XCTAssertTrue(root.waitForExistence(timeout:8))
        XCTAssertFalse(root.isSelected, "The last notebook remained selected after returning to the tree")
        XCTAssertTrue(closeRoot.exists)
    }

    @MainActor func testWritingFontSearchAndReopen() {
        let app = newLibrary()
        XCTAssertTrue(app.buttons["library.newNote"].waitForExistence(timeout:20))
        navigateBack(app)
        app.buttons["Settings"].firstMatch.tap()
        let picker = app.buttons["settings.font"].firstMatch
        XCTAssertTrue(picker.waitForExistence(timeout:10))
        for _ in 0..<3 where !picker.isHittable { app.swipeUp() }
        picker.tap()
        let search = app.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout:6))
        search.tap()
        search.typeText("Courier New")
        let choice = app.buttons["font.Courier New"].firstMatch
        XCTAssertTrue(choice.waitForExistence(timeout:6))
        choice.tap()
        XCTAssertTrue(picker.waitForExistence(timeout:8))
        XCTAssertEqual(picker.value as? String, "Courier New")
        picker.tap()
        XCTAssertTrue(choice.waitForExistence(timeout:6))
        XCTAssertTrue(choice.isSelected)
        app.buttons["font.System"].firstMatch.tap()
        XCTAssertTrue(picker.waitForExistence(timeout:8))
        XCTAssertEqual(picker.value as? String, "System")
        let reset = app.buttons["Restore writing defaults"].firstMatch
        for _ in 0..<3 where !reset.isHittable { app.swipeUp() }
        XCTAssertTrue(reset.isHittable)
        reset.tap()
        for _ in 0..<3 where !picker.isHittable { app.swipeDown() }
        XCTAssertEqual(picker.value as? String, "Arial")
    }

    @MainActor func testTabletShowsListBesideNote() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Needs an iPad")
        defer { XCUIDevice.shared.orientation = .portrait }
        XCUIDevice.shared.orientation = .portrait
        let app = newLibrary()
        let compose = app.buttons["library.newNote"]
        XCTAssertTrue(compose.waitForExistence(timeout: 20))
        XCTAssertTrue(compose.isHittable)
        compose.tap()
        let title = app.webViews.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Note title")).firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 25))
        title.tap()
        typeTitle("Field journal", into: title)
        let row = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Field journal")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 15))
        XCTAssertTrue(row.isHittable)
        XCTAssertLessThan(row.frame.maxX, title.frame.minX)
        XCUIDevice.shared.orientation = .landscapeLeft
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        XCTAssertTrue(row.isHittable)
    }

    @MainActor func testWorkspaceThemes() {
        let app = newLibrary()
        XCTAssertTrue(app.buttons["library.newNote"].waitForExistence(timeout:20))
        navigateBack(app)
        let settings = app.buttons["Settings"].firstMatch
        XCTAssertTrue(settings.waitForExistence(timeout:10))
        settings.tap()
        checkAppearancePicker(app, "settings.theme", ["Journal","Studio","Terminal","Editorial","Blueprint"])
        app.buttons["Restore appearance defaults"].tap()
        let undo = app.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.waitForExistence(timeout:5))
        undo.tap()
        let theme = app.buttons["settings.theme"].firstMatch
        let restored = XCTNSPredicateExpectation(predicate:NSPredicate(format:"value CONTAINS 'Blueprint' OR label CONTAINS 'Blueprint'"),object:theme)
        XCTAssertEqual(XCTWaiter.wait(for:[restored],timeout:10),.completed)
        checkAppearancePicker(app, "settings.theme", ["Classic"])
        checkAppearancePicker(app, "settings.tree", ["Minimalist","Premium Library","Structured Explorer","Native Apple","Color-coded","Classic"])
    }

    @MainActor private func checkAppearancePicker(_ app: XCUIApplication, _ key: String, _ names: [String]) {
        let picker = app.buttons[key].firstMatch
        XCTAssertTrue(picker.waitForExistence(timeout:10))
        if !picker.isHittable { app.swipeUp() }
        for name in names {
            picker.tap()
            let choice = app.buttons[name].firstMatch
            XCTAssertTrue(choice.waitForExistence(timeout:5))
            choice.tap()
            let changed = NSPredicate(format:"value CONTAINS %@ OR label CONTAINS %@",name,name)
            let applied = XCTNSPredicateExpectation(predicate:changed,object:picker)
            XCTAssertEqual(XCTWaiter.wait(for:[applied],timeout:12),.completed, picker.debugDescription)
        }
    }

    @MainActor private func navigateBack(_ app: XCUIApplication) {
        let buttons = app.navigationBars.buttons
        let back = buttons.matching(NSPredicate(format:
            "identifier IN %@ OR label IN %@", ["BackButton", "Back"],
            ["Back", "Library", "All Notes", "Fieldwork", "Equipment", "Quick Access", "Show Sidebar"]
        )).firstMatch
        // A destination sheet can expose the navigation bar before the
        // dismissal animation releases its hit targets.
        let target = back.exists ? back : buttons.firstMatch
        XCTAssertTrue(target.wait(for: \.isHittable, toEqual: true, timeout: 6), app.debugDescription)
        target.tap()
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
        typeTitle("Linked field note", into: title)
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
        typeTitle("Field journal", into: title)
        XCTAssertTrue(body.waitForExistence(timeout: 5))
        body.tap()
        body.typeText("The tide was low.")
        // Confirm XCUI delivered all keystrokes before moving keyboard focus.
        // The preview and relaunch assertions still verify persistence.
        let typed = expectation(for:NSPredicate(value:true), evaluatedWith:body) {
            if (body.value as? String ?? "").contains("The tide was low.") { return true }
            return body.descendants(matching:.staticText).matching(
                NSPredicate(format:"label CONTAINS %@", "The tide was low.")).firstMatch.exists
        }
        wait(for:[typed],timeout:25)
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

    @MainActor func testUndoPersonalNoteTrash() {
        let app = newLibrary(arguments:["-testPhotoAttachment"])
        let row = app.buttons.matching(NSPredicate(format:
            "identifier BEGINSWITH %@ AND label CONTAINS %@", "library.note.", "Page controls")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout:25))
        let identifier = row.identifier
        row.swipeLeft()
        let trash = app.buttons["Trash"].firstMatch
        XCTAssertTrue(trash.waitForExistence(timeout:6))
        trash.tap()
        app.buttons["Move to Trash"].tap()
        let undo = app.buttons["Undo"].firstMatch
        XCTAssertTrue(undo.waitForExistence(timeout:6))
        XCTAssertFalse(row.exists)
        undo.tap()
        XCTAssertTrue(app.buttons[identifier].waitForExistence(timeout:8))
    }

    @MainActor func testCropAndRotatePhoto() {
        let app = newLibrary(arguments: ["-testPhotoAttachment"])
        let note = app.buttons.matching(NSPredicate(format:
            "identifier BEGINSWITH %@ AND label CONTAINS %@", "library.note.", "Page controls")).firstMatch
        XCTAssertTrue(note.waitForExistence(timeout: 15))
        note.tap()
        let web = app.webViews.firstMatch
        let photo = web.buttons.matching(NSPredicate(format: "label CONTAINS %@", "show image actions")).firstMatch
        XCTAssertTrue(photo.waitForExistence(timeout: 20))
        let keyboard = app.keyboards.firstMatch
        photo.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        let more = web.buttons["Attachment actions"]
        XCTAssertTrue(more.waitForExistence(timeout: 5))
        XCTAssertFalse(keyboard.exists)
        more.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        let edit = web.buttons["Crop & Rotate…"]
        XCTAssertTrue(edit.waitForExistence(timeout:8))
        edit.tap()
        let rotate = app.buttons["Rotate right"]
        XCTAssertTrue(rotate.waitForExistence(timeout:10))
        let save = app.navigationBars["Crop & Rotate"].buttons["Save"]
        XCTAssertFalse(save.isEnabled)
        rotate.tap()
        XCTAssertTrue(save.isEnabled)
        app.buttons["Reset"].tap()
        XCTAssertFalse(save.isEnabled)
        let corner = app.otherElements["photo.corner.0"]
        XCTAssertTrue(corner.waitForExistence(timeout:5))
        let grip = corner.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.5))
        grip.press(forDuration:0.2,thenDragTo:grip.withOffset(CGVector(dx:45,dy:30)))
        XCTAssertTrue(save.isEnabled)
        rotate.tap()
        save.tap()
        XCTAssertTrue(save.waitForNonExistence(timeout:15))
        XCTAssertTrue(photo.waitForExistence(timeout:10))
        XCTAssertFalse(keyboard.exists)
    }

    @MainActor func testPhotoMenuKeepsKeyboardClosed() {
        let app = newLibrary(arguments: ["-testPhotoAttachment"])
        let note = app.buttons.matching(NSPredicate(format:
            "identifier BEGINSWITH %@ AND label CONTAINS %@", "library.note.", "Page controls")).firstMatch
        XCTAssertTrue(note.waitForExistence(timeout: 15))
        note.tap()
        let web = app.webViews.firstMatch
        let photo = web.buttons.matching(NSPredicate(format: "label CONTAINS %@", "show image actions")).firstMatch
        XCTAssertTrue(photo.waitForExistence(timeout: 20))
        let keyboard = app.keyboards.firstMatch
        photo.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        let more = web.buttons["Attachment actions"]
        XCTAssertTrue(more.waitForExistence(timeout: 5))
        XCTAssertFalse(keyboard.exists)
        more.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        let remove = web.buttons["Delete attachment…"]
        XCTAssertTrue(remove.waitForExistence(timeout: 5))
        XCTAssertFalse(keyboard.exists)
        remove.tap()
        let cancel = web.buttons["Cancel"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 5))
        cancel.tap()
        XCTAssertTrue(photo.exists)
        XCTAssertFalse(keyboard.exists)
    }

    @MainActor func testAttachmentPagingKeepsKeyboardClosed() {
        let app = newLibrary(arguments: ["-testPagedAttachment"])
        let note = app.buttons.matching(NSPredicate(format:
            "identifier BEGINSWITH %@ AND label CONTAINS %@", "library.note.", "Page controls")).firstMatch
        XCTAssertTrue(note.waitForExistence(timeout: 15))
        note.tap()
        let web = app.webViews.firstMatch
        let next = web.buttons["Next XPS page"]
        let previous = web.buttons["Previous XPS page"]
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(next.waitForExistence(timeout: 15))
        XCTAssertFalse(keyboard.exists)
        let preview = web.images.matching(NSPredicate(format: "label CONTAINS %@", "Slides.xps")).firstMatch
        XCTAssertTrue(preview.waitForExistence(timeout: 5))
        preview.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertFalse(keyboard.exists, "Tapping the preview started a text edit")
        XCTAssertFalse(web.buttons["File row"].exists, "Tap triggered a long press")
        let metadata = web.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "XPS ·")).firstMatch
        XCTAssertTrue(metadata.waitForExistence(timeout: 5))
        metadata.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertFalse(web.buttons["File row"].exists, "Metadata tap opened the attachment menu")
        XCTAssertFalse(keyboard.exists, "Tapping attachment metadata started a text edit")
        for (arrow, other) in [(next,previous), (previous,next), (next,previous)] {
            XCTAssertTrue(arrow.isEnabled && arrow.isHittable)
            arrow.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
            XCTAssertTrue(other.wait(for: \.isEnabled, toEqual: true, timeout: 8))
            XCTAssertFalse(keyboard.exists, "Paging started a text edit")
        }
        let title = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Note title")).firstMatch
        title.tap()
        XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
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
        typeTitle("Keyboard viewport", into: title)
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
        XCTAssertTrue(more.waitForExistence(timeout: 5) && more.isHittable, "More must be visible before scrolling")
        // More stays pinned while the secondary formatting tools scroll underneath it.
        let ink = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Text color")).firstMatch
        if !ink.isHittable {
            let checklist = web.buttons["Checklist"]
            XCTAssertTrue(checklist.waitForExistence(timeout: 5))
            let left = app.coordinate(withNormalizedOffset: .zero)
                .withOffset(CGVector(dx: web.frame.minX + 20, dy: checklist.frame.midY))
            let right = left.withOffset(CGVector(dx: web.frame.width - 82, dy: 0))
            for _ in 0..<3 where !ink.isHittable {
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
    func testFontSheetWithTouchSelection() {
        let app = newLibrary()
        let compose = app.buttons["library.newNote"]
        XCTAssertTrue(compose.waitForExistence(timeout:20))
        compose.tap()
        let web = app.webViews.firstMatch
        func element(_ label:String) -> XCUIElement {
            web.descendants(matching:.any).matching(NSPredicate(format:"label == %@",label)).firstMatch
        }
        let body = element("Note contents")
        XCTAssertTrue(body.waitForExistence(timeout:20))
        body.tap()
        body.typeText("Selected words")
        body.coordinate(withNormalizedOffset:.zero).withOffset(CGVector(dx:35,dy:14)).doubleTap()
        let font = element("Font and size")
        let checklist = web.buttons["Checklist"]
        let left = app.coordinate(withNormalizedOffset:.zero)
            .withOffset(CGVector(dx:web.frame.minX+20,dy:checklist.frame.midY))
        let right = left.withOffset(CGVector(dx:web.frame.width-82,dy:0))
        for _ in 0..<3 where !font.isHittable {
            right.press(forDuration:0.05,thenDragTo:left)
        }
        XCTAssertTrue(font.isHittable)
        font.tap()
        let plus = web.buttons["Increase font size"]
        XCTAssertTrue(plus.waitForExistence(timeout:10))
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout:8))
        plus.tap()
        XCTAssertFalse(app.keyboards.firstMatch.exists)
        let apply = web.buttons["Apply"]
        XCTAssertTrue(apply.isEnabled)
        apply.tap()
        XCTAssertTrue(plus.waitForNonExistence(timeout:5))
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
        func addNotebook(_ name: String, nested:Bool = false) {
            let options = app.buttons["library.listOptions"]
            XCTAssertTrue(options.waitForExistence(timeout: 12))
            options.tap()
            if nested {
                app.buttons["Notebook actions"].tap()
                app.buttons["Organize"].tap()
            }
            app.buttons[nested ? "New subnotebook" : "New notebook"].tap()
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
        typeTitle("Site sample", into: title)
        showList(app)
        let row = app.buttons.matching(NSPredicate(
            format: "identifier BEGINSWITH %@ AND label CONTAINS %@", "library.note.", "Site sample"
        )).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        XCTAssertTrue(row.label.contains("Fieldwork"), row.label)
        addNotebook("Equipment")
        addNotebook("Lenses", nested:true)
        showScope("all", in: app)
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        row.tap()
        app.buttons["library.noteActions"].tap()
        app.buttons["Move to Notebook"].tap()
        let target = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Lenses")).firstMatch
        let expand = app.buttons["Expand Equipment"]
        XCTAssertTrue(expand.waitForExistence(timeout:10))
        XCTAssertFalse(target.exists)
        expand.tap()
        XCTAssertTrue(target.waitForExistence(timeout:5))
        app.buttons["Collapse Equipment"].tap()
        XCTAssertTrue(target.waitForNonExistence(timeout:5))
        expand.tap()
        XCTAssertTrue(target.waitForExistence(timeout: 10), app.debugDescription)
        target.tap()
        showList(app)
        let moved = app.buttons.matching(NSPredicate(
            format: "identifier BEGINSWITH %@ AND label CONTAINS %@ AND label CONTAINS %@", "library.note.", "Site sample", "Lenses"
        )).firstMatch
        XCTAssertTrue(moved.waitForExistence(timeout: 10))
        moved.press(forDuration: 1)
        XCTAssertTrue(app.buttons["Move to Notebook"].waitForExistence(timeout: 5))
        app.buttons["Move to Notebook"].tap()
        app.buttons["Cancel"].tap()
        moved.swipeLeft()
        let move = app.buttons["Move"]
        XCTAssertTrue(move.waitForExistence(timeout: 5))
        move.tap()
        let original = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Fieldwork")).firstMatch
        XCTAssertTrue(original.waitForExistence(timeout: 10))
        original.tap()
        showList(app)
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        XCTAssertTrue(row.label.contains("Fieldwork"), row.label)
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
        // A cold simulator can expose the textarea well before its keyboard accepts input.
        if GCKeyboard.coalesced == nil {
            let keyboard = app.keyboards.firstMatch
            XCTAssertTrue(keyboard.waitForExistence(timeout: 20))
            XCTAssertTrue(keyboard.keys.firstMatch.waitForExistence(timeout: 10))
        }
        // A single synthetic burst can drop the tail of a word while WebKit
        // switches keyboard contexts. Send real key events one at a time and
        // check the complete result without retyping any missing characters.
        func typeKeys(_ text: String) {
            for character in text { app.typeText(String(character)) }
        }
        typeKeys("Packing list")
        let named = expectation(for:NSPredicate(format:"value == %@", "Packing list"), evaluatedWith:title)
        wait(for:[named],timeout:35)
        body.tap()
        app.webViews.buttons["Checklist"].tap()
        func visibleBody() -> String {
            let value = body.value as? String ?? ""
            let labels = body.descendants(matching:.staticText).allElementsBoundByIndex.map(\.label)
            return ([value] + labels).joined(separator:"\n")
        }
        func enterLine(_ text:String) {
            typeKeys(text)
            let committed = expectation(for:NSPredicate(value:true), evaluatedWith:body) {
                visibleBody().contains(text)
            }
            wait(for:[committed], timeout:35)
        }
        XCTAssertTrue(boxes.firstMatch.waitForExistence(timeout:15))
        enterLine("Passport")
        let keyboardReturn = app.keyboards.descendants(matching: .any)
            .matching(NSPredicate(format: "label ==[c] %@ OR identifier ==[c] %@", "return", "return")).firstMatch
        func pressReturn() {
            if keyboardReturn.exists && keyboardReturn.isHittable { keyboardReturn.tap() }
            else { app.typeText("\n") }
        }
        pressReturn()
        XCTAssertTrue(boxes.element(boundBy:1).waitForExistence(timeout:15))
        let indent = app.webViews.buttons["Indent"], outdent = app.webViews.buttons["Outdent"]
        XCTAssertTrue(indent.waitForExistence(timeout: 10))
        XCTAssertTrue(indent.isEnabled)
        indent.tap()
        XCTAssertTrue(outdent.isEnabled)
        enterLine("Charger")
        outdent.tap()
        XCTAssertFalse(outdent.isEnabled)
        pressReturn()
        // WebKit publishes the new accessibility tree after the key event.
        let third = boxes.element(boundBy: 2)
        XCTAssertTrue(third.waitForExistence(timeout: 15))
        XCTAssertEqual(boxes.count, 3)
        // Prefer a real Backspace tap. Injecting a hardware Delete while the
        // software keyboard is visible can dismiss it during the next word.
        let delete = app.keyboards.keys["delete"].firstMatch
        if delete.exists && delete.isHittable { delete.tap() }
        else { app.typeText(XCUIKeyboardKey.delete.rawValue) }
        XCTAssertTrue(third.waitForNonExistence(timeout: 15))
        XCTAssertEqual(boxes.count, 2)
        enterLine("Ready to leave.")
        showList(app)
        let row = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@ AND label CONTAINS %@",
                                                   "library.note.", "Packing list")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        app.terminate()
        app.launch()
        XCTAssertTrue(row.waitForExistence(timeout: 12))
        row.tap()
        // After a cold relaunch the row can appear before WebKit has started.
        XCTAssertTrue(body.waitForExistence(timeout: 35))
        XCTAssertTrue(boxes.element(boundBy:1).waitForExistence(timeout:15))
        let saved = visibleBody()
        for text in ["Passport", "Charger", "Ready to leave."] {
            XCTAssertTrue(saved.contains(text), saved)
        }
        XCTAssertEqual(boxes.count, 2, app.webViews.debugDescription)
        let firstBox = boxes.element(boundBy: 0)
        let initialValue = String(describing: try XCTUnwrap(firstBox.value))
        firstBox.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        let changed = expectation(for:NSPredicate(value:true), evaluatedWith:firstBox) {
            guard let value = firstBox.value else { return false }
            return String(describing:value) != initialValue
        }
        wait(for:[changed],timeout:6)
        XCTAssertFalse(app.keyboards.firstMatch.exists)
        let checkedValue = String(describing: try XCTUnwrap(firstBox.value))
        XCTAssertNotEqual(initialValue, checkedValue)
        showList(app)
        row.tap()
        XCTAssertTrue(body.waitForExistence(timeout: 35))
        XCTAssertTrue(firstBox.waitForExistence(timeout: 15))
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
    func testNoteZoom() async throws {
        let app = newLibrary()
        let compose = app.buttons["library.newNote"]
        XCTAssertTrue(compose.waitForExistence(timeout: 15))
        compose.tap()
        let body = app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@", "Note contents")).firstMatch
        XCTAssertTrue(body.waitForExistence(timeout: 15))
        let original = body.frame.height
        let toolbarHeight = app.buttons["Find"].frame.height
        app.webViews.firstMatch.pinch(withScale: 0.6, velocity: -1)
        for _ in 0..<20 {
            if body.frame.height < original * 0.9 { break }
            try await Task.sleep(nanoseconds: 150_000_000)
        }
        XCTAssertLessThan(body.frame.height, original * 0.9)
        XCTAssertEqual(app.buttons["Find"].frame.height, toolbarHeight, accuracy: 1)
        app.buttons["library.noteActions"].tap()
        app.buttons["Zoom"].tap()
        app.buttons["Actual size (100%)"].tap()
        for _ in 0..<20 {
            if abs(body.frame.height - original) <= 2 { break }
            try await Task.sleep(nanoseconds: 150_000_000)
        }
        XCTAssertEqual(body.frame.height, original, accuracy: 2)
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
