import UIKit
import WebKit
import AuthenticationServices
import CryptoKit

/// Native Sign in with Google for the website running in the app's WebView.
///
/// Google refuses OAuth inside an embedded WKWebView (`disallowed_useragent`), so the app used to
/// hide the Google button — and everyone who signed up with Google on allfantasy.ai (half of new
/// accounts) could not get into the app at all. Google's policy for native apps is to sign in
/// through the SYSTEM browser; on iOS that is ASWebAuthenticationSession, which is what this uses.
/// It is not an embedded WebView: Google's page runs in Safari's process, with Safari's cookies,
/// and the app never sees the password.
///
/// The flow is plain OAuth 2.0 for native apps (RFC 8252): authorization code + PKCE (S256)
/// against our iOS OAuth client, `state` checked on return, then the code is traded at Google's
/// token endpoint for Google's signed ID token. An iOS client has no secret; PKCE replaces it.
/// No Google SDK is linked, so the Xcode project gains one file and no package.
///
/// The page talks to it through `window.webkit.messageHandlers["google-signin"]` and gets the answer
/// back as an `allfantasy:google-signin` DOM event matched by `requestId` — the protocol in
/// lib/auth/google-native-client.ts. One action, `signin`, carrying `nonce`: the SHA-256 (hex) of a
/// random value the page made. Google copies it into the ID token and the server
/// (lib/auth/googleNativeSignIn.ts) checks it against the page's raw value. This handler never
/// decides who anyone is; the server verifies the token with Google's keys.
///
/// Registered by AppBridgeViewController ONLY when Info.plist carries `AFGoogleIOSClientID` (written
/// by ios-testflight.yml's `google_sign_in` input). Without a client id there is nothing to sign in
/// with, so the page shows the button only when this handler exists.
@MainActor
final class GoogleSignInHandler: NSObject, WKScriptMessageHandler, ASWebAuthenticationPresentationContextProviding {
    static let messageName = "google-signin"

    /// Pages allowed to ask. allfantasy.ai redirects to www, but both are first-party.
    private let allowedHosts: Set<String> = ["www.allfantasy.ai", "allfantasy.ai"]

    private static let authorizeEndpoint = URL(string: "https://accounts.google.com/o/oauth2/v2/auth")!
    private static let tokenEndpoint = URL(string: "https://oauth2.googleapis.com/token")!

    private weak var webView: WKWebView?
    private let windowScene: () -> UIWindowScene?
    private let clientId: String
    /// The request in flight, if any. The sheet is modal, so one at a time.
    private var pendingRequestId: String?
    private var session: ASWebAuthenticationSession?

    init(webView: WKWebView, clientId: String, windowScene: @escaping () -> UIWindowScene?) {
        self.webView = webView
        self.clientId = clientId
        self.windowScene = windowScene
        super.init()
    }

    /// The iOS OAuth client id baked into this build, or nil. Shape-checked so a typo'd value
    /// registers nothing rather than a button whose sheet Google rejects.
    static var clientIdInThisBuild: String? {
        guard let raw = Bundle.main.object(forInfoDictionaryKey: "AFGoogleIOSClientID") as? String else { return nil }
        let id = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard id.hasSuffix(".apps.googleusercontent.com"), reversedClientId(id) != nil else { return nil }
        return id
    }

