import UIKit
import XCTest
@testable import TopTech

/// What the app reads from a CV on device, and the `/api/roast-cv` body it builds
/// (web `pdf-parser.ts` + `cv-roast-page-client.tsx` `handleSubmit`).
final class CVRoastInputTests: XCTestCase {
    // MARK: Files

    func testTextPDFKeepsItsTextAndARenderedFirstPage() async throws {
        let prepared = try await CVDocumentReader.prepare(CVRoastSample.pdf())

        XCTAssertTrue(prepared.text.contains("Frontend Engineer"))
        XCTAssertTrue(prepared.text.contains("Habilidades"))
        XCTAssertFalse(prepared.isScanned)
        let image = try XCTUnwrap(prepared.image, "the web sends page 1 with every file")
        XCTAssertEqual(image.mediaType, "image/jpeg")
        XCTAssertEqual(image.totalPages, 1)
        let page = try XCTUnwrap(UIImage(data: try XCTUnwrap(Data(base64Encoded: image.base64))))
        // A4 (595 × 842 pt) at the web's 1.5 scale.
        XCTAssertEqual(page.size.width * page.scale, 893, accuracy: 2)
        XCTAssertEqual(page.size.height * page.scale, 1263, accuracy: 2)
    }

    func testPagesAreJoinedLikeTheWeb() throws {
        let text = try CVDocumentReader.pdfText(Self.pdf(pages: ["Página uno", "Página dos"]))
        XCTAssertEqual(text, "Página uno\n\n---\n\nPágina dos")
    }

    func testScannedPDFIsReadFromItsImage() async throws {
        let prepared = try await CVDocumentReader.prepare(PickedCV(data: Self.pdf(pages: [""]), filename: "scan.pdf", kind: .pdf))

        XCTAssertTrue(prepared.isScanned)
        XCTAssertNotNil(prepared.image)
        let request = CVRoastRequest(prepared: prepared, options: CVRoastOptions(), locale: "es")
        XCTAssertEqual(request.cvContent, "[SCANNED_PDF]")
        XCTAssertEqual(request.isScannedPdf, true)
        XCTAssertNotNil(request.cvImage)
    }

    func testShortTextCountsAsScanned() {
        XCTAssertTrue(PreparedCV(text: String(repeating: "a", count: 99), image: nil).isScanned)
        XCTAssertFalse(PreparedCV(text: String(repeating: "a", count: 100), image: nil).isScanned)
    }

    func testDamagedPDFIsUnreadable() async {
        do {
            _ = try await CVDocumentReader.prepare(PickedCV(data: Data("not a pdf".utf8), filename: "cv.pdf", kind: .pdf))
            XCTFail("Expected unreadable")
        } catch {
            XCTAssertEqual(error as? CVDocumentError, .unreadable)
        }
    }

    func testDOCXTextFromDeflatedAndStoredArchives() throws {
        let expected = "Ana García\tFrontend Engineer\n\nCabify: React & Next.js\nMadrid\n\nHabilidades"
        XCTAssertEqual(try CVDocumentReader.docxText(fixture("cv-sample", ext: "docx")), expected)
        XCTAssertEqual(try CVDocumentReader.docxText(fixture("cv-stored", ext: "docx")), expected)
    }

    func testZipListsItsEntries() throws {
        let archive = try ZipArchive(fixture("cv-sample", ext: "docx"))
        XCTAssertEqual(archive.names, ["[Content_Types].xml", "word/document.xml"])
        XCTAssertNil(try archive.entry("word/missing.xml"))
        XCTAssertThrowsError(try ZipArchive(Data("PK nothing".utf8)))
    }

