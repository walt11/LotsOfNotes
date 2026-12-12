import UIKit
import UniformTypeIdentifiers

@objc(ShareViewController)
final class ShareViewController: UIViewController {
    private let titleField = UITextField(), notes = UITextView(), status = UILabel(), save = UIButton(type:.system)
    private let cancel = UIButton(type:.system)
    private let warning = UILabel(), summary = UILabel()
    private let heading = UILabel(), destination = UILabel()
    private var noteHeight: NSLayoutConstraint?
    private var files: [CaptureAttachment] = [], links: [URL] = []
    private var clippedArticle: ClippedArticle?
    private var loadTask: Task<Void,Never>?
    private var saving = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemGroupedBackground
        view.accessibilityLabel = "Save to Lots of Notes"
        titleField.placeholder = "Note title"; titleField.accessibilityLabel = "Note title"; titleField.borderStyle = .roundedRect
        titleField.font = .preferredFont(forTextStyle:.headline)
        titleField.adjustsFontForContentSizeCategory = true
        notes.accessibilityLabel = "Note text"; notes.font = .preferredFont(forTextStyle:.body)
        notes.adjustsFontForContentSizeCategory = true; notes.layer.cornerRadius = 8
        notes.backgroundColor = .secondarySystemGroupedBackground
        notes.textContainerInset = .init(top:12,left:8,bottom:12,right:8)
        for label in [status, destination, warning, summary] {
            label.font = .preferredFont(forTextStyle:.footnote)
            label.adjustsFontForContentSizeCategory = true
            label.numberOfLines = 0
            label.textColor = .secondaryLabel
        }
        destination.text = SharedCaptureInbox.destinationLabel(custom:SharedCaptureInbox.hasCustomDestination)
        destination.accessibilityLabel = "Destination, " + (destination.text ?? "")
        destination.textColor = .label
        warning.textColor = .label
        warning.isHidden = true
        summary.isHidden = true
        status.text = "Reading shared items…"
        heading.text = "Lots of Notes"; heading.font = .preferredFont(forTextStyle:.headline)
        heading.accessibilityTraits = .header
        heading.adjustsFontForContentSizeCategory = true
        heading.setContentCompressionResistancePriority(.defaultLow, for:.horizontal)
        cancel.setTitle("Cancel", for:.normal); cancel.addTarget(self,action:#selector(cancelCapture),for:.touchUpInside)
        save.setTitle("Save", for:.normal); save.isEnabled = false
        save.addTarget(self,action:#selector(saveCapture),for:.touchUpInside)
        for button in [cancel,save] {
            button.titleLabel?.font = .preferredFont(forTextStyle:button === save ? .headline : .body)
            button.titleLabel?.adjustsFontForContentSizeCategory = true
            button.heightAnchor.constraint(greaterThanOrEqualToConstant:44).isActive = true
            button.widthAnchor.constraint(greaterThanOrEqualToConstant:44).isActive = true
        }
        let bar = UIStackView(arrangedSubviews:[cancel,heading,save]); bar.distribution = .equalSpacing; bar.alignment = .center
        let header = UIStackView(arrangedSubviews:[bar,destination]); header.axis = .vertical; header.spacing = 3
        let stack = UIStackView(arrangedSubviews:[status,warning,summary,titleField,notes])
        stack.axis = .vertical; stack.spacing = 10
        let scroll = UIScrollView()
        scroll.keyboardDismissMode = .interactive
        for item in [header,scroll,stack] { item.translatesAutoresizingMaskIntoConstraints = false }
        view.addSubview(header); view.addSubview(scroll); scroll.addSubview(stack)
        let guide = view.safeAreaLayoutGuide
        let content = scroll.contentLayoutGuide
        noteHeight = notes.heightAnchor.constraint(equalToConstant:150)
        noteHeight?.isActive = true
        let keyboard = scroll.bottomAnchor.constraint(equalTo:view.keyboardLayoutGuide.topAnchor)
        keyboard.priority = .defaultHigh
        NSLayoutConstraint.activate([
            header.leadingAnchor.constraint(equalTo:guide.leadingAnchor,constant:16),
            header.trailingAnchor.constraint(equalTo:guide.trailingAnchor,constant:-16),
            header.topAnchor.constraint(equalTo:guide.topAnchor),
            scroll.leadingAnchor.constraint(equalTo:header.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo:header.trailingAnchor),
            scroll.topAnchor.constraint(equalTo:header.bottomAnchor,constant:10),
            scroll.bottomAnchor.constraint(lessThanOrEqualTo:guide.bottomAnchor), keyboard,
            stack.leadingAnchor.constraint(equalTo:content.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo:content.trailingAnchor),
            stack.topAnchor.constraint(equalTo:content.topAnchor),
            stack.bottomAnchor.constraint(equalTo:content.bottomAnchor,constant:-16),
            stack.widthAnchor.constraint(equalTo:scroll.frameLayoutGuide.widthAnchor),
            titleField.heightAnchor.constraint(greaterThanOrEqualToConstant:44)
        ])
        adjustTextLayout()
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (view: ShareViewController, _: UITraitCollection) in
            view.adjustTextLayout()
        }
        notes.isEditable = false
        loadTask = Task { await readItems() }
    }
    private func adjustTextLayout() {
        let large = traitCollection.preferredContentSizeCategory.isAccessibilityCategory
        heading.isHidden = large
        let line = UIFont.preferredFont(forTextStyle:.body,compatibleWith:traitCollection).lineHeight
        noteHeight?.constant = max(150, 6 * line + 24)
        preferredContentSize = CGSize(width:420,height:large ? 580 : 428)
    }
    private func showError(_ error: Error) {
        status.text = error.localizedDescription
        status.textColor = .systemRed
        status.isHidden = false
        UIAccessibility.post(notification:.announcement,argument:status.text)
    }
    private func readItems() async {
        do {
            let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
            var texts: [String] = []
            for item in items {
                if let title = item.attributedTitle?.string, titleField.text?.isEmpty != false { titleField.text = title }
                let suppliedText = item.attributedContentText?.string
                if let suppliedText, !suppliedText.isEmpty { texts.append(suppliedText) }
                for provider in item.attachments ?? [] {
                    try Task.checkCancellation()
                    let value = try await Self.read(provider)
                    switch value {
                    case let .article(title, url, article):
                        if titleField.text?.isEmpty != false { titleField.text = title }
                        if !links.contains(url) { links.append(url) }
                        if !article.blocks.isEmpty {
                            clippedArticle = article
                            let preview = article.plainText
                            // Safari can vend the same selection as plain text and as the page result.
                            texts.removeAll { $0 == preview }
                            texts.append(preview)
                        }
                    case .file(let file):
                        if Task.isCancelled { file.discardStaging(); throw CancellationError() }
                        files.append(file)
                    case .link(let url): if !links.contains(url) { links.append(url) }
                    case .text(let text): if !texts.contains(text) { texts.append(text) }
                    }
                }
            }
            try Task.checkCancellation()
            guard !texts.isEmpty || !files.isEmpty || !links.isEmpty else { throw CaptureProblem.noItems }
            notes.text = texts.joined(separator:"\n\n")
            if titleField.text?.isEmpty != false { titleField.text = files.first?.name ?? links.first?.host ?? "" }
            let itemsSummary = [files.isEmpty ? nil : "\(files.count) file" + (files.count == 1 ? "" : "s"),
                           links.isEmpty ? nil : links.map { $0.host ?? $0.absoluteString }.joined(separator:", ")].compactMap{$0}
            summary.text = itemsSummary.joined(separator:" · ")
            summary.isHidden = itemsSummary.isEmpty
            status.isHidden = true
            if clippedArticle?.truncated == true {
                warning.text = "This long article was shortened. Its source link is included."
                warning.isHidden = false
            }
            notes.isEditable = true; save.isEnabled = true
        } catch is CancellationError { }
        catch { showError(error) }
    }
    @objc private func saveCapture() {
        guard !saving else { return }
        saving = true; cancel.isEnabled = false; save.isEnabled = false
        let title = titleField.text ?? "", text = notes.text ?? "", links = self.links, files = self.files
        // Keep the user’s edited text if they changed the Safari article in the composer.
        let article = clippedArticle.flatMap { text.contains($0.plainText) ? $0 : nil }
        Task {
            do {
                try await Task.detached {
                    try SharedCaptureInbox.enqueue(title:title,text:text,links:links,files:files,article:article)
                }.value
                cleanup(); extensionContext?.completeRequest(returningItems:nil)
            } catch { saving = false; cancel.isEnabled = true; save.isEnabled = true; showError(error) }
        }
    }
    @objc private func cancelCapture() {
        guard !saving else { return }
        loadTask?.cancel(); cleanup()
        extensionContext?.cancelRequest(withError: NSError(domain:NSCocoaErrorDomain,code:NSUserCancelledError))
    }
    private func cleanup() { files.forEach { $0.discardStaging() }; files.removeAll() }

