import Foundation
import Capacitor
import StoreKit
import UIKit

/// Shows Apple's own rating sheet when the website asks at a good moment (work order 2026-12-12 §6).
///
/// The page (lib/platform/appReviewPrompt.ts) decides WHEN: only after a positive moment, at most
/// once every 60 days, never after an error. This plugin only forwards the request. Apple decides
/// whether the sheet actually appears (at most three times in 365 days, never in TestFlight), so
/// the call always resolves and says nothing about whether anything was shown.
@objc(AppReviewPlugin)
public class AppReviewPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AppReviewPlugin"
    public let jsName = "AppReview"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "requestReview", returnType: CAPPluginReturnPromise),
    ]

    @objc func requestReview(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let scene = self?.bridge?.viewController?.view.window?.windowScene else {
                call.resolve(["requested": false])
                return
            }
            if #available(iOS 16.0, *) {
                AppStore.requestReview(in: scene)
            } else {
                SKStoreReviewController.requestReview(in: scene)
            }
            call.resolve(["requested": true])
        }
    }
}
