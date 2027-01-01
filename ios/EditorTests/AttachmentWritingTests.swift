import Combine
import UIKit
import WebKit
import XCTest
@testable import LotsOfNotes

/// These tests use the HTML, CSS and JavaScript from the built application.
@MainActor
final class AttachmentWritingTests: XCTestCase {
    func testWritingFontCatalog() {
        XCTAssertEqual(WritingFonts.defaultFamily, "Arial")
        XCTAssertTrue(WritingFonts.families.contains(WritingFonts.defaultFamily))
        XCTAssertEqual(WritingFonts.defaultSize, 14)
        XCTAssertEqual(WritingFonts.defaultLeading, 1)
        XCTAssertEqual(WritingFonts.defaultParagraph, 0.5)
        let expected = Set(UIFont.familyNames.filter { !$0.hasPrefix(".") })
        XCTAssertTrue(expected.isSubset(of:Set(WritingFonts.presets + WritingFonts.families)))
        XCTAssertGreaterThan(WritingFonts.families.count, 10)
        XCTAssertEqual(Set(WritingFonts.families).count, WritingFonts.families.count)
    }

    func testLeavingEarlyIsNotAFailedLaunch() throws {
        let name = "launch-health-" + UUID().uuidString
        let previous = LaunchHealth.defaults
        LaunchHealth.defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer {
            LaunchHealth.defaults.removePersistentDomain(forName: name)
            LaunchHealth.defaults = previous
        }
        // Two processes that ended before notes opened.
        for _ in 0..<2 { LaunchHealth.begin(); LaunchHealth.failed() }
        XCTAssertTrue(LaunchHealth.requiresRecovery)
        LaunchHealth.begin()
        LaunchHealth.succeeded()
        // Brief visits that reached the background before the startup timer.
        for _ in 0..<3 {
            LaunchHealth.begin()
            LaunchHealth.succeeded()
            XCTAssertFalse(LaunchHealth.requiresRecovery)
        }
    }

    func testFindFieldEscapeRouting() {
        let field = NoteFindField.Field()
        var closed = 0
        field.close = { closed += 1 }
        XCTAssertTrue(NoteFindField.Field.isEscape(.keyboardEscape, modifiers: [.alphaShift]))
        XCTAssertTrue(NoteFindField.Field.isEscape(.keyboardEscape, modifiers: []))
        XCTAssertFalse(NoteFindField.Field.isEscape(.keyboardEscape, modifiers: [.command]))
        XCTAssertFalse(NoteFindField.Field.isEscape(.keyboardA, modifiers: []))
        field.text = "journal"
        field.insertText("\u{1B}")
        XCTAssertEqual(closed, 1)
        XCTAssertEqual(field.text, "journal")
        XCTAssertTrue(field.accessibilityPerformEscape())
        XCTAssertEqual(closed, 2)
        let command = field.keyCommands?.first { $0.input == UIKeyCommand.inputEscape && $0.modifierFlags.isEmpty }
        guard let command, let action = command.action else { return XCTFail("Missing Escape key command") }
        XCTAssertTrue(command.wantsPriorityOverSystemBehavior)
        XCTAssertTrue(UIApplication.shared.sendAction(action, to:field, from:command, for:nil))
        XCTAssertEqual(closed, 3)
        XCTAssertEqual(field.text, "journal")
    }

