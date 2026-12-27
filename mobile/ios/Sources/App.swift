import UIKit
import WebKit
import SafariServices

// A thin full-screen shell around one MISSOUBLIN web app (customer, merchant or driver).
// The address comes from Info.plist (MSBStartURL), set at build time. No business logic lives here:
// the server checks everything, exactly as for the browser. Links to other sites open in Safari.
@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        window = UIWindow(frame: UIScreen.main.bounds)
        window?.rootViewController = WebViewController()
        window?.makeKeyAndVisible()
        return true
    }
}

final class WebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private var webView: WKWebView!
    private let refresh = UIRefreshControl()
    private lazy var start: URL = {
        let raw = (Bundle.main.object(forInfoDictionaryKey: "MSBStartURL") as? String) ?? ""
        return URL(string: raw) ?? URL(string: "https://example.invalid/")!
    }()

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()          // keeps the sign-in between launches
        config.allowsInlineMediaPlayback = true
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.scrollView.refreshControl = refresh
        refresh.addTarget(self, action: #selector(reload), for: .valueChanged)
        view = webView
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0, green: 0x62 / 255.0, blue: 0x33 / 255.0, alpha: 1)
        webView.load(URLRequest(url: start))
    }

    @objc private func reload() { webView.url == nil ? webView.load(URLRequest(url: start)) : webView.reload() }

    // Same site stays in the app; anything else (maps, phone, other sites) leaves it.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if url.scheme == "https" && url.host == start.host { return decisionHandler(.allow) }
        if url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" { return decisionHandler(.allow) }
        if action.navigationType == .linkActivated || action.targetFrame == nil {
            if url.scheme == "https" || url.scheme == "http" { present(SFSafariViewController(url: url), animated: true) }
            else { UIApplication.shared.open(url) }
        }
        decisionHandler(.cancel)
    }

    // Links that open a new window (target=_blank) on the same site load here.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, url.host == start.host { webView.load(URLRequest(url: url)) }
        else if let url = action.request.url { UIApplication.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { refresh.endRefreshing() }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { showOffline(error) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { showOffline(error) }

    private func showOffline(_ error: Error) {
        refresh.endRefreshing()
        if (error as NSError).code == NSURLErrorCancelled { return }
        let a = UIAlertController(title: "MISSOUBLIN", message: "لا يوجد اتصال بالإنترنت / Pas de connexion / No connection", preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "↻", style: .default) { [weak self] _ in self?.reload() })
        present(a, animated: true)
    }

    // window.alert / window.confirm from the web page.
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(a, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "✕", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(a, animated: true)
    }
}
