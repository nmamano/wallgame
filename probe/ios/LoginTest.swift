import XCTest

/// PROBE, not for main (board task 91d2ba09).
final class LoginTest: XCTestCase {
  let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")

  func testStaysSignedIn() {
    open("http://localhost:5173/api/me")
    who("before the sign-in")
    open("http://localhost:5173/api/login?return=/about")
    Thread.sleep(forTimeInterval: 8)
    who("after the sign-in")
    for round in 1...3 {
      XCUIDevice.shared.press(.home)
      Thread.sleep(forTimeInterval: 5)
      safari.terminate()
      Thread.sleep(forTimeInterval: 5)
      say("Safari's state: \(safari.state.rawValue) (1 = not running)")
      who("after Safari had ended, \(round)")
    }
  }

  private func who(_ when: String) {
    open("http://localhost:5173/api/me?\(Int.random(in: 1...999_999))")
    let player = safari.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS 'kp_player'")).firstMatch
    let guest = safari.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS 'null'")).firstMatch
    for _ in 1...40 where !player.exists && !guest.exists { Thread.sleep(forTimeInterval: 1) }
    say("\(when): \(player.exists ? "SIGNED IN" : guest.exists ? "A GUEST" : "NO ANSWER")")
  }

  private func say(_ line: String) { print("PROOF \(line)") }

  private func open(_ address: String) {
    XCUIDevice.shared.system.open(URL(string: address)!)
    _ = safari.wait(for: .runningForeground, timeout: 60)
    Thread.sleep(forTimeInterval: 3)
  }
}
