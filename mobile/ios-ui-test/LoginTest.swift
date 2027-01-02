import XCTest

/// The login with the iPhone's own sign-in window and its Keychain: test/login.ts on
/// Android. The test's server is update-server.ts.
final class LoginTest: LoginSteps {
  func testLogin() {
    useStoreBuild()
    app.launch()
    openProfile()
    screenshot("9-log-in")

    openWindow()
    screenshot("10-sign-in-window")
    windowButton("Cancel").tap()
    XCTAssertTrue(text("Log in").waitForExistence(timeout: 30), "the window did not close")

    signIn()
    screenshot("11-signed-in")

    app.terminate()
    app.launch()
    openProfile()
    XCTAssertTrue(player.waitForExistence(timeout: 30), "a new start is not signed in")

    tap(text("Log out"), untilExists: text("Play vs AI"))
    openProfile()
    XCTAssertTrue(text("Sign up").waitForExistence(timeout: 30), "still signed in")

    // For NewInstallTest.
    signIn()
  }
}

/// After the app was deleted and installed again, with the login still in the Keychain.
final class NewInstallTest: LoginSteps {
  func testNewInstallIsSignedOut() {
    useStoreBuild()
    app.launch()
    openProfile()
    XCTAssertTrue(text("Sign up").waitForExistence(timeout: 30), "a new install is signed in")
    XCTAssertFalse(player.exists)
    signIn()
  }
}

class LoginSteps: AppTest {
  private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

  var player: XCUIElement { text("Profile — Emmy") }

  func useStoreBuild() {
    let done = expectation(description: "the server uses the app's own build")
    URLSession.shared.dataTask(with: URL(string: "http://localhost:4174/test/use/store")!) { _, _, _ in
      done.fulfill()
    }.resume()
    wait(for: [done], timeout: 20)
  }

  func openProfile() {
    XCTAssertTrue(app.webViews.staticTexts["Play vs AI"].waitForExistence(timeout: 90))
    Thread.sleep(forTimeInterval: 2)
    tap(text("Open menu"), untilExists: text("Ranking"))
    Thread.sleep(forTimeInterval: 1)
    // The menu says "Login" to a guest and "Profile" to a player.
    let login = text("Login")
    (login.exists ? login : text("Profile")).tap()
  }

  /// iOS asks first if the app may use the server to sign in.
  func openWindow() {
    XCTAssertTrue(text("Log in").waitForExistence(timeout: 30))
    text("Log in").tap()
    let allow = springboard.buttons["Continue"]
    XCTAssertTrue(allow.waitForExistence(timeout: 30), "iOS did not ask")
    allow.tap()
    XCTAssertTrue(
      windowLink.waitForExistence(timeout: 60), "no sign-in page: \(app.debugDescription)")
  }

  private var windowLink: XCUIElement {
    app.descendants(matching: .link)["I am Emmy"].firstMatch
  }

  func windowButton(_ name: String) -> XCUIElement {
    app.buttons[name].firstMatch
  }

  func signIn() {
    openWindow()
    windowLink.tap()
    if player.waitForExistence(timeout: 60) { return }
    screenshot("login-failed")
    XCTFail("not signed in: \(app.debugDescription)")
  }
}
