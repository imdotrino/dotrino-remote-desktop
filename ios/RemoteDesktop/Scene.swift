import Foundation

// The SCENE: what is on the machine's screen, as nodes, and what changed since last time.
// A port of `agent/scene.js` (pure functions, no network): the agent computes the patch and
// this side applies it; both must give the same screen. Same cases as `agent/test/scene.test.mjs`
// (`RemoteDesktopTests/SceneTests.swift`).
//
// The wire (agent → client):
//   { type:'scene', seq, screen:{w,h}, wins:[{id,app,name,active}], nodes:[Node…] }   whole
//   { type:'patch', seq, base, screen?, wins?, order?, put:[Node…], del:[id…] }      what changed
// `base` is the `seq` it applies on: if this side does not have it, it asks for the whole scene
// (`{ type:'scene' }`) instead of painting something half done.

/// One node of the accessibility tree, as it travels (`agent/atspi.js`, typedef `Node`).
struct Node: Equatable {
    var id: Int
    /// The parent's id (0 = none).
    var p: Int
    /// AT-SPI role name: `push button`, `frame`, `table cell`…
    var r: String
    var n: String? = nil
    var t: String? = nil
    var x: Double, y: Double, w: Double, h: Double
    /// States as letters: a active, c checked, e editable, x expanded, f focused, s selected,
    /// p pressed, d sensitive (enabled), m multi-line, i indeterminate.
    var s: String? = nil
    var a: [String]? = nil
    /// Pixels the accessibility tree cannot describe (a canvas, a video, an app without it).
    var hole: Bool = false

    init(id: Int, p: Int, r: String, n: String? = nil, t: String? = nil, x: Double, y: Double, w: Double, h: Double,
         s: String? = nil, a: [String]? = nil, hole: Bool = false) {
        self.id = id; self.p = p; self.r = r; self.n = n; self.t = t
        self.x = x; self.y = y; self.w = w; self.h = h; self.s = s; self.a = a; self.hole = hole
    }

    var rect: Rect { Rect(x: x, y: y, w: w, h: h) }
}

/// A rectangle of the desktop, in pixels of the machine's screen.
struct Rect: Equatable, Hashable {
    var x: Double, y: Double, w: Double, h: Double
}

struct Size: Equatable { var w: Double, h: Double }

/// A window of the scene (`wins`): its node id, app, title and whether it has the focus.
struct Win: Equatable {
    var id: Int
    var app: String
    var name: String
    var active: Bool
}

struct Scene: Equatable {
    var seq: Int
    var screen: Size
    var wins: [Win]
    var nodes: [Node]
}

struct Patch: Equatable {
    var seq: Int
    var base: Int
    var screen: Size? = nil
    var wins: [Win]? = nil
    var order: [Int]? = nil
    var put: [Node]
    var del: [Int]
}

/// A patch that cannot be applied: `stale` (it is for another scene: ask for the whole one) or
/// `bad-patch` (its order names a node it does not carry).
struct SceneError: Error, CustomStringConvertible {
    let code: String
    let description: String
}

/// Two nodes equal, field by field (the ones that travel). Same as `sameNode`.
func sameNode(_ a: Node, _ b: Node) -> Bool {
    a.p == b.p && a.r == b.r && a.x == b.x && a.y == b.y && a.w == b.w && a.h == b.h &&
        a.n == b.n && a.t == b.t && a.s == b.s && a.hole == b.hole && (a.a ?? []) == (b.a ?? [])
}

