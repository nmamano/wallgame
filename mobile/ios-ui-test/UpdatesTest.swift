import XCTest

/// The updater's proof on the iPhone: the same steps as test/updates.ts, which
/// says why, without the slow phone (a simulator's processor has no brake), and
/// without the steps that need a look inside the page.
final class UpdatesTest: AppTest {
  private let server = "http://localhost:4174"
  /// Longer than appReadyTimeout, after which the phone goes back.
  private let goBack: TimeInterval = 130
  private var ids: [String: String] = [:]

  /// "Share" on a puzzle opens the phone's own sheet with our link.
  func testShare() {
    use("store")
    app.launch()
    // A slow Mac once needed a minute for this start.
    until("the app runs") { self.log().contains { $0.hasPrefix("/app/build.json") } }
    tap(text("Puzzles"), untilExists: text("Solve"))
    let link = app.descendants(matching: .any).matching(
      NSPredicate(format: "label CONTAINS 'localhost'")
    ).firstMatch
    XCTAssertFalse(link.exists, "our own page says it too")
    app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Share '"))
      .firstMatch.tap()
    let isThere = link.waitForExistence(timeout: 20)
    screenshot("7-share")
    if !isThere { print(app.debugDescription) }
    XCTAssertTrue(isThere, "the share sheet does not show our link")
  }

  func testUpdates() throws {
    let list = Data(ask("/test/ids").utf8)
    ids = try XCTUnwrap(JSONSerialization.jsonObject(with: list) as? [String: String])

    app.launch()
    until("the store's build runs") { self.starts().last == "store" }
    installs("good")
    XCTAssertTrue(log().contains("/test/secure?true"), "the page does not count as secure")

    goesBack("code-error", reports: true, closesBar: true)
    goesBack("missing-file", reports: true)
    goesBack("white-page", reports: true)
    // The person's tap tries once more.
    app.webViews.buttons.matching(identifier: "Try again").allElementsBoundByIndex.last?.tap()
    until("the tap loads the build again") { self.starts().contains("white-page") }
    until("and the phone goes back again", goBack) { self.starts().last == "good" }
    goesBack("broken-checker", reports: false)
    goesBack("checker-fault", reports: true)

    // Killed during the first start of a bad build, before the phone goes back.
    use("killed")
    restart()
    until("the build starts") { self.starts().contains("killed") }
    restart()
    XCTAssertTrue(text("Update failed").waitForExistence(timeout: goBack))
    XCTAssertEqual(starts().last, "good")
    print("PROOF killed: starts \(starts())")
    plays("killed")

    use("wrong-hash")
    restart()
    until("the file is loaded") { !self.filesSent().isEmpty }
    Thread.sleep(forTimeInterval: 20)
    XCTAssertFalse(starts().contains("wrong-hash"))
    print("PROOF wrong-hash: never installed")

    installs("repair")
    plays("repair")

    use("repair")
    restart()
    tap(text("Puzzles"), untilExists: text("Solve"))
    // By a deploy, and then by a rollback.
    follows("open")
    follows("repair")
    use("too-new")
    text("Solve").tap()
    XCTAssertTrue(
      text("Please update the app to play online.").waitForExistence(timeout: 40))
    screenshot("too-new")
    XCTAssertEqual(filesSent(), [])
    print("PROOF too-new: not loaded, and the app says why")
    plays("too-new")
    print("PROOF all right")
  }

  /// A good build installs with its changed files only, and stays. They are the
  /// home page's code, and index.html, which holds the build's id.
  private func installs(_ name: String) {
    use(name)
    restart()
    until("\(name) runs") { self.starts().last == name }
    XCTAssertEqual(filesSent().count, 2, "\(filesSent())")
    Thread.sleep(forTimeInterval: goBack)
    restart()
    Thread.sleep(forTimeInterval: 10)
    XCTAssertEqual(starts().last, name)
    print("PROOF \(name): runs and stays; \(filesSent().count) files loaded")
  }

  /// The server gets another build while the app is open on the puzzles page. A
  /// tap there brings the app to it, and back to that page.
  private func follows(_ name: String) {
    use(name)
    text("Solve").tap()
    XCTAssertTrue(text("Getting the new version...").waitForExistence(timeout: 10))
    screenshot("\(name)-getting")
    until("\(name) runs") { self.starts().last == name }
    XCTAssertTrue(text("Solve").waitForExistence(timeout: 60), "the page is not back")
    XCTAssertFalse(text("Getting the new version...").exists)
    // The build is trusted by now: the page comes back only after "ready".
    print("PROOF \(name): a tap led to it, and the page is back")
  }

  /// `reports`: the bad build's own checker still runs and asks the server.
  private func goesBack(_ name: String, reports: Bool, closesBar: Bool = false) {
    use(name)
    restart()
    if reports { until("\(name) starts") { self.starts().contains(name) } }
    XCTAssertTrue(text("Update failed").waitForExistence(timeout: goBack), "\(starts())")
    XCTAssertEqual(starts().last, "good")
    screenshot("\(name)-back")
    // The same bad build is never loaded again by itself.
    use(name)
    restart()
    XCTAssertTrue(text("Update failed").waitForExistence(timeout: 60))
    XCTAssertFalse(starts().contains(name))
    XCTAssertEqual(filesSent(), [])
    print("PROOF \(name): the phone went back to good and does not try again")
    if closesBar {
      // The bar must not stay over the buttons of a game.
      app.webViews.buttons["Close"].firstMatch.tap()
      XCTAssertTrue(text("Update failed").waitForNonExistence(timeout: 10))
      playLocalGame(screenshots: false)
      print("PROOF \(name): the bar closes, and then a whole game")
    } else {
      plays(name)
    }
    use(name)
    restart()
    XCTAssertTrue(text("Update failed").waitForExistence(timeout: 60))
  }

  private func plays(_ name: String) {
    use("none")
    restart()
    playLocalGame(screenshots: false)
    print("PROOF \(name): a whole game without a server")
  }

  private func restart() {
    app.terminate()
    app.launch()
  }

  private func use(_ build: String) {
    XCTAssertEqual(ask("/test/use/\(build)"), "ok")
  }

  private func filesSent() -> [String] {
    log().filter { $0.hasPrefix("/app/files/") }
  }

  /// The builds that started since the server's last change, in order.
  private func starts() -> [String] {
    log().filter { $0.hasPrefix("/app/build.json?from=") }.map { line in
      let id = String(
        line.dropFirst("/app/build.json?from=".count).prefix { $0 != "&" })
      return ids.first { $0.value == id }?.key ?? id
    }
  }

  private func log() -> [String] {
    ask("/test/log").split(separator: "\n").map(String.init)
  }

  private func ask(_ path: String) -> String {
    let answered = expectation(description: path)
    var answer = ""
    URLSession.shared.dataTask(with: URL(string: server + path)!) { data, _, error in
      if let error { print("no answer to \(path): \(error)") }
      answer = data.map { String(decoding: $0, as: UTF8.self) } ?? ""
      answered.fulfill()
    }.resume()
    wait(for: [answered], timeout: 20)
    return answer
  }

  private func until(_ what: String, _ limit: TimeInterval = 90, _ isTrue: () -> Bool) {
    let end = Date(timeIntervalSinceNow: limit)
    while !isTrue() {
      if Date() > end {
        screenshot("updates-failed")
        return XCTFail("not in \(limit) s: \(what); starts: \(starts())")
      }
      Thread.sleep(forTimeInterval: 0.5)
    }
  }
}
