import Cocoa
import WebKit
import Vision
import Network

// MARK: - Storage & Security Helpers

final class AppStorage {
    static let shared = AppStorage()

    let rootDir: URL
    let notebooksDir: URL
    let indexFileURL: URL
    let foldersFileURL: URL
    let exportsDir: URL
    let webappDir: URL

    private init() {
        let fm = FileManager.default
        let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        self.rootDir = appSupport.appendingPathComponent("KemNotePixel", isDirectory: true)
        self.notebooksDir = rootDir.appendingPathComponent("notebooks", isDirectory: true)
        self.indexFileURL = notebooksDir.appendingPathComponent("_index.json")
        self.foldersFileURL = rootDir.appendingPathComponent("folders.json")
        self.exportsDir = rootDir.appendingPathComponent("exports", isDirectory: true)

        if let resURL = Bundle.main.resourceURL {
            self.webappDir = resURL.appendingPathComponent("webapp", isDirectory: true)
        } else {
            self.webappDir = URL(fileURLWithPath: fm.currentDirectoryPath).appendingPathComponent("dist", isDirectory: true)
        }

        try? fm.createDirectory(at: notebooksDir, withIntermediateDirectories: true)
        try? fm.createDirectory(at: exportsDir, withIntermediateDirectories: true)
    }

    static func sanitizeId(_ raw: String) -> String {
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-")
        let scalars = raw.unicodeScalars.filter { allowed.contains($0) }
        return String(String.UnicodeScalarView(scalars))
    }

    static func sanitizeFileName(_ raw: String) -> String {
        let normalized = raw.precomposedStringWithCanonicalMapping
        let forbidden = CharacterSet(charactersIn: "/\\:*?\"<>|\0")
        let cleanedScalars = normalized.unicodeScalars.map { forbidden.contains($0) ? UnicodeScalar("-") : $0 }
        var result = String(String.UnicodeScalarView(cleanedScalars)).trimmingCharacters(in: .whitespacesAndNewlines)
        while result.hasPrefix(".") {
            result.removeFirst()
        }
        if result.isEmpty {
            result = "KemNote-Export"
        }
        return result
    }
}

// MARK: - macOS Native Window Tiling Helper

enum MacTilePosition: String {
    case left
    case right
    case fill
    case center
}

enum WindowTilingHelper {
    static let defaultWindowSize = NSSize(width: 1380, height: 880)

    static func computeTileFrame(
        visibleFrame: NSRect,
        position: MacTilePosition,
        defaultSize: NSSize = defaultWindowSize
    ) -> NSRect {
        let vx = visibleFrame.origin.x
        let vy = visibleFrame.origin.y
        let vw = max(0, visibleFrame.size.width)
        let vh = max(0, visibleFrame.size.height)

        switch position {
        case .left:
            return NSRect(x: vx, y: vy, width: floor(vw / 2.0), height: vh)
        case .right:
            let leftW = floor(vw / 2.0)
            return NSRect(x: vx + leftW, y: vy, width: vw - leftW, height: vh)
        case .fill:
            return NSRect(x: vx, y: vy, width: vw, height: vh)
        case .center:
            let targetW = min(defaultSize.width, vw)
            let targetH = min(defaultSize.height, vh)
            let cx = vx + floor((vw - targetW) / 2.0)
            let cy = vy + floor((vh - targetH) / 2.0)
            return NSRect(x: cx, y: cy, width: targetW, height: targetH)
        }
    }

    @discardableResult
    static func applyTile(to window: NSWindow, position: MacTilePosition) -> NSRect? {
        guard let screen = window.screen ?? NSScreen.main else {
            return nil
        }
        if window.isMiniaturized {
            window.deminiaturize(nil)
        }
        // Nếu đang ở macOS Full Screen thì không gọi setFrame cưỡng bức (tránh cảnh báo AppKit)
        if window.styleMask.contains(.fullScreen) {
            return window.frame
        }
        let targetFrame = computeTileFrame(visibleFrame: screen.visibleFrame, position: position)
        window.setFrame(targetFrame, display: true, animate: true)
        window.makeKeyAndOrderFront(nil)
        return targetFrame
    }
}

// MARK: - Embedded Local HTTP & Native Bridge Server

struct HTTPRequestPacket {
    let method: String
    let path: String
    let headers: [String: String]
    let body: Data
}

final class LocalBridgeServer {
    private var listener: NWListener?
    private let queue = DispatchQueue(label: "com.antigravity.kemnotepixel.httpserver", qos: .userInitiated)
    private let storageQueue = DispatchQueue(label: "com.antigravity.kemnotepixel.storage", qos: .userInitiated)
    weak var hostWindow: NSWindow?

    deinit {
        stop()
    }

    func start(onReady: @escaping (UInt16) -> Void) {
        do {
            let params = NWParameters.tcp
            params.allowLocalEndpointReuse = true
            params.requiredLocalEndpoint = NWEndpoint.hostPort(host: NWEndpoint.Host("127.0.0.1"), port: .any)

            let nwListener = try NWListener(using: params)
            self.listener = nwListener

            nwListener.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    if let port = nwListener.port?.rawValue {
                        DispatchQueue.main.async {
                            onReady(port)
                        }
                    }
                case .failed(let err):
                    NSLog("KemNote LocalBridgeServer failed: \(err)")
                default:
                    break
                }
            }

