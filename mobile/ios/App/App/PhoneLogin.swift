import AuthenticationServices
import Capacitor
import Security
import UIKit

/// The phone's side of the login (frontend/src/lib/phone-login.ts): the sign-in window,
/// which is the system's, and the player's token, in the Keychain.
@objc(PhoneLogin)
class PhoneLogin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    let identifier = "PhoneLogin"
    let jsName = "Login"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "storeToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteToken", returnType: CAPPluginReturnPromise)
    ]

    private var session: ASWebAuthenticationSession?

    @objc func open(_ call: CAPPluginCall) {
        guard let url = call.getString("url").flatMap({ URL(string: $0) }) else {
            return call.reject("no address")
        }
        // Only the test's app has this scheme (capacitor.config.ts): a simulator cannot
        // own our address. Any app can claim a scheme, so the real server never uses one.
        let testScheme = getConfig().getString("testScheme")
        DispatchQueue.main.async {
            self.session?.cancel()
            let session = ASWebAuthenticationSession(
                url: url,
                callback: testScheme.map { .customScheme($0) }
                    ?? .https(host: "wallgame.io", path: "/app/auth")
            ) { address, error in
                // The player closed the window: then there is nothing to say.
                if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin { return }
                let url = address?.absoluteString ?? "https://wallgame.io/app/auth?error=failed"
                self.notifyListeners("returned", data: ["url": url], retainUntilConsumed: true)
            }
            session.presentationContextProvider = self
            self.session = session
            if session.start() { call.resolve() } else { call.reject("The window did not open") }
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }

    private struct KeychainError: Error { let status: OSStatus }
    private struct PhoneIsLocked: Error {}

    private let item: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword,
        kSecAttrService: "io.wallgame.app",
        kSecAttrAccount: "login"
    ]

    @objc func readToken(_ call: CAPPluginCall) {
        answer(call) {
            try self.forgetOlderInstall()
            var found: CFTypeRef?
            let status = SecItemCopyMatching(
                self.item.merging([kSecReturnData: true]) { $1 } as CFDictionary, &found)
            if status == errSecItemNotFound { return [:] }
            guard status == errSecSuccess, let data = found as? Data else {
                throw KeychainError(status: status)
            }
            return ["token": String(decoding: data, as: UTF8.self)]
        }
    }

    @objc func storeToken(_ call: CAPPluginCall) {
        let token = call.getString("token") ?? ""
        answer(call) {
            try self.forgetOlderInstall()
            try self.deleteItem()
            let new: [CFString: Any] = [
                kSecValueData: Data(token.utf8),
                // In no backup, and not on another phone.
                kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            ]
            let status = SecItemAdd(self.item.merging(new) { $1 } as CFDictionary, nil)
            if status != errSecSuccess { throw KeychainError(status: status) }
            return [:]
        }
    }

    @objc func deleteToken(_ call: CAPPluginCall) {
        answer(call) {
            try self.deleteItem()
            return [:]
        }
    }

    private func answer(_ call: CAPPluginCall, _ work: @escaping () throws -> [String: Any]) {
        DispatchQueue.main.async {
            do { call.resolve(try work()) } catch { call.reject("\(error)") }
        }
    }

    private func deleteItem() throws {
        let status = SecItemDelete(item as CFDictionary)
        if status != errSecSuccess && status != errSecItemNotFound {
            throw KeychainError(status: status)
        }
    }

    /// The Keychain survives the deletion of the app, and then the next person with a new
    /// install would be signed in. The app's own settings do not survive, so they say if
    /// this install has done this.
    ///
    /// Before the phone's first unlock these settings read as empty, and a good login
    /// would be deleted. So not while the phone is locked: that is "cannot read now".
    private func forgetOlderInstall() throws {
        let mark = "loginIsOfThisInstall"
        if UserDefaults.standard.bool(forKey: mark) { return }
        guard UIApplication.shared.isProtectedDataAvailable else { throw PhoneIsLocked() }
        try deleteItem()
        UserDefaults.standard.set(true, forKey: mark)
    }
}
