import Foundation
import PDFKit
import QuickLookThumbnailing
import UIKit
import UniformTypeIdentifiers

/// A CV the user picked: a PDF or DOCX from Files, or a photo / scan of it.
struct PickedCV: Equatable, Sendable {
    enum Kind: Equatable, Sendable {
        case pdf, docx, image
    }

    let data: Data
    let filename: String
    let kind: Kind

    /// The MIME type stored with the original file in Convex Storage.
    var contentType: String {
        switch kind {
        case .pdf: "application/pdf"
        case .docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        case .image: "image/jpeg"
        }
    }

    /// `cvRoasts.attachSourceFile` only accepts the original .pdf / .docx (convex/lib/uploadGuards.ts `CV_SOURCE_RULE`).
    var keepsSourceFile: Bool { kind != .image }

    /// A file from Files, typed by its extension like the web (`validateCVFile`).
    static func file(_ data: Data, filename: String) throws -> PickedCV {
        let ext = (filename as NSString).pathExtension.lowercased()
        let kind: Kind
        switch ext {
        case "pdf": kind = .pdf
        case "docx": kind = .docx
        case "jpg", "jpeg", "png", "heic", "heif": kind = .image
        default: throw CVDocumentError.unsupportedType
        }
        if kind != .image && data.count > CVDocumentReader.maxFileBytes { throw CVDocumentError.tooLarge }
        return PickedCV(data: data, filename: filename, kind: kind)
    }

    /// A photo from the library or the document scanner (any size: it is downscaled before sending).
    static func image(_ data: Data, filename: String = "cv.jpg") -> PickedCV {
        PickedCV(data: data, filename: filename, kind: .image)
    }

    static let fileTypes: [UTType] = [.pdf, UTType("org.openxmlformats.wordprocessingml.document") ?? .data, .jpeg, .png, .heic]
}

enum CVDocumentError: Error, Equatable {
    /// Not a PDF, DOCX or image (`errors.validation.cvFileType`).
    case unsupportedType
    /// Over `MAX_CV_FILE_MB` (`errors.validation.cvFileTooLarge`).
    case tooLarge
    /// Locked, damaged or over 50 pages.
    case unreadable
    /// Too little text and no page image to send instead (`tools.cvRoast.errors.scannedPdf`).
    case scannedWithoutImage
}

/// What `POST /api/roast-cv` needs from the file: its text and a rendered first page.
struct PreparedCV: Equatable, Sendable {
    var text: String
    var image: CVRoastRequest.PageImage?

    /// The web's rule: under `MIN_CV_TEXT_LENGTH` characters the CV is read from its image.
    var isScanned: Bool { text.count < CVDocumentReader.minimumTextLength }
}

/// On-device text extraction and page rendering, mirroring src/lib/parsers/pdf-parser.ts.
enum CVDocumentReader {
    /// `MIN_CV_TEXT_LENGTH`.
    static let minimumTextLength = 100
    /// `MAX_CV_FILE_MB` (5 MB).
    static let maxFileBytes = 5 * 1024 * 1024
    /// `MAX_PDF_PAGES`.
    static let maxPDFPages = 50
    /// `extractPDFPageAsImage`: scale 1.5, canvas at most 4096 px a side, JPEG quality 0.8.
    static let pageScale: CGFloat = 1.5
    static let maxImageSide: CGFloat = 4096
    /// Photos are downscaled to this longest side (a 1.5× A4 page is 893 × 1263).
    static let maxPhotoSide: CGFloat = 2048
    /// Upper bound for the JPEG. Sent as base64 (4/3 the size) with up to 50 000
    /// characters of text, the `/api/roast-cv` body must stay under Vercel's 4.5 MB
    /// request limit: 3.2 MB of JPEG is about 4.27 MB of base64.
    static let maxImageBytes = 3_200_000

    static func prepare(_ cv: PickedCV) async throws -> PreparedCV {
        let prepared: PreparedCV
        switch cv.kind {
        case .pdf:
            let text = try pdfText(cv.data)
            prepared = PreparedCV(text: text, image: pdfFirstPage(cv.data))
        case .docx:
            let text = (try? docxText(cv.data)) ?? ""
            prepared = PreparedCV(text: text, image: await docxFirstPage(cv.data))
        case .image:
            prepared = PreparedCV(text: "", image: photo(cv.data))
        }
        if prepared.isScanned && prepared.image == nil { throw CVDocumentError.scannedWithoutImage }
        return prepared
    }