            nwListener.newConnectionHandler = { [weak self] connection in
                self?.handleConnection(connection)
            }

            nwListener.start(queue: queue)
        } catch {
            NSLog("Failed to start LocalBridgeServer: \(error)")
        }
    }

    func stop() {
        listener?.cancel()
        listener = nil
    }

    private func handleConnection(_ connection: NWConnection) {
        connection.start(queue: queue)
        receiveFullHTTPRequest(
            connection: connection,
            accumulated: Data(),
            parsedHeaderEnd: nil,
            expectedBodyLength: 0,
            requestMeta: nil
        )
    }

    private static let maxPayloadBytes = 80 * 1024 * 1024 // 80 MB
    private static let headerDelimiter = Data([13, 10, 13, 10]) // \r\n\r\n

    private func receiveFullHTTPRequest(
        connection: NWConnection,
        accumulated: Data,
        parsedHeaderEnd: Int?,
        expectedBodyLength: Int,
        requestMeta: (method: String, path: String, headers: [String: String])?
    ) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 1_048_576) { [weak self] chunk, _, isComplete, error in
            guard let self = self else {
                connection.cancel()
                return
            }

            if error != nil {
                connection.cancel()
                return
            }

            var buffer = accumulated
            if let chunk = chunk, !chunk.isEmpty {
                buffer.append(chunk)
            }

            if buffer.count > Self.maxPayloadBytes {
                self.sendJSON(connection: connection, status: "413 Payload Too Large", object: ["error": "Payload exceeds 80MB limit"])
                return
            }

            var headerEnd = parsedHeaderEnd
            var bodyLen = expectedBodyLength
            var meta = requestMeta

            if headerEnd == nil {
                if let range = buffer.range(of: Self.headerDelimiter) {
                    headerEnd = range.upperBound
                    let headerData = buffer.subdata(in: 0..<range.lowerBound)
                    let headerStr = String(data: headerData, encoding: .utf8) ?? String(decoding: headerData, as: UTF8.self)
                    let lines = headerStr.components(separatedBy: "\r\n")
                    guard let firstLine = lines.first else {
                        self.sendJSON(connection: connection, status: "400 Bad Request", object: ["error": "Malformed HTTP request"])
                        return
                    }

                    let parts = firstLine.split(separator: " ")
                    guard parts.count >= 2 else {
                        self.sendJSON(connection: connection, status: "400 Bad Request", object: ["error": "Invalid request line"])
                        return
                    }

                    let method = String(parts[0]).uppercased()
                    let rawTarget = String(parts[1])
                    let cleanPath = rawTarget.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? "/"

                    var headers: [String: String] = [:]
                    for line in lines.dropFirst() {
                        if let colonIdx = line.firstIndex(of: ":") {
                            let k = line[..<colonIdx].trimmingCharacters(in: .whitespaces).lowercased()
                            let v = line[line.index(after: colonIdx)...].trimmingCharacters(in: .whitespaces)
                            headers[k] = v
                        }
                    }

                    if let clStr = headers["content-length"], let cl = Int(clStr), cl > 0 {
                        bodyLen = cl
                    } else {
                        bodyLen = 0
                    }

                    if bodyLen > Self.maxPayloadBytes {
                        self.sendJSON(connection: connection, status: "413 Payload Too Large", object: ["error": "Content-Length exceeds 80MB"])
                        return
                    }

                    meta = (method: method, path: cleanPath, headers: headers)
                }
            }

            if let hEnd = headerEnd, let m = meta {
                let receivedBodyCount = buffer.count - hEnd
                if receivedBodyCount >= bodyLen {
                    let bodyData = bodyLen > 0 ? buffer.subdata(in: hEnd..<(hEnd + bodyLen)) : Data()
                    let packet = HTTPRequestPacket(method: m.method, path: m.path, headers: m.headers, body: bodyData)
                    self.routeRequest(packet, connection: connection)
                    return
                }
            }

            if isComplete {
                connection.cancel()
                return
            }

            self.receiveFullHTTPRequest(
                connection: connection,
                accumulated: buffer,
                parsedHeaderEnd: headerEnd,
                expectedBodyLength: bodyLen,
                requestMeta: meta
            )
        }
    }

    // MARK: - HTTP Router

    private func routeRequest(_ req: HTTPRequestPacket, connection: NWConnection) {
        if req.method == "OPTIONS" {
            sendResponse(connection: connection, status: "204 No Content", contentType: "text/plain", body: Data())
            return
        }

        let decodedPath = req.path.removingPercentEncoding ?? req.path

        if decodedPath == "/api/health" && req.method == "GET" {
            sendJSON(connection: connection, status: "200 OK", object: [
                "ok": true,
                "platform": "macos-native",
                "visionAvailable": true,
                "storageDir": AppStorage.shared.notebooksDir.path
            ])
            return
        }

        if decodedPath == "/api/ocr" && req.method == "POST" {
            handleVisionOCR(req: req, connection: connection)
            return
        }

        if decodedPath == "/api/notebooks" && req.method == "GET" {
            handleListNotebooks(connection: connection)
            return
        }

        if decodedPath == "/api/folders" {
            if req.method == "GET" {
                handleGetFolders(connection: connection)
                return
            } else if req.method == "PUT" {
                handleSaveFolders(body: req.body, connection: connection)
                return
            }
        }

        if decodedPath.hasPrefix("/api/notebooks/") {
            let rawId = String(decodedPath.dropFirst("/api/notebooks/".count))
            let safeId = AppStorage.sanitizeId(rawId)
            if safeId.isEmpty || safeId != rawId {
                sendJSON(connection: connection, status: "400 Bad Request", object: ["error": "Invalid notebook ID"])
                return
            }

            if req.method == "GET" {
                handleGetNotebook(id: safeId, connection: connection)
                return
            } else if req.method == "PUT" {
                handleSaveNotebook(id: safeId, body: req.body, connection: connection)
                return
            } else if req.method == "DELETE" {
                handleDeleteNotebook(id: safeId, connection: connection)
                return
            }
        }

        if decodedPath == "/api/share" && req.method == "POST" {
            handleShareOrSave(req: req, connection: connection)
            return
        }

        if decodedPath == "/api/window/tile" && req.method == "POST" {
            handleWindowTile(req: req, connection: connection)
            return
        }

        if decodedPath == "/api/clipboard/image" && req.method == "GET" {
            handleReadClipboardImage(connection: connection)
            return
        }

        if req.method == "GET" || req.method == "HEAD" {
            serveStaticWebAppFile(path: decodedPath, headOnly: req.method == "HEAD", connection: connection)
            return
        }

        sendJSON(connection: connection, status: "404 Not Found", object: ["error": "Endpoint not found"])
    }

    // MARK: - Apple Vision OCR Endpoint (Vietnamese + English)

    private static func downscaleCGImageIfNeeded(_ image: CGImage, maxEdge: Int = 1400) -> CGImage {
        let w = image.width
        let h = image.height
        let longest = max(w, h)
        guard longest > maxEdge, longest > 0 else {
            return image
        }
        let scale = Double(maxEdge) / Double(longest)
        let newW = max(1, Int(round(Double(w) * scale)))
        let newH = max(1, Int(round(Double(h) * scale)))

        let colorSpace = CGColorSpaceCreateDeviceRGB()
        guard let ctx = CGContext(
            data: nil,
            width: newW,
            height: newH,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else {
            return image
        }
        ctx.interpolationQuality = .high
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: newW, height: newH))
        return ctx.makeImage() ?? image
    }

    private func handleVisionOCR(req: HTTPRequestPacket, connection: NWConnection) {
        guard let payload = try? JSONSerialization.jsonObject(with: req.body) as? [String: Any],
              var b64 = payload["imageBase64"] as? String else {
            sendJSON(connection: connection, status: "400 Bad Request", object: ["error": "Missing imageBase64"])
            return
        }

        if let commaRange = b64.range(of: ",") {
            b64 = String(b64[commaRange.upperBound...])
        }

        let cleanedBase64 = b64
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else {
                connection.cancel()
                return
            }

            guard let imgData = Data(base64Encoded: cleanedBase64, options: .ignoreUnknownCharacters),
                  let bitmap = NSBitmapImageRep(data: imgData),
                  let rawCGImage = bitmap.cgImage else {
                self.sendJSON(connection: connection, status: "400 Bad Request", object: ["error": "Invalid image data"])
                return
            }

            let cgImage = Self.downscaleCGImageIfNeeded(rawCGImage, maxEdge: 1400)

            let visionReq = VNRecognizeTextRequest()
            visionReq.recognitionLevel = .accurate
            visionReq.usesLanguageCorrection = true

            let desiredLangs = ["vi-VN", "en-US"]
            if let supported = try? visionReq.supportedRecognitionLanguages() {
                let matched = desiredLangs.filter { supported.contains($0) }
                visionReq.recognitionLanguages = matched.isEmpty ? ["en-US"] : matched
            } else {
                visionReq.recognitionLanguages = desiredLangs
            }

            let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
            do {
                try handler.perform([visionReq])
            } catch {
                self.sendJSON(connection: connection, status: "500 Internal Server Error", object: ["error": "Vision OCR failed: \(error.localizedDescription)"])
                return
            }

            let observations = visionReq.results ?? []

            struct LineEntry {
                let text: String
                let confidence: Double
                let x: Double
                let topY: Double
                let w: Double
                let h: Double
            }

            var entries: [LineEntry] = []
            for obs in observations {
                guard let candidate = obs.topCandidates(1).first else { continue }
                let normalizedText = candidate.string.precomposedStringWithCanonicalMapping.trimmingCharacters(in: .whitespacesAndNewlines)
                if normalizedText.isEmpty { continue }

                let bb = obs.boundingBox
                let x = max(0.0, min(1.0, Double(bb.origin.x)))
                let w = max(0.0, min(1.0, Double(bb.size.width)))
                let h = max(0.0, min(1.0, Double(bb.size.height)))
                let topLeftY = max(0.0, min(1.0, 1.0 - Double(bb.origin.y) - Double(bb.size.height)))

                entries.append(LineEntry(
                    text: normalizedText,
                    confidence: Double(candidate.confidence),
                    x: x,
                    topY: topLeftY,
                    w: w,
                    h: h
                ))
            }

            // Sắp xếp từ trên xuống dưới, trái sang phải
            entries.sort { a, b in
                let cyA = a.topY + a.h * 0.5
                let cyB = b.topY + b.h * 0.5
                let rowTol = min(a.h, b.h) * 0.45
                if abs(cyA - cyB) > rowTol {
                    return cyA < cyB
                }
                return a.x < b.x
            }

            let joinedText = entries.map { $0.text }.joined(separator: "\n")
            let jsonLines: [[String: Any]] = entries.map { e in
                [
                    "text": e.text,
                    "confidence": e.confidence,
                    "bbox": [e.x, e.topY, e.w, e.h]
                ]
            }

            self.sendJSON(connection: connection, status: "200 OK", object: [
                "text": joinedText,
                "lines": jsonLines
            ])
        }
    }

    // MARK: - Persistent Disk Notebook Endpoints (Fast _index.json)

    private static let indexFileName = "_index.json"

    private static func extractNotebookSummary(from obj: [String: Any], fallbackId: String) -> [String: Any] {
        let id = (obj["id"] as? String) ?? fallbackId
        let pagesArr = obj["pages"] as? [[String: Any]]
        let pageCount = pagesArr?.count ?? (obj["pageCount"] as? Int ?? 0)
        let firstSlideThumb = pagesArr?.first?["slideImageDataUrl"] as? String
        let cover = (obj["coverThumbnailDataUrl"] as? String) ?? firstSlideThumb

        var summary: [String: Any] = [
            "id": id,
            "title": (obj["title"] as? String ?? "Sổ ghi chú").precomposedStringWithCanonicalMapping,
            "starred": obj["starred"] as? Bool ?? false,
            "pageCount": pageCount,
            "paperTheme": obj["paperTheme"] as? String ?? "warm-cream",
            "createdAt": obj["createdAt"] as? Double ?? 0,
            "updatedAt": obj["updatedAt"] as? Double ?? 0,
            "sourceType": obj["sourceType"] as? String ?? "blank"
        ]
        summary["coverThumbnailDataUrl"] = cover ?? NSNull()
        if let rawFolderId = obj["folderId"] as? String {
            let safeFolderId = AppStorage.sanitizeId(rawFolderId)
            summary["folderId"] = safeFolderId.isEmpty ? NSNull() : safeFolderId
        } else {
            summary["folderId"] = NSNull()
        }
        return summary
    }

    private func listActualNotebookFileURLs() -> [URL] {
        let fm = FileManager.default
        let dir = AppStorage.shared.notebooksDir
        let urls = (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
        return urls.filter { url in
            let name = url.lastPathComponent
            return url.pathExtension.lowercased() == "json"
                && name != Self.indexFileName
                && !name.hasPrefix(".")
        }
    }

    private func writeNotebookIndex(_ summaries: [[String: Any]]) {
        var sorted = summaries
        sorted.sort {
            let tA = $0["updatedAt"] as? Double ?? 0
            let tB = $1["updatedAt"] as? Double ?? 0
            return tA > tB
        }
        if let data = try? JSONSerialization.data(withJSONObject: sorted) {
            try? data.write(to: AppStorage.shared.indexFileURL, options: .atomic)
        }
    }

    private func rebuildNotebookIndex() -> [[String: Any]] {
        let urls = listActualNotebookFileURLs()
        var summaries: [[String: Any]] = []
        for fileURL in urls {
            guard let data = try? Data(contentsOf: fileURL),
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                continue
            }
            let fallbackId = fileURL.deletingPathExtension().lastPathComponent
            summaries.append(Self.extractNotebookSummary(from: obj, fallbackId: fallbackId))
        }

        summaries.sort {
            let tA = $0["updatedAt"] as? Double ?? 0
            let tB = $1["updatedAt"] as? Double ?? 0
            return tA > tB
        }
        writeNotebookIndex(summaries)
        return summaries
    }

    private func loadNotebookIndexFast() -> [[String: Any]] {
        let actualCount = listActualNotebookFileURLs().count
        let indexURL = AppStorage.shared.indexFileURL
        if FileManager.default.fileExists(atPath: indexURL.path),
           let data = try? Data(contentsOf: indexURL),
           let cached = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]],
           cached.count == actualCount {
            return cached
        }
        return rebuildNotebookIndex()
    }

    private func upsertNotebookInIndex(id: String, notebookObj: [String: Any]) {
        let indexURL = AppStorage.shared.indexFileURL
        guard FileManager.default.fileExists(atPath: indexURL.path),
              let data = try? Data(contentsOf: indexURL),
              let existing = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            let _ = rebuildNotebookIndex()
            return
        }
        var updated = existing.filter { ($0["id"] as? String) != id }
        updated.append(Self.extractNotebookSummary(from: notebookObj, fallbackId: id))
        writeNotebookIndex(updated)
    }

    private func removeNotebookFromIndex(id: String) {
        let indexURL = AppStorage.shared.indexFileURL
        guard FileManager.default.fileExists(atPath: indexURL.path),
              let data = try? Data(contentsOf: indexURL),
              let existing = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            return
        }
        let updated = existing.filter { ($0["id"] as? String) != id }
        writeNotebookIndex(updated)
    }

    private func handleListNotebooks(connection: NWConnection) {
        let summaries = storageQueue.sync {
            loadNotebookIndexFast()
        }

        if let body = try? JSONSerialization.data(withJSONObject: summaries) {
            sendResponse(connection: connection, status: "200 OK", contentType: "application/json; charset=utf-8", body: body)
        } else {
            sendResponse(connection: connection, status: "200 OK", contentType: "application/json; charset=utf-8", body: Data("[]".utf8))
        }
    }

    private func handleGetNotebook(id: String, connection: NWConnection) {
        let fileURL = AppStorage.shared.notebooksDir.appendingPathComponent("\(id).json")
        let data: Data? = storageQueue.sync {
            guard FileManager.default.fileExists(atPath: fileURL.path) else { return nil }
            return try? Data(contentsOf: fileURL)
        }
        guard let notebookData = data else {
            sendJSON(connection: connection, status: "404 Not Found", object: ["error": "Notebook not found"])
            return
        }
        sendResponse(connection: connection, status: "200 OK", contentType: "application/json; charset=utf-8", body: notebookData)
    }

    private func handleSaveNotebook(id: String, body: Data, connection: NWConnection) {
        guard !body.isEmpty,
              let obj = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] else {
            sendJSON(connection: connection, status: "400 Bad Request", object: ["error": "Invalid notebook JSON"])
            return
        }

        let fileURL = AppStorage.shared.notebooksDir.appendingPathComponent("\(id).json")
        do {
            try storageQueue.sync {
                try body.write(to: fileURL, options: .atomic)
                upsertNotebookInIndex(id: id, notebookObj: obj)
            }
            sendJSON(connection: connection, status: "200 OK", object: ["ok": true, "id": id])
        } catch {
            sendJSON(connection: connection, status: "500 Internal Server Error", object: ["error": error.localizedDescription])
        }
    }

    private func handleDeleteNotebook(id: String, connection: NWConnection) {
        let fileURL = AppStorage.shared.notebooksDir.appendingPathComponent("\(id).json")
        storageQueue.sync {
            try? FileManager.default.removeItem(at: fileURL)
            removeNotebookFromIndex(id: id)
        }
        sendJSON(connection: connection, status: "200 OK", object: ["ok": true])
    }

    // MARK: - Persistent Disk Folders Endpoints (folders.json)

    private func handleGetFolders(connection: NWConnection) {
        let data: Data = storageQueue.sync {
            let url = AppStorage.shared.foldersFileURL
            guard FileManager.default.fileExists(atPath: url.path),
                  let raw = try? Data(contentsOf: url),
                  (try? JSONSerialization.jsonObject(with: raw)) is [Any] else {
                return Data("[]".utf8)
            }
            return raw
        }
        sendResponse(connection: connection, status: "200 OK", contentType: "application/json; charset=utf-8", body: data)
    }

    private func handleSaveFolders(body: Data, connection: NWConnection) {
        guard !body.isEmpty,
              let parsed = try? JSONSerialization.jsonObject(with: body) as? [[String: Any]] else {
            sendJSON(connection: connection, status: "400 Bad Request", object: ["error": "Invalid folders JSON array"])
            return
        }
        let url = AppStorage.shared.foldersFileURL
        do {
            try storageQueue.sync {
                try body.write(to: url, options: .atomic)
            }
            sendJSON(connection: connection, status: "200 OK", object: ["ok": true, "count": parsed.count])
        } catch {
            sendJSON(connection: connection, status: "500 Internal Server Error", object: ["error": error.localizedDescription])
        }
    }

    // MARK: - macOS Share Sheet / Save Panel / Reveal in Finder

    private func handleShareOrSave(req: HTTPRequestPacket, connection: NWConnection) {
        guard let payload = try? JSONSerialization.jsonObject(with: req.body) as? [String: Any],
              var b64 = payload["dataBase64"] as? String else {
            sendJSON(connection: connection, status: "400 Bad Request", object: ["error": "Missing dataBase64"])
            return
        }

        if let commaRange = b64.range(of: ",") {
            b64 = String(b64[commaRange.upperBound...])
        }

        guard let fileData = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else {
            sendJSON(connection: connection, status: "400 Bad Request", object: ["error": "Invalid base64 payload"])
            return
        }

        let rawName = payload["fileName"] as? String ?? "KemNote-Pixel.docx"
        let safeName = AppStorage.sanitizeFileName(rawName)
        let action = payload["action"] as? String ?? "saveDialog"

        DispatchQueue.main.async { [weak self] in
            guard let self = self else {
                connection.cancel()
                return
            }

            if action == "shareSheet" {
                let tempURL = AppStorage.shared.exportsDir.appendingPathComponent(safeName)
                do {
                    try fileData.write(to: tempURL, options: .atomic)
                    if let contentView = self.hostWindow?.contentView {
                        let picker = NSSharingServicePicker(items: [tempURL])
                        let anchorRect = NSRect(
                            x: contentView.bounds.midX - 20,
                            y: contentView.bounds.maxY - 60,
                            width: 40,
                            height: 24
                        )
                        picker.show(relativeTo: anchorRect, of: contentView, preferredEdge: .minY)
                    }
                    self.sendJSON(connection: connection, status: "200 OK", object: ["ok": true, "savedPath": tempURL.path])
                } catch {
                    self.sendJSON(connection: connection, status: "500 Internal Server Error", object: ["error": error.localizedDescription])
                }
                return
            }

            if action == "revealInFinder" {
                let fm = FileManager.default
                let downloadsDir = fm.urls(for: .downloadsDirectory, in: .userDomainMask).first ?? AppStorage.shared.exportsDir
                var destURL = downloadsDir.appendingPathComponent(safeName)
                let baseName = destURL.deletingPathExtension().lastPathComponent
                let ext = destURL.pathExtension
                var counter = 1
                while fm.fileExists(atPath: destURL.path) {
                    let nextName = ext.isEmpty ? "\(baseName) (\(counter))" : "\(baseName) (\(counter)).\(ext)"
                    destURL = downloadsDir.appendingPathComponent(nextName)
                    counter += 1
                }

                do {
                    try fileData.write(to: destURL, options: .atomic)
                    NSWorkspace.shared.activateFileViewerSelecting([destURL])
                    self.sendJSON(connection: connection, status: "200 OK", object: ["ok": true, "savedPath": destURL.path])
                } catch {
                    self.sendJSON(connection: connection, status: "500 Internal Server Error", object: ["error": error.localizedDescription])
                }
                return
            }

            // Default: NSSavePanel
            let savePanel = NSSavePanel()
            savePanel.nameFieldStringValue = safeName
            savePanel.canCreateDirectories = true
            savePanel.isExtensionHidden = false

            let handlePanelResult: (NSApplication.ModalResponse) -> Void = { response in
                if response == .OK, let targetURL = savePanel.url {
                    do {
                        try fileData.write(to: targetURL, options: .atomic)
                        self.sendJSON(connection: connection, status: "200 OK", object: ["ok": true, "savedPath": targetURL.path])
                    } catch {
                        self.sendJSON(connection: connection, status: "500 Internal Server Error", object: ["error": error.localizedDescription])
                    }
                } else {
                    self.sendJSON(connection: connection, status: "200 OK", object: ["ok": false, "cancelled": true])
                }
            }

            if let win = self.hostWindow {
                savePanel.beginSheetModal(for: win, completionHandler: handlePanelResult)
            } else {
                handlePanelResult(savePanel.runModal())
            }
        }
    }

    // MARK: - macOS Native Window Tile Endpoint

    private func handleWindowTile(req: HTTPRequestPacket, connection: NWConnection) {
        guard let payload = try? JSONSerialization.jsonObject(with: req.body) as? [String: Any],
              let rawPos = payload["position"] as? String,
              let tilePos = MacTilePosition(rawValue: rawPos) else {
            sendJSON(
                connection: connection,
                status: "400 Bad Request",
                object: [
                    "ok": false,
                    "error": "Invalid position. Expected left, right, fill, or center"
                ]
            )
            return
        }

        DispatchQueue.main.async { [weak self] in
            guard let self = self else {
                connection.cancel()
                return
            }
            guard let win = self.hostWindow,
                  let appliedFrame = WindowTilingHelper.applyTile(to: win, position: tilePos) else {
                self.sendJSON(
                    connection: connection,
                    status: "503 Service Unavailable",
                    object: [
                        "ok": false,
                        "error": "Host window unavailable"
                    ]
                )
                return
            }

            self.sendJSON(
                connection: connection,
                status: "200 OK",
                object: [
                    "ok": true,
                    "position": tilePos.rawValue,
                    "frame": [
                        "x": Double(appliedFrame.origin.x),
                        "y": Double(appliedFrame.origin.y),
                        "width": Double(appliedFrame.size.width),
                        "height": Double(appliedFrame.size.height)
                    ]
                ]
            )
        }
    }

    // MARK: - macOS Native Clipboard Image Endpoint

    private static let supportedClipboardImageExtensions: Set<String> = [
        "png", "jpg", "jpeg", "webp", "gif", "heic", "tiff", "bmp"
    ]

    private func handleReadClipboardImage(connection: NWConnection) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else {
                connection.cancel()
                return
            }

            let pb = NSPasteboard.general
            var extractedCGImage: CGImage? = nil

            // Ưu tiên 1: File ảnh copy từ Finder (đọc file thật, tránh lấy nhầm icon thumbnail 32x32 của Finder)
            if let urls = pb.readObjects(
                forClasses: [NSURL.self],
                options: [.urlReadingFileURLsOnly: true]
            ) as? [URL] {
                let maxFileBytes = 30 * 1024 * 1024
                for fileURL in urls {
                    let ext = fileURL.pathExtension.lowercased()
                    guard Self.supportedClipboardImageExtensions.contains(ext) else { continue }
                    if let attrs = try? FileManager.default.attributesOfItem(atPath: fileURL.path),
                       let fileSize = attrs[.size] as? Int,
                       fileSize > maxFileBytes {
                        continue
                    }
                    if let nsImg = NSImage(contentsOf: fileURL),
                       let cg = nsImg.cgImage(forProposedRect: nil, context: nil, hints: nil),
                       cg.width > 0, cg.height > 0 {
                        extractedCGImage = cg
                        break
                    }
                }
            }

            // Ưu tiên 2: Ảnh trực tiếp trên Pasteboard (Screenshot ⌘⌃⇧4, copy ảnh từ Safari/Chrome/Preview/Keynote)
            if extractedCGImage == nil {
                if let pngData = pb.data(forType: .png),
                   let bitmap = NSBitmapImageRep(data: pngData),
                   let cg = bitmap.cgImage,
                   cg.width > 0, cg.height > 0 {
                    extractedCGImage = cg
                } else if let tiffData = pb.data(forType: .tiff),
                          let bitmap = NSBitmapImageRep(data: tiffData),
                          let cg = bitmap.cgImage,
                          cg.width > 0, cg.height > 0 {
                    extractedCGImage = cg
                } else if let nsImg = NSImage(pasteboard: pb),
                          let cg = nsImg.cgImage(forProposedRect: nil, context: nil, hints: nil),
                          cg.width > 0, cg.height > 0 {
                    extractedCGImage = cg
                }
            }

            guard let rawCGImage = extractedCGImage, rawCGImage.width > 0, rawCGImage.height > 0 else {
                self.sendJSON(
                    connection: connection,
                    status: "200 OK",
                    object: [
                        "ok": false,
                        "reason": "no_image"
                    ]
                )
                return
            }

            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                guard let self = self else {
                    connection.cancel()
                    return
                }

                let scaledCG = Self.downscaleCGImageIfNeeded(rawCGImage, maxEdge: 1600)
                let bitmap = NSBitmapImageRep(cgImage: scaledCG)
                let maxOutputBytes = 4 * 1024 * 1024

                var finalData: Data? = nil
                var mimeType = "image/png"

                if let pngData = bitmap.representation(using: .png, properties: [:]),
                   pngData.count <= maxOutputBytes {
                    finalData = pngData
                    mimeType = "image/png"
                } else if let jpgData = bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.86]),
                          jpgData.count <= maxOutputBytes {
                    finalData = jpgData
                    mimeType = "image/jpeg"
                } else if let jpgLowData = bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.72]) {
                    finalData = jpgLowData
                    mimeType = "image/jpeg"
                }

                guard let encodedData = finalData else {
                    self.sendJSON(
                        connection: connection,
                        status: "200 OK",
                        object: [
                            "ok": false,
                            "reason": "encode_failed"
                        ]
                    )
                    return
                }

                self.sendJSON(
                    connection: connection,
                    status: "200 OK",
                    object: [
                        "ok": true,
                        "imageDataUrl": "data:\(mimeType);base64,\(encodedData.base64EncodedString())",
                        "width": scaledCG.width,
                        "height": scaledCG.height,
                        "mimeType": mimeType
                    ]
                )
            }
        }
    }

    // MARK: - Static WebApp File Server (Path-Traversal Safe)

    private func serveStaticWebAppFile(path: String, headOnly: Bool, connection: NWConnection) {
        let webappRoot = AppStorage.shared.webappDir.standardizedFileURL
        let relPath = (path == "/" || path.isEmpty) ? "index.html" : String(path.dropFirst(path.hasPrefix("/") ? 1 : 0))
        let candidate = webappRoot.appendingPathComponent(relPath).standardizedFileURL

        let rootPrefix = webappRoot.path.hasSuffix("/") ? webappRoot.path : (webappRoot.path + "/")
        guard candidate.path == webappRoot.path || candidate.path.hasPrefix(rootPrefix) else {
            sendJSON(connection: connection, status: "403 Forbidden", object: ["error": "Forbidden path"])
            return
        }

        var isDir: ObjCBool = false
        var targetFile = candidate
        if FileManager.default.fileExists(atPath: targetFile.path, isDirectory: &isDir), isDir.boolValue {
            targetFile = targetFile.appendingPathComponent("index.html")
        }

        guard FileManager.default.fileExists(atPath: targetFile.path),
              let data = try? Data(contentsOf: targetFile) else {
            sendJSON(connection: connection, status: "404 Not Found", object: ["error": "File not found"])
            return
        }

        let mime = Self.mimeType(forExtension: targetFile.pathExtension)
        sendResponse(
            connection: connection,
            status: "200 OK",
            contentType: mime,
            body: headOnly ? Data() : data,
            explicitContentLength: data.count
        )
    }

    private static func mimeType(forExtension ext: String) -> String {
        switch ext.lowercased() {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js", "mjs":   return "application/javascript; charset=utf-8"
        case "css":         return "text/css; charset=utf-8"
        case "json":        return "application/json; charset=utf-8"
        case "svg":         return "image/svg+xml"
        case "png":         return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp":        return "image/webp"
        case "gif":         return "image/gif"
        case "ico":         return "image/x-icon"
        case "woff2":       return "font/woff2"
        case "woff":        return "font/woff"
        case "ttf":         return "font/ttf"
        case "wasm":        return "application/wasm"
        default:            return "application/octet-stream"
        }
    }

    private func sendJSON(connection: NWConnection, status: String, object: [String: Any]) {
        let data = (try? JSONSerialization.data(withJSONObject: object)) ?? Data("{}".utf8)
        sendResponse(connection: connection, status: status, contentType: "application/json; charset=utf-8", body: data)
    }

    private func sendResponse(
        connection: NWConnection,
        status: String,
        contentType: String,
        body: Data,
        explicitContentLength: Int? = nil
    ) {
        let len = explicitContentLength ?? body.count
        let header =
            "HTTP/1.1 \(status)\r\n" +
            "Content-Type: \(contentType)\r\n" +
            "Content-Length: \(len)\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS\r\n" +
            "Access-Control-Allow-Headers: Content-Type\r\n" +
            "Cache-Control: no-cache\r\n" +
            "Connection: close\r\n\r\n"

        var packet = Data(header.utf8)
        packet.append(body)

        connection.send(content: packet, completion: .contentProcessed { _ in
            connection.cancel()
        })
    }
}