    func testFilesAreTypedByExtensionAndSizeLikeTheWeb() throws {
        XCTAssertEqual(try PickedCV.file(Data([1]), filename: "CV.PDF").kind, .pdf)
        XCTAssertEqual(try PickedCV.file(Data([1]), filename: "cv.docx").contentType, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
        XCTAssertEqual(try PickedCV.file(Data([1]), filename: "cv.png").kind, .image)
        XCTAssertThrowsError(try PickedCV.file(Data([1]), filename: "cv.pages")) {
            XCTAssertEqual($0 as? CVDocumentError, .unsupportedType)
        }
        XCTAssertThrowsError(try PickedCV.file(Data(count: 5 * 1024 * 1024 + 1), filename: "cv.pdf")) {
            XCTAssertEqual($0 as? CVDocumentError, .tooLarge)
        }
        XCTAssertFalse(PickedCV.image(Data()).keepsSourceFile, "attachSourceFile only takes .pdf/.docx")
    }

    func testPhotosAreDownscaledToOneJPEGPage() throws {
        let photo = UIGraphicsImageRenderer(size: CGSize(width: 3000, height: 4000), format: Self.pointFormat).image { context in
            UIColor.gray.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 3000, height: 4000))
        }
        let image = try XCTUnwrap(CVDocumentReader.photo(try XCTUnwrap(photo.pngData())))
        XCTAssertEqual(image.totalPages, 1)
        let decoded = try XCTUnwrap(UIImage(data: try XCTUnwrap(Data(base64Encoded: image.base64))))
        XCTAssertEqual(decoded.size.height * decoded.scale, 2048, accuracy: 1)
        XCTAssertEqual(decoded.size.width * decoded.scale, 1536, accuracy: 1)
    }

    // MARK: Request

    func testRequestFromTheFormAndAnApplication() throws {
        let job = MockData.application(id: "k9job1", company: " Cabify ", role: "Senior Frontend Engineer", status: .interviewing, updatedAt: 0)
        var options = CVRoastOptions(brutality: .savage, targetRole: "  Data Analyst  ", application: job)
        let prepared = PreparedCV(text: String(repeating: "x", count: 60_000), image: .init(base64: "AAAA", totalPages: 2))

        var request = CVRoastRequest(prepared: prepared, options: options, locale: "fr")
        XCTAssertEqual(request.cvContent.count, 50_000)
        XCTAssertEqual(request.brutalityLevel, .savage)
        XCTAssertEqual(request.targetRole, "Data Analyst")
        XCTAssertEqual(request.company, "Cabify")
        XCTAssertNil(request.jobDescription, "an application without a description sends none")
        XCTAssertEqual(request.jobApplicationId, "k9job1")
        XCTAssertEqual(request.isScannedPdf, false)
        XCTAssertEqual(request.locale, "fr")

        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? [String: Any])
        XCTAssertEqual(body["brutalityLevel"] as? String, "savage")
        let image = try XCTUnwrap(body["cvImage"] as? [String: Any])
        XCTAssertEqual(image["mediaType"] as? String, "image/jpeg")
        XCTAssertEqual(image["totalPages"] as? Double, 2)

        options.targetRole = "   "
        options.application = nil
        request = CVRoastRequest(prepared: prepared, options: options, locale: "es")
        let plain = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? [String: Any])
        for key in ["targetRole", "company", "jobDescription", "jobApplicationId"] {
            XCTAssertNil(plain[key], "\(key): zod rejects null, so nil is omitted")
        }
    }

    func testPDFExportRequestMatchesTheReportSchema() throws {
        let roast = try XCTUnwrap(decodeFixture(CVRoast?.self, "cv-roast"))
        let request = CVRoastPDFRequest(roast: roast, locale: "en")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? [String: Any])
        XCTAssertEqual(body["kind"] as? String, "cvRoast")
        XCTAssertEqual(body["filename"] as? String, "cv-roast-64")
        let payload = try XCTUnwrap(body["payload"] as? [String: Any])
        XCTAssertEqual(payload["targetRole"] as? String, "Frontend Engineer")
        XCTAssertEqual(payload["locale"] as? String, "en")
        let result = try XCTUnwrap(payload["result"] as? [String: Any])
        XCTAssertEqual(result["overallScore"] as? Double, 64)
        let wins = try XCTUnwrap(result["quickWins"] as? [[String: Any]])
        XCTAssertNil(wins[1]["title"], "missing optionals stay out (`.strict()` schema)")
        XCTAssertEqual(wins.map { $0["impact"] as? String }, ["high", "medium"])
    }

    // MARK: Helpers

    private static let pointFormat: UIGraphicsImageRendererFormat = {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return format
    }()

    static func pdf(pages: [String]) -> Data {
        let bounds = CGRect(x: 0, y: 0, width: 595, height: 842)
        return UIGraphicsPDFRenderer(bounds: bounds).pdfData { context in
            for text in pages {
                context.beginPage()
                (text as NSString).draw(at: CGPoint(x: 48, y: 56), withAttributes: [.font: UIFont.systemFont(ofSize: 14)])
            }
        }
    }
}
