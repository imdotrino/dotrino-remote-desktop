import XCTest
@testable import RemoteDesktop

/// The scene and its diffs (Scene.swift): the same cases as `agent/test/scene.test.mjs`. What the
/// agent computes and this side applies must give the same screen, and a still screen sends nothing.
final class SceneTests: XCTestCase {
    private func n(_ id: Int, r: String = "button", n: String? = nil, t: String? = nil,
                   x: Double? = nil, y: Double = 0, w: Double = 10, h: Double = 10) -> Node {
        Node(id: id, p: 0, r: r, n: n, t: t, x: x ?? Double(id * 10), y: y, w: w, h: h)
    }
    private func S(_ seq: Int, _ nodes: [Node], wins: [Win] = []) -> Scene {
        Scene(seq: seq, screen: Size(w: 100, h: 100), wins: wins, nodes: nodes)
    }

    func testNoChangesNoPatch() {
        XCTAssertNil(diff(S(1, [n(1), n(2)]), S(2, [n(1), n(2)])))
    }

    func testTextChangeSendsOnlyThatNodeWithoutOrder() throws {
        let p = try XCTUnwrap(diff(S(1, [n(1), n(2)]), S(2, [n(1), n(2, t: "hola")])))
        XCTAssertEqual(p.put.map(\.id), [2])
        XCTAssertEqual(p.del, [])
        XCTAssertNil(p.order)
    }

    func testDeleteAddReorderApplyGivesTheNewScene() throws {
        let a = S(1, [n(1), n(2), n(3)])
        let b = S(2, [n(3), n(4), n(1, n: "x")], wins: [Win(id: 9, app: "a", name: "w", active: true)])
        let p = try XCTUnwrap(diff(a, b))
        XCTAssertEqual(p.del, [2])
        XCTAssertEqual(p.order, [3, 4, 1])
        XCTAssertEqual(try applyPatch(a, p), b)
    }

    func testPatchForAnotherSceneIsStale() throws {
        let p = try XCTUnwrap(diff(S(1, [n(1)]), S(2, [n(1, t: "y")])))
        XCTAssertThrowsError(try applyPatch(S(5, [n(1)]), p)) { e in
            XCTAssertEqual((e as? SceneError)?.code, "stale")
        }
    }

    func testOrderNamingAMissingNodeIsBadPatch() {
        let p = Patch(seq: 2, base: 1, order: [1, 7], put: [], del: [])
        XCTAssertThrowsError(try applyPatch(S(1, [n(1)]), p)) { e in
            XCTAssertEqual((e as? SceneError)?.code, "bad-patch")
        }
    }

    func testHitTopmostUnderThePoint() {
        let nodes = [n(0, r: "frame", x: 0, y: 0, w: 100, h: 100), n(1, x: 10, y: 10, w: 20, h: 20)]
        XCTAssertEqual(hit(nodes, 15, 15)?.id, 1)
        XCTAssertEqual(hit(nodes, 80, 80)?.id, 0)
        XCTAssertNil(hit(nodes, 200, 200))
    }

    func testScreenOfWhatTheWindowsCover() {
        XCTAssertEqual(screenOf([[0, 0, 1920, 1080], [100, 50, 400, 300]]), Size(w: 1920, h: 1080))
    }

    // Beyond scene.test.mjs: the client-side helpers ported from src/main.js and src/render.js.

    func testOwnersClimbToTheWindow() {
        let s = Scene(seq: 1, screen: Size(w: 100, h: 100), wins: [Win(id: 1, app: "a", name: "A", active: true)],
                      nodes: [Node(id: 1, p: 0, r: "frame", x: 0, y: 0, w: 50, h: 50),
                              Node(id: 2, p: 1, r: "panel", x: 0, y: 0, w: 50, h: 50),
                              Node(id: 3, p: 2, r: "push button", x: 0, y: 0, w: 5, h: 5),
                              Node(id: 4, p: 0, r: "frame", x: 60, y: 0, w: 5, h: 5)])
        let o = ownersOf(s)
        XCTAssertEqual(o[3], 1)
        XCTAssertEqual(o[1], 1)
        XCTAssertEqual(o[4], -1)
    }