// MARK: - Zoomable WKWebView (Native macOS Trackpad Pinch-to-Zoom Bridge)

final class ZoomableWKWebView: WKWebView {
    override func magnify(with event: NSEvent) {
        let localPt = convert(event.locationInWindow, from: nil)
        let clientX = Double(localPt.x)
        let clientY = isFlipped ? Double(localPt.y) : Double(bounds.height - localPt.y)
        let mag = Double(event.magnification)
        if mag.isFinite && abs(mag) > 0.0001 {
            let js = "window.dispatchEvent(new CustomEvent('kemnote-mac-pinch',{detail:{magnification:\(mag),clientX:\(clientX),clientY:\(clientY)}}));"
            evaluateJavaScript(js, completionHandler: nil)
        }
    }
}

// MARK: - macOS Application Delegate & WKWebView Host

final class AppDelegate: NSObject, NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate {
    var window: NSWindow!
    var webView: ZoomableWKWebView!
    let server = LocalBridgeServer()

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMainMenu()
        setupWindowAndWebView()

        server.hostWindow = window
        server.start { [weak self] port in
            guard let self = self,
                  let url = URL(string: "http://127.0.0.1:\(port)/index.html") else {
                return
            }
            self.webView.load(URLRequest(url: url))
        }

        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        server.stop()
    }

    private func setupWindowAndWebView() {
        let rect = NSRect(x: 0, y: 0, width: 1380, height: 880)
        window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "NOTABLE"
        window.minSize = NSSize(width: 480, height: 540)
        window.collectionBehavior = [.fullScreenPrimary, .managed]
        window.backgroundColor = NSColor(calibratedRed: 0.961, green: 0.937, blue: 0.894, alpha: 1.0)
        window.center()

        let webConfig = WKWebViewConfiguration()
        webConfig.preferences.javaScriptCanOpenWindowsAutomatically = true

        webView = ZoomableWKWebView(frame: rect, configuration: webConfig)
        webView.allowsMagnification = false
        webView.autoresizingMask = [.width, .height]
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")

        window.contentView = webView
        window.makeKeyAndOrderFront(nil)
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        // 1. App Menu
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenuItem.submenu = appMenu
        appMenu.addItem(withTitle: "About KemNote Pixel", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Hide KemNote Pixel", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(withTitle: "Quit KemNote Pixel", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        // 2. Edit Menu (bắt buộc để Cmd+Z, Cmd+Shift+Z, Cmd+C, Cmd+V, Cmd+X, Cmd+A hoạt động trong WKWebView)
        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "Edit")
        editMenuItem.submenu = editMenu

        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        let redoItem = NSMenuItem(title: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        redoItem.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(redoItem)
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

        // 3. Window Menu
        let windowMenuItem = NSMenuItem()
        mainMenu.addItem(windowMenuItem)
        let windowMenu = NSMenu(title: "Window")
        windowMenuItem.submenu = windowMenu
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(NSMenuItem.separator())

        let tileLeftItem = NSMenuItem(
            title: "Tile Left Half",
            action: #selector(handleTileLeft(_:)),
            keyEquivalent: String(UnicodeScalar(NSLeftArrowFunctionKey)!)
        )
        tileLeftItem.keyEquivalentModifierMask = [.control, .option]
        tileLeftItem.target = self
        windowMenu.addItem(tileLeftItem)

        let tileRightItem = NSMenuItem(
            title: "Tile Right Half",
            action: #selector(handleTileRight(_:)),
            keyEquivalent: String(UnicodeScalar(NSRightArrowFunctionKey)!)
        )
        tileRightItem.keyEquivalentModifierMask = [.control, .option]
        tileRightItem.target = self
        windowMenu.addItem(tileRightItem)

        let tileFillItem = NSMenuItem(
            title: "Fill Screen",
            action: #selector(handleTileFill(_:)),
            keyEquivalent: "f"
        )
        tileFillItem.keyEquivalentModifierMask = [.control, .option]
        tileFillItem.target = self
        windowMenu.addItem(tileFillItem)

        let tileCenterItem = NSMenuItem(
            title: "Center Window",
            action: #selector(handleTileCenter(_:)),
            keyEquivalent: "c"
        )
        tileCenterItem.keyEquivalentModifierMask = [.control, .option]
        tileCenterItem.target = self
        windowMenu.addItem(tileCenterItem)

        NSApp.windowsMenu = windowMenu
        NSApp.mainMenu = mainMenu
    }

    @objc private func handleTileLeft(_ sender: Any?) {
        if let win = window { WindowTilingHelper.applyTile(to: win, position: .left) }
    }

    @objc private func handleTileRight(_ sender: Any?) {
        if let win = window { WindowTilingHelper.applyTile(to: win, position: .right) }
    }

    @objc private func handleTileFill(_ sender: Any?) {
        if let win = window { WindowTilingHelper.applyTile(to: win, position: .fill) }
    }

    @objc private func handleTileCenter(_ sender: Any?) {
        if let win = window { WindowTilingHelper.applyTile(to: win, position: .center) }
    }

    // MARK: - WKUIDelegate (<input type="file">, alert, confirm)

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let openPanel = NSOpenPanel()
        openPanel.canChooseFiles = true
        openPanel.canChooseDirectories = false
        openPanel.allowsMultipleSelection = parameters.allowsMultipleSelection

        openPanel.beginSheetModal(for: window) { response in
            if response == .OK {
                completionHandler(openPanel.urls)
            } else {
                completionHandler(nil)
            }
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "KemNote Pixel"
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        alert.beginSheetModal(for: window) { _ in
            completionHandler()
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "KemNote Pixel"
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { response in
            completionHandler(response == .alertFirstButtonReturn)
        }
    }
}

// MARK: - Entry Point

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
