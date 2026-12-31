import Foundation
import ImageIO
import UIKit
import UniformTypeIdentifiers
import WebKit

enum NoteExportFormat: String { case html, markdown = "md", text = "txt", pdf }

@MainActor
enum NoteFileExporter {
    private static var directory: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("LotsNoteExports",isDirectory:true)
    }
    static func discard(_ url: URL) {
        let folder = url.deletingLastPathComponent().standardizedFileURL
        guard directory.standardizedFileURL.path == folder.deletingLastPathComponent().standardizedFileURL.path,
              UUID(uuidString:folder.lastPathComponent) != nil else { return }
        try? FileManager.default.removeItem(at:folder)
    }
    // Stage a named copy. The document picker must never move the library blob.
    static func attachment(_ source: URL, title: String) async throws -> URL {
        let folder = directory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        let filename = (title as NSString).lastPathComponent
        let stem = CollectionArchive.safeStem((filename as NSString).deletingPathExtension)
        let ext = (filename as NSString).pathExtension
        let safeExt = ext.isEmpty ? source.pathExtension : ext
        let url = folder.appendingPathComponent(stem).appendingPathExtension(safeExt)
        return try await Task.detached {
            let manager = FileManager.default
            try manager.createDirectory(at:folder,withIntermediateDirectories:true,attributes:[.protectionKey:FileProtectionType.complete])
            do {
                try manager.copyItem(at:source,to:url)
                try manager.setAttributes([.protectionKey:FileProtectionType.complete],ofItemAtPath:url.path)
                return url
            } catch {
                try? manager.removeItem(at:folder)
                throw error
            }
        }.value
    }

    static func export(title: String, html: String, format: NoteExportFormat,
                       markupLanguage: Int = 2, noteLinks: [String:String] = [:],
                       offlineLabel: ((String) -> String?)? = nil,
                       resourceURL: (String) -> URL?) async throws -> URL {
        // Native Markdown needs no rendering. Keep source, front matter and whitespace intact.
        if format == .markdown && markupLanguage == 1 {
            return try write(title: title, format: format, result: ["md":html])
        }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        func loadRenderer(_ name: String) throws {
            guard let url = Bundle.main.url(forResource:name,withExtension:"js") else {
                throw CaptureProblem.unsupported("The note export renderer is unavailable.")
            }
            let script = WKUserScript(source:try String(contentsOf:url,encoding:.utf8),
                                      injectionTime:.atDocumentStart,forMainFrameOnly:true,in:.defaultClient)
            config.userContentController.addUserScript(script)
        }
        if html.contains("data-lon-framing") || html.contains("data-lon-ink") { try loadRenderer("attachments") }
        if format == .markdown { try loadRenderer("markdown") }
        else if markupLanguage == 1 { try loadRenderer("marked.min") }
        if html.contains("data-lon-formula") || html.contains("joplin-editable") || (markupLanguage == 1 && html.contains("$")) {
            try loadRenderer("katex.min"); try loadRenderer("formula")
        }
        let web = WKWebView(frame:CGRect(x:0,y:0,width:540,height:720),configuration:config)
        let navigation = DocumentLoad()
        defer { web.stopLoading(); web.navigationDelegate = nil }
        try await navigation.open(web, document: Self.base)
        if format == .markdown {
            guard let source = try await web.callAsyncJavaScript("return window.LotsMarkdown.fromHTML(input)",
                arguments:["input":html],in:nil,contentWorld:.defaultClient) as? String else {
                throw CaptureProblem.unsupported("The note could not be converted to Markdown.")
            }
            return try write(title:title, format:format, result:["md":source])
        }
        let refs = try await web.callAsyncJavaScript(Self.prepare,
            arguments:["input":html, "markdown":markupLanguage == 1, "heading":title.isEmpty ? "Untitled" : title], in:nil,contentWorld:.defaultClient)
        guard let items = refs as? [String:Bool] else { throw CaptureProblem.invalidCapture }
        for (id,isImage) in items {
            try Task.checkCancellation()
            if !isImage, let filename = noteLinks[id], format == .html {
                _ = try await web.callAsyncJavaScript(Self.resolve,
                    arguments:["key":id,"filename":filename,"missing":""],in:nil,contentWorld:.defaultClient)
                continue
            }
            let local = resourceURL(id)
            if local == nil, let offlineLabel, let label = offlineLabel(id) ?? (isImage ? "Image" : nil) {
                _ = try await web.callAsyncJavaScript(Self.resolve,
                    arguments:["key":id,"filename":"","missing":label],in:nil,contentWorld:.defaultClient)
                continue
            }
            guard format != .text, isImage || format == .html else { continue }
            guard let file = local, file.isFileURL,
                  FileManager.default.isReadableFile(atPath:file.path) else {
                if isImage { throw CaptureProblem.unsupported("Download the note’s images before exporting it.") }
                continue // A Joplin internal note link also uses :/item-id.
            }
            let fileType = UTType(filenameExtension:file.pathExtension)
            let imageType = CGImageSourceCreateWithURL(file as CFURL,nil).flatMap { CGImageSourceGetType($0) }.flatMap { UTType($0 as String) }
            let mime = imageType?.preferredMIMEType ?? fileType?.preferredMIMEType ?? "application/octet-stream"
            var preview = ""
            if isImage {
                if let source = CGImageSourceCreateWithURL(file as CFURL,nil),
                   let cg = CGImageSourceCreateThumbnailAtIndex(source,0,[
                    kCGImageSourceCreateThumbnailFromImageAlways:true,kCGImageSourceCreateThumbnailWithTransform:true,
                    kCGImageSourceThumbnailMaxPixelSize:4096] as CFDictionary) {
                    guard let png = UIImage(cgImage:cg).pngData() else { throw CaptureProblem.invalidCapture }
                    preview = "data:image/png;base64," + png.base64EncodedString()
                } else if fileType == .svg {
                    // ImageIO cannot draw SVG. WebKit can, and it runs no scripts inside an image.
                    preview = "data:image/svg+xml;base64," + (try Data(contentsOf:file)).base64EncodedString()
                } else if let offlineLabel {
                    // One damaged picture must not stop the export of a whole collection.
                    _ = try await web.callAsyncJavaScript(Self.resolve,
                        arguments:["key":id,"filename":"","missing":offlineLabel(id) ?? "Image"],in:nil,contentWorld:.defaultClient)
                    continue
                } else {
                    throw CaptureProblem.unsupported("An image in this note could not be exported.")
                }
            }
            var original = ""
            if format == .html {
                let needsOriginal = try await web.callAsyncJavaScript(
                    "return [...document.querySelectorAll('a[data-export-id]')].some(a=>a.dataset.exportId===key)",
                    arguments:["key":id],in:nil,contentWorld:.defaultClient) as? Bool
                if needsOriginal == true {
                    let data = try Data(contentsOf:file,options:.mappedIfSafe)
                    original = "data:" + mime + ";base64," + data.base64EncodedString()
                }
            }
            _ = try await web.callAsyncJavaScript(Self.fill,arguments:["key":id,"dataURL":preview,"originalURL":original],
                                                  in:nil,contentWorld:.defaultClient)
        }
        let rendered = try await web.callAsyncJavaScript(Self.finish,arguments:[:],in:nil,contentWorld:.defaultClient)
        guard let result = rendered as? [String:String] else { throw CaptureProblem.invalidCapture }
        return try write(title:title, format:format, result:result, web:web)
    }

    private static func write(title: String, format: NoteExportFormat, result: [String:String], web: WKWebView? = nil) throws -> URL {
        try Task.checkCancellation()
        let folder = directory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:folder,withIntermediateDirectories:true,attributes:[.protectionKey:FileProtectionType.complete])
        let name = CollectionArchive.safeStem(title)
        let ext = format.rawValue
        let file = folder.appendingPathComponent(name).appendingPathExtension(ext)
        do {
            switch format {
            case .html: try ("<!doctype html>\n" + (result["html"] ?? "")).write(to:file,atomically:true,encoding:.utf8)
            case .text: try (result["text"] ?? "").write(to:file,atomically:true,encoding:.utf8)
            case .markdown:
                guard let source = result["md"] else { throw CaptureProblem.invalidCapture }
                try source.write(to:file,atomically:true,encoding:.utf8)
            case .pdf:
                guard let web else { throw CaptureProblem.invalidCapture }
                web.layoutIfNeeded()
                let print = Pages()
                print.addPrintFormatter(web.viewPrintFormatter(),startingAtPageAt:0)
                let count = print.numberOfPages
                guard count > 0 else { throw CaptureProblem.unsupported("The note could not be paginated.") }
                print.prepare(forDrawingPages:NSRange(location:0,length:count))
                try UIGraphicsPDFRenderer(bounds:print.paperRect).writePDF(to:file) { context in
                    for page in 0..<count { context.beginPage(); print.drawPage(at:page,in:print.paperRect) }
                }
            }
            try FileManager.default.setAttributes([.protectionKey:FileProtectionType.complete], ofItemAtPath:file.path)
            return file
        } catch { try? FileManager.default.removeItem(at:folder); throw error }
    }

    private final class Pages: UIPrintPageRenderer {
        override var paperRect: CGRect { CGRect(x:0,y:0,width:595.28,height:841.89) }
        override var printableRect: CGRect { paperRect.insetBy(dx:36,dy:36) }
    }
    private final class DocumentLoad: NSObject, WKNavigationDelegate {
        var pending: CheckedContinuation<Void,Error>?
        func open(_ web: WKWebView, document: String) async throws {
            web.navigationDelegate = self
            try await withCheckedThrowingContinuation { next in
                pending = next; web.loadHTMLString(document,baseURL:nil)
            }
        }
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { pending?.resume(); pending = nil }
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { fail(error) }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { fail(error) }
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { fail(CaptureProblem.unsupported("The export renderer closed.")) }
        private func fail(_ error: Error) { pending?.resume(throwing:error); pending = nil }
    }
    private static let base = """
    <!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
    <title></title><style>html{color:#18212b;background:white;font:16px/1.55 -apple-system,Arial,sans-serif}
    body{max-width:52rem;margin:1rem auto;padding:0 1rem;overflow-wrap:anywhere}h1,h2,h3{line-height:1.2}
    img{max-width:100%;height:auto}pre,code{white-space:pre-wrap}table{border-collapse:collapse;max-width:100%}
    td,th{border:1px solid #aaa;padding:.25em .5em}blockquote{border-left:3px solid #aaa;margin-left:0;padding-left:1em}
    @media print{hr[data-page-break]{break-after:page;border:none}body{max-width:none;margin:0;padding:0}h1,h2,h3{break-after:avoid}img,tr{break-inside:avoid}}</style></head>
    <body><h1 id="heading"></h1><main></main></body></html>
    """
    private static let prepare = #"""
    const fragment = document.createElement('template');
    if(globalThis.LotsFormula) {
      window.notesAPI={formulaMarkup:(tex,block)=>LotsFormula.markup(katex,tex,block)};
      if(markdown) for(const block of [true,false]){
        const pattern=block ? /^\$\$[ \t]*\n([\s\S]+?)\n\$\$[ \t]*(?:\n|$)/ : /^\$([^\s$](?:\\.|[^$\n])*?)\$(?!\d)/;
        const name=block?'exportBlockMath':'exportInlineMath';
        marked.use({extensions:[{name,level:block?'block':'inline',start(src){return src.indexOf(block?'$$':'$')},
          tokenizer(src){const m=pattern.exec(src);if(m)return {type:name,raw:m[0],tex:m[1]}},
          renderer(token){const el=document.createElement(block?'div':'span');el.dataset.lonFormula=token.tex;if(block)el.dataset.lonDisplay='block';return el.outerHTML}
        }]});
      }
    }
    fragment.innerHTML=markdown ? globalThis.marked.parse(input,{gfm:true,breaks:true,headerIds:false,mangle:false}) : input;
    const output=document.querySelector('main'), refs={};
    document.title=heading; document.getElementById('heading').textContent=heading;
    const allowed=new Set('p div span section br hr h1 h2 h3 h4 h5 h6 a img ul ol li blockquote strong b i em u s del sub sup mark pre code table colgroup col thead tbody tfoot tr th td details summary input'.split(' '));
    const blocked=new Set('script style template iframe object embed form video audio svg math link meta noscript'.split(' '));
    const copy=(node,parent)=>{
      if(node.nodeType===3){parent.append(document.createTextNode(node.textContent));return}
      if(node.nodeType!==1)return;
      const tag=node.localName.toLowerCase();if(blocked.has(tag))return;
      const formula=globalThis.LotsFormula?.fromNode(node);
      if(formula){
        try{parent.append(LotsFormula.node(document,formula,'export'))}catch{parent.append(document.createTextNode(formula.tex))}
        return;
      }
      if(!allowed.has(tag)){for(const child of node.childNodes)copy(child,parent);return}
      if(tag==='input' && node.getAttribute('type')!=='checkbox')return;
      const el=document.createElement(tag);
      const anchor=node.id||node.dataset.lonAnchor;
      if(anchor&&/^[\w.-]{1,130}$/.test(anchor))el.id=anchor;
      if(tag==='details')el.open=true;
      if(tag==='ol' || tag==='li'){
        const name=tag==='ol'?'start':'value', n=node.getAttribute(name);
        if(n!==null && /^-?\d{1,9}$/.test(n))el.setAttribute(name,n);
      }
      if(tag==='input'){el.type='checkbox';el.disabled=true;if(node.hasAttribute('checked'))el.setAttribute('checked','')}
      if(tag==='a'||tag==='img'){
        const attr=tag==='img'?'src':'href', raw=(node.getAttribute(attr)||'').trim(), id=/^:\/([a-f0-9]{32})(?:#.*)?$/i.exec(raw);
        if(id){const key=id[1].toLowerCase();el.dataset.exportId=key;if(raw.includes('#'))el.dataset.heading=raw.slice(raw.indexOf('#'));refs[key]=Boolean(refs[key]||tag==='img')}
        else if(tag==='img' && /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(raw))el.src=raw;
        else if(tag==='a' && /^#[\w.-]{1,130}$/.test(raw))el.setAttribute('href',raw);
        else if(tag==='a' && /^(https?:\/\/|mailto:)/i.test(raw)){try{el.href=new URL(raw).href}catch{}}
        if(tag==='img'){
          el.alt=node.alt||'Image';
          if(window.LotsAttachments?.strokes(node.dataset.lonInk))el.dataset.lonInk=node.dataset.lonInk;
          if(window.LotsAttachments?.framing(node.dataset.lonFraming))el.dataset.lonFraming=node.dataset.lonFraming;
        }
      }
      if(tag==='hr'&&node.hasAttribute('data-page-break'))el.setAttribute('data-page-break','true');
      if(['rtl','ltr'].includes(node.dir))el.dir=node.dir;
      for(const key of ['font-weight','font-style','font-size','text-decoration','color','background-color','text-align']){
        const value=node.style?.getPropertyValue(key);if(value&&!/url\s*\(|var\s*\(/i.test(value))el.style.setProperty(key,value)
      }
      if(tag==='col' && /^\d{1,4}$/.test(node.width) && +node.width>=54 && +node.width<=2048)el.width=node.width;
      if(tag==='td'||tag==='th')for(const key of ['rowspan','colspan']){const v=Number(node.getAttribute(key));if((v>=1&&v<=999)||(key==='rowspan'&&node.getAttribute(key)==='0'))el.setAttribute(key,String(v))}
      parent.append(el);for(const child of node.childNodes)copy(child,el);
    };
    for(const node of fragment.content.childNodes)copy(node,output);return refs;
    """#
    private static let fill = #"""
    for(const el of document.querySelectorAll('[data-export-id]'))if(el.dataset.exportId===key) {
      if(el.localName==='img'){
        el.src=dataURL;
        const box=window.LotsAttachments?.framing(el.dataset.lonFraming);
        if(box || el.dataset.lonInk){
          await el.decode();
          el.src=window.LotsAttachments.framedCanvas(el,box || {turns:0},el.dataset.lonInk).toDataURL();
          delete el.dataset.lonInk;
          delete el.dataset.lonFraming;
        }
      }
      else if(typeof originalURL==='string' && originalURL){el.href=originalURL;el.download=el.textContent.trim()||'Attachment'}
    }
    return true;
    """#
    private static let resolve = #"""
    for(const el of document.querySelectorAll('[data-export-id]'))if(el.dataset.exportId===key) {
      if(filename && el.localName==='a') el.setAttribute('href','./'+encodeURIComponent(filename)+(el.dataset.heading||''));
      else if(missing) {
        const name=(el.localName==='img'?el.alt:el.textContent).trim()||missing;
        const label=document.createElement('span');label.textContent=name+' (attachment unavailable offline)';
        el.replaceWith(label);
      }
    }
    return true;
    """#
    private static let finish = #"""
    document.querySelectorAll('[data-export-id]').forEach(el=>el.removeAttribute('data-export-id'));
    await Promise.all([...document.images].filter(el=>el.hasAttribute('src')).map(el=>el.decode().catch(()=>{})));
    return {html:document.documentElement.outerHTML,text:document.body.innerText};
    """#
}
