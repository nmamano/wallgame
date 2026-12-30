import XCTest

/// PROBE, not for main (board task e30394e6). Lines with PROOF go to the job's log; the pictures go to its artifact.
/// The code from the email is never in a picture and never in the log that is kept.
final class SignUpTest: XCTestCase {
  let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
  let inApp = XCUIApplication(bundleIdentifier: "io.wallgame.probe.inapp")

  override func setUp() { continueAfterFailure = true }

  // MARK: the live form. Only its address is opened: no visit in our statistics, no account.

  func test1LiveForm() {
    // Safari's first start shows its own tip over the page, and that takes the first tap. So it must be gone before we judge the form.
    open("http://localhost:5174/plain")
    for n in 1...20 {
      let close = safari.buttons.matching(NSPredicate(format: "label ==[c] 'close' OR identifier ==[c] 'close'")).firstMatch
      if close.exists && close.isHittable { shot("live-0-safari-tip"); close.tap(); say("Safari's own tip closed after \(n) s"); break }
      Thread.sleep(forTimeInterval: 1)
    }
    open("https://wallgame.io/api/register")
    let google = web(safari, "Continue with Google")
    say("live: the form is there: \(google.waitForExistence(timeout: 40))")
    Thread.sleep(forTimeInterval: 2)
    shot("live-1-form")
    let field = safari.webViews.textFields.firstMatch
    let button = web(safari, "Create your account")
    frames("live, before the tap", field, button)
    let before = button.frame.width
    press(field, "live, email field")
    Thread.sleep(forTimeInterval: 1)
    shot("live-2-keyboard")
    frames("live, keyboard open", field, button)
    say("live: the page zooms at the tap: \(abs(button.frame.width - before) > 2)")
    field.typeText("somebody@example.com")
    Thread.sleep(forTimeInterval: 1)
    shot("live-3-typed")
    say("live: the field has the address: \(field.value as? String == "somebody@example.com")")
    // Google, up to its first page. Nothing is typed there.
    if !google.isHittable { safari.webViews.firstMatch.swipeDown() }
    Thread.sleep(forTimeInterval: 1)
    say("live: Google's button can be tapped with the keyboard open: \(google.isHittable)")
    google.tap()
    Thread.sleep(forTimeInterval: 8)
    shot("live-4-google")
    texts("live, Google", safari)
    back()
    Thread.sleep(forTimeInterval: 4)
    shot("live-5-back-from-google")
    say("live: after back from Google the form is there: \(google.exists && google.isHittable)")
    // The second try: does the button still work after that?
    google.tap()
    Thread.sleep(forTimeInterval: 6)
    shot("live-6-google-again")
    texts("live, Google again", safari)
  }

  // MARK: a won game, our button, back, and the email code (our server on this computer, Kinde's test area)

  func test2WonGameToCode() {
    open(helper("/new"))
    let resigned = { self.helper("/resign") }
    Thread.sleep(forTimeInterval: 12)
    shot("game-1-playing")
    say("game: the friend resigns: \(resigned())")
    let save = web(safari, "Save my win")
    say("game: the offer is there: \(save.waitForExistence(timeout: 20))")
    Thread.sleep(forTimeInterval: 1)
    shot("game-2-offer")
    save.tap()
    let create = web(safari, "Create your account")
    say("game: a tap brings the form: \(create.waitForExistence(timeout: 40))")
    Thread.sleep(forTimeInterval: 2)
    shot("game-3-form")
    back()
    Thread.sleep(forTimeInterval: 5)
    shot("game-4-after-back")
    say("game: after back, the offer is there: \(save.exists), ready for a tap: \(save.exists && save.isEnabled && save.isHittable)")
    save.tap()
    say("game: the second tap brings the form: \(create.waitForExistence(timeout: 40))")
    Thread.sleep(forTimeInterval: 2)

    let name = "wgt" + UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased().prefix(16)
    let fields = safari.webViews.textFields
    for (index, text) in ["Test", "Phone", "\(name)@maildrop.cc"].enumerated() {
      let field = fields.element(boundBy: index)
      press(field, "test form, field \(index + 1)")
      field.typeText(text)
    }
    frames("test form, keyboard open", fields.element(boundBy: 2), create)
    // The return key of the keyboard is the other way to send a form.
    if create.isHittable { create.tap() } else { safari.typeText("\n") }
    let code = safari.webViews.textFields.firstMatch
    let sent = web(safari, "code")
    say("code: the page asks for the code: \(sent.waitForExistence(timeout: 30))")
    Thread.sleep(forTimeInterval: 2)
    shot("code-1-page")
    texts("code page", safari)

    // The player leaves Safari for the mail, half a minute.
    XCUIDevice.shared.press(.home)
    let other = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
    other.launch()
    Thread.sleep(forTimeInterval: 30)
    shot("code-2-other-app")
    safari.activate()
    Thread.sleep(forTimeInterval: 3)
    shot("code-3-back-in-safari")
    say("code: after 30 s in another app the page is the same: \(sent.exists && code.exists)")
    let digits = helper("/mail?name=\(name)")
    say("code: the email came: \(digits.count == 6); \(helper("/mail-log"))")
    if digits.count != 6 { return }
    code.tap()
    Thread.sleep(forTimeInterval: 1.5)
    shot("code-4-keyboard")
    let next = web(safari, "Continue")
    frames("code, keyboard open", code, next)
    code.typeText(digits)
    Thread.sleep(forTimeInterval: 4)
    let still = helper("/asked")
    if !still.contains("/api/callback") {
      say("code: the form does not send itself after the last digit")
      if next.exists && next.isHittable { next.tap() } else { safari.typeText("\n") }
      Thread.sleep(forTimeInterval: 8)
    }
    let asked = helper("/asked")
    say("code: Kinde came back to our server: \(asked.contains("/api/callback"))")
    say("our server was asked: \(asked)")
    if asked.contains("/api/callback") { shot("code-5-back-on-our-site") } else { texts("stopped at the code", safari) }
  }

