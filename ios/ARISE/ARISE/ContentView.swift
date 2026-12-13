import SwiftUI
import WebKit

struct ContentView: View {
    var body: some View {
        AriseWebView()
            .ignoresSafeArea()
            .preferredColorScheme(.dark)
            .statusBar(hidden: true)
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
                HealthKitManager.shared.didBecomeActive()
            }
            .onOpenURL { url in
                if url.scheme == "arise-hunter", url.host == "hydration" {
                    HealthKitManager.shared.openWater()
                }
            }
    }
}

struct AriseWebView: UIViewRepresentable {
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let contentController = WKUserContentController()
        contentController.add(context.coordinator, name: "ariseBridge")

        // Restore the last saved state into localStorage before the page scripts run.
        if let saved = StateStore.load(),
           let wrapped = try? JSONSerialization.data(withJSONObject: [saved], options: []),
           let literal = String(data: wrapped, encoding: .utf8) {
            let restore = "try{localStorage.setItem('\(StateStore.key)',\(literal)[0]);}catch(e){}"
            contentController.addUserScript(
                WKUserScript(
                    source: restore,
                    injectionTime: .atDocumentStart,
                    forMainFrameOnly: true
                )
            )
        }

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController = contentController
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 4 / 255, green: 6 / 255, blue: 13 / 255, alpha: 1)
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]

        HealthKitManager.shared.attach(webView: webView)

        if let root = Bundle.main.url(forResource: "Web", withExtension: nil) {
            webView.loadFileURL(
                root.appendingPathComponent("index.html"),
                allowingReadAccessTo: root
            )
        }

        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    @MainActor final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate, UIDocumentPickerDelegate {
        private weak var backupView: WKWebView?
        private var backupFile: URL?
        private let drive = DriveBackup()

        // Inspect the copy installed by the signer, not the original CI archive.
        // Never expose device identifiers or certificate contents to the dashboard.
        private func profile(at app: URL) -> [String: Any]? {
            let url = app.appendingPathComponent("embedded.mobileprovision")
            guard let bytes = try? Data(contentsOf: url),
                  let start = bytes.range(of: Data("<plist".utf8)),
                  let end = bytes.range(of: Data("</plist>".utf8), in: start.lowerBound..<bytes.endIndex)
            else { return nil }
            return try? PropertyListSerialization.propertyList(from: bytes[start.lowerBound..<end.upperBound],
                options: [], format: nil) as? [String: Any]
        }

        private func watchCheck() -> String {
            let phone = Bundle.main.bundleURL
            let watch = phone.appendingPathComponent("Watch/ARISEWatch.app")
            guard let companion = Bundle(url: watch), let id = companion.bundleIdentifier,
                  let parent = Bundle.main.bundleIdentifier else {
                return "Watch bundle not found. Install the full IPA with Watch content included."
            }
            guard (companion.object(forInfoDictionaryKey: "WKCompanionAppBundleIdentifier") as? String) == parent,
                  id.hasPrefix(parent + ".") else {
                return "Watch and iPhone bundle IDs do not match. Sign both targets together."
            }
            guard let watchProfile = profile(at: watch) else {
                return "No readable Watch profile. For sideloading, sign ARISEWatch with a profile covering your Watch."
            }
            if let expiry = watchProfile["ExpirationDate"] as? Date, expiry <= Date() {
                return "Watch provisioning expired. Renew signing for both devices."
            }
            let rights = watchProfile["Entitlements"] as? [String: Any]
            guard let appID = rights?["application-identifier"] as? String, appID.hasSuffix("." + id),
                  rights?["com.apple.developer.healthkit"] as? Bool == true else {
                return "Watch profile does not match ARISEWatch or lacks HealthKit. Re-sign the Watch target."
            }
            if let phoneProfile = profile(at: phone) {
                if let team = phoneProfile["TeamIdentifier"] as? [String],
                   let other = watchProfile["TeamIdentifier"] as? [String], team != other {
                    return "Sign the Watch and iPhone apps with the same Apple development team."
                }
                if let devices = watchProfile["ProvisionedDevices"] as? [String], devices.count == 1,
                   let phones = phoneProfile["ProvisionedDevices"] as? [String], phones == devices {
                    return "Only the iPhone is provisioned. Register the paired Watch and regenerate its profile."
                }
            }
            return "Watch profile present. If installation stalls, check Watch Developer Mode and confirm the profile covers your Watch."
        }

        private func exportBackup(_ json: String, from view: WKWebView) {
            guard backupFile == nil else { return }
            backupView = view
            guard let host = view.window?.rootViewController, host.presentedViewController == nil else {
                finishBackup("failed")
                return
            }
            let file = FileManager.default.temporaryDirectory
                .appendingPathComponent("ARISE-\(Int(Date().timeIntervalSince1970)).json")
            backupFile = file
            do {
                try Data(json.utf8).write(to: file, options: [.atomic, .completeFileProtection])
                let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
                picker.delegate = self
                host.present(picker, animated: true)
            } catch {
                finishBackup("failed")
            }
        }

        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
            finishBackup("cancelled")
        }

        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            finishBackup(urls.isEmpty ? "failed" : "saved")
        }

        private func finishBackup(_ result: String) {
            if let file = backupFile { try? FileManager.default.removeItem(at: file) }
            backupFile = nil
            backupView?.callAsyncJavaScript(
                "window.dispatchEvent(new CustomEvent('arise:backup', {detail: result}))",
                arguments: ["result": result], in: nil, in: .page, completionHandler: nil
            )
            backupView = nil
        }

        private func isDashboard(_ url: URL?) -> Bool {
            guard let url = url, url.isFileURL,
                  let root = Bundle.main.url(forResource: "Web", withExtension: nil) else { return false }
            return url.standardizedFileURL.path == root.appendingPathComponent("index.html").standardizedFileURL.path
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            decisionHandler(isDashboard(navigationAction.request.url) ? .allow : .cancel)
        }

        func userContentController(
            _ userContentController: WKUserContentController,
            didReceive message: WKScriptMessage
        ) {
            guard message.name == "ariseBridge",
                  message.frameInfo.isMainFrame, isDashboard(message.webView?.url),
                  let body = message.body as? [String: Any] else { return }

            switch body["type"] as? String ?? "" {
            case "ready":
                HealthKitManager.shared.postStatus(initial: true)
                HealthKitManager.shared.dashboardReady()
                drive.attach(message.webView)
                message.webView?.callAsyncJavaScript(
                    "document.getElementById('watchCheck').textContent = result",
                    arguments: ["result": watchCheck()], in: nil, in: .page, completionHandler: nil)
            case "drive":
                drive.handle(body)
            case "haptic":
                guard UIApplication.shared.applicationState == .active else { break }
                if body["kind"] as? String == "success" {
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                } else {
                    UISelectionFeedbackGenerator().selectionChanged()
                }
            case "sync":
                HealthKitManager.shared.requestAuthorizationAndSync()
            case "autoHealth":
                HealthKitManager.shared.autoSync()
            case "autoHealthPreference":
                if let enabled = body["enabled"] as? Bool {
                    HealthKitManager.shared.autoEnabled = enabled
                }
            case "waterTarget":
                if let ml = body["ml"] as? Int,
                   let prefixes = profile(at: Bundle.main.bundleURL)?["ApplicationIdentifierPrefix"] as? [String],
                   let prefix = prefixes.first { Water.shareTarget(ml, prefix: prefix) }
            case "water":
                HealthKitManager.shared.water(action: body["action"] as? String ?? "", ml: body["ml"] as? Int, id: body["id"] as? String)
            case "state":
                if let json = body["data"] as? String { StateStore.save(json) }
            case "exportBackup":
                if let json = body["data"] as? String, let view = message.webView {
                    exportBackup(json, from: view)
                }
            default:
                break
            }
        }
    }
}
