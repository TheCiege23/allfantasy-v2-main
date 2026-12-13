import UIKit
import Capacitor

/// The app's root view controller: Capacitor's bridge, plus the plugins that live in this app
/// rather than in an npm package. Registered in `capacitorDidLoad`, which is Capacitor's documented
/// hook for local plugins.
///
/// Apple in-app purchase is a plain WKScriptMessageHandler rather than a Capacitor plugin: the
/// website's client (lib/monetization/apple-iap-client.ts) speaks `messageHandlers["apple-iap"]`,
/// so the same page works without loading Capacitor's JS.
class AppBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(CareerWidgetPlugin())
        // Apple's rating sheet at a good moment; the page decides when (AppReviewPlugin.swift).
        bridge?.registerPluginInstance(AppReviewPlugin())
        if let webView = bridge?.webView {
            let appleIAP = AppleIAPHandler(webView: webView) { [weak self] in
                self?.view.window?.windowScene
            }
            webView.configuration.userContentController.add(appleIAP, name: AppleIAPHandler.messageName)

            // Native Sign in with Apple, only in a build signed with that entitlement: the page
            // offers the button only when this handler exists, so a build without it never shows
            // a button that would fail (AppleSignInHandler.swift).
            if AppleSignInHandler.isEnabledInThisBuild {
                let appleSignIn = AppleSignInHandler(webView: webView) { [weak self] in
                    self?.view.window?.windowScene
                }
                webView.configuration.userContentController.add(appleSignIn, name: AppleSignInHandler.messageName)

                // Native Sign in with Google, only in a build that carries our Google iOS client id
                // (GoogleSignInHandler.swift), and only INSIDE this block: App Store guideline 4.8
                // requires Sign in with Apple beside any third-party sign-in, so a build without
                // Apple never offers Google.
                if let googleClientId = GoogleSignInHandler.clientIdInThisBuild {
                    let googleSignIn = GoogleSignInHandler(webView: webView, clientId: googleClientId) { [weak self] in
                        self?.view.window?.windowScene
                    }
                    webView.configuration.userContentController.add(googleSignIn, name: GoogleSignInHandler.messageName)
                }
            }

            // Face ID passkeys for www.allfantasy.ai, only in a build signed with
            // `webcredentials:www.allfantasy.ai` (PasskeyHandler.swift) and on iOS 16+: the page
            // offers Face ID only when this handler exists.
            if #available(iOS 16.0, *) {
                if PasskeyHandler.isEnabledInThisBuild {
                    let passkeys = PasskeyHandler(webView: webView) { [weak self] in
                        self?.view.window?.windowScene
                    }
                    webView.configuration.userContentController.add(passkeys, name: PasskeyHandler.messageName)
                }
            }
        }
    }
}