    // MARK: PDF

    /// Text of every page, pages joined like the web (`\n\n---\n\n`). Empty for a scan.
    static func pdfText(_ data: Data) throws -> String {
        guard let document = PDFDocument(data: data), !document.isLocked, document.pageCount > 0 else {
            throw CVDocumentError.unreadable
        }
        guard document.pageCount <= maxPDFPages else { throw CVDocumentError.unreadable }
        let pages = (0..<document.pageCount).compactMap { index -> String? in
            let text = document.page(at: index)?.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return text.isEmpty ? nil : text
        }
        return pages.joined(separator: "\n\n---\n\n")
    }

    /// Page 1 as a JPEG, like `extractPDFPageAsImage`.
    static func pdfFirstPage(_ data: Data) -> CVRoastRequest.PageImage? {
        guard let document = PDFDocument(data: data), let page = document.page(at: 0) else { return nil }
        let bounds = page.bounds(for: .mediaBox)
        guard bounds.width > 0, bounds.height > 0 else { return nil }
        var size = CGSize(width: bounds.width * pageScale, height: bounds.height * pageScale)
        let cap = min(1, maxImageSide / max(size.width, size.height))
        size = CGSize(width: (size.width * cap).rounded(), height: (size.height * cap).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1 // pixels, not points: the web's canvas size
        format.opaque = true
        let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            let cg = context.cgContext
            cg.translateBy(x: 0, y: size.height)
            cg.scaleBy(x: size.width / bounds.width, y: -size.height / bounds.height)
            cg.translateBy(x: -bounds.minX, y: -bounds.minY)
            page.draw(with: .mediaBox, to: cg)
        }
        return jpeg(image, totalPages: document.pageCount)
    }

    // MARK: DOCX

    /// Raw text of `word/document.xml`, paragraphs separated by a blank line (mammoth `extractRawText`).
    static func docxText(_ data: Data) throws -> String {
        let archive = try ZipArchive(data)
        guard let xml = try archive.entry("word/document.xml") else { throw CVDocumentError.unreadable }
        return try WordprocessingText.parse(xml)
    }

    /// Page 1 of a DOCX via Quick Look (the web renders it with html2canvas).
    static func docxFirstPage(_ data: Data) async -> CVRoastRequest.PageImage? {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("cv-\(UUID().uuidString).docx")
        defer { try? FileManager.default.removeItem(at: url) }
        do {
            try data.write(to: url)
            let request = QLThumbnailGenerator.Request(
                fileAt: url, size: CGSize(width: 893, height: 1263), scale: 1, representationTypes: .thumbnail
            )
            let thumbnail = try await QLThumbnailGenerator.shared.generateBestRepresentation(for: request)
            return jpeg(thumbnail.uiImage, totalPages: 1)
        } catch {
            return nil
        }
    }

    // MARK: Images

    /// A photo or scan, upright and at most `maxPhotoSide` on its longest side.
    static func photo(_ data: Data) -> CVRoastRequest.PageImage? {
        guard let image = UIImage(data: data), image.size.width > 0, image.size.height > 0 else { return nil }
        let scale = min(1, maxPhotoSide / max(image.size.width, image.size.height))
        let size = CGSize(width: (image.size.width * scale).rounded(), height: (image.size.height * scale).rounded())
        return jpeg(redraw(image, size: size), totalPages: 1)
    }

    private static func redraw(_ image: UIImage, size: CGSize) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            image.draw(in: CGRect(origin: .zero, size: size)) // draw() applies the EXIF orientation
        }
    }

    private static func jpeg(_ image: UIImage, totalPages: Int) -> CVRoastRequest.PageImage? {
        for quality in [0.8, 0.6, 0.45, 0.3] as [CGFloat] {
            if let data = image.jpegData(compressionQuality: quality), data.count <= maxImageBytes {
                return CVRoastRequest.PageImage(base64: data.base64EncodedString(), totalPages: Double(totalPages))
            }
        }
        return nil
    }
}