    private func samplePhoto(_ folder: URL) throws -> URL {
        let url = folder.appendingPathComponent("Example.png")
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size:CGSize(width:120,height:80),format:format).pngData { context in
            UIColor.red.setFill()
            context.fill(CGRect(x:0,y:0,width:60,height:80))
            UIColor.blue.setFill()
            context.fill(CGRect(x:60,y:0,width:60,height:80))
        }
        try image.write(to:url)
        return url
    }

    func testPhotoRotationAndCrop() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        defer { try? FileManager.default.removeItem(at:root) }
        let source = try samplePhoto(root)
        let original = try Data(contentsOf:source)
        let preview = try PhotoFraming.preview(source)
        XCTAssertEqual(preview.width,120)
        XCTAssertEqual(preview.height,80)
        var frame = PhotoFraming()
        frame.rect = frame.adjusted(handle:CGPoint(x:1,y:1),delta:CGSize(width:-0.5,height:2),minimum:CGSize(width:0.1,height:0.1))
        XCTAssertEqual(frame.rect,CGRect(x:0,y:0,width:0.5,height:1))
        frame.rotate(clockwise:true)
        XCTAssertEqual(frame.rect,CGRect(x:0,y:0,width:1,height:0.5))
        let output = try frame.write(source)
        defer { output.discardStaging() }
        let image = try PhotoFraming.preview(output.url)
        XCTAssertEqual(image.width,80)
        XCTAssertEqual(image.height,60)
        let ctx = try XCTUnwrap(CGContext(data:nil,width:1,height:1,bitsPerComponent:8,bytesPerRow:4,
            space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue))
        ctx.draw(image,in:CGRect(x:0,y:0,width:1,height:1))
        let pixel = try XCTUnwrap(ctx.data).assumingMemoryBound(to:UInt8.self)
        XCTAssertGreaterThan(pixel[0],240)
        XCTAssertLessThan(pixel[2],15)
        frame.rotate(clockwise:false)
        XCTAssertEqual(frame.turns,0)
        XCTAssertEqual(frame.rect,CGRect(x:0,y:0,width:0.5,height:1))
        XCTAssertEqual(try Data(contentsOf:source),original)
    }

    func testFramedPhotoHTMLExport() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true)
        defer { try? FileManager.default.removeItem(at:folder) }
        let source = try samplePhoto(folder)
        let id = String(repeating:"a",count:32)
        let html = #"<img src=":/\#(id)" data-lon-framing="1,0,0,1000000,500000">"#
        let file = try await NoteFileExporter.export(title:"Example",html:html,format:.html) { _ in source }
        defer { NoteFileExporter.discard(file) }
        let result = try String(contentsOf:file,encoding:.utf8)
        let payload = try XCTUnwrap(result.components(separatedBy:"data:image/png;base64,").last?.split(separator:"\"").first)
        let bytes = try XCTUnwrap(Data(base64Encoded:String(payload)))
        let image = try XCTUnwrap(UIImage(data:bytes))
        XCTAssertEqual(image.size,CGSize(width:80,height:60))
        XCTAssertFalse(result.contains("data-lon-framing"))
    }

    func testExportSurvivesVectorAndDamagedImages() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true)
        defer { try? FileManager.default.removeItem(at:folder) }
        let drawing = folder.appendingPathComponent("drawing.svg"), damaged = folder.appendingPathComponent("damaged.png")
        try Data(#"<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>"#.utf8).write(to:drawing)
        try Data("not a picture".utf8).write(to:damaged)
        let first = String(repeating:"a",count:32), second = String(repeating:"b",count:32)
        let html = #"<p>Start</p><img src=":/\#(first)" alt="Plan"><img src=":/\#(second)" alt="Scan"><p>End</p>"#
        let file = try await NoteFileExporter.export(title:"Example",html:html,format:.html,offlineLabel:{ _ in nil }) {
            $0 == first ? drawing : damaged
        }
        defer { NoteFileExporter.discard(file) }
        let result = try String(contentsOf:file,encoding:.utf8)
        XCTAssertTrue(result.contains("data:image/svg+xml;base64,"))
        XCTAssertTrue(result.contains("Scan (attachment unavailable offline)"))
        XCTAssertTrue(result.contains("End"))
    }

    func testEditPhotoInPlaceAndUndo() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        defer { try? FileManager.default.removeItem(at:root) }
        let suite = "photo." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName:suite))
        defer { defaults.removePersistentDomain(forName:suite) }
        let store = try LibraryStore(directory:root.appendingPathComponent("store"))
        let folder = try store.createNotebook(title:"Example")
        let original = try store.createNote(notebookID:folder.id,title:"Images",body:"")
        let source = try samplePhoto(root)
        let item = try store.attachFile(source,to:original.id)
        let image = "<img src=\":/\(item.id)\" alt=\"Trail\" data-lon-attachment-mode=\"small\">"
        let body = "<p>Before\(image)Between\(image)After</p>"
        let note = try store.saveNote(id:original.id,title:original.title,body:body,expectedUpdatedAt:original.updatedAt,markupLanguage:2)
        let privacy = MobilePrivacy(store:store,defaults:defaults)
        let sync = JoplinSync(store:store,defaults:defaults,readCredentials:{nil},writeCredentials:{ _ in },deleteCredentials:{})
        let writer = MobileWriter()
        writer.store = store
        writer.privacy = privacy
        writer.sync = sync
        let web = writer.makeWebView()
        let window = WriterPage(scene:try await hostScene(),web:web)
        defer { writer.detach(web); window.close(); withExtendedLifetime((privacy,sync)) {} }
        writer.update(note:note,settings:[:])
        func open() async throws -> MobileWriter.PhotoRequest {
            let deadline = Date().addingTimeInterval(15)
            while Date() < deadline {
                if let request = writer.photoRequest { return request }
                _ = try? await web.evaluateJavaScript("""
                    (() => {
                        // Both copies use the same file. The second preview may
                        // hydrate first while the edited copy is being rebuilt.
                        const card = document.querySelector('[data-lon-image]')?.querySelector('.lon-file')
                        if (!card?.querySelector('img') || card.querySelector('.lon-file-actions')) return
                        card.querySelector('img').click()
                        card.querySelector('.lon-file-more').click()
                        card.querySelector('[aria-label="Crop & Rotate…"]').click()
                    })()
                    """)
                try await Task.sleep(for:.milliseconds(100))
            }
            return try XCTUnwrap(writer.photoRequest)
        }
        let cancelled = try await open()
        writer.finishPhoto(cancelled,framing:nil)
        XCTAssertEqual(store.note(id:note.id)?.body,body)
        let request = try await open()
        var edit = PhotoFraming()
        edit.rotate(clockwise:false)
        XCTAssertEqual(PhotoFraming(wire:edit.wire),edit)
        XCTAssertNil(PhotoFraming(wire:"0,1,0,0,1"))
        writer.finishPhoto(request,framing:edit)
        for _ in 0..<100 {
            if store.note(id:note.id)?.body != body { break }
            try await Task.sleep(for:.milliseconds(50))
        }
        let changed = try XCTUnwrap(store.note(id:note.id)?.body)
        XCTAssertEqual(changed.components(separatedBy:item.id).count,3)
        XCTAssertEqual(changed.components(separatedBy:"data-lon-framing").count,2)
        XCTAssertTrue(changed.contains(edit.wire))
        XCTAssertEqual(try Data(contentsOf:request.url),try Data(contentsOf:source))
        let reopened = try await open()
        XCTAssertEqual(reopened.initial,edit)
        writer.finishPhoto(reopened,framing:nil)
        _ = try await web.evaluateJavaScript("""
            (() => {
              const first=document.querySelector('.lon-file');
              first.querySelector('img').click();
              first.querySelector('.lon-file-more').click();
              first.querySelector('[aria-label="Save edited copy…"]').click();
            })()
            """)
        for _ in 0..<100 {
            if writer.exported != nil { break }
            try await Task.sleep(for:.milliseconds(50))
        }
        let copy = try XCTUnwrap(writer.exported)
        XCTAssertEqual(try PhotoFraming.preview(copy).width,80)
        XCTAssertEqual(try PhotoFraming.preview(copy).height,120)
        NoteFileExporter.discard(copy)
        writer.exported = nil
        writer.sheet = nil
        XCTAssertEqual(changed.components(separatedBy:"Trail").count,3)
        XCTAssertEqual(changed.components(separatedBy:"data-lon-attachment-mode").count,3)
        XCTAssertTrue(changed.components(separatedBy:"Between").last?.contains(item.id) == true)
        XCTAssertFalse(changed.contains("lon-file"))
        _ = try await web.evaluateJavaScript("document.querySelector('[data-writer-action=undo]').click()")
        for _ in 0..<100 {
            if store.note(id:note.id)?.body == body { break }
            try await Task.sleep(for:.milliseconds(50))
        }
        XCTAssertEqual(store.note(id:note.id)?.body,body)
        let stale = try await open()
        writer.clear()
        writer.finishPhoto(stale,framing:edit)
        XCTAssertEqual(store.note(id:note.id)?.body,body)
    }

    func testLocalXPSPreviewInput() throws {
        XCTAssertEqual(AttachmentThumbnail.kind("application/vnd.ms-xpsdocument"), "xps")
        XCTAssertEqual(AttachmentThumbnail.kind("application/oxps"), "xps")
        XCTAssertEqual(AttachmentThumbnail.kind("application/octet-stream", title: "Pages.XPS"), "xps")
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: url) }
        let bytes = Data([0x50,0x4b,3,4,0,1])
        try bytes.write(to: url)
        XCTAssertEqual(AttachmentThumbnail.render(url: url, kind: "xps", page: 1, side: 512)?.xpsSize, bytes.count)
        XCTAssertEqual(try AttachmentThumbnail.xpsRange(url:url,offset:2,length:4,expectedSize:6),bytes.suffix(4))
        XCTAssertThrowsError(try AttachmentThumbnail.xpsRange(url:url,offset:3,length:4,expectedSize:6))
        XCTAssertThrowsError(try AttachmentThumbnail.xpsRange(url:url,offset:Int.max,length:1,expectedSize:6))
        XCTAssertThrowsError(try AttachmentThumbnail.xpsRange(url:url,offset:0,length:1,expectedSize:7))
        let file = try FileHandle(forWritingTo:url)
        try file.truncate(atOffset:64*1024*1024)
        XCTAssertNotNil(AttachmentThumbnail.render(url:url,kind:"xps",page:1,side:512))
        XCTAssertThrowsError(try AttachmentThumbnail.xpsRange(url:url,offset:0,length:262145,expectedSize:64*1024*1024))
        try file.truncate(atOffset:64*1024*1024+1)
        try file.close()
        XCTAssertNil(AttachmentThumbnail.render(url:url,kind:"xps",page:1,side:512))
        try Data("invalid".utf8).write(to: url)
        XCTAssertNil(AttachmentThumbnail.render(url: url, kind: "xps", page: 1, side: 512))
    }

    func testLargeXPSInlineInPhoneWriter() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        defer { try? FileManager.default.removeItem(at:root) }
        let parts = root.appendingPathComponent("parts")
        try FileManager.default.createDirectory(at:parts,withIntermediateDirectories:true)
        func part(_ name: String, _ xml: String) throws {
            try Data(xml.utf8).write(to:parts.appendingPathComponent(name))
        }
        try part("Doc.fdseq", #"<FixedDocumentSequence><DocumentReference Source="Doc.fdoc"/></FixedDocumentSequence>"#)
        try part("Doc.fdoc", #"<FixedDocument><PageContent Source="1.fpage"/><PageContent Source="2.fpage"/></FixedDocument>"#)
        try part("1.fpage", ##"<FixedPage Width="200" Height="100"><Path Fill="#FF0000" Data="M0,0 L200,0 200,100 0,100 Z"/></FixedPage>"##)
        // Later pages can load outlines from a separate part and exceed 4 MiB of XML.
        try part("Shapes.dict", ##"<ResourceDictionary xmlns:x="http://schemas.microsoft.com/xps/2005/06/resourcedictionary-key"><PathGeometry x:Key="shape" FillRule="NonZero" Figures="M0,0 L100,0 100,200 0,200 Z"/></ResourceDictionary>"##)
        try part("2.fpage", ##"<FixedPage Width="100" Height="200"><FixedPage.Resources><ResourceDictionary Source="/Shapes.dict"/></FixedPage.Resources><Path Fill="#0000FF" Data="{StaticResource shape}"/>"## + String(repeating:" ",count:4*1024*1024) + "</FixedPage>")
        // Keep an unrelated part incompressible so the ZIP exceeds the old phone limit.
        var noise = Data(count:13*1024*1024)
        noise.withUnsafeMutableBytes { buffer in arc4random_buf(buffer.baseAddress!, buffer.count) }
        try noise.write(to:parts.appendingPathComponent("unused.bin"))
        let url = root.appendingPathComponent("Pages.xps")
        try CollectionArchive.compress(parts,to:url)
        let suite = "large-xps." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName:suite))
        defer { defaults.removePersistentDomain(forName:suite) }
        let store = try LibraryStore(directory:root.appendingPathComponent("store"))
        let folder = try store.createNotebook(title:"Prints")
        let original = try store.createNote(notebookID:folder.id,title:"Test pages",body:"")
        let item = try store.attachFile(url,to:original.id)
        XCTAssertGreaterThan(item.size,12*1024*1024)
        let body = "<p><a href=\":/\(item.id)\">Pages.xps</a></p>"
        let note = try store.saveNote(id:original.id,title:original.title,body:body,expectedUpdatedAt:original.updatedAt,markupLanguage:2)
        let privacy = MobilePrivacy(store:store,defaults:defaults)
        let sync = JoplinSync(store:store,defaults:defaults,readCredentials:{nil},writeCredentials:{ _ in },deleteCredentials:{})
        let writer = MobileWriter()
        writer.store = store
        writer.privacy = privacy
        writer.sync = sync
        let web = writer.makeWebView()
        let window = WriterPage(scene:try await hostScene(),web:web)
        defer { writer.detach(web); window.close(); withExtendedLifetime((privacy,sync)) {} }
        writer.update(note:note,settings:[:])
        for page in 1...2 {
            let deadline = Date().addingTimeInterval(15)
            var ready = false
            while Date() < deadline {
                let value = try? await web.evaluateJavaScript("""
                    (() => {
                        const img = document.querySelector('.lon-file-picture');
                        return !!img && (img.naturalWidth > img.naturalHeight) === (\(page) === 1) &&
                            document.querySelector('.lon-file-count')?.textContent === '\(page) / 2';
                    })()
                    """)
                if value as? Bool == true { ready = true; break }
                try await Task.sleep(nanoseconds:50_000_000)
            }
            guard ready else {
                let status = try? await web.evaluateJavaScript("document.querySelector('.lon-file')?.innerText || 'no attachment'")
                return XCTFail("Missing large XPS page \(page), \(status ?? "no response")")
            }
            if page == 1 { _ = try await web.evaluateJavaScript("document.querySelector('[aria-label=\"Next XPS page\"]').click()") }
        }
        _ = try await web.evaluateJavaScript("document.querySelector('.lon-file-more').click(); document.querySelector('[aria-label=\"Save to Files…\"]').click()")
        for _ in 0..<150 {
            if writer.exported != nil { break }
            try await Task.sleep(nanoseconds:50_000_000)
        }
        let copy = try XCTUnwrap(writer.exported)
        defer { NoteFileExporter.discard(copy) }
        XCTAssertTrue(FileManager.default.contentsEqual(atPath:url.path,andPath:copy.path))
        XCTAssertEqual(copy.lastPathComponent,"Pages.xps")
        XCTAssertEqual(store.note(id:note.id)?.body,body)
    }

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

    func testPrivacyPolicyIsBundled() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource:"privacy-policy",withExtension:"txt"))
        let policy = try String(contentsOf:url,encoding:.utf8)
        XCTAssertTrue(policy.hasPrefix("Privacy Policy"))
        XCTAssertTrue(policy.contains("Retention and deletion"))
        XCTAssertTrue(policy.contains("Questions and updates"))
    }

    func testNotebookCoverDesignsAreAvailable() throws {
        XCTAssertEqual(MobileBookCovers.folders.count, 24)
        XCTAssertEqual(MobileBookCovers.notebooks.count, 24)
        XCTAssertEqual(Set(MobileBookCovers.styles).count, 56)
        let folderColors = MobileBookCovers.folders.suffix(16).map(MobileBookCovers.title)
        let notebookColors = MobileBookCovers.notebooks.suffix(16).map(MobileBookCovers.title)
        XCTAssertEqual(folderColors, notebookColors)
        for style in MobileBookCovers.folders + MobileBookCovers.notebooks {
            let image = try XCTUnwrap(UIImage(named: "covers/" + style + ".webp"), style)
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
            // Drag either handle beyond the viewport while a keyboard resize
            // callback is pending. The native selector must own the scroll.
            for (const [start,end] of [[2,40],[40,2],[5,36]]) {
                selection.setBaseAndExtent(rich.children[start].firstChild,1,rich.children[end].firstChild,3);
                pane.scrollTop = 220;
                const top = pane.scrollTop;
                phoneWriter.keyboardDidSettle();
                document.dispatchEvent(new Event('selectionchange'));
                await settle();
                if (Math.abs(top-pane.scrollTop)>1 || selection.focusNode!==rich.children[end].firstChild ||
                    selection.anchorNode!==rich.children[start].firstChild) throw Error('Selection handle moved the note');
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

    func testSectionTitleStartAndMultilineSelection() async throws {
        let page = try await openEditor()
        defer { page.close() }
        let html = "<details open><summary>Trip</summary><div>First</div><div>Second</div></details>"
        try await page.open(noteID: String(repeating: "d",count:32),html:html)
        let result = try await page.web.callAsyncJavaScript("""
            const rich = document.querySelector('.lon-rich'), sel = getSelection();
            const section = rich.querySelector('details'), title = section.querySelector('summary');
            rich.focus();
            sel.collapse(title.firstChild,0);
            rich.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertParagraph',bubbles:true,cancelable:true}));
            if (!section.previousElementSibling?.matches('p') || !title.contains(sel.anchorNode) || sel.anchorOffset !== 0) throw Error('Missing line above section');
            const lines = title.nextElementSibling.children;
            sel.setBaseAndExtent(lines[1].firstChild,4,lines[0].firstChild,1);
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            if (sel.toString().split(String.fromCharCode(10)).join('') !== 'irstSeco') throw Error('Selection moved');
            document.execCommand('insertText',false,'oo');
            return section.textContent;
            """,arguments:[:],in:nil,contentWorld:.page)
        XCTAssertEqual(result as? String,"TripFoond")
    }

    func testSectionReentryAndSelectedFont() async throws {
        let page = try await openEditor()
        defer { page.close() }
        let html = "<details open><summary>Trip</summary><div><br></div></details><p>Outside</p>"
        try await page.open(noteID: String(repeating: "c",count:32),html:html)
        let output = try await page.web.callAsyncJavaScript("""
            const rich = document.querySelector('.lon-rich'), sel = getSelection();
            const input = type => rich.dispatchEvent(new InputEvent('beforeinput',
                {inputType:type,bubbles:true,cancelable:true}));
            const heading = rich.querySelector('summary'), content = heading.nextElementSibling;
            rich.focus();
            sel.collapse(content,0);
            if (input('deleteContentBackward') || !content.contains(sel.anchorNode))
                throw Error('Backspace crossed the section boundary');
            sel.collapse(heading.firstChild,4);
            if (input('deleteContentForward') || !heading.contains(sel.anchorNode))
                throw Error('Delete crossed the section boundary');
            if (input('insertParagraph') || !content.contains(sel.anchorNode))
                throw Error('Return should enter the section body');
            document.execCommand('insertText',false,'Packing');
            sel.setBaseAndExtent(content.firstChild,0,content.firstChild,4);
            document.dispatchEvent(new Event('selectionchange'));
            const button = document.querySelector('.lon-tools [data-writer-action="font"]');
            button.scrollIntoView({block:'nearest',inline:'center'});
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            button.click();
            const dialog = document.querySelector('.lon-font-dialog');
            if (!dialog.closest('dialog[open]') || document.activeElement===rich) throw Error('Keyboard focus retained');
            dialog.querySelector('input').focus();
            button.closest('.lon-tools').scrollLeft=0;
            window.dispatchEvent(new Event('resize'));
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            if (!dialog.isConnected || document.activeElement!==dialog.querySelector('input')) throw Error('Lost font dialog on resize');
            dialog.querySelector('select').value='Georgia';
            dialog.querySelector('input').value='22';
            dialog.dispatchEvent(new Event('input'));
            dialog.requestSubmit();
            const span = content.querySelector('span');
            if (span?.textContent!=='Pack' || span.style.fontSize!=='22px' || span.style.fontFamily!=='Georgia')
                throw Error('Font formatted the wrong text');
            sel.selectAllChildren(span);
            document.dispatchEvent(new Event('selectionchange'));
            button.click();
            const reopened = document.querySelector('.lon-font-dialog');
            if (reopened.querySelector('select').value!=='Georgia') throw Error('Font selection missing');
            reopened.querySelector('button').click();
            sel.collapse(content,content.childNodes.length);
            if (input('insertParagraph') || !heading.parentNode.contains(sel.anchorNode))
                throw Error('First Return left the section');
            if (input('insertParagraph') || !heading.parentNode.contains(sel.anchorNode))
                throw Error('Second Return left the section');
            document.execCommand('insertText',false,'-');
            if (rich.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertText',data:' ',cancelable:true,bubbles:true})))
                throw Error('Space did not start list');
            document.execCommand('insertText',false,'Milk');
            if (rich.querySelector('details ul > li')?.textContent !== 'Milk')
                throw Error('Bullet list inside section missing');
            return [heading.textContent,content.textContent,rich.lastElementChild.textContent];
            """,arguments:[:],in:nil,contentWorld:.page)
        XCTAssertEqual(output as? [String],["Trip","PackingMilk","Outside"])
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

    func testNativeAudioAndAuthorizedReads() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:root,withIntermediateDirectories:true)
        defer { try? FileManager.default.removeItem(at:root) }
        let suite="audio-test."+UUID().uuidString
        let defaults=try XCTUnwrap(UserDefaults(suiteName:suite))
        defer {defaults.removePersistentDomain(forName:suite)}
        let store=try LibraryStore(directory:root.appendingPathComponent("store"))
        let book=try store.createNotebook(title:"Media")
        let original=try store.createNote(notebookID:book.id,title:"Player",body:"")
        let url=root.appendingPathComponent("Silence.wav")
        var wav=Data("RIFF".utf8)
        func word(_ value:UInt32) {withUnsafeBytes(of:value.littleEndian){wav.append(contentsOf:$0)}}
        word(64036);wav.append(Data("WAVEfmt ".utf8))
        word(16);word(65537);word(8000);word(16000);word(1048578)
        wav.append(Data("data".utf8));word(64000);wav.append(Data(count:64000))
        try wav.write(to:url)
        let item=try store.attachFile(url,to:original.id)
        let key="media.resume."+item.id
        defer {UserDefaults.standard.removeObject(forKey:key)}
        let body="<p><a href=':/\(item.id)'>Silence.wav</a></p>"
        let note=try store.saveNote(id:original.id,title:original.title,body:body,expectedUpdatedAt:original.updatedAt,markupLanguage:2)
        let privacy=MobilePrivacy(store:store,defaults:defaults)
        let sync=JoplinSync(store:store,defaults:defaults,readCredentials:{nil},writeCredentials:{_ in},deleteCredentials:{})
        let writer=MobileWriter()
        writer.store=store;writer.privacy=privacy;writer.sync=sync
        let web=writer.makeWebView()
        let window=WriterPage(scene:try await hostScene(),web:web)
        defer {writer.clear();writer.detach(web);window.close();withExtendedLifetime((privacy,sync)) {}}
        writer.update(note:note,settings:[:])
        for _ in 0..<200 {
            if try await web.evaluateJavaScript("!!document.querySelector('.lon-play')") as? Bool == true {break}
            try await Task.sleep(nanoseconds:100_000_000)
        }
        let ok=try await web.callAsyncJavaScript("""
            const data=await notesAPI.mediaRange(id,note,64044,0,4);
            if(atob(data)!=='RIFF') return false;
            const control=(action,params={})=>notesAPI.audio({id,action,token:'test',...params});
            const state=await control('play',{speed:1.25,volume:0});
            const paused=await control('pause');
            const seek=await control('seek',{time:2});
            const range={repeat:true,loopStart:1,loopEnd:2};
            await control('repeat',range);
            await control('play',{...range,speed:1,volume:0});
            await new Promise(resolve=>setTimeout(resolve,1500));
            const looped=await control('status');
            await control('repeat',{repeat:false});
            await new Promise(resolve=>setTimeout(resolve,1100));
            const continued=await control('status');
            await control('stop');
            return looped.playing && looped.time>=1 && looped.time<2 && continued.time>2 &&
                state.playing && !paused.playing && Math.abs(seek.time-2)<0.1 && state.duration===4;
            """,arguments:["id":item.id,"note":note.id],in:nil,contentWorld:.page)
        XCTAssertTrue(ok as? Bool == true)
        XCTAssertEqual(store.note(id:note.id)?.body,note.body)
        XCTAssertEqual(try Data(contentsOf:url),wav)
    }

    func testLocalMediaInWebKit() async throws {
        let page = try await openEditor()
        defer { page.close() }
        try await page.open(noteID:String(repeating:"d",count:32), html:"<p>Test host</p>")
        let url = try XCTUnwrap(Bundle(for:Self.self).url(forResource:"attachment-tail-browser",withExtension:"js"))
        let script = try String(contentsOf:url,encoding:.utf8)
        let result = try await page.web.callAsyncJavaScript(script + "\nreturn await runMediaRegression()",
            arguments:[:],in:nil,contentWorld:.page)
        XCTAssertTrue((result as? String)?.contains("privacy cleanup passed") == true)
    }

    func testSharedAttachmentRegressionInIOSWebKit() async throws {
        try await runSharedWritingRegression(resource: "attachment-tail-browser",
            entryPoint: "runAttachmentTailBrowserRegression", expectedReport: "native undo/redo",
            noteID: String(repeating: "d", count: 32))
    }

    func testRapidTypingCommitsBeforeLibraryRedraw() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        defer { try? FileManager.default.removeItem(at:root) }
        let store = try LibraryStore(directory:root)
        let book = try store.createNotebook(title:"Typing")
        var note = try store.createNote(notebookID:book.id,title:"",body:"<p>Keep me</p>")
        let initialSequence = store.changeSequence
        var redraws = 0
        let observer = store.objectWillChange.sink { redraws += 1 }
        defer { observer.cancel() }

        let title = "Linked field note"
        for character in title {
            let next = note.title + String(character)
            note = try store.saveNote(id:note.id,title:next,body:note.body,expectedUpdatedAt:note.updatedAt,typing:true)
            XCTAssertEqual(store.note(id:note.id)?.title,next)
        }
        XCTAssertEqual(redraws,0,"Typing must not trigger synchronous library rebuilds")
        XCTAssertEqual(store.changeSequence,initialSequence + title.count)
        let reopened = try LibraryStore(directory:root)
        XCTAssertEqual(reopened.note(id:note.id)?.title,title)
        XCTAssertEqual(reopened.note(id:note.id)?.body,"<p>Keep me</p>")
        XCTAssertEqual(reopened.pendingSyncItems().first { $0.item.id == note.id }?.item.title,title)

        let deadline = Date().addingTimeInterval(5)
        while redraws == 0 && Date() < deadline { try await Task.sleep(nanoseconds:20_000_000) }
        XCTAssertEqual(redraws,1)
        _ = try store.saveNote(id:note.id,title:"Last edit",body:note.body,expectedUpdatedAt:note.updatedAt,typing:true)
        store.setApplicationLocked(true)
        XCTAssertGreaterThan(redraws,1,"Locking must publish immediately even during typing")
        XCTAssertTrue(store.visibleNotes.isEmpty)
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
        let deadline = Date().addingTimeInterval(10)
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
        let deadline = Date().addingTimeInterval(10)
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
        let deadline = Date().addingTimeInterval(10)
        while Date() < deadline {
            if (try? await web.evaluateJavaScript("document.querySelector('.lon-rich')?.textContent")) as? String == "Original body" { break }
            try await Task.sleep(nanoseconds:20_000_000)
        }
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

    func testFitWideTableAndResetZoom() async throws {
        let page = try await openEditor()
        defer { page.close() }
        let cells = String(repeating:"<td>1234567890</td>", count:30)
        let note = "<details open><summary>Wide table</summary><div><table><tr>"+cells+"</tr></table></div></details>"
        try await page.open(noteID:String(repeating:"a", count:32), html:note)
        let result = try await page.web.callAsyncJavaScript("""
            const t=document.querySelector('.lon-rich table'),toolbar=document.querySelector('.lon-tools');
            const paper=document.querySelector('.lon-page'),width=t.clientWidth;
            const controls=toolbar.offsetHeight, original=t.outerHTML;
            const change=(action,extra={})=>phoneWriter.zoom({session:'fixture',action,...extra});
            if(t.scrollWidth<=width) return 'expected overflow';
            change('fit');
            if(t.scrollWidth>t.clientWidth+1 || t.clientWidth<=width) return 'table still clipped';
            if(toolbar.offsetHeight!==controls || t.outerHTML!==original) return 'unexpected change';
            change('reset');
            if(t.clientWidth!==width) return 'wrong reset width';
            const box=paper.parentElement.getBoundingClientRect();
            change('start',{x:80,y:box.top+20});
            change('pinch',{scale:0.5});
            if(t.clientWidth<=width) return 'pinch did not expand layout';
            phoneWriter.zoom({session:'stale',action:'reset'});
            if(t.clientWidth<=width) return 'stale command';
            change('reset');
            return t.outerHTML===original && t.clientWidth===width ? 'ok' : 'table changed';
            """,arguments:[:],in:nil,contentWorld:.page)
        XCTAssertEqual(result as? String, "ok")
    }

    func testContextualListDepthAndReopen() async throws {
        let page = try await openEditor()
        defer { page.close() }
        let id = String(repeating:"c",count:32)
        try await page.open(noteID:id, html:"<p>Intro</p><ul><li>Parent</li><li><strong>Child</strong></li><li>Sibling</li></ul>")
        _ = try await page.web.callAsyncJavaScript("""
            const rich = document.querySelector('.lon-rich');
            const indent = document.querySelector('.lon-tools [aria-label="Indent"]');
            const outdent = document.querySelector('.lon-tools [aria-label="Outdent"]');
            const select = async el => {
                rich.focus();
                getSelection().collapse(el.firstChild,2);
                await new Promise(requestAnimationFrame);
                await new Promise(requestAnimationFrame);
            };
            await select(rich.querySelector('p'));
            if (!indent.hidden || !outdent.hidden) throw Error('Tools outside list');
            await select(rich.querySelector('li'));
            if (indent.hidden || !indent.disabled || !outdent.disabled) throw Error('First row');
            await select(rich.querySelector('strong'));
            if (indent.disabled || indent.offsetWidth<44 || indent.getBoundingClientRect().right>innerWidth)
                throw Error('Unreachable indent');
            indent.click();
            if (!rich.querySelector('li > ul > li > strong') || getSelection().focusOffset!==2 ||
                getSelection().focusNode.data!=='Child' || outdent.disabled) throw Error('Nesting or caret');
            outdent.click();
            if (rich.querySelectorAll('ul > li').length!==3 || rich.querySelector('li ul') ||
                !outdent.disabled || indent.disabled) throw Error('Return to parent level');
            indent.click();
            await phoneWriter.flush();
            """,arguments:[:],in:nil,contentWorld:.page)
        let html = try XCTUnwrap(page.bridge?.changes.last?["body"] as? String)
        try await page.open(noteID:String(repeating:"d",count:32),html:"<p>Other</p>")
        try await page.open(noteID:id,html:html)
        let intact = try await page.web.evaluateJavaScript("""
            document.querySelector('.lon-rich li > ul > li > strong')?.textContent==='Child' &&
            document.querySelector('.lon-rich > ul > li:last-child')?.textContent==='Sibling'
            """)
        XCTAssertEqual(intact as? Bool,true,html)
    }

    func testChecklistReturnInPackagedWebKit() async throws {
        try await runSharedWritingRegression(resource: "checklist-return-browser",
            entryPoint: "runChecklistReturnBrowserRegression", expectedReport: "empty-list exits")
    }

    func testBackspaceExitsChecklistAndSavesFollowingParagraph() async throws {
        let page = try await openEditor()
        defer { page.close() }
        let id = String(repeating:"c", count:32)
        try await page.open(noteID:id, html:"<ul><li data-checked='false'>Passport</li><li data-checked='false'>Charger</li></ul>")
        _ = try await page.web.callAsyncJavaScript("""
            const rich = document.querySelector('.lon-rich');
            rich.focus();
            const caret = document.createRange();
            caret.selectNodeContents(rich.querySelector('li:last-child'));
            caret.collapse(false);
            const selection = getSelection();
            selection.removeAllRanges();
            selection.addRange(caret);
            function key(inputType, count) {
                const event = new InputEvent('beforeinput', {inputType,bubbles:true,cancelable:true});
                if (rich.dispatchEvent(event) || rich.querySelectorAll('li input').length !== count)
                    throw Error('Unexpected row count after ' + inputType);
            }
            key('insertParagraph', 3);
            key('deleteContentBackward', 2);
            if (!document.execCommand('insertText', false, 'Ready to leave.')) throw Error('Lost caret');
            await phoneWriter.flush();
            """, arguments:[:], in:nil, contentWorld:.page)
        let saved = try XCTUnwrap(page.bridge?.changes.last)
        XCTAssertEqual(saved["id"] as? String, id)
        let html = try XCTUnwrap(saved["body"] as? String)
        try await page.open(noteID:String(repeating:"d",count:32), html:"<p>Other note</p>")
        try await page.open(noteID:id, html:html)
        let intact = try await page.web.evaluateJavaScript("""
            (() => {
                const rich = document.querySelector('.lon-rich');
                const rows = [...rich.querySelectorAll('li')];
                return rows.length === 2 && rows.every((row,i) =>
                    row.querySelector('input')?.checked === false &&
                    row.textContent.trim() === ['Passport','Charger'][i]) &&
                    rich.lastElementChild.matches('p') && rich.lastElementChild.textContent === 'Ready to leave.';
            })()
            """)
        XCTAssertEqual(intact as? Bool, true, html)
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

    private func runSharedWritingRegression(resource: String, entryPoint: String, expectedReport: String,
                                            noteID: String = String(repeating: "e", count: 32)) async throws {
        let page = try await openEditor()
        defer { page.close() }
        try await page.open(noteID: noteID, html: "<p>Writing test host</p>")
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: resource, withExtension: "js"))
        let script = try String(contentsOf: url, encoding: .utf8)
        // Retain the asynchronous browser check in the fixture until its final
        // assertion. Report script rejections separately from WebKit bridge errors.
        _ = try await page.web.evaluateJavaScript(script + """

        window.lotsCheckTask = \(entryPoint)(false).then(
            report => { window.lotsCheckResult = {report}; },
            error => { window.lotsCheckResult = {failure: String(error) + ' ' + (error.stack || '')}; }
        );
        void 0;
        """)
        let deadline = Date().addingTimeInterval(90)
        while Date() < deadline {
            let value = try await page.web.evaluateJavaScript("window.lotsCheckResult || null")
            if let result = value as? [String:String] {
                if let failure = result["failure"] { XCTFail(failure); return }
                XCTAssertTrue(result["report"]?.contains(expectedReport) == true, String(describing: result))
                return
            }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        XCTFail("Timed out waiting for \(entryPoint)")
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
        // A cold simulator may still be launching the WebKit process after 15 seconds.
        // Require the real bridge message before executing any editor commands.
        let result = await XCTWaiter.fulfillment(of: [ready], timeout: 90)
        guard result == .completed else {
            page.close()
            throw NSError(domain:"LotsEditorTests",code:1,userInfo:[NSLocalizedDescriptionKey:"Writer did not become ready (\(result))"])
        }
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
