import UIKit
import WebKit
import XCTest
@testable import LotsOfNotes

/// These tests use the HTML, CSS and JavaScript from the built application.
@MainActor
final class AttachmentWritingTests: XCTestCase {
    func testSmallPDFThumbnailFillsBoundsAndUnsupportedFilesStayTextOnly() throws {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let bounds = CGRect(x: 0, y: 0, width: 32, height: 16)
        try UIGraphicsPDFRenderer(bounds: bounds).writePDF(to: file) { context in
            context.beginPage()
            context.cgContext.setFillColor(gray: 0, alpha: 1)
            context.cgContext.fill(bounds)
        }
        let result = try XCTUnwrap(AttachmentThumbnail.render(url: file, kind: "pdf", page: 1, side: 256))
        let image = try XCTUnwrap(UIImage(data: try XCTUnwrap(result.png))?.cgImage)
        XCTAssertEqual(image.width, 256)
        XCTAssertEqual(image.height, 128)
        var samples = [UInt8](repeating:255, count:64)
        try samples.withUnsafeMutableBytes { buffer in
            let cg = try XCTUnwrap(CGContext(data:buffer.baseAddress, width:8, height:8, bitsPerComponent:8,
                                              bytesPerRow:8, space:CGColorSpaceCreateDeviceGray(),
                                              bitmapInfo:CGImageAlphaInfo.none.rawValue))
            cg.draw(image, in:CGRect(x:0,y:0,width:8,height:8))
        }
        XCTAssertTrue(samples.allSatisfy { $0 < 12 })
        XCTAssertNil(AttachmentThumbnail.render(url: file, kind: "pdf", page: 2, side: 256))
        XCTAssertNil(AttachmentThumbnail.render(url: file, kind: "image", page: 1, side: 256))
        try Data("   ".utf8).write(to: file)
        XCTAssertNil(AttachmentThumbnail.render(url: file, kind: "text", page: 1, side: 256))
        XCTAssertNil(AttachmentThumbnail.render(url: file, kind: "image", page: 1, side: 256))
    }

    func testNotebookCoverDesignsAreAvailable() throws {
        XCTAssertEqual(MobileBookCovers.folders.count, 24)
        XCTAssertEqual(MobileBookCovers.notebooks.count, 24)
        XCTAssertEqual(Set(MobileBookCovers.styles).count, 56)
        let folderColors = MobileBookCovers.folders.suffix(16).map(MobileBookCovers.title)
        let notebookColors = MobileBookCovers.notebooks.suffix(16).map(MobileBookCovers.title)
        XCTAssertEqual(folderColors, notebookColors)
        for style in MobileBookCovers.folders + MobileBookCovers.notebooks {
            let image = try XCTUnwrap(UIImage(named: "covers/" + style + ".png"), style)
            XCTAssertTrue(MobileBookCovers.isArtwork(image))
            XCTAssertEqual(image.size.width > image.size.height, style.hasPrefix("folder-"))
        }
    }

    func testKeyboardResizeRevealsCaretWithoutEditing() async throws {
        let page = try await openEditor()
        defer { page.close() }
        let html = String(repeating: "<p>Sample line.</p>", count: 43) + "<p><br></p><p>Final line.</p>"
        try await page.open(noteID: String(repeating: "d", count: 32), html: html)
        let result = try await page.web.callAsyncJavaScript("""
            const host = document.getElementById('lots-app');
            const pane = host.querySelector('.lon-page-scroll');
            const rich = host.querySelector('.lon-rich');
            const settle = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
            const initial = host.clientHeight;
            const selection = getSelection();
            const metrics = [];
            rich.focus({preventScroll:true});
            for (const target of [rich.children[40], rich.children[43], rich.lastElementChild]) {
                const node = target.firstChild.nodeType === Node.TEXT_NODE ? target.firstChild : target;
                const offset = node === target ? 0 : 3;
                selection.collapse(node, offset);
                host.style.height = initial + 'px';
                await settle();
                const box = () => target.getBoundingClientRect();
                const bottom = () => pane.getBoundingClientRect().bottom;
                pane.scrollTop += box().bottom - bottom() + 28;
                await settle();
                const before = pane.scrollTop;
                const keyboard = Math.min(265, Math.floor(initial * .38));
                host.style.height = (initial - keyboard) + 'px';
                if (target === rich.lastElementChild) phoneWriter.keyboardDidSettle();
                await settle();
                if (pane.scrollTop <= before || box().bottom > bottom() - 8 || box().top < pane.getBoundingClientRect().top)
                    throw Error('Hidden line '+[target.outerHTML,box().bottom,bottom(),before,pane.scrollTop]);
                if (selection.focusNode !== node || selection.focusOffset !== offset) throw Error('Caret moved on resize');
                metrics.push(Math.round(bottom() - box().bottom));
            }
            selection.setBaseAndExtent(rich.children[32].firstChild, 3, rich.children[33].firstChild, 4);
            const selected = selection.toString();
            await settle();
            if (selected !== selection.toString() || !selected) throw Error('Selection changed');
            pane.scrollTop -= 64;
            const manual = pane.scrollTop;
            await settle();
            if (Math.abs(manual - pane.scrollTop) > 1) throw Error('Manual scroll snapped back');
            rich.blur();
            pane.scrollTop = 150;
            host.style.height = initial + 'px';
            await settle();
            if (Math.abs(pane.scrollTop - 150) > 1) throw Error('Scrolled without focus');
            return metrics;
            """, arguments: [:], in: nil, contentWorld: .page)
        let gaps = try XCTUnwrap(result as? [Int])
        XCTAssertEqual(gaps.count, 3)
        XCTAssertTrue(gaps.allSatisfy { $0 >= 8 })
        XCTAssertEqual(page.bridge?.changes.count, 0)
    }

