import AVFoundation
import CoreImage
import ImageIO
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// Photos provides read access only to the user's selections. Camera capture
/// writes into the note's staging area without adding a copy to Photos.
struct NotePhotoPicker: View {
    enum Source { case camera, library }
    let source: Source
    let onResult: (Result<[CaptureAttachment], Error>) -> Void
    @State private var camera = AVCaptureDevice.authorizationStatus(for: .video)
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scene

    var body: some View {
        if source == .library {
            SelectedPhotosPicker(onResult:onResult)
        } else if !UIImagePickerController.isSourceTypeAvailable(.camera) {
            unavailable("There is no camera available on this device.")
        } else if camera == .authorized {
            CameraAttachmentPicker(onResult:onResult).ignoresSafeArea()
        } else if camera == .notDetermined {
            ProgressView("Waiting for camera access…").task {
                _ = await AVCaptureDevice.requestAccess(for:.video)
                camera = AVCaptureDevice.authorizationStatus(for:.video)
            }
        } else {
            unavailable("Allow camera access in Settings to take a photo.")
                .onChange(of:scene) { _, phase in
                    if phase == .active { camera = AVCaptureDevice.authorizationStatus(for:.video) }
                }
        }
    }

    private func unavailable(_ detail: String) -> some View {
        ContentUnavailableView {
            Label("Camera unavailable",systemImage:"camera")
        } description: {
            Text(detail)
        } actions: {
            if camera == .denied, let settings = URL(string:UIApplication.openSettingsURLString) {
                Button("Open Settings") { openURL(settings) }
            }
            Button("Cancel") { onResult(.success([])) }
        }
    }
}

private struct CameraAttachmentPicker: UIViewControllerRepresentable {
    let onResult: (Result<[CaptureAttachment],Error>) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(onResult) }
    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.mediaTypes = [UTType.image.identifier]
        picker.cameraCaptureMode = .photo
        picker.delegate = context.coordinator
        return picker
    }
    func updateUIViewController(_ picker: UIImagePickerController, context: Context) {}

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let finish: (Result<[CaptureAttachment],Error>) -> Void
        init(_ finish: @escaping (Result<[CaptureAttachment],Error>) -> Void) { self.finish = finish }
        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { finish(.success([])) }
        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey:Any]) {
            do {
                guard let image = info[.originalImage] as? UIImage, let jpeg = image.jpegData(compressionQuality:0.93) else {
                    throw CaptureProblem.unsupported("The captured photo could not be read.")
                }
                let attachment = try CaptureAttachment.writing(name:"Camera photo.jpg",type:.jpeg) {
                    try jpeg.write(to:$0,options:.atomic)
                }
                finish(.success([attachment]))
            } catch { finish(.failure(error)) }
        }
    }
}

private struct SelectedPhotosPicker: UIViewControllerRepresentable {
    let onResult: (Result<[CaptureAttachment],Error>) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(onResult) }
    func makeUIViewController(context: Context) -> PHPickerViewController {
        var config = PHPickerConfiguration()
        config.filter = .any(of:[.images,.videos])
        config.selectionLimit = 0
        config.selection = .ordered
        config.preferredAssetRepresentationMode = .current
        let picker = PHPickerViewController(configuration:config)
        picker.delegate = context.coordinator
        return picker
    }
    func updateUIViewController(_ picker: PHPickerViewController, context: Context) {}

    final class Coordinator: NSObject, PHPickerViewControllerDelegate {
        let finish: (Result<[CaptureAttachment],Error>) -> Void
        init(_ finish: @escaping (Result<[CaptureAttachment],Error>) -> Void) { self.finish = finish }
        func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
            guard !results.isEmpty else { finish(.success([])); return }
            let indicator = UIActivityIndicatorView(style:.large)
            indicator.center = picker.view.center; indicator.startAnimating(); picker.view.addSubview(indicator)
            picker.view.isUserInteractionEnabled = false
            Task { @MainActor in
                var staged: [CaptureAttachment] = []
                do {
                    for result in results { staged.append(try await stage(result.itemProvider)) }
                    finish(.success(staged))
                } catch {
                    staged.forEach { $0.discardStaging() }; finish(.failure(error))
                }
                indicator.removeFromSuperview()
            }
        }
        private func stage(_ provider: NSItemProvider) async throws -> CaptureAttachment {
            guard let type = provider.registeredTypeIdentifiers.compactMap({UTType($0)}).first(where:{$0.conforms(to:.image) || $0.conforms(to:.movie)}) else {
                throw CaptureProblem.unsupported("One of the selected items is not an image or video.")
            }
            let name = provider.suggestedName ?? (type.conforms(to:.movie) ? "Video" : "Photo")
            return try await withCheckedThrowingContinuation { continuation in
                provider.loadFileRepresentation(forTypeIdentifier:type.identifier) { url,error in
                    do {
                        if let error { throw error }
                        guard let url else { throw CaptureProblem.unsupported("The selected item could not be opened.") }
                        // NSItemProvider removes the temporary URL when this callback returns.
                        continuation.resume(returning:try CaptureAttachment.copying(url,name:name,type:type))
                    } catch { continuation.resume(throwing:error) }
                }
            }
        }
    }
}

