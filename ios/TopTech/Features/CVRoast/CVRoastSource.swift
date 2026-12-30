import PhotosUI
import SwiftUI
import UIKit
import VisionKit

/// Where the CV comes from: a PDF / DOCX in Files, a photo, or the document scanner.
/// Once picked it shows as a row that can be changed or removed (web `FileUploadZone` + `WizardPill`).
struct CVSourcePicker: View {
    @Bindable var flow: CVRoastFlow
    @State private var importing = false
    @State private var photo: PhotosPickerItem?
    @State private var scanning = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let file = flow.file {
                PickedFileRow(file: file, change: chooseFile, remove: flow.clearFile)
            } else {
                dropZone
                HStack(spacing: 8) {
                    PhotosPicker(selection: $photo, matching: .images) {
                        Label("app.cvRoast.source.photo", systemImage: "photo.on.rectangle")
                    }
                    .buttonStyle(.outline)
                    .accessibilityIdentifier("cvRoast.photo")
                    if VNDocumentCameraViewController.isSupported {
                        Button { scanning = true } label: {
                            Label("app.cvRoast.source.scan", systemImage: "doc.viewfinder")
                        }
                        .buttonStyle(.outline)
                        .accessibilityIdentifier("cvRoast.scan")
                    }
                }
            }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: PickedCV.fileTypes) { result in
            guard case .success(let url) = result else { return }
            do {
                flow.select(try PickedCV.file(Self.read(url), filename: url.lastPathComponent))
            } catch let error as CVDocumentError {
                flow.refuse(error)
            } catch {
                flow.refuse(.unreadable)
            }
        }
        .onChange(of: photo) { _, item in
            guard let item else { return }
            Task {
                if let data = try? await item.loadTransferable(type: Data.self) {
                    flow.select(.image(data))
                } else {
                    flow.refuse(.unreadable)
                }
                photo = nil
            }
        }
        .fullScreenCover(isPresented: $scanning) {
            DocumentScanner { image in
                scanning = false
                if let image, let data = image.jpegData(compressionQuality: 0.9) {
                    flow.select(.image(data, filename: "scan.jpg"))
                }
            }
            .ignoresSafeArea()
        }
    }

    private var dropZone: some View {
        Button(action: chooseFile) {
            VStack(spacing: 10) {
                Image(systemName: "doc.badge.arrow.up.fill")
                    .heroSymbol(36)
                    .foregroundStyle(Theme.accentLink)
                    .accessibilityHidden(true)
                Text("tools.cvRoast.form.uploadLabel").ttFont(.headline)
                Text("tools.cvRoast.form.uploadHint").ttFont(.footnote).foregroundStyle(Theme.mutedForeground)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 28)
            .padding(.horizontal, 16)
            .foregroundStyle(Theme.foreground)
            .card(padding: 0)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("cvRoast.upload")
    }

    private func chooseFile() {
        #if DEBUG
        // UI tests cannot drive the Files picker: they get a sample CV instead.
        if ProcessInfo.processInfo.arguments.contains(CVRoastSample.launchFlag) {
            flow.select(CVRoastSample.pdf())
            return
        }
        #endif
        importing = true
    }

    private static func read(_ url: URL) throws -> Data {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        return try Data(contentsOf: url)
    }
}

private struct PickedFileRow: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The remove button grows with its glyph so the glyph stays inside its target.
    @ScaledMetric(relativeTo: .title3) private var removeTarget: CGFloat = 44
    let file: PickedCV
    let change: () -> Void
    let remove: () -> Void

    var body: some View {
        // At accessibility sizes the actions move under the file name.
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(spacing: 12))
        layout {
            Text(verbatim: file.filename).ttFont(.subheadlineBold)
                .lineLimit(typeSize.isAccessibilitySize ? 3 : 1).truncationMode(.middle)
            if !typeSize.isAccessibilitySize { Spacer(minLength: 8) }
            // Bezel-less targets: keep a clear gap between them at every size.
            HStack(spacing: typeSize.isAccessibilitySize ? 24 : 4) {
                Button("app.cvRoast.source.change", action: change)
                    .ttFont(.subheadlineBold)
                    .linkButton()
                    .fixedSize()
                    .accessibilityIdentifier("cvRoast.changeFile")
                Button(action: remove) {
                    Image(systemName: "xmark.circle.fill").font(.title3).foregroundStyle(Theme.mutedForeground)
                        .frame(width: max(44, removeTarget), height: max(44, removeTarget))
                        .contentShape(Rectangle())
                }
                .accessibilityLabel(Text("common.aria.removeFile"))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(padding: 12)
        .accessibilityIdentifier("cvRoast.file")
    }
}

/// VisionKit's document camera; returns the first scanned page.
private struct DocumentScanner: UIViewControllerRepresentable {
    let done: (UIImage?) -> Void

    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let controller = VNDocumentCameraViewController()
        controller.delegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: VNDocumentCameraViewController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(done: done) }

    final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
        let done: (UIImage?) -> Void

        init(done: @escaping (UIImage?) -> Void) {
            self.done = done
        }

        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
            done(scan.pageCount > 0 ? scan.imageOfPage(at: 0) : nil)
        }

        func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
            done(nil)
        }

        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: Error) {
            done(nil)
        }
    }
}

#if DEBUG
/// A one-page text PDF for previews and UI tests (`-UITestSampleCV`).
enum CVRoastSample {
    static let launchFlag = "-UITestSampleCV"

    static let text = """
    Ana García — Frontend Engineer
    Madrid · ana@example.com

    Experiencia
    Cabify (2022–2026): interfaces en React y Next.js para el panel de conductores.
    Glovo (2019–2022): mejoré el rendimiento de la web y mantuve el design system.

    Habilidades
    React, Next.js, GraphQL, AWS, design systems, accesibilidad.
    """

    static func pdf() -> PickedCV {
        let page = CGRect(x: 0, y: 0, width: 595, height: 842)
        let data = UIGraphicsPDFRenderer(bounds: page).pdfData { context in
            context.beginPage()
            let attributes: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 13)]
            (text as NSString).draw(in: page.insetBy(dx: 48, dy: 56), withAttributes: attributes)
        }
        return PickedCV(data: data, filename: "CV Ana García.pdf", kind: .pdf)
    }
}
#endif
