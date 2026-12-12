import AVFoundation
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
        config.filter = .images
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
            guard let type = provider.registeredTypeIdentifiers.compactMap({UTType($0)}).first(where:{$0.conforms(to:.image)}) else {
                throw CaptureProblem.unsupported("One of the selected items is not an image.")
            }
            let name = provider.suggestedName ?? "Photo"
            return try await withCheckedThrowingContinuation { continuation in
                provider.loadFileRepresentation(forTypeIdentifier:type.identifier) { url,error in
                    do {
                        if let error { throw error }
                        guard let url else { throw CaptureProblem.unsupported("The selected photo could not be opened.") }
                        // NSItemProvider removes the temporary URL when this callback returns.
                        continuation.resume(returning:try CaptureAttachment.copying(url,name:name,type:type))
                    } catch { continuation.resume(throwing:error) }
                }
            }
        }
    }
}