    func testMonitorsLeftToRight() {
        let s = Scene(seq: 1, screen: Size(w: 3840, h: 1080),
                      wins: [Win(id: 2, app: "xfdesktop", name: "Escritorio", active: false),
                             Win(id: 1, app: "xfdesktop", name: "Desktop", active: false),
                             Win(id: 3, app: "firefox", name: "Web", active: true)],
                      nodes: [Node(id: 1, p: 0, r: "frame", x: 0, y: 0, w: 1920, h: 1080),
                              Node(id: 2, p: 0, r: "frame", x: 1920, y: 0, w: 1920, h: 1080),
                              Node(id: 3, p: 0, r: "frame", x: 10, y: 10, w: 800, h: 600)])
        XCTAssertEqual(monitorsOf(s).map(\.id), [1, 2])
    }

    func testTaskOrderIsStable() {
        XCTAssertEqual(taskOrder([], alive: [3, 1, 2]), [3, 1, 2])
        // The active one moved to the end of the stack: the bar does not move it.
        XCTAssertEqual(taskOrder([3, 1, 2], alive: [1, 2, 3]), [3, 1, 2])
        XCTAssertEqual(taskOrder([3, 1, 2], alive: [2, 3, 5]), [3, 2, 5])
    }

    func testVideoTargetWholeHoleWindowOrLargestHole() {
        let win = Win(id: 1, app: "a", name: "A", active: true)
        let holeWin = Scene(seq: 1, screen: Size(w: 100, h: 100), wins: [win],
                            nodes: [Node(id: 1, p: 0, r: "frame", x: 0, y: 0, w: 500, h: 500, hole: true)])
        XCTAssertEqual(videoTarget(holeWin, owner: ownersOf(holeWin), win: 1), 1)
        let photos = Scene(seq: 1, screen: Size(w: 100, h: 100), wins: [win],
                           nodes: [Node(id: 1, p: 0, r: "frame", x: 0, y: 0, w: 500, h: 500),
                                   Node(id: 2, p: 1, r: "image", x: 0, y: 0, w: 100, h: 100, hole: true),
                                   Node(id: 3, p: 1, r: "image", x: 0, y: 0, w: 200, h: 100, hole: true),
                                   Node(id: 4, p: 1, r: "image", x: 0, y: 0, w: 400, h: 40, hole: true)])
        XCTAssertEqual(videoTarget(photos, owner: ownersOf(photos), win: 1), 3)
        XCTAssertNil(videoTarget(photos, owner: ownersOf(photos), win: nil))
    }

    func testRenderKinds() {
        XCTAssertEqual(kindOf(Node(id: 1, p: 0, r: "push button", x: 0, y: 0, w: 1, h: 1)), .button)
        XCTAssertEqual(kindOf(Node(id: 1, p: 0, r: "entry", x: 0, y: 0, w: 1, h: 1, s: "de")), .field)
        XCTAssertEqual(kindOf(Node(id: 1, p: 0, r: "entry", x: 0, y: 0, w: 1, h: 1, s: "d")), .text)
        XCTAssertEqual(kindOf(Node(id: 1, p: 0, r: "frame", x: 0, y: 0, w: 1, h: 1, hole: true)), .hole)
        XCTAssertEqual(kindOf(Node(id: 1, p: 0, r: "panel", x: 0, y: 0, w: 1, h: 1)), .silent)
        XCTAssertEqual(fitText("Presupuesto 2026.ods", width: 50, fontSize: 10), "Presupu…")
        XCTAssertEqual(labelOf(Node(id: 1, p: 0, r: "label", n: "name", t: " two\n lines ", x: 0, y: 0, w: 1, h: 1)), "two lines")
    }
}
