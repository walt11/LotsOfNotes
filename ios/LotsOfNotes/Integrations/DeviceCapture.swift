import AVFoundation
import PencilKit
import SwiftUI
import UniformTypeIdentifiers
import VisionKit

struct IntegrationFilePicker: UIViewControllerRepresentable {
    var markdownOnly = false
    var onResult: (Result<[CaptureAttachment],Error>) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(onResult) }
    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let types: [UTType] = markdownOnly ?
            ["md","markdown"].compactMap { UTType(filenameExtension:$0) } + [.plainText] : [.item]
        let picker = UIDocumentPickerViewController(forOpeningContentTypes:types,asCopy:true)
        picker.allowsMultipleSelection = true; picker.delegate = context.coordinator
        return picker
    }
    func updateUIViewController(_ uiViewController: UIDocumentPickerViewController, context: Context) {}
    final class Coordinator: NSObject, UIDocumentPickerDelegate {
        let finish: (Result<[CaptureAttachment],Error>) -> Void
        init(_ finish: @escaping (Result<[CaptureAttachment],Error>) -> Void) { self.finish = finish }
        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { finish(.success([])) }
        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            var staged: [CaptureAttachment] = []
            do {
                for url in urls { staged.append(try CaptureAttachment.copying(url)) }
                finish(.success(staged))
            } catch { staged.forEach{$0.discardStaging()}; finish(.failure(error)) }
        }
    }
}

struct DeviceScanner: UIViewControllerRepresentable {
    var onResult: (Result<CaptureAttachment?,Error>) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(onResult) }
    func makeUIViewController(context: Context) -> UIViewController {
        let status = AVCaptureDevice.authorizationStatus(for:.video)
        guard VNDocumentCameraViewController.isSupported, status != .denied, status != .restricted else {
            let message = VNDocumentCameraViewController.isSupported ? "Allow camera access in Settings to scan a document." : "Document scanning is unavailable on this device."
            return UIHostingController(rootView: VStack(spacing:16) {
                Label("Document scanner",systemImage:"doc.viewfinder").font(.headline)
                Text(message).multilineTextAlignment(.center)
                Button("Done") { onResult(.success(nil)) }
            }.padding())
        }
        let camera = VNDocumentCameraViewController(); camera.delegate = context.coordinator; return camera
    }
    func updateUIViewController(_ uiViewController: UIViewController, context: Context) {}
    final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
        let finish: (Result<CaptureAttachment?,Error>) -> Void
        init(_ finish: @escaping (Result<CaptureAttachment?,Error>) -> Void) { self.finish = finish }
        func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) { finish(.success(nil)) }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) { finish(.failure(error)) }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
            do {
                guard scan.pageCount > 0 else { finish(.success(nil)); return }
                let file = try CaptureAttachment.writing(name:"Scanned document.pdf",type:.pdf) { url in
                    let portrait = CGRect(x:0,y:0,width:595,height:842)
                    let pdf = UIGraphicsPDFRenderer(bounds:portrait)
                    try pdf.writePDF(to:url) { context in
                        for page in 0..<scan.pageCount {
                            autoreleasepool {
                                let image = scan.imageOfPage(at:page)
                                let bounds = image.size.width <= image.size.height ? portrait : CGRect(x:0,y:0,width:portrait.height,height:portrait.width)
                                context.beginPage(withBounds:bounds,pageInfo:[:])
                                guard image.size.width > 0, image.size.height > 0 else { return }
                                let scale = min(bounds.width/image.size.width,bounds.height/image.size.height)
                                let size = CGSize(width:image.size.width*scale,height:image.size.height*scale)
                                image.draw(in:CGRect(x:(bounds.width-size.width)/2,y:(bounds.height-size.height)/2,width:size.width,height:size.height))
                            }
                        }
                    }
                }
                finish(.success(file))
            } catch { finish(.failure(error)) }
        }
    }
}

struct DrawingCapture: UIViewControllerRepresentable {
    var onResult: (Result<CaptureAttachment?,Error>) -> Void
    func makeUIViewController(context: Context) -> UINavigationController {
        let drawing = CanvasController(); drawing.finish = onResult
        return UINavigationController(rootViewController:drawing)
    }
    func updateUIViewController(_ uiViewController: UINavigationController, context: Context) {}

    final class CanvasController: UIViewController, PKCanvasViewDelegate {
        var finish: ((Result<CaptureAttachment?,Error>) -> Void)?
        let canvas = PKCanvasView(), picker = PKToolPicker()
        override func viewDidLoad() {
            super.viewDidLoad()
            title = "Drawing"; view.backgroundColor = .white
            canvas.overrideUserInterfaceStyle = .light; canvas.backgroundColor = .white; canvas.isOpaque = true
            canvas.drawingPolicy = .anyInput; canvas.delegate = self
            canvas.tool = PKInkingTool(.pen,color:.black,width:4)
            canvas.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(canvas)
            let guide = view.safeAreaLayoutGuide
            NSLayoutConstraint.activate([canvas.topAnchor.constraint(equalTo:guide.topAnchor),canvas.bottomAnchor.constraint(equalTo:guide.bottomAnchor),
                canvas.leadingAnchor.constraint(equalTo:guide.leadingAnchor),canvas.trailingAnchor.constraint(equalTo:guide.trailingAnchor)])
            navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem:.cancel,target:self,action:#selector(cancel))
            navigationItem.rightBarButtonItem = UIBarButtonItem(title:"Insert",style:.done,target:self,action:#selector(insert))
            navigationItem.rightBarButtonItem?.isEnabled = false
        }
        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated); picker.addObserver(canvas); picker.setVisible(true,forFirstResponder:canvas); canvas.becomeFirstResponder()
        }
        override func viewWillDisappear(_ animated: Bool) { super.viewWillDisappear(animated); picker.removeObserver(canvas) }
        func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) { navigationItem.rightBarButtonItem?.isEnabled = !canvasView.drawing.strokes.isEmpty }
        @objc private func cancel() { finish?(.success(nil)) }
        @objc private func insert() {
            let drawing = canvas.drawing
            guard !drawing.strokes.isEmpty else { return }
            do {
                let bounds = drawing.bounds.insetBy(dx:-8,dy:-8)
                let scale = min(2,4096/max(1,max(bounds.width,bounds.height)))
                let ink = drawing.image(from:bounds,scale:scale)
                let format = UIGraphicsImageRendererFormat(); format.scale = scale; format.opaque = true
                let image = UIGraphicsImageRenderer(size:bounds.size,format:format).image { context in
                    UIColor.white.setFill(); context.fill(CGRect(origin:.zero,size:bounds.size))
                    ink.draw(in:CGRect(origin:.zero,size:bounds.size))
                }
                guard let data = image.pngData() else { throw CaptureProblem.unsupported("The drawing could not be saved.") }
                finish?(.success(try CaptureAttachment.writing(name:"Drawing.png",type:.png) { try data.write(to:$0,options:.atomic) }))
            } catch { finish?(.failure(error)) }
        }
    }
}

struct IntegrationShareSheet: UIViewControllerRepresentable {
    var items: [Any]
    var onComplete: (() -> Void)? = nil
    func makeUIViewController(context: Context) -> UIActivityViewController {
        let sheet = UIActivityViewController(activityItems:items,applicationActivities:nil)
        sheet.completionWithItemsHandler = { _,_,_,_ in onComplete?() }
        return sheet
    }
    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}