/// Collects the text runs of a WordprocessingML body: `w:t` text, `w:tab`, `w:br` /
/// `w:cr` line breaks, a blank line after each `w:p`.
private final class WordprocessingText: NSObject, XMLParserDelegate {
    private var output = ""
    private var inText = false

    static func parse(_ xml: Data) throws -> String {
        let collector = WordprocessingText()
        let parser = XMLParser(data: xml)
        parser.delegate = collector
        guard parser.parse() else { throw CVDocumentError.unreadable }
        return collector.output.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?, attributes: [String: String]) {
        switch name {
        case "w:t": inText = true
        case "w:tab": output += "\t"
        case "w:br", "w:cr": output += "\n"
        default: break
        }
    }

    func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
        switch name {
        case "w:t": inText = false
        case "w:p": output += "\n\n"
        default: break
        }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) {
        if inText { output += string }
    }
}

/// Minimal ZIP reader for DOCX: central directory lookup, stored or deflated entries.
struct ZipArchive {
    private let bytes: [UInt8]
    private var entries: [String: (method: Int, compressedSize: Int, size: Int, localOffset: Int)] = [:]

    init(_ data: Data) throws {
        bytes = [UInt8](data)
        guard let end = Self.endOfCentralDirectory(bytes) else { throw CVDocumentError.unreadable }
        let count = Int(u16(end + 10))
        var offset = Int(u32(end + 16))
        for _ in 0..<count {
            guard offset + 46 <= bytes.count, u32(offset) == 0x0201_4B50 else { throw CVDocumentError.unreadable }
            let nameLength = Int(u16(offset + 28))
            let extraLength = Int(u16(offset + 30))
            let commentLength = Int(u16(offset + 32))
            guard offset + 46 + nameLength <= bytes.count else { throw CVDocumentError.unreadable }
            let name = String(decoding: bytes[(offset + 46)..<(offset + 46 + nameLength)], as: UTF8.self)
            entries[name] = (Int(u16(offset + 10)), Int(u32(offset + 20)), Int(u32(offset + 24)), Int(u32(offset + 42)))
            offset += 46 + nameLength + extraLength + commentLength
        }
    }

    var names: [String] { entries.keys.sorted() }

    /// The uncompressed bytes of `name`, nil when the archive has no such entry.
    func entry(_ name: String) throws -> Data? {
        guard let entry = entries[name] else { return nil }
        let local = entry.localOffset
        guard local + 30 <= bytes.count, u32(local) == 0x0403_4B50 else { throw CVDocumentError.unreadable }
        let start = local + 30 + Int(u16(local + 26)) + Int(u16(local + 28))
        guard start + entry.compressedSize <= bytes.count else { throw CVDocumentError.unreadable }
        let payload = Data(bytes[start..<(start + entry.compressedSize)])
        switch entry.method {
        case 0:
            return payload
        case 8:
            // Apple's `.zlib` is raw DEFLATE (RFC 1951), what ZIP stores.
            guard let inflated = try? (payload as NSData).decompressed(using: .zlib) as Data else { throw CVDocumentError.unreadable }
            return inflated
        default:
            throw CVDocumentError.unreadable
        }
    }

    private static func endOfCentralDirectory(_ bytes: [UInt8]) -> Int? {
        guard bytes.count >= 22 else { return nil }
        let lowest = max(0, bytes.count - 22 - 65_535)
        var index = bytes.count - 22
        while index >= lowest {
            if bytes[index] == 0x50, bytes[index + 1] == 0x4B, bytes[index + 2] == 0x05, bytes[index + 3] == 0x06 {
                return index
            }
            index -= 1
        }
        return nil
    }

    private func u16(_ at: Int) -> UInt16 {
        UInt16(bytes[at]) | UInt16(bytes[at + 1]) << 8
    }

    private func u32(_ at: Int) -> UInt32 {
        UInt32(bytes[at]) | UInt32(bytes[at + 1]) << 8 | UInt32(bytes[at + 2]) << 16 | UInt32(bytes[at + 3]) << 24
    }
}