    func testPaperclipRendersInPhoneToolbar() async throws {
        let page = try await openEditor()
        defer { page.close() }
        try await page.open(noteID: String(repeating: "a", count: 32), html: "<p>Test</p>")
        let center = try await page.web.callAsyncJavaScript("""
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const button = document.querySelector('.lon-tools [data-writer-action="attach"]');
            const r = button.getBoundingClientRect(), x = r.left + r.width/2, y = r.top + r.height/2;
            if (button.disabled || document.elementFromPoint(x, y) !== button) throw Error("Attachment button is not tappable");
            return [x, y];
            """, arguments: [:], in: nil, contentWorld: .page)
        let point = try XCTUnwrap(center as? [Double])
        // Test the painted glyph, not just its hit target or the surrounding dividers.
        let config = WKSnapshotConfiguration()
        config.rect = CGRect(x: point[0] - 12, y: point[1] - 12, width: 24, height: 24)
        let snapshot = try await page.web.takeSnapshot(configuration: config)
        let evidence = XCTAttachment(image: snapshot)
        evidence.name = "Paperclip"
        evidence.lifetime = .keepAlways
        add(evidence)
        let image = try XCTUnwrap(snapshot.cgImage)
        var pixels = [UInt8](repeating: 0, count: 24 * 24)
        try pixels.withUnsafeMutableBytes { buffer in
            let context = try XCTUnwrap(CGContext(data: buffer.baseAddress, width: 24, height: 24,
                bitsPerComponent: 8, bytesPerRow: 24, space: CGColorSpaceCreateDeviceGray(),
                bitmapInfo: CGImageAlphaInfo.none.rawValue))
            context.draw(image, in: CGRect(x: 0, y: 0, width: 24, height: 24))
        }
        let ink = pixels.filter { abs(Int($0) - Int(pixels[0])) > 40 }
        XCTAssertGreaterThan(ink.count, 35, "The attachment button is blank")
    }

    func testTrashUndoSurvivesSyncAndCopyNotices() throws {
        let routes = MobileRouteInbox()
        var restored: [String] = []
        routes.offerTrashUndo(["one", "two"]) { restored.append(contentsOf: $0) }
        let earlier = try XCTUnwrap(routes.undo?.id)
        routes.announce("Synced")
        XCTAssertEqual(routes.notice, "Synced")
        XCTAssertEqual(routes.undo?.id, earlier)
        routes.restored(["one"])
        XCTAssertEqual(routes.undo?.noteIDs, ["two"])
        routes.offerTrashUndo(["three"]) { restored.append(contentsOf: $0) }
        let latest = try XCTUnwrap(routes.undo?.id)
        routes.announce("Note link copied")
        routes.undoTrash(earlier)
        XCTAssertTrue(restored.isEmpty)
        routes.undoTrash(latest)
        XCTAssertEqual(routes.notice, "Note link copied")
        XCTAssertEqual(routes.undo?.id, earlier)
        routes.undoTrash(earlier)
        routes.undoTrash(earlier)
        XCTAssertEqual(restored, ["three", "two"])
        XCTAssertNil(routes.undo)
        routes.offerTrashUndo(["four"]) { _ in XCTFail("An already restored note cannot be undone.") }
        routes.restored(["four"])
        XCTAssertNil(routes.undo)
        routes.offerTrashUndo(["five"]) { _ in XCTFail("Locking the library must clear the undo action.") }
        routes.dismissNotice()
        XCTAssertNil(routes.undo)
        XCTAssertNil(routes.notice)
    }

