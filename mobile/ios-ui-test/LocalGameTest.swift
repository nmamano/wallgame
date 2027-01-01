import XCTest

/// One whole two-player game in the installed app, by touch, from the home
/// page to the winner: the same steps as test/local-game.ts, which says why.
final class LocalGameTest: AppTest {
  func testLocalGame() {
    app.launch()
    playLocalGame(screenshots: true)
  }

  /// PROBE (2af295d3), never for main: the first tap after a fresh installation,
  /// then a restart and a whole game.
  func testRound() {
    app.launch()
    guard app.webViews.staticTexts["Play vs AI"].waitForExistence(timeout: 90) else {
      return XCTFail("PROBE the page did not come")
    }
    waitUntilStill(text("Find Others"))
    text("Find Others").tap()
    if text("Play Locally").waitForExistence(timeout: 15) {
      print("PROBE fresh: first tap ok")
    } else {
      text("Find Others").tap()
      let second = text("Play Locally").waitForExistence(timeout: 15)
      print("PROBE fresh: first tap LOST, second tap \(second ? "ok" : "LOST")")
      screenshot("fresh-lost")
    }
    app.terminate()
    app.launch()
    playLocalGame(screenshots: false)
    print("PROBE game: to its end")
  }

  /// Nothing of ours lies under the clock, the clock can be read on both themes
  /// (look at the pictures), and a phone that is turned keeps the page upright:
  /// test/edges.ts on Android.
  func testEdges() {
    app.launch()
    XCTAssertTrue(app.webViews.staticTexts["Play vs AI"].waitForExistence(timeout: 90))
    waitUntilStill(text("Find Others"))
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let clockEnd = springboard.statusBars.firstMatch.frame.maxY
    print("PROOF the clock ends at \(clockEnd), the screen is \(app.frame)")
    XCTAssertGreaterThan(clockEnd, 0)
    func isClear(_ name: String) {
      let top = text(name).frame.minY
      print("PROOF \(name) begins at \(top)")
      XCTAssertGreaterThanOrEqual(top, clockEnd - 3, "\(name) lies under the clock")
    }

    // Not `buttons`: one that opens a window is a pop-up button for iOS.
    let menu = text("Open menu")
    isClear("Open menu")
    isClear("Switch to light theme")
    tap(menu, untilExists: text("Ranking"))
    Thread.sleep(forTimeInterval: 1)
    isClear("Close")
    screenshot("0-menu")
    tap(text("Close"), untilExists: menu)

    let toDark = app.webViews.buttons["Switch to dark theme"].firstMatch
    tap(app.webViews.buttons["Switch to light theme"].firstMatch, untilExists: toDark)
    Thread.sleep(forTimeInterval: 1)
    screenshot("0-light")
    tap(toDark, untilExists: app.webViews.buttons["Switch to light theme"].firstMatch)

    XCUIDevice.shared.orientation = .landscapeLeft
    Thread.sleep(forTimeInterval: 2)
    let turned = app.frame
    XCUIDevice.shared.orientation = .portrait
    XCTAssertGreaterThan(turned.height, turned.width, "the page turned with the phone")
  }
}

/// The app and its page, for both tests.
class AppTest: XCTestCase {
  /// iOS sometimes takes the very first touch back after the first start of a
  /// new app: 3 of 37 in the simulator, and the second tap always worked
  /// (2026-12-26, board task 2af295d3; the cause is not known). So the first tap
  /// of a run gets a second try. Any other lost tap is a failure.
  private static var isFirstTap = true
  private static var lostFirstTaps = 0

  override class func tearDown() {
    print("FIRST TAP: \(lostFirstTaps) lost in this run")
  }

  let app = XCUIApplication(bundleIdentifier: "io.wallgame.app")
  /// The same on each iPhone without a round button. A test cannot ask for it.
  private let homeBar: CGFloat = 34
  private let player1Cat = ["a8", "b7", "c6", "d5", "e4", "f3", "g2", "h1"]
  private let player2Cat = ["h8", "h6", "h8", "h6", "h8", "h6", "h8"]

  override func setUp() {
    continueAfterFailure = false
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
    let lowest = text("Settings").frame
    print("PROOF the game's lowest button is \(lowest)")
    XCTAssertGreaterThan(lowest.height, 0)
    XCTAssertLessThanOrEqual(
      lowest.maxY, app.frame.maxY - homeBar + 3, "a button lies under the home bar")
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
  func waitUntilStill(_ element: XCUIElement) {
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
  func tap(_ element: XCUIElement, untilExists next: XCUIElement) {
    XCTAssertTrue(element.waitForExistence(timeout: 20), "missing: \(element)")
    let isFirst = Self.isFirstTap
    Self.isFirstTap = false
    element.tap()
    if next.waitForExistence(timeout: 30) { return }
    if isFirst {
      Self.lostFirstTaps += 1
      print("FIRST TAP LOST: \(element) got no answer; one more try")
      screenshot("first-tap-lost")
      element.tap()
      if next.waitForExistence(timeout: 30) { return }
    }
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
