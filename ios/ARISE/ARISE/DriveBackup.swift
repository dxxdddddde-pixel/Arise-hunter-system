import AuthenticationServices
import CryptoKit
import Security
import WebKit

// Keep Google credentials out of the dashboard and its portable JSON backups.
@MainActor
final class DriveBackup: NSObject, ASWebAuthenticationPresentationContextProviding {
    private weak var view: WKWebView?
    private var auth: ASWebAuthenticationSession?
    private let client = Bundle.main.object(forInfoDictionaryKey: "DriveClientID") as? String ?? ""
    private let defaults = UserDefaults.standard
    private let session = URLSession(configuration: .ephemeral)
    private var busy = false
    private var access = ""
    private var expiry = Date.distantPast
    private var connected: Bool { !client.isEmpty && defaults.string(forKey: "drive.client") == client }
    private var enabled: Bool { connected && defaults.bool(forKey: "drive.enabled") }
    private enum Failure: Error { case login, request, cancelled, missing }

    func attach(_ webView: WKWebView?) {
        view = webView
        if enabled && (try? StateStore.load()) == nil {
            defaults.set(false, forKey: "drive.enabled")
            defaults.removeObject(forKey: "drive.file")
        }
        report()
    }

    private func report(_ message: String = "", backup: String? = nil) {
        var status: [String: Any] = [
            "configured": !client.isEmpty, "connected": connected, "enabled": enabled,
            "busy": busy, "message": message, "last": defaults.double(forKey: "drive.last")
        ]
        if let backup { status["backup"] = backup }
        view?.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('arise:drive',{detail:status}))",
            arguments: ["status": status], in: nil, in: .page, completionHandler: nil)
    }

    func handle(_ body: [String: Any]) {
        guard !client.isEmpty, !busy, let action = body["action"] as? String else { return }
        if action == "disconnect" {
            for key in ["drive.enabled", "drive.client", "drive.file", "drive.last"] {
                defaults.removeObject(forKey: key)
            }
            SecItemDelete(keyQuery as CFDictionary)
            access = ""
            expiry = .distantPast
            report("Disconnected. Existing Drive files were kept.")
            return
        }
        if action == "pause" {
            defaults.set(false, forKey: "drive.enabled")
            report()
            return
        }
        if action == "enable", connected {
            defaults.set(true, forKey: "drive.enabled")
            report()
            return
        }
        busy = true
        report("Working…")
        Task {
            var message = ""
            var backup: String?
            defer { busy = false; report(message, backup: backup) }
            do {
                switch action {
                case "connect" where !connected:
                    try await login()
                    defaults.removeObject(forKey: "drive.file")
                    defaults.removeObject(forKey: "drive.last")
                    defaults.set(false, forKey: "drive.enabled")
                    defaults.set(client, forKey: "drive.client")
                    message = "Connected. Restore first if needed, then enable automatic backups."
                case "restore" where connected:
                    backup = try await latest()
                case "save" where enabled:
                    guard let json = body["data"] as? String else { throw Failure.request }
                    try await upload(json)
                    defaults.set(Date().timeIntervalSince1970 * 1000, forKey: "drive.last")
                default: break
                }
            } catch Failure.cancelled {
                message = "Sign-in cancelled."
            } catch Failure.missing {
                message = "No automatic ALTAR backup found in this account."
            } catch Failure.login {
                message = connected ? "Disconnect and sign in again." : "Sign-in failed. Check the iOS OAuth client and test users."
            } catch {
                message = "Drive request failed. Check your connection and try again."
            }
        }
    }

    private var keyQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "ARISE.Drive",
         kSecAttrAccount as String: client]
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        view?.window ?? ASPresentationAnchor()
    }

    private func login() async throws {
        let scheme = client.split(separator: ".").reversed().joined(separator: ".")
        let redirect = scheme + ":/oauth2redirect"
        let state = UUID().uuidString
        let verifier = UUID().uuidString + UUID().uuidString
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        var url = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        url.queryItems = ["client_id": client, "redirect_uri": redirect, "response_type": "code",
            "scope": "https://www.googleapis.com/auth/drive.file", "state": state,
            "code_challenge": challenge, "code_challenge_method": "S256",
            "prompt": "select_account consent", "access_type": "offline"].map { URLQueryItem(name: $0.key, value: $0.value) }
        guard let start = url.url, view?.window != nil else { throw Failure.login }
        defer { auth = nil }
        let callback: URL = try await withCheckedThrowingContinuation { continuation in
            let flow = ASWebAuthenticationSession(url: start, callbackURLScheme: scheme) { result, error in
                if let result { continuation.resume(returning: result) }
                else { continuation.resume(throwing: (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin ? Failure.cancelled : Failure.login) }
            }
            auth = flow
            flow.presentationContextProvider = self
            if !flow.start() { continuation.resume(throwing: Failure.login) }
        }
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems
        guard callback.path == "/oauth2redirect", items?.first(where: { $0.name == "state" })?.value == state,
              let code = items?.first(where: { $0.name == "code" })?.value else { throw Failure.login }
        try await token(["grant_type": "authorization_code", "code": code, "redirect_uri": redirect, "code_verifier": verifier])
    }

    private func token(_ fields: [String: String]) async throws {
        var request = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var form = URLComponents()
        form.queryItems = (fields.merging(["client_id": client]) { _, b in b }).map { URLQueryItem(name: $0.key, value: $0.value) }
        request.httpBody = form.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B").data(using: .utf8)
        let (data, response) = try await session.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              let result = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let bearer = result["access_token"] as? String else { throw Failure.login }
        if let refresh = result["refresh_token"] as? String {
            var item = keyQuery
            item[kSecValueData as String] = Data(refresh.utf8)
            item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            SecItemDelete(keyQuery as CFDictionary)
            guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw Failure.login }
        } else if fields["grant_type"] == "authorization_code" { throw Failure.login }
        access = bearer
        expiry = Date().addingTimeInterval((result["expires_in"] as? Double ?? 3600) - 90)
    }

    private func drive(_ url: URL, method: String = "GET", data: Data? = nil, type: String = "application/json") async throws -> Data {
        if Date() >= expiry {
            var query = keyQuery
            query[kSecReturnData as String] = true
            var value: CFTypeRef?
            guard SecItemCopyMatching(query as CFDictionary, &value) == errSecSuccess,
                  let bytes = value as? Data, let refresh = String(data: bytes, encoding: .utf8) else { throw Failure.login }
            try await token(["grant_type": "refresh_token", "refresh_token": refresh])
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = data
        request.setValue(type, forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer " + access, forHTTPHeaderField: "Authorization")
        let (bytes, response) = try await session.data(for: request)
        switch (response as? HTTPURLResponse)?.statusCode ?? 0 {
        case 200...299: return bytes
        case 401: expiry = .distantPast; throw Failure.login
        case 404: throw Failure.missing
        default: throw Failure.request
        }
    }

    private func upload(_ json: String) async throws {
        let base = "https://www.googleapis.com/upload/drive/v3/files"
        if let id = defaults.string(forKey: "drive.file") {
            do {
                _ = try await drive(URL(string: "\(base)/\(id)?uploadType=media")!, method: "PATCH", data: Data(json.utf8))
                return
            } catch Failure.missing { defaults.removeObject(forKey: "drive.file") }
        }
        // A new installation or account connection never replaces an older installation's file.
        let boundary = UUID().uuidString
        let metadata = #"{"name":"ALTAR Backup.json","mimeType":"application/json","appProperties":{"arise":"v1"}}"#
        let part = "--\(boundary)\r\nContent-Type: application/json\r\n\r\n"
        let body = part + metadata + "\r\n" + part + json + "\r\n--\(boundary)--\r\n"
        let response = try await drive(URL(string: base + "?uploadType=multipart")!, method: "POST",
            data: Data(body.utf8), type: "multipart/related; boundary=\(boundary)")
        guard let result = try JSONSerialization.jsonObject(with: response) as? [String: Any],
              let id = result["id"] as? String else { throw Failure.request }
        defaults.set(id, forKey: "drive.file")
    }

    private func latest() async throws -> String {
        var url = URLComponents(string: "https://www.googleapis.com/drive/v3/files")!
        url.queryItems = [
            URLQueryItem(name: "q", value: "trashed = false and appProperties has { key='arise' and value='v1' }"),
            URLQueryItem(name: "orderBy", value: "modifiedTime desc"),
            URLQueryItem(name: "pageSize", value: "1")
        ]
        let data = try await drive(url.url!)
        guard let result = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let files = result["files"] as? [[String: Any]], let id = files.first?["id"] as? String else { throw Failure.missing }
        let bytes = try await drive(URL(string: "https://www.googleapis.com/drive/v3/files/\(id)?alt=media")!)
        guard let json = String(data: bytes, encoding: .utf8) else { throw Failure.request }
        return json
    }
}