    /// `123-abc.apps.googleusercontent.com` → `com.googleusercontent.apps.123-abc`, the redirect
    /// scheme Google assigns an iOS client.
    private static func reversedClientId(_ id: String) -> String? {
        let suffix = ".apps.googleusercontent.com"
        guard id.hasSuffix(suffix) else { return nil }
        let prefix = String(id.dropLast(suffix.count))
        guard !prefix.isEmpty, prefix.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "-" }) else { return nil }
        return "com.googleusercontent.apps.\(prefix)"
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == Self.messageName,
              message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.protocol == "https",
              allowedHosts.contains(message.frameInfo.securityOrigin.host),
              let body = message.body as? [String: Any],
              let action = body["action"] as? String,
              let requestId = body["requestId"] as? String else { return }

        guard action == "signin" else {
            send(["requestId": requestId, "error": "Unknown action."])
            return
        }
        guard let nonce = body["nonce"] as? String, nonce.count == 64 else {
            send(["requestId": requestId, "error": "Missing sign-in nonce."])
            return
        }
        guard let scheme = Self.reversedClientId(clientId) else {
            send(["requestId": requestId, "error": "Sign in with Google isn't set up in this version of the app."])
            return
        }
        if let previous = pendingRequestId {
            session?.cancel()
            send(["requestId": previous, "cancelled": true])
        }
        pendingRequestId = requestId

        let redirectUri = "\(scheme):/oauth2redirect"
        let verifier = Self.randomURLSafe(32)
        let state = Self.randomURLSafe(16)
        var components = URLComponents(url: Self.authorizeEndpoint, resolvingAgainstBaseURL: false)!
        components.queryItems = [
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "redirect_uri", value: redirectUri),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "scope", value: "openid email profile"),
            URLQueryItem(name: "code_challenge", value: Self.base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "nonce", value: nonce),
            URLQueryItem(name: "prompt", value: "select_account"),
        ]
        guard let authURL = components.url else {
            finish()
            send(["requestId": requestId, "error": "Sign in with Google didn't work. Please try again."])
            return
        }

        let session = ASWebAuthenticationSession(url: authURL, callbackURLScheme: scheme) { [weak self] callbackURL, error in
            Task { @MainActor in
                self?.handleCallback(requestId: requestId, callbackURL: callbackURL, error: error,
                                     expectedState: state, verifier: verifier, redirectUri: redirectUri)
            }
        }
        session.presentationContextProvider = self
        self.session = session
        if !session.start() {
            finish()
            send(["requestId": requestId, "error": "Sign in with Google didn't work. Please try again."])
        }
    }

    private func handleCallback(requestId: String, callbackURL: URL?, error: Error?,
                                expectedState: String, verifier: String, redirectUri: String) {
        guard pendingRequestId == requestId else { return }
        session = nil
        if let authError = error as? ASWebAuthenticationSessionError, authError.code == .canceledLogin {
            finish()
            send(["requestId": requestId, "cancelled": true])
            return
        }
        guard error == nil, let callbackURL,
              let items = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false)?.queryItems else {
            finish()
            send(["requestId": requestId, "error": "Sign in with Google didn't work. Please try again."])
            return
        }
        func item(_ name: String) -> String? { items.first(where: { $0.name == name })?.value }
        guard item("state") == expectedState else {
            finish()
            send(["requestId": requestId, "error": "Sign in with Google didn't work. Please try again."])
            return
        }
        if item("error") == "access_denied" {
            finish()
            send(["requestId": requestId, "cancelled": true])
            return
        }
        guard let code = item("code"), !code.isEmpty else {
            finish()
            send(["requestId": requestId, "error": "Sign in with Google didn't work. Please try again."])
            return
        }
        exchange(code: code, verifier: verifier, redirectUri: redirectUri, requestId: requestId)
    }

    /// Trade the one-time code for Google's ID token. The code is useless without `verifier`, which
    /// never left this process.
    private func exchange(code: String, verifier: String, redirectUri: String, requestId: String) {
        var request = URLRequest(url: Self.tokenEndpoint)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 30
        var form = URLComponents()
        form.queryItems = [
            URLQueryItem(name: "code", value: code),
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "redirect_uri", value: redirectUri),
            URLQueryItem(name: "grant_type", value: "authorization_code"),
            URLQueryItem(name: "code_verifier", value: verifier),
        ]
        // URLComponents leaves `+` unescaped, which a form body reads as a space.
        request.httpBody = form.percentEncodedQuery?
            .replacingOccurrences(of: "+", with: "%2B")
            .data(using: .utf8)

        URLSession.shared.dataTask(with: request) { [weak self] data, response, _ in
            var parsed: String?
            if let http = response as? HTTPURLResponse, http.statusCode == 200, let data,
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                parsed = json["id_token"] as? String
            }
            let idToken = parsed
            Task { @MainActor in
                guard let self, self.pendingRequestId == requestId else { return }
                self.finish()
                if let idToken, !idToken.isEmpty {
                    self.send(["requestId": requestId, "idToken": idToken])
                } else {
                    self.send(["requestId": requestId, "error": "Google did not return a sign-in token. Please try again."])
                }
            }
        }.resume()
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        if let window = webView?.window { return window }
        if let window = windowScene()?.windows.first(where: { $0.isKeyWindow }) { return window }
        return ASPresentationAnchor()
    }

    private func finish() {
        pendingRequestId = nil
        session = nil
    }

    private static func randomURLSafe(_ byteCount: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: byteCount)
        _ = SecRandomCopyBytes(kSecRandomDefault, byteCount, &bytes)
        return base64URL(Data(bytes))
    }

    private static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private func send(_ detail: [String: Any]) {
        guard JSONSerialization.isValidJSONObject(detail),
              let data = try? JSONSerialization.data(withJSONObject: detail),
              let json = String(data: data, encoding: .utf8) else { return }
        webView?.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('allfantasy:google-signin', {detail: \(json)}))",
            completionHandler: nil
        )
    }
}