  // MARK: the browser inside another app

  func test3InApp() {
    let version = UIDevice.current.systemVersion.replacingOccurrences(of: ".", with: "_")
    let base = "Mozilla/5.0 (iPhone; CPU iPhone OS \(version) like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148"
    for (label, name) in [
      ("instagram", base + " Instagram 390.0.0.28.85 (iPhone16,1; iOS \(version); en_US; en; scale=3.00; 1179x2556; 0)"),
      // Two of the six people used Chrome, and the Google app may count as Safari in our statistics.
      ("chrome", base.replacingOccurrences(of: " Mobile/", with: " CriOS/143.0.7499.108 Mobile/") + " Safari/604.1"),
      ("google-app", base.replacingOccurrences(of: " Mobile/", with: " GSA/398.0.841834211 Mobile/") + " Safari/604.1"),
      ("own-name", ""),
    ] {
      inApp.launchEnvironment = ["PAGE": "https://wallgame.io/api/register", "NAME": name]
      inApp.launch()
      let google = web(inApp, "Continue with Google")
      say("\(label): the form is there: \(google.waitForExistence(timeout: 40))")
      Thread.sleep(forTimeInterval: 1)
      shot("inapp-\(label)-1-form")
      google.tap()
      Thread.sleep(forTimeInterval: 8)
      shot("inapp-\(label)-2-google")
      texts("\(label), Google", inApp)
      inApp.terminate()
    }
  }

  // MARK: helpers

  /// A tap must bring the keyboard. Says how many taps it took, with a picture of a tap that did nothing.
  private func press(_ field: XCUIElement, _ name: String) {
    for n in 1...4 {
      field.tap()
      if safari.keyboards.firstMatch.waitForExistence(timeout: 4) { return say("\(name): keyboard after tap \(n)") }
      shot("tap-without-keyboard-\(n)")
    }
    say("\(name): NO keyboard after 4 taps")
  }

  private func say(_ line: String) { print("PROOF \(line)") }

  private func open(_ address: String) {
    XCUIDevice.shared.system.open(URL(string: address)!)
    _ = safari.wait(for: .runningForeground, timeout: 30)
  }

  /// Safari's own back button; a swipe from the left edge when the button is hidden.
  private func back() {
    let button = safari.buttons["BackButton"].firstMatch
    let named = safari.buttons["Back"].firstMatch
    if button.exists && button.isHittable { button.tap() }
    else if named.exists && named.isHittable { named.tap() }
    else {
      say("back by a swipe")
      let from = safari.coordinate(withNormalizedOffset: CGVector(dx: 0.0, dy: 0.5))
      from.press(forDuration: 0.05, thenDragTo: safari.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)))
    }
  }

  private func web(_ app: XCUIApplication, _ text: String) -> XCUIElement {
    app.webViews.descendants(matching: .any).matching(
      NSPredicate(format: "label CONTAINS[c] %@ AND (elementType == %d OR elementType == %d OR elementType == %d)", text,
        XCUIElement.ElementType.button.rawValue, XCUIElement.ElementType.link.rawValue, XCUIElement.ElementType.staticText.rawValue)
    ).firstMatch
  }

  private func frames(_ when: String, _ field: XCUIElement, _ button: XCUIElement) {
    let keys = safari.keyboards.firstMatch
    let top = keys.exists ? keys.frame.minY : safari.frame.maxY
    say("\(when): screen \(whole(safari.frame)), field \(whole(field.frame)), button \(whole(button.frame)), keyboard \(keys.exists ? whole(keys.frame) : "none"), button above the keyboard: \(button.exists && button.frame.maxY <= top)")
  }

  private func whole(_ r: CGRect) -> String { "x\(Int(r.minX)) y\(Int(r.minY)) w\(Int(r.width)) h\(Int(r.height))" }

  private func texts(_ when: String, _ app: XCUIApplication) {
    let all = app.webViews.staticTexts.allElementsBoundByIndex.prefix(14).map(\.label).joined(separator: " / ")
    let clean = all.replacingOccurrences(of: "[0-9a-z]+@maildrop.cc", with: "<address>", options: .regularExpression)
      .replacingOccurrences(of: "[0-9]{6}", with: "<number>", options: .regularExpression)
    say("\(when), the page says: \(clean.prefix(400))")
  }

  private func helper(_ path: String) -> String {
    var answer = ""
    let done = DispatchSemaphore(value: 0)
    var request = URLRequest(url: URL(string: "http://localhost:5174\(path)")!)
    request.timeoutInterval = 110
    URLSession.shared.dataTask(with: request) { data, _, error in
      answer = data.flatMap { String(data: $0, encoding: .utf8) } ?? "ERROR \(error?.localizedDescription ?? "")"
      done.signal()
    }.resume()
    done.wait()
    return answer
  }

  private func shot(_ name: String) {
    let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    picture.name = "ios-\(name)"
    picture.lifetime = .keepAlways
    add(picture)
  }
}