/// What changed from `prev` to `next`; nil when nothing did (a still screen sends nothing).
func diff(_ prev: Scene, _ next: Scene) -> Patch? {
    let before = Dictionary(prev.nodes.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
    var put: [Node] = []
    var nextIds = Set<Int>()
    for n in next.nodes {
        nextIds.insert(n.id)
        if let o = before[n.id], sameNode(o, n) { continue }
        put.append(n)
    }
    let del = prev.nodes.map(\.id).filter { !nextIds.contains($0) }
    // The order changed if, without the deleted and the new ones, the rest are not the same.
    let kept = prev.nodes.filter { nextIds.contains($0.id) }.map(\.id)
    let keptNext = next.nodes.filter { before[$0.id] != nil }.map(\.id)
    let added = next.nodes.contains { before[$0.id] == nil }
    let reordered = added || kept != keptNext
    let screenChanged = prev.screen != next.screen
    let winsChanged = prev.wins != next.wins
    if put.isEmpty && del.isEmpty && !reordered && !screenChanged && !winsChanged { return nil }
    var patch = Patch(seq: next.seq, base: prev.seq, put: put, del: del)
    if reordered { patch.order = next.nodes.map(\.id) }
    if screenChanged { patch.screen = next.screen }
    if winsChanged { patch.wins = next.wins }
    return patch
}

/// Apply a patch to a scene. Throws `stale` if it is not for this scene: painting it would leave
/// the screen half done without anyone knowing. Whoever gets it asks for the whole scene.
func applyPatch(_ scene: Scene, _ patch: Patch) throws -> Scene {
    if patch.base != scene.seq { throw SceneError(code: "stale", description: "patch for \(patch.base), scene is \(scene.seq)") }
    var byId = Dictionary(scene.nodes.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
    for id in patch.del { byId[id] = nil }
    for n in patch.put { byId[n.id] = n }
    var nodes: [Node] = []
    if let order = patch.order {
        nodes.reserveCapacity(order.count)
        for id in order {
            guard let n = byId[id] else { throw SceneError(code: "bad-patch", description: "order names node \(id), which the patch does not carry") }
            nodes.append(n)
        }
    } else {
        nodes = scene.nodes.compactMap { byId[$0.id] }
    }
    return Scene(seq: patch.seq, screen: patch.screen ?? scene.screen, wins: patch.wins ?? scene.wins, nodes: nodes)
}

/// The desktop's size: what the windows cover (`screenOf`). Each item is `[x, y, w, h]`.
func screenOf(_ exts: [[Double]]) -> Size {
    var w = 0.0, h = 0.0
    for e in exts where e.count >= 4 { w = max(w, e[0] + e[2]); h = max(h, e[1] + e[3]) }
    return Size(w: w, h: h)
}

/// The node under a point: the last in paint order that holds it (the topmost).
func hit(_ nodes: [Node], _ x: Double, _ y: Double) -> Node? {
    for n in nodes.reversed() where x >= n.x && y >= n.y && x < n.x + n.w && y < n.y + n.h { return n }
    return nil
}

/// Which window each node belongs to: up the parents until one of the scene's windows (-1 = none).
/// The same walk as `render.js` `show` (at most 80 hops: some trees bite their own tail).
func ownersOf(_ scene: Scene) -> [Int: Int] {
    let wins = Set(scene.wins.map(\.id))
    let parent = Dictionary(scene.nodes.map { ($0.id, $0.p) }, uniquingKeysWith: { _, b in b })
    var owner: [Int: Int] = [:]
    owner.reserveCapacity(scene.nodes.count)
    for n in scene.nodes {
        var id = n.id, hops = 0
        while !wins.contains(id), let up = parent[id], hops < 80 { id = up; hops += 1 }
        owner[n.id] = wins.contains(id) ? id : -1
    }
    return owner
}

// MARK: monitors (the PWA's «Pantalla N»)

/// The desktop background of each monitor is one more window (in XFCE, `xfdesktop`), the size of
/// the monitor and empty inside. Chosen as a window it showed an empty background (owner,
/// 2026-11-16): they are treated as SCREENS, which frame the monitor with everything on it.
let desktopApps: Set<String> = ["xfdesktop", "nautilus-desktop", "pcmanfm", "plasmashell", "caja", "nemo-desktop"]

func isMonitorWin(_ w: Win) -> Bool {
    if desktopApps.contains(w.app) { return true }
    let n = w.name.lowercased()
    return n == "desktop" || n == "escritorio"
}

/// The monitors, left to right (then top to bottom), with their rectangle.
func monitorsOf(_ scene: Scene) -> [(id: Int, rect: Rect)] {
    let rects = Dictionary(scene.nodes.map { ($0.id, $0.rect) }, uniquingKeysWith: { _, b in b })
    return scene.wins.filter(isMonitorWin).compactMap { w in rects[w.id].map { (w.id, $0) } }
        .sorted { $0.rect.x != $1.rect.x ? $0.rect.x < $1.rect.x : $0.rect.y < $1.rect.y }
}

/// The taskbar's window order: each keeps its place from when it shows up (the agent gives them in
/// stacking order, so bringing one to the front moved it); new ones go at the end, closed ones go.
func taskOrder(_ previous: [Int], alive: [Int]) -> [Int] {
    let set = Set(alive)
    var out = previous.filter { set.contains($0) }
    for id in alive where !out.contains(id) { out.append(id) }
    return out
}

/// The hole that gets live video for window `win`: the window itself if it publishes nothing
/// (Chrome, VS Code), or its largest hole of at least 64×64 (a photo). The same as `chooseVideo`.
func videoTarget(_ scene: Scene, owner: [Int: Int], win: Int?) -> Int? {
    guard let win else { return nil }
    if let w = scene.nodes.first(where: { $0.id == win }), w.hole { return win }
    var best = 0.0, want: Int? = nil
    for n in scene.nodes where n.hole && owner[n.id] == win && n.w >= 64 && n.h >= 64 {
        let area = n.w * n.h
        if area > best { best = area; want = n.id }
    }
    return want
}
