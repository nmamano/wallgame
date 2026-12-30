import XCTest

/// PROBE, not for main (board task e30394e6). Lines with PROOF go to the job's log; the pictures go to its artifact.
/// The code from the email is never in a picture and never in the log that is kept.
final class SignUpTest: XCTestCase {
  let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
  let inApp = XCUIApplication(bundleIdentifier: "io.wallgame.probe.inapp")

  override func setUp() { continueAfterFailure = true }

  // MARK: the live form. Only its address is opened: no visit in our statistics, no account.

  func test1LiveForm() {
    open("https://wallgame.io/api/register")
    let google = web(safari, "Continue with Google")
    say("live: the form is there: \(google.waitForExistence(timeout: 40))")
    // Safari's first start shows its own tips over the page, and they take the taps. All must be gone before we judge the form.
    for n in 1...25 {
      let close = safari.buttons.matching(NSPredicate(format: "label ==[c] 'close' OR identifier ==[c] 'close'")).firstMatch
      if close.exists && close.isHittable {
        shot("live-0-safari-tip-\(n)")
        close.tap()
        say("a tip of Safari closed after \(n) s")
      }
      Thread.sleep(forTimeInterval: 1)
    }
    let field = safari.webViews.textFields.firstMatch
    let button = web(safari, "Create your account")
    // Three loads of the form: does the first tap bring the keyboard each time?
    for round in 1...3 {
      if round > 1 {
        open("https://wallgame.io/api/register")
        Thread.sleep(forTimeInterval: 3)
        say("live, load \(round): the form is there: \(google.waitForExistence(timeout: 40))")
        Thread.sleep(forTimeInterval: 2)
      }
      shot("live-\(round)-1-form")
      press(field, "live, load \(round), email field")
      shot("live-\(round)-2-keyboard")
    }
    frames("live, keyboard open", field, button)
    field.typeText("somebody@example.com")
    say("live: the field has the address: \(field.value as? String == "somebody@example.com")")
    // Google, up to its first page. Nothing is typed there.
    for round in 1...2 {
      if safari.keyboards.firstMatch.exists { closeKeyboard() }
      google.tap()
      googlePage("live, Google \(round)", safari)
      shot("live-4-google-\(round)")
      closeKeyboard()
      back()
      say("live: after back from Google \(round) the form is there: \(google.waitForExistence(timeout: 15) && google.isHittable)")
      Thread.sleep(forTimeInterval: 2)
      shot("live-5-back-from-google-\(round)")
    }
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
      say("test form, field \(index + 1) has what was typed: \(field.value as? String == text)")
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
    // With the keyboard open, one more tap brings the menu "Paste" over the button.
    if !safari.keyboards.firstMatch.exists { code.tap() }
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
      if !helper("/asked").contains("/api/callback") {
        shot("code-4b-not-sent")
        if next.exists && next.isHittable { next.tap() }
        Thread.sleep(forTimeInterval: 10)
        say("code: a second tap on Continue was needed")
      }
    }
    let asked = helper("/asked")
    say("code: Kinde came back to our server: \(asked.contains("/api/callback"))")
    say("our server was asked: \(asked)")
    if asked.contains("/api/callback") { shot("code-5-back-on-our-site") } else { texts("stopped at the code", safari) }
  }

  // MARK: which cookies come back from another site (probe/cookies.ts; the chain runs by itself)

  func test4Cookies() {
    for run in ["first", "second"] {
      open("http://localhost:5180/start?run=\(run)&n=0")
      let end = safari.webViews.staticTexts["END"].waitForExistence(timeout: 60)
      shot("cookies-\(run)")
      say("cookies, \(run): the chain came to its end: \(end)")
      if !end { texts("cookies", safari) }
    }
  }

  // MARK: the player leaves Safari on the form's page and comes back

  func test5LeaveSafari() {
    // Safari's one-time tip takes the first tap.
    open("http://localhost:5180/result")
    for _ in 1...10 {
      let close = safari.buttons.matching(NSPredicate(format: "label ==[c] 'close'")).firstMatch
      if close.exists && close.isHittable { close.tap() }
      Thread.sleep(forTimeInterval: 1)
    }
    // "other": the player opens another app. "kill": Safari's process is ended meanwhile.
    let https = "https://a.127.0.0.1.nip.io:5443"
    let http = "http://localhost:5180"
    for (name, address, how, seconds) in [
      ("Sstay5", https, "stay", 5.0), ("Sother5", https, "other", 5.0), ("Sother30", https, "other", 30.0), ("Sother120", https, "other", 120.0),
      ("Skill5", https, "kill", 5.0), ("Hkill5", http, "kill", 5.0), ("Skill30", https, "kill", 30.0), ("Sstay5b", https, "stay", 5.0),
    ] {
      open("\(address)/leave?run=\(name)\(address == https ? "&https=1" : "")")
      let link = web(safari, "GO BACK")
      let there = link.waitForExistence(timeout: 30)
      let state = away(how, seconds)
      let same = link.waitForExistence(timeout: 20)
      if same { link.tap() }
      let back = safari.webViews.staticTexts["RETURNED"].waitForExistence(timeout: 20)
      say("leave, \(name): form there \(there), \(state), form again \(same), returned \(back)")
    }
  }

  /// The player leaves Safari and comes back. Says what Safari was meanwhile, and starts it again if it ended by itself on the way back.
  private func away(_ how: String, _ seconds: Double) -> String {
    if how == "stay" { Thread.sleep(forTimeInterval: seconds); return "in Safari" }
    XCUIDevice.shared.press(.home)
    XCUIDevice.shared.system.open(URL(string: "App-prefs:")!)
    Thread.sleep(forTimeInterval: 3)
    if how == "kill" { safari.terminate() }
    Thread.sleep(forTimeInterval: seconds)
    // 1 not running, 2 suspended in the background, 3 running in the background, 4 in front
    let state = safari.state.rawValue
    let left = clock()
    safari.activate()
    Thread.sleep(forTimeInterval: 4)
    var again = ""
    if safari.state != .runningForeground { again = ", SAFARI ENDED BY ITSELF, state \(safari.state.rawValue)"; safari.activate(); Thread.sleep(forTimeInterval: 4) }
    return "\(how) \(Int(seconds)) s, state \(state), back at \(left)\(again)"
  }

  // MARK: the real sign-up form and our real server; the player leaves Safari to read the code

  func test6aKill() { signUp("kill", 30) }
  func test6bOther() { signUp("other", 30) }
  func test6cKill() { signUp("kill", 5) }
  func test6dOther() { signUp("other", 120) }
  func test7aKill() { signUp("kill", 20) }
  func test7bKill() { signUp("kill", 21) }
  func test7cKill() { signUp("kill", 22) }
  func test7dKill() { signUp("kill", 23) }

  private func signUp(_ how: String, _ seconds: Double) {
    let what = "sign-up, \(how) \(Int(seconds)) s"
    // Kinde must not know the last test's person.
    open("https://wallgame-crocodile.us.kinde.com/logout?redirect=http%3A%2F%2Flocalhost%3A5173")
    Thread.sleep(forTimeInterval: 8)
    let before = helper("/asked").count
    open("http://localhost:5173/api/register?return=/about")
    let create = web(safari, "Create your account")
    guard create.waitForExistence(timeout: 40) else { say("\(what): NO FORM"); texts(what, safari); return }
    Thread.sleep(forTimeInterval: 2)
    let name = "wgt" + UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased().prefix(16)
    let fields = safari.webViews.textFields
    for (index, text) in ["Test", "Phone", "\(name)@maildrop.cc"].enumerated() {
      press(fields.element(boundBy: index), "\(what), field \(index + 1)")
      fields.element(boundBy: index).typeText(text)
    }
    if create.isHittable { create.tap() } else { safari.typeText("\n") }
    let sent = web(safari, "enter the code")
    guard sent.waitForExistence(timeout: 30) else { say("\(what): NO CODE PAGE"); texts(what, safari); return }
    Thread.sleep(forTimeInterval: 10)
    let state = away(how, seconds)
    let same = sent.waitForExistence(timeout: 30)
    shot("\(how)-\(Int(seconds))-back-in-safari")
    let digits = helper("/mail?name=\(name)")
    let code = safari.webViews.textFields.firstMatch
    guard same, digits.count == 6 else { say("\(what): \(state), code page again \(same), email came \(digits.count == 6)"); texts(what, safari); return }
    if !safari.keyboards.firstMatch.exists { code.tap() }
    Thread.sleep(forTimeInterval: 1.5)
    code.typeText(digits)
    Thread.sleep(forTimeInterval: 1)
    let next = web(safari, "Continue")
    if next.exists && next.isHittable { next.tap() } else { safari.typeText("\n") }
    var after = ""
    for _ in 1...20 {
      Thread.sleep(forTimeInterval: 1)
      after = String(helper("/asked").dropFirst(before))
      if after.contains("/api/callback 302") { break }
    }
    if !after.contains("/api/callback 302") {
      shot("\(how)-\(Int(seconds))-not-sent")
      texts("\(what), after the first Continue", safari)
      say("\(what), the field has \((code.value as? String ?? "").count) characters, Continue: there \(next.exists), can be tapped \(next.exists && next.isHittable), its place \(next.exists ? "\(next.frame)" : "-"), keyboard \(safari.keyboards.firstMatch.exists ? "\(safari.keyboards.firstMatch.frame)" : "-")")
      if next.exists && next.isHittable { next.tap() } else { closeKeyboard(); if next.exists { next.tap() } }
      Thread.sleep(forTimeInterval: 12)
      after = String(helper("/asked").dropFirst(before))
      say("\(what): after a second Continue")
      if !after.contains("/api/callback 302") { shot("\(how)-\(Int(seconds))-not-sent-2"); texts("\(what), after the second Continue", safari) }
    }
    say("\(what): \(state), code page again \(same), our server heard: \(after)")
  }

  private func clock() -> String {
    let f = DateFormatter()
    f.dateFormat = "HH:mm:ss"
    return f.string(from: Date())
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
      googlePage("\(label), Google", inApp)
      shot("inapp-\(label)-2-google")
      inApp.terminate()
    }
  }

  // MARK: helpers

  private func googlePage(_ when: String, _ app: XCUIApplication) {
    let start = Date()
    let there = web(app, "to continue to").waitForExistence(timeout: 40)
    say("\(when): its page is there: \(there), after \(Int(Date().timeIntervalSince(start))) s")
    if !there { texts(when, app) }
    Thread.sleep(forTimeInterval: 2)
  }

  /// With the keyboard open Safari hides its own buttons. The player taps the check mark first.
  private func closeKeyboard() {
    for name in ["Done", "done", "Selected"] where safari.buttons[name].firstMatch.exists && safari.buttons[name].firstMatch.isHittable {
      safari.buttons[name].firstMatch.tap()
      break
    }
    Thread.sleep(forTimeInterval: 1)
    if safari.keyboards.firstMatch.exists {
      say("the keyboard stays; Safari's buttons: \(safari.buttons.allElementsBoundByIndex.prefix(30).map { "\($0.label)/\($0.identifier)" }.joined(separator: ", "))")
    }
  }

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