// Top-left coordinates in the oriented image, independent of preview scale.
struct PhotoFraming: Equatable, Sendable {
    static let full = CGRect(x:0,y:0,width:1,height:1)
    var rect = full
    var turns = 0

    mutating func rotate(clockwise: Bool) {
        let r = rect
        rect = CGRect(x:clockwise ? 1-r.maxY : r.minY, y:clockwise ? r.minX : 1-r.maxX,
                      width:r.height,height:r.width)
        turns = (turns + (clockwise ? 1 : 3)) % 4
    }

    func adjusted(handle: CGPoint, delta: CGSize, minimum: CGSize) -> CGRect {
        var r = rect
        if handle == CGPoint(x:0.5,y:0.5) {
            r.origin.x = min(1-r.width,max(0,r.minX+delta.width))
            r.origin.y = min(1-r.height,max(0,r.minY+delta.height))
        } else {
            let w = min(minimum.width,r.width), h = min(minimum.height,r.height)
            let left = handle.x == 0 ? max(0,min(r.maxX-w,r.minX+delta.width)) : r.minX
            let top = handle.y == 0 ? max(0,min(r.maxY-h,r.minY+delta.height)) : r.minY
            let right = handle.x == 1 ? min(1,max(r.minX+w,r.maxX+delta.width)) : r.maxX
            let bottom = handle.y == 1 ? min(1,max(r.minY+h,r.maxY+delta.height)) : r.maxY
            r = CGRect(x:left,y:top,width:right-left,height:bottom-top)
        }
        return r
    }

    static func preview(_ url: URL) throws -> CGImage {
        guard let source = CGImageSourceCreateWithURL(url as CFURL,nil),
              CGImageSourceGetCount(source) == 1,
              let properties = CGImageSourceCopyPropertiesAtIndex(source,0,nil) as? [CFString:Any],
              let w = properties[kCGImagePropertyPixelWidth] as? Int,
              let h = properties[kCGImagePropertyPixelHeight] as? Int,
              w > 0, h > 0, w <= 50_000_000 / h, max(w,h) <= 16384,
              let image = CGImageSourceCreateThumbnailAtIndex(source,0,[
                kCGImageSourceCreateThumbnailFromImageAlways:true,
                kCGImageSourceCreateThumbnailWithTransform:true,
                kCGImageSourceThumbnailMaxPixelSize:1800
              ] as CFDictionary)
        else { throw CaptureProblem.unsupported("Choose a still photo up to 50 megapixels and 16,384 pixels per side.") }
        return image
    }

