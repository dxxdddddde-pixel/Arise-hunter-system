import SwiftUI
import WebKit

struct ContentView: View {
    var body: some View {
        AriseWebView()
            .ignoresSafeArea()
            .preferredColorScheme(.dark)
            .statusBar(hidden: true)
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
                HealthKitManager.shared.postStatus()
                drive.attach(message.webView)
            case "drive":
                drive.handle(body)
            case "sync":
                HealthKitManager.shared.requestAuthorizationAndSync()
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
