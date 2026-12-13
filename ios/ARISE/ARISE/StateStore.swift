import Foundation

/* The web dashboard keeps its state in localStorage. The native shell mirrors
   that JSON into the app's sandbox so a WKWebView data reset cannot wipe it. */
enum StateStore {
    static let key = "arise-hunter-system-v1"

    private static var fileURL: URL? {
        guard let root = FileManager.default.urls(
            for: .applicationSupportDirectory,
            in: .userDomainMask
        ).first else { return nil }

        let folder = root.appendingPathComponent("ARISE", isDirectory: true)
        do {
            try FileManager.default.createDirectory(
                at: folder,
                withIntermediateDirectories: true
            )
        } catch {
            return nil
        }
        return folder.appendingPathComponent("state.json")
    }

    // Only a missing file is a new installation. An unreadable protected file
    // must never be replaced with the dashboard's empty initial state.
    static func load() throws -> String? {
        guard let url = fileURL else { throw CocoaError(.fileReadUnknown) }
        do {
            let data = try Data(contentsOf: url)
            guard try JSONSerialization.jsonObject(with: data) is [String: Any],
                  let json = String(data: data, encoding: .utf8) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            return json
        } catch CocoaError.fileReadNoSuchFile {
            return nil
        }
    }

    static func save(_ json: String) -> Bool {
        guard let url = fileURL, let data = json.data(using: .utf8) else { return false }
        do {
            try data.write(to: url, options: [.atomic, .completeFileProtection])
        } catch {
            return false
        }
        var protectedURL = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? protectedURL.setResourceValues(values)
        return true
    }
}
