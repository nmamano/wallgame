import XCTest

/// One whole two-player game in the installed app, by touch, from the home
/// page to the winner: the same steps as test/local-game.ts, which says why.
final class LocalGameTest: AppTest {
  func testLocalGame() {
    app.launch()
    playLocalGame(screenshots: true)
  }

  /// PROBE (2af295d3): only the first tap after a fresh install. It never fails.
  func testFirstTap() {
    app.launch()
    probeFirstTap()
  }
}

/// The app and its page, for both tests.
class AppTest: XCTestCase {
  let app = XCUIApplication(bundleIdentifier: "io.wallgame.app")
  private let player1Cat = ["a8", "b7", "c6", "d5", "e4", "f3", "g2", "h1"]
  private let player2Cat = ["h8", "h6", "h8", "h6", "h8", "h6", "h8"]

  override func setUp() {
    continueAfterFailure = false
  }

  func probeFirstTap() {
    guard app.webViews.staticTexts["Play vs AI"].waitForExistence(timeout: 120) else {
      return print("PROBE the page did not come")
    }
    waitUntilStill(text("Find Others"))
    text("Find Others").tap()
    if text("Play Locally").waitForExistence(timeout: 10) {
      return print("PROBE first tap ok")
    }
    text("Find Others").tap()
    let second = text("Play Locally").waitForExistence(timeout: 10)
    print("PROBE first tap LOST, second tap \(second ? "ok" : "LOST")")
    screenshot("second")
  }

  func playLocalGame(screenshots: Bool) {
    func screenshot(_ name: String) {
      if screenshots { self.screenshot(name) }
    }
    XCTAssertTrue(app.webViews.staticTexts["Play vs AI"].waitForExistence(timeout: 90))
    waitUntilStill(text("Find Others"))
    screenshot("1-home")
    tap(text("Find Others"), untilExists: text("Play Locally"))
    // "Find Others" has the same switches, but only "Play Locally" has this
    // button. The first switch is Random Start, the second one is Rated.
    tap(text("Play Locally"), untilExists: text("Start game"))
    // The app remembers the choice of the last game.
    let randomStart = app.webViews.switches.firstMatch
    let isOn = "\(randomStart.value ?? "")"
    print("PROOF Random Start is \(isOn)")
    if isOn != "0" { randomStart.tap() }
    tap(text("Start game"), untilExists: label("h"))
    screenshot("2-start")
    for turn in 1..<player1Cat.count {
      for cat in [player1Cat, player2Cat] where turn < cat.count {
        tapCell(cat[turn - 1])
        tapCell(cat[turn])
        Thread.sleep(forTimeInterval: 0.4)
      }
      if turn == 3 { screenshot("3-middle") }
    }
    let won = app.webViews.staticTexts.matching(
      NSPredicate(format: "label CONTAINS 'won' OR label CONTAINS 'wins'")
    ).firstMatch
    if !won.waitForExistence(timeout: 15) {
      // The board shows which tap got lost.
      self.screenshot("failed")
      return XCTFail("no winner after the last move")
    }
    screenshot("4-end")
  }

  func text(_ text: String) -> XCUIElement {
    app.webViews.descendants(matching: .any)[text].firstMatch
  }

  /// The page is there for a test before it is painted, and with no server the
  /// buttons move up when the search for bots ends, some seconds later.
  private func waitUntilStill(_ element: XCUIElement) {
    var place = element.frame
    var stillFor = 0
    for _ in 1...60 where stillFor < 12 {
      Thread.sleep(forTimeInterval: 1)
      stillFor = element.frame == place ? stillFor + 1 : 0
      place = element.frame
    }
    XCTAssertGreaterThanOrEqual(stillFor, 12, "\(element) never stands still")
  }

  /// Taps and waits for what the tap must bring. On a failure it leaves a
  /// picture and the page's structure, as nobody can look at the simulator.
  private func tap(_ element: XCUIElement, untilExists next: XCUIElement) {
    XCTAssertTrue(element.waitForExistence(timeout: 20), "missing: \(element)")
    element.tap()
    if next.waitForExistence(timeout: 30) { return }
    screenshot("failed")
    print(app.debugDescription)
    XCTFail("a tap on \(element) did not bring \(next)")
  }

  private func label(_ text: String) -> XCUIElement {
    app.webViews.staticTexts[text].firstMatch
  }

  /// The labels stand in the cells of the first column (at the top) and of the
  /// last row (at the right), so a cell's centre is 0.36 of a step from them.
  private func tapCell(_ cell: String) {
    let file = String(cell.first!)
    let rank = String(cell.last!)
    let step = (label("h").frame.maxX - label("a").frame.maxX) / 7
    let x = label(file).frame.maxX - 0.36 * step
    let y = label(rank).frame.minY + 0.36 * step
    let origin = app.coordinate(withNormalizedOffset: .zero)
    let from = app.frame.origin
    origin.withOffset(CGVector(dx: x - from.x, dy: y - from.y)).tap()
  }

  func screenshot(_ name: String) {
    let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    attachment.name = "ios-\(name)"
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}