    func write(_ url: URL) throws -> CaptureAttachment {
        _ = try Self.preview(url)
        guard let original = CIImage(contentsOf:url,options:[.applyOrientationProperty:true]),
              (0...3).contains(turns), Self.full.contains(rect), !rect.isEmpty
        else { throw CaptureProblem.unsupported("This photo could not be edited.") }
        let orientations: [CGImagePropertyOrientation] = [.up,.right,.down,.left]
        let image = original.oriented(orientations[turns])
        let bounds = image.extent
        // Core Image measures from the bottom left. Round opposite edges
        // independently so repeated quarter turns cannot add a pixel.
        let x = (bounds.minX + rect.minX*bounds.width).rounded()
        let y = bounds.maxY - (rect.maxY*bounds.height).rounded()
        let right = (bounds.minX + rect.maxX*bounds.width).rounded()
        let top = bounds.maxY - (rect.minY*bounds.height).rounded()
        let region = CGRect(x:x,y:y,width:right-x,height:top-y).intersection(bounds)
        guard !region.isEmpty else { throw CaptureProblem.unsupported("Choose a larger crop.") }
        let output = image.cropped(to:region).transformed(by:.init(translationX:-region.minX,y:-region.minY))
            .settingProperties([:])
        let context = CIContext(options:[.cacheIntermediates:false])
        let space = CGColorSpace(name:CGColorSpace.sRGB)!
        let usePNG = url.pathExtension.lowercased() == "png" || (original.properties[kCGImagePropertyHasAlpha as String] as? Bool == true)
        return try CaptureAttachment.writing(name:usePNG ? "Edited photo.png" : "Edited photo.jpg",type:usePNG ? .png : .jpeg) { destination in
            if usePNG {
                try context.writePNGRepresentation(of:output,to:destination,format:.RGBA8,colorSpace:space)
            } else {
                try context.writeJPEGRepresentation(of:output,to:destination,colorSpace:space,
                    options:[CIImageRepresentationOption(rawValue:kCGImageDestinationLossyCompressionQuality as String):0.94])
            }
        }
    }
}

extension PhotoFraming {
    init?(wire: String) {
        self.init()
        if wire.isEmpty { return }
        let fields = wire.split(separator:",",omittingEmptySubsequences:false)
        guard fields.count == 5, fields.allSatisfy({ (1...7).contains($0.count) && $0.allSatisfy({ $0.isASCII && $0.isNumber }) }),
              fields[0].count == 1, let n = Int(fields[0]), n <= 3 else { return nil }
        let edges = fields.dropFirst().compactMap { Int($0) }.map { CGFloat($0)/1_000_000 }
        guard edges.count == 4, edges[0] < edges[2], edges[1] < edges[3], edges[2] <= 1, edges[3] <= 1 else { return nil }
        turns = n
        rect = CGRect(x:edges[0],y:edges[1],width:edges[2]-edges[0],height:edges[3]-edges[1])
    }

    var wire: String {
        let edges = [rect.minX,rect.minY,rect.maxX,rect.maxY].map { Int(($0*1_000_000).rounded()) }
        if turns == 0 && edges == [0,0,1000000,1000000] { return "" }
        return ([turns]+edges).map(String.init).joined(separator:",")
    }
}

struct NotePhotoEditor: View {
    let url: URL
    let initial: PhotoFraming
    let finish: (PhotoFraming?) -> Void

