import UIKit
import WebKit

/// One web view, with the name that Instagram's browser gives. PAGE says what it opens.
@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let web = WKWebView(frame: .zero)
    let name = ProcessInfo.processInfo.environment["NAME"] ?? ""
    if !name.isEmpty { web.customUserAgent = name }
    let controller = UIViewController()
    web.translatesAutoresizingMaskIntoConstraints = false
    controller.view.backgroundColor = .white
    controller.view.addSubview(web)
    let safe = controller.view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      web.topAnchor.constraint(equalTo: safe.topAnchor),
      web.bottomAnchor.constraint(equalTo: controller.view.bottomAnchor),
      web.leadingAnchor.constraint(equalTo: controller.view.leadingAnchor),
      web.trailingAnchor.constraint(equalTo: controller.view.trailingAnchor),
    ])
    window = UIWindow(frame: UIScreen.main.bounds)
    window?.rootViewController = controller
    window?.makeKeyAndVisible()
    web.load(URLRequest(url: URL(string: ProcessInfo.processInfo.environment["PAGE"]!)!))
    return true
  }
}