    private enum SharedValue { case text(String), link(URL), file(CaptureAttachment), article(String,URL,ClippedArticle) }
    private static func read(_ provider: NSItemProvider) async throws -> SharedValue {
        if provider.hasItemConformingToTypeIdentifier(UTType.propertyList.identifier) {
            let page: SharedValue? = await withCheckedContinuation { next in
                provider.loadItem(forTypeIdentifier: UTType.propertyList.identifier) { value, _ in
                    guard let payload = (value as? NSDictionary)?[NSExtensionJavaScriptPreprocessingResultsKey] as? [String:Any],
                          payload["version"] as? Int == 1, let address = payload["url"] as? String,
                          let url = URL(string:address), ["https","http"].contains(url.scheme?.lowercased() ?? ""),
                          let rows = payload["blocks"] as? [[String:Any]] else { next.resume(returning:nil); return }
                    var length = 0, blocks: [ClippedArticle.Block] = []
                    for row in rows.prefix(4000) {
                        guard let raw = row["kind"] as? String, let kind = ClippedArticle.Block.Kind(rawValue:raw),
                              let text = row["text"] as? String, !text.isEmpty, length < 750000 else { continue }
                        let fit = String(text.prefix(750000-length)); length += fit.count
                        blocks.append(.init(kind:kind,text:fit))
                    }
                    next.resume(returning:.article(payload["title"] as? String ?? "",url,
                               ClippedArticle(blocks:blocks,truncated:payload["truncated"] as? Bool == true)))
                }
            }
            if let page { return page }
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
            return try await withCheckedThrowingContinuation { next in
                provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier) { value, error in
                    do {
                        if let error { throw error }
                        guard let url = value as? URL, url.isFileURL else { throw CaptureProblem.noItems }
                        next.resume(returning:.file(try CaptureAttachment.copying(url)))
                    } catch { next.resume(throwing:error) }
                }
            }
        }
        let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
        if let type = types.first(where: { $0.conforms(to:.data) && !$0.conforms(to:.text) && !$0.conforms(to:.url) && $0 != .data }) {
            do { return try await file(provider,type) }
            catch {
                // Some share hosts vend in-memory images without a file representation.
                guard type.conforms(to:.image) else { throw error }
                let name = provider.suggestedName ?? "Image"
                return try await withCheckedThrowingContinuation { next in
                    provider.loadDataRepresentation(forTypeIdentifier:type.identifier) { data, error in
                        do {
                            if let error { throw error }
                            guard let data, !data.isEmpty else { throw CaptureProblem.noItems }
                            let image = try CaptureAttachment.writing(name:name,type:type) { try data.write(to:$0,options:.atomic) }
                            next.resume(returning:.file(image))
                        } catch { next.resume(throwing:error) }
                    }
                }
            }
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
            return try await withCheckedThrowingContinuation { next in
                provider.loadItem(forTypeIdentifier:UTType.url.identifier) { value, error in
                    if let error { next.resume(throwing:error); return }
                    guard let url = value as? URL, ["http","https"].contains(url.scheme?.lowercased() ?? "") else {
                        next.resume(throwing:CaptureProblem.unsupported("This link cannot be saved.")); return
                    }
                    next.resume(returning:.link(url))
                }
            }
        }
        if provider.canLoadObject(ofClass:NSString.self) {
            return try await withCheckedThrowingContinuation { next in
                provider.loadObject(ofClass:NSString.self) { value, error in
                    if let error { next.resume(throwing:error) }
                    else if let text = value as? String { next.resume(returning:.text(text)) }
                    else { next.resume(throwing:CaptureProblem.noItems) }
                }
            }
        }
        if let type = types.first(where: { $0.conforms(to:.data) }) { return try await file(provider,type) }
        throw CaptureProblem.unsupported("This item type cannot be saved.")
    }
    private static func file(_ provider: NSItemProvider, _ type: UTType) async throws -> SharedValue {
        let suggestedName = provider.suggestedName
        return try await withCheckedThrowingContinuation { next in
            provider.loadFileRepresentation(forTypeIdentifier:type.identifier) { url, error in
                do {
                    if let error { throw error }
                    guard let url else { throw CaptureProblem.noItems }
                    // Provider-owned URLs expire at the end of this callback.
                    let file = try CaptureAttachment.copying(url, name:suggestedName ?? url.lastPathComponent, type:type)
                    next.resume(returning:.file(file))
                } catch { next.resume(throwing:error) }
            }
        }
    }
}