    func testCopyAppLinksToPrivatePasteboard() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = try LibraryStore(directory: directory)
        let book = try store.createNotebook(title: "Research")
        let note = try store.createNote(notebookID: book.id, title: "Fieldwork")
        let routes = MobileRouteInbox()
        let clipboard = UIPasteboard.withUniqueName()
        defer { UIPasteboard.remove(withName: clipboard.name) }
        for (kind, id) in [(LibraryAppLink.Kind.note, note.id), (.notebook, book.id)] {
            routes.copy(kind, id: id, from: store, to: clipboard)
            let expected = "lotsofnotes://" + kind.rawValue + "/" + id
            XCTAssertEqual(clipboard.string, expected)
            XCTAssertEqual(clipboard.url?.absoluteString, expected)
            XCTAssertEqual(routes.notice, kind == .note ? "Note link copied" : "Notebook link copied")
        }
        try store.setLocked(notebookID: book.id, locked: true)
        clipboard.string = "Unchanged"
        routes.copy(.note, id: note.id, from: store, to: clipboard)
        routes.copy(.notebook, id: book.id, from: store, to: clipboard)
        XCTAssertEqual(clipboard.string, "Unchanged")
    }

    func testOpeningNoteDownloadsOffscreenFilenameOnlyAttachment() async throws {
        let page = try await openEditor()
        defer { page.close() }
        let bridge = try XCTUnwrap(page.bridge)
        let attachmentID = String(repeating: "b", count: 32)
        bridge.missingFiles.insert(attachmentID)
        let received = expectation(description: "Opened note downloads an offscreen file")
        bridge.onDownload = { id in if id == attachmentID { received.fulfill() } }
        let noteID = String(repeating: "d", count: 32)
        let paragraphs = String(repeating: "<p>Content above the file</p>", count: 100)
        try await page.open(noteID: noteID, html: paragraphs + "<p><a href=':/" + attachmentID + "'>Archive.zip</a></p>")
        await fulfillment(of: [received], timeout: 8)
        let offscreen = try await page.web.callAsyncJavaScript(
            "return document.querySelector('[data-lon-href]').getBoundingClientRect().top >= innerHeight",
            arguments: [:], in: nil, contentWorld: .page)
        XCTAssertEqual(offscreen as? Bool, true)
        let menus = try await page.web.evaluateJavaScript("document.querySelectorAll('.lon-file-mode').length")
        XCTAssertEqual(menus as? Int, 0)
        XCTAssertTrue(bridge.changes.isEmpty)
    }

    func testTapBelowFinalPDFSavesOnTheSameNote() async throws {
        let page = try await openEditor()
        defer { page.close() }
        let noteID = String(repeating: "d", count: 32)
        let resourceID = String(repeating: "e", count: 32)
        let original = "<p><a href=\":/\(resourceID)\">Field notes.pdf</a></p>"
        try await page.open(noteID: noteID, html: original)
        let report = try await page.web.callAsyncJavaScript("""
            const rich = document.querySelector('.lon-rich');
            const start = performance.now();
            while (!rich.querySelector('.lon-file-picture')?.naturalWidth) {
                if (performance.now() - start > 6000) throw Error('The inline PDF did not render');
                await new Promise(resolve => setTimeout(resolve, 25));
            }
            const chip = rich.querySelector('[data-lon-href]');
            const tail = rich.querySelector(':scope > [data-lon-writing-tail="empty"]');
            if (!chip.querySelector('.lon-file-mode')) throw Error('A rendered PDF lost its display menu');
            if (!tail) throw Error('No writable line after the PDF');
            tail.scrollIntoView({block:'center'});
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const bounds = tail.getBoundingClientRect();
            const pdf = chip.querySelector('[data-lon-attachment-ui]').getBoundingClientRect();
            const hit = document.elementFromPoint(bounds.left + bounds.width/2, bounds.top + bounds.height/2);
            if (!hit || !tail.contains(hit)) throw Error('A tap below the PDF would miss the writing line');
            hit.dispatchEvent(new PointerEvent('pointerdown',{pointerType:'touch',button:0,isPrimary:true,bubbles:true,cancelable:true}));
            if (!tail.contains(getSelection().anchorNode)) throw Error('The caret stayed in the attachment');
            if (!document.execCommand('insertText',false,'Signed beneath the PDF.')) throw Error('WebKit rejected typing');
            await phoneWriter.flush();
            return {below:bounds.top >= pdf.bottom-1,width:bounds.width,height:bounds.height,
                    after:rich.lastElementChild.textContent,storedInFile:chip.textContent.includes('Signed beneath the PDF.')};
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        let result = try XCTUnwrap(report)
        XCTAssertEqual(result["below"] as? Bool, true)
        XCTAssertGreaterThan(try XCTUnwrap(result["width"] as? Double), 200)
        XCTAssertGreaterThan(try XCTUnwrap(result["height"] as? Double), 20)
        XCTAssertEqual(result["after"] as? String, "Signed beneath the PDF.")
        XCTAssertEqual(result["storedInFile"] as? Bool, false)

        let bridge = try XCTUnwrap(page.bridge)
        let edit = try XCTUnwrap(bridge.changes.last)
        XCTAssertEqual(bridge.changes.count, 1, "Viewing the PDF or moving the caret should not save a note")
        XCTAssertEqual(edit["id"] as? String, noteID)
        XCTAssertEqual(edit["markupLanguage"] as? Int, 2)
        let stored = try XCTUnwrap(edit["body"] as? String)
        XCTAssertTrue(stored.contains(":/"+resourceID))
        XCTAssertFalse(stored.contains("data-lon-writing-tail"))
        XCTAssertFalse(stored.contains("data-lon-attachment-ui"))
        XCTAssertFalse(stored.contains("data:image"))
        try await page.open(noteID: noteID, html: stored)
        let reopened = try await page.web.callAsyncJavaScript("""
            const rich = document.querySelector('.lon-rich');
            return rich.lastElementChild.tagName === 'P' &&
                rich.lastElementChild.textContent === 'Signed beneath the PDF.' && !rich.querySelector('[data-lon-writing-tail]');
            """, arguments: [:], in: nil, contentWorld: .page)
        XCTAssertEqual(reopened as? Bool, true)
    }

    func testSharedAttachmentRegressionInIOSWebKit() async throws {
        let page = try await openEditor()
        defer { page.close() }
        // The normal phone bridge authorizes the same synthetic note used by the shared suite.
        try await page.open(noteID: String(repeating: "d", count: 32), html: "<p>Test host</p>")
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "attachment-tail-browser", withExtension: "js"))
        let script = try String(contentsOf: url, encoding: .utf8)
        let result = try await page.web.callAsyncJavaScript(script + "\nreturn await runAttachmentTailBrowserRegression();",
            arguments: [:], in: nil, contentWorld: .page)
        XCTAssertTrue((result as? String)?.contains("native undo/redo") == true)
    }

    func testLibrarySearchUpdatesMountedEditorWithoutReopeningIt() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        defer { try? FileManager.default.removeItem(at:root) }
        let suite = "search-tests." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName:suite))
        defer { defaults.removePersistentDomain(forName:suite) }
        let store = try LibraryStore(directory:root)
        let folder = try store.createNotebook(title:"Fieldwork")
        let note = try store.createNote(notebookID:folder.id,title:"Keep this title",body:"<p>Apple pear apple</p>")
        let privacy = MobilePrivacy(store:store,defaults:defaults)
        let writer = MobileWriter()
        writer.store = store
        writer.privacy = privacy
        // A delayed request from the initial mount must not select an existing title.
        writer.startsTyping = .title
        let web = writer.makeWebView()
        let window = WriterPage(scene:try await hostScene(),web:web)
        defer { writer.detach(web); window.close() }
        func checkMatches(_ words: [String], count: Int) async throws {
            writer.update(note:note,settings:[:],matches:words)
            let deadline = Date().addingTimeInterval(8)
            while Date() < deadline {
                let script = "window.CSS?.highlights?.get('lots-search-matches')?.size ?? 0"
                if (try? await web.evaluateJavaScript(script)) as? Int == count { return }
                try await Task.sleep(nanoseconds:20_000_000)
            }
            XCTFail("Expected \(count) matches for \(words)")
        }
        try await checkMatches(["apple"],count:2)
        let session = writer.session
        XCTAssertFalse(session.isEmpty)
        XCTAssertNil(writer.startsTyping)
        let selectedTitle = try await web.evaluateJavaScript("document.activeElement === document.querySelector('.lon-title')")
        XCTAssertEqual(selectedTitle as? Bool, false)
        try await checkMatches(["pear"],count:1)
        try await checkMatches([],count:0)
        XCTAssertEqual(writer.session,session)
        XCTAssertEqual(store.note(id:note.id),note)
        _ = try await web.evaluateJavaScript("document.querySelector('.lon-title').value = 'Final keyboard suggestion'")
        try await MobileWriter.flushBeforeTrash([note.id], in:store)
        XCTAssertEqual(store.note(id:note.id)?.title,"Final keyboard suggestion")
    }

    func testStaleNativeRefreshAndKeyboardFinalizationPreserveTitle() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        defer { try? FileManager.default.removeItem(at:root) }
        let suite = "editor-tests." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName:suite))
        defer { defaults.removePersistentDomain(forName:suite) }
        let store = try LibraryStore(directory:root)
        let folder = try store.createNotebook(title:"Fieldwork")
        let original = try store.createNote(notebookID:folder.id,title:"Site ",body:"<p>Original body</p>")
        let privacy = MobilePrivacy(store:store,defaults:defaults)
        let writer = MobileWriter()
        writer.store = store
        writer.privacy = privacy
        let web = writer.makeWebView()
        let window = WriterPage(scene:try await hostScene(),web:web)
        defer { writer.detach(web); window.close() }
        writer.update(note:original,settings:[:])
        let deadline = Date().addingTimeInterval(60)
        while Date() < deadline {
            if (try? await web.evaluateJavaScript("document.querySelector('.lon-title')?.value ?? ''")) as? String == "Site " { break }
            try await Task.sleep(nanoseconds:20_000_000)
        }
        _ = try await web.callAsyncJavaScript("""
            const title = document.querySelector('.lon-title');
            title.focus(); title.value = 'Site sample';
            title.dispatchEvent(new Event('input',{bubbles:true}));
            await phoneWriter.flush();
            """,arguments:[:],in:nil,contentWorld:.page)
        XCTAssertEqual(store.note(id:original.id)?.title,"Site sample")

        // Reproduce an earlier SwiftUI view value being applied after a newer
        // WebKit keystroke already reached the model.
        writer.update(note:original,settings:[:])
        let visibleTitle = try await web.evaluateJavaScript("document.querySelector('.lon-title').value")
        XCTAssertEqual(visibleTitle as? String,"Site sample")
        _ = try await web.callAsyncJavaScript("""
            const title = document.querySelector('.lon-title');
            title.focus(); title.value += ' completed';
            // Keyboard finalization while leaving the view, with no final input event.
            await phoneWriter.flush();
            """,arguments:[:],in:nil,contentWorld:.page)
        XCTAssertEqual(store.note(id:original.id)?.title,"Site sample completed")
        XCTAssertEqual(store.note(id:original.id)?.body,original.body)
    }

    func testTypingDuringARemoteUpdateIsKept() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        defer { try? FileManager.default.removeItem(at:root) }
        let suite = "late-edit-tests." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName:suite))
        defer { defaults.removePersistentDomain(forName:suite) }
        let store = try LibraryStore(directory:root)
        let folder = try store.createNotebook(title:"Fieldwork")
        let original = try store.createNote(notebookID:folder.id,title:"Site",body:"<p>Original body</p>")
        for change in store.pendingSyncItems() { try store.acknowledgeSync(token:change.token) }
        let writer = MobileWriter()
        writer.store = store
        let privacy = MobilePrivacy(store:store,defaults:defaults)
        writer.privacy = privacy
        let web = writer.makeWebView()
        let window = WriterPage(scene:try await hostScene(),web:web)
        defer { writer.detach(web); window.close() }
        writer.update(note:original,settings:[:])
        let deadline = Date().addingTimeInterval(60)
        while Date() < deadline {
            if (try? await web.evaluateJavaScript("document.querySelector('.lon-rich')?.textContent")) as? String == "Original body" { break }
            try await Task.sleep(nanoseconds:20_000_000)
        }
        // These messages left the page before it was told to reopen the note.
        func send(_ text: String, revision: Int, generation: String) async throws {
            _ = try await web.callAsyncJavaScript("""
                await window.webkit.messageHandlers.lotsWriter.postMessage({name:'change',noteID:id,generation,
                    payload:{id,title:'Site',body:text,markupLanguage:2,revision}});
                """,arguments:["id":original.id,"text":text,"generation":generation,"revision":revision],in:nil,contentWorld:.page)
        }
        let typed = writer.session
        XCTAssertFalse(typed.isEmpty)
        var remote = try XCTUnwrap(store.data.items[original.id])
        remote.body = "<p>From another device</p>"
        remote.fields["updated_time"] = String(original.updatedAt + 1000)
        try store.applyRemote(remote)
        writer.update(note:store.note(id:original.id),settings:[:])
        XCTAssertNotEqual(writer.session,typed)
        try await send("<p>Original body</p>",revision:1000,generation:typed)
        XCTAssertEqual(store.syncIssues,0,"An unchanged snapshot needs no copy")
        try await send("<p>Original body a</p>",revision:1001,generation:typed)
        try await send("<p>Original body ab</p>",revision:1002,generation:typed)
        let copies = store.notes.filter(\.isConflict)
        XCTAssertEqual(copies.map(\.body),["<p>Original body ab</p>"])
        XCTAssertEqual(store.note(id:original.id)?.body,"<p>From another device</p>")
        XCTAssertNotNil(writer.issue)
        let refused: Void? = try? await send("<p>Forged</p>",revision:1003,generation:"unknown")
        XCTAssertNil(refused)
        XCTAssertEqual(store.notes.filter(\.isConflict).count,1)

        // Switching notes does not conflict, so late typing lands in the note.
        let current = try XCTUnwrap(store.note(id:original.id))
        let next = try store.createNote(notebookID:folder.id,title:"Next",body:"<p>Next</p>")
        let leaving = writer.session
        writer.update(note:next,settings:[:])
        try await send(current.body + "<p>more</p>",revision:2000,generation:leaving)
        XCTAssertEqual(store.note(id:original.id)?.body,current.body + "<p>more</p>")
        XCTAssertEqual(store.note(id:next.id)?.body,"<p>Next</p>")
        XCTAssertEqual(store.syncIssues,1)
    }

    func testLockingOneNoteLeavesTheAppOpen() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        defer { try? FileManager.default.removeItem(at:root) }
        let suite = "lock-tests." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName:suite))
        defer { defaults.removePersistentDomain(forName:suite) }
        let store = try LibraryStore(directory:root)
        let folder = try store.createNotebook(title:"Fieldwork")
        let secret = try store.createNote(notebookID:folder.id,title:"Secret",body:"x")
        let plain = try store.createNote(notebookID:folder.id,title:"Plain",body:"y")
        var prompts = 0
        let privacy = MobilePrivacy(store:store,defaults:defaults) { _ in prompts += 1; return true }
        await privacy.setAppLock(true)
        XCTAssertFalse(privacy.appLocked)
        await privacy.setLocked(noteID:secret.id,locked:true)
        XCTAssertEqual(prompts,1)
        XCTAssertFalse(privacy.appLocked,"Locking one note locked the whole app")
        XCTAssertFalse(store.canRead(noteID:secret.id))
        XCTAssertTrue(store.canRead(noteID:plain.id))
        let opened = await privacy.unlock()
        XCTAssertTrue(opened)
        XCTAssertEqual(prompts,2,"A protected note must ask again")
        XCTAssertTrue(store.canRead(noteID:secret.id))
        await privacy.setLocked(notebookID:folder.id,locked:true)
        XCTAssertFalse(privacy.appLocked)
        XCTAssertFalse(store.canRead(notebookID:folder.id))
        privacy.relock()
        XCTAssertTrue(privacy.appLocked)
        XCTAssertFalse(store.canRead(noteID:plain.id))
        let locked = MobilePrivacy(store:store,defaults:defaults) { _ in nil }
        let refused = await locked.unlock()
        XCTAssertFalse(refused)
        XCTAssertTrue(locked.appLocked)
    }

    func testInsertMenuCancellationAndLatePickerReply() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        defer { try? FileManager.default.removeItem(at:root) }
        let suite = "insert-tests." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName:suite))
        defer { defaults.removePersistentDomain(forName:suite) }
        let store = try LibraryStore(directory:root)
        let folder = try store.createNotebook(title:"Test")
        let note = try store.createNote(notebookID:folder.id,title:"Insert",body:"<p>Original body</p>")
        let privacy = MobilePrivacy(store:store,defaults:defaults)
        let writer = MobileWriter()
        writer.store = store; writer.privacy = privacy
        let web = writer.makeWebView()
        let window = WriterPage(scene:try await hostScene(),web:web)
        defer { writer.detach(web); window.close() }
        writer.update(note:note,settings:["size":16,"leading":1.55,"font":"System"])
        // A cold web process can take much longer to start on a GitHub runner.
        let deadline = Date().addingTimeInterval(60)
        var loaded = false
        while !loaded && Date() < deadline {
            loaded = (try? await web.evaluateJavaScript("document.querySelector('.lon-rich')?.textContent")) as? String == "Original body"
            if !loaded { try await Task.sleep(nanoseconds:20_000_000) }
        }
        XCTAssertTrue(loaded, "The editor did not load the note.")
        guard loaded else { return }
        var oldPicker: UUID?
        for picker in [WriterSheet.attach,.camera,.photos,.scan,.drawing] {
            _ = try await web.callAsyncJavaScript("""
                const rich=document.querySelector('.lon-rich'), clip=document.querySelector('.lon-attach');
                const node=rich.querySelector('p').firstChild;
                rich.focus();getSelection().setBaseAndExtent(node,0,node,8);
                clip.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerType:'touch'}));
                clip.click();rich.blur();getSelection().removeAllRanges();
                """,arguments:[:],in:nil,contentWorld:.page)
            let limit = Date().addingTimeInterval(2)
            while writer.sheet == nil && Date() < limit { try await Task.sleep(nanoseconds:10_000_000) }
            XCTAssertEqual(writer.sheet,.insert)
            writer.chooseInsertion(picker)
            XCTAssertNil(writer.sheet)
            writer.sheetDismissed()
            XCTAssertEqual(writer.sheet,picker)
            let currentPicker = writer.pickerID
            if let oldPicker {
                writer.completePicker(.failure(LibraryError.stale),requestID:oldPicker,noteID:note.id)
                XCTAssertEqual(writer.sheet,picker)
                XCTAssertNil(writer.issue)
            }
            writer.completePicker(.success([]),requestID:currentPicker,noteID:note.id)
            XCTAssertNil(writer.sheet)
            writer.sheetDismissed()
            oldPicker = currentPicker
            let selection = try await web.evaluateJavaScript("getSelection().toString()")
            XCTAssertEqual(selection as? String,"Original")
        }
        XCTAssertEqual(store.note(id:note.id),note)
    }

    func testUndoRedoInPackagedWebKit() async throws {
        try await runSharedWritingRegression(resource: "editor-undo-browser",
            entryPoint: "runEditorUndoRegression", expectedReport: "Undo and redo preserve")
    }

    func testTableEditingInPackagedWebKit() async throws {
        // Repeat with new web views. Opening a table menu used to switch
        // focus and move its anchor while the keyboard was animating.
        for _ in 0..<3 {
            try await runSharedWritingRegression(resource: "table-edit-browser",
                entryPoint: "runTableEditBrowserRegression", expectedReport: "reopened a saved note")
        }
    }

    func testChecklistReturnInPackagedWebKit() async throws {
        try await runSharedWritingRegression(resource: "checklist-return-browser",
            entryPoint: "runChecklistReturnBrowserRegression", expectedReport: "empty-list exits")
    }

    func testContinueExistingSyncedChecklistsInPhoneWriter() async throws {
        let page = try await openEditor()
        defer { page.close() }
        let cases = [
            (1, "- [x] First task\n- [ ] Next task"),
            (2, "<ul><li data-checked=\"true\">First task</li><li data-checked=\"false\">Next task</li></ul>")
        ]
        for (index, item) in cases.enumerated() {
            let id = String(repeating: String(index + 1), count: 32)
            try await page.open(noteID: id, html: item.1, format: item.0)
            let raw = try await page.web.callAsyncJavaScript("""
                const rich = document.querySelector('.lon-rich');
                const rows = rich.querySelectorAll('li');
                if (rows.length !== 2 || !rows[0].querySelector('input')?.checked ||
                    rows[1].querySelector('input')?.checked !== false) throw Error('Lost imported checklist states');
                rich.focus();
                const caret = document.createRange();
                caret.selectNodeContents(rows[1]); caret.collapse(false);
                const selection = getSelection();
                selection.removeAllRanges(); selection.addRange(caret);
                function softReturn() {
                    return !rich.dispatchEvent(new InputEvent('beforeinput', {
                        inputType:'insertParagraph', bubbles:true, cancelable:true
                    }));
                }
                if (!softReturn() || rich.querySelectorAll('li input').length !== 3) throw Error('Could not continue existing task');
                if (!softReturn()) throw Error('Could not leave new empty task');
                document.execCommand('insertText', false, 'Ordinary paragraph');
                await phoneWriter.flush();
                return rich.querySelectorAll('li input').length;
                """, arguments: [:], in: nil, contentWorld: .page)
            XCTAssertEqual(raw as? Int, 2)
            let stored = try XCTUnwrap(page.bridge?.changes.last)
            XCTAssertEqual(stored["id"] as? String, id)
            XCTAssertEqual(stored["markupLanguage"] as? Int, 2)
            try await page.open(noteID: id, html: try XCTUnwrap(stored["body"] as? String))
            let intact = try await page.web.evaluateJavaScript("""
                (() => { const rich=document.querySelector('.lon-rich'), boxes=rich.querySelectorAll('li input');
                    return boxes.length === 2 && boxes[0].checked && !boxes[1].checked &&
                        rich.lastElementChild.matches('p') && rich.lastElementChild.textContent === 'Ordinary paragraph';
                })()
                """)
            XCTAssertEqual(intact as? Bool, true)
        }
    }

    private func runSharedWritingRegression(resource: String, entryPoint: String, expectedReport: String) async throws {
        let page = try await openEditor()
        defer { page.close() }
        try await page.open(noteID: String(repeating: "e", count: 32), html: "<p>Writing test host</p>")
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: resource, withExtension: "js"))
        let script = try String(contentsOf: url, encoding: .utf8)
        let result = try await page.web.callAsyncJavaScript(script + "\nreturn await " + entryPoint + "(false);",
            arguments: [:], in: nil, contentWorld: .page)
        XCTAssertTrue((result as? String)?.contains(expectedReport) == true, String(describing: result))
    }

    private func hostScene() async throws -> UIWindowScene {
        // On a cold launch XCTest may start before the host's first scene is
        // active. Selection, native typing, and undo need a real foreground window.
        let deadline = Date().addingTimeInterval(5)
        while Date() < deadline {
            if let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
                .first(where: { $0.activationState == .foregroundActive && !$0.windows.isEmpty }) {
                return scene
            }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        return try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    }

    private func openEditor() async throws -> WriterPage {
        let scene = try await hostScene()
        let html = try XCTUnwrap(Bundle.main.url(forResource: "NoteEditor", withExtension: "html"))
        let ready = expectation(description: "The bundled phone writer is ready")
        let page = WriterPage(scene: scene, ready: ready)
        page.web.loadFileURL(html, allowingReadAccessTo: html.deletingLastPathComponent())
        await fulfillment(of: [ready], timeout: 60)
        let width = try await page.web.evaluateJavaScript("document.getElementById('lots-app').clientWidth")
        XCTAssertGreaterThan(width as? Double ?? 0, 200)
        return page
    }
}

@MainActor
private final class WriterPage {
    let web: WKWebView
    let bridge: WriterFixtureBridge?
    private let window: UIWindow
    private weak var previous: UIWindow?

    convenience init(scene: UIWindowScene, ready: XCTestExpectation) {
        let bridge = WriterFixtureBridge(ready: ready)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "lotsWriter")
        self.init(scene:scene,web:WKWebView(frame:.zero,configuration:config),bridge:bridge)
    }

    init(scene: UIWindowScene, web: WKWebView, bridge: WriterFixtureBridge? = nil) {
        previous = scene.windows.first(where: \.isKeyWindow)
        self.web = web
        self.bridge = bridge
        window = UIWindow(windowScene: scene)
        let controller = UIViewController()
        window.rootViewController = controller
        controller.view.addSubview(web)
        web.translatesAutoresizingMaskIntoConstraints = false
        let safe = controller.view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            web.leadingAnchor.constraint(equalTo: safe.leadingAnchor), web.topAnchor.constraint(equalTo: safe.topAnchor),
            web.trailingAnchor.constraint(equalTo: safe.trailingAnchor), web.bottomAnchor.constraint(equalTo: safe.bottomAnchor)
        ])
        window.makeKeyAndVisible()
        controller.view.layoutIfNeeded()
    }

    func open(noteID: String, html: String, format: Int = 2) async throws {
        _ = try await web.callAsyncJavaScript("phoneWriter.open(note)", arguments: ["note":[
            "id":noteID, "notebookId":String(repeating:"a",count:32), "title":"Field notes", "body":html,
            "markupLanguage":format, "readOnly":false, "generation":"fixture"
        ]], in:nil, contentWorld:.page)
    }

    func close() {
        if bridge != nil {
            web.configuration.userContentController.removeScriptMessageHandler(forName:"lotsWriter", contentWorld:.page)
        }
        web.stopLoading()
        window.isHidden = true
        window.rootViewController = nil
        previous?.makeKey()
    }
}

@MainActor
private final class WriterFixtureBridge: NSObject, WKScriptMessageHandlerWithReply {
    private var ready: XCTestExpectation?
    private(set) var changes: [[String:Any]] = []
    var missingFiles = Set<String>()
    var onDownload: ((String) -> Void)?
    private let png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4FBzsmtHKsHnVNB5lVwAo2gUykfRi6QAAAABJRU5ErkJggg=="

    init(ready: XCTestExpectation) { self.ready = ready }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let data = message.body as? [String:Any],
              let name = data["name"] as? String else { replyHandler(nil,"Invalid fixture message"); return }
        let payload = data["payload"] as? [String:Any] ?? [:]
        switch name {
        case "ready":
            ready?.fulfill(); ready = nil
            replyHandler(NSNull(),nil)
        case "metadata":
            if let id = payload["id"] as? String, missingFiles.contains(id) {
                replyHandler(["id":id, "title":"Archive.zip", "size":256, "mime":"application/zip",
                              "kind":"file", "local":false, "state":"missing", "previewSupported":false, "canPreview":false],nil)
                return
            }
            replyHandler(["id":payload["id"] ?? "", "title":"Field notes.pdf", "size":256, "mime":"application/pdf",
                          "kind":"pdf", "local":true, "state":"ready", "previewSupported":true, "canPreview":true],nil)
        case "download":
            guard let id = payload["id"] as? String, missingFiles.remove(id) != nil else { replyHandler(nil,"Unexpected download"); return }
            onDownload?(id)
            replyHandler(["id":id, "title":"Archive.zip", "size":256, "mime":"application/zip",
                          "kind":"file", "local":true, "state":"unsupported", "previewSupported":false, "canPreview":false],nil)
        case "preview":
            replyHandler(["state":"ready","page":1,"pageCount":1,"dataUrl":png],nil)
        case "change":
            changes.append(payload)
            replyHandler(NSNull(),nil)
        default:
            replyHandler(nil,"Unexpected phone editor request: "+name)
        }
    }
}