    init(url: URL, initial: PhotoFraming, finish: @escaping (PhotoFraming?) -> Void) {
        self.url = url
        self.initial = initial
        self.finish = finish
        _framing = State(initialValue:initial)
    }
    @State private var preview: CGImage?
    @State private var framing = PhotoFraming()
    @State private var dragStart: PhotoFraming?
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            VStack(spacing:14) {
                if let preview {
                    GeometryReader { proxy in
                        let sideways = framing.turns % 2 == 1
                        let width = CGFloat(sideways ? preview.height : preview.width)
                        let height = CGFloat(sideways ? preview.width : preview.height)
                        let factor = min(proxy.size.width/width,proxy.size.height/height)
                        let size = CGSize(width:width*factor,height:height*factor)
                        ZStack {
                            Image(decorative:preview,scale:1).resizable()
                                .frame(width:sideways ? size.height : size.width,height:sideways ? size.width : size.height)
                                .rotationEffect(.degrees(Double(framing.turns)*90))
                            overlay(size)
                        }
                        .frame(width:size.width,height:size.height)
                        .position(x:proxy.size.width/2,y:proxy.size.height/2)
                    }.padding(22)
                    Text("Drag a corner to crop. Drag inside to move.")
                        .font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    HStack(spacing:34) {
                        Button { framing.rotate(clockwise:false) } label: {
                            Label("Rotate left",systemImage:"rotate.left").frame(width:48,height:48)
                        }
                        Button("Reset") { framing = PhotoFraming() }.disabled(framing == PhotoFraming())
                        Button { framing.rotate(clockwise:true) } label: {
                            Label("Rotate right",systemImage:"rotate.right").frame(width:48,height:48)
                        }
                    }.labelStyle(.iconOnly).font(.title3).padding(.bottom,10)
                } else if let problem {
                    ContentUnavailableView("Unable to edit photo",systemImage:"photo",description:Text(problem))
                } else { ProgressView("Opening photo…") }
            }
            .navigationTitle("Crop & Rotate").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement:.cancellationAction) { Button("Cancel") { finish(nil) } }
                ToolbarItem(placement:.confirmationAction) {
                    Button("Save") { finish(framing) }.disabled(framing.wire == initial.wire || preview == nil)
                }
            }
        }
        .task {
            do { preview = try await Task.detached { [url] in try PhotoFraming.preview(url) }.value }
            catch { problem = error.localizedDescription }
        }
    }

    private func overlay(_ size: CGSize) -> some View {
        let box = framing.rect.applying(.init(scaleX:size.width,y:size.height))
        return ZStack(alignment:.topLeading) {
            Path { p in p.addRect(CGRect(origin:.zero,size:size)); p.addRect(box) }
                .fill(.black.opacity(0.58),style:FillStyle(eoFill:true)).allowsHitTesting(false)
            Path { p in
                p.addRect(box)
                for i in [CGFloat(1)/3,CGFloat(2)/3] {
                    p.move(to:CGPoint(x:box.minX+box.width*i,y:box.minY))
                    p.addLine(to:CGPoint(x:box.minX+box.width*i,y:box.maxY))
                    p.move(to:CGPoint(x:box.minX,y:box.minY+box.height*i))
                    p.addLine(to:CGPoint(x:box.maxX,y:box.minY+box.height*i))
                }
            }.stroke(.white.opacity(0.85),lineWidth:1).shadow(radius:1).allowsHitTesting(false)
            Color.clear.frame(width:box.width,height:box.height).contentShape(Rectangle())
                .position(x:box.midX,y:box.midY)
                .gesture(drag(CGPoint(x:0.5,y:0.5),size))
            ForEach(0..<4,id:\.self) { i in
                let handle = CGPoint(x:i%2,y:i/2)
                Circle().fill(.white).frame(width:15,height:15).shadow(radius:3)
                    .frame(width:44,height:44).contentShape(Rectangle())
                    .accessibilityElement()
                    .accessibilityLabel(["Top left","Top right","Bottom left","Bottom right"][i] + " crop corner")
                    .accessibilityIdentifier("photo.corner.\(i)")
                    .position(x:box.minX+handle.x*box.width,y:box.minY+handle.y*box.height)
                    .gesture(drag(handle,size))
            }
        }.frame(width:size.width,height:size.height)
    }

    private func drag(_ handle: CGPoint, _ size: CGSize) -> some Gesture {
        DragGesture(minimumDistance:0,coordinateSpace:.global).onChanged { value in
            guard size.width > 0, size.height > 0 else { return }
            let start = dragStart ?? framing
            dragStart = start
            framing.rect = start.adjusted(handle:handle,
                delta:CGSize(width:value.translation.width/size.width,height:value.translation.height/size.height),
                minimum:CGSize(width:54/size.width,height:54/size.height))
        }.onEnded { _ in dragStart = nil }
    }
}
