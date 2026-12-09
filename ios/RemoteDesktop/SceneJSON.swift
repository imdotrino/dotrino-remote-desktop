import DotrinoNative
import Foundation

// The scene's wire (agent/index.js, agent/scene.js) read from the session's JSON. What arrives is
// JSON from another device: a field that is not what it should be makes the whole message invalid
// (nil), never a default value that paints something wrong.

private func number(_ v: JSON?) -> Double? {
    switch v {
    case .int(let i)?: return Double(i)
    case .double(let d)?: return d
    default: return nil
    }
}

private func integer(_ v: JSON?) -> Int? {
    if case .int(let i)? = v { return Int(i) }
    return nil
}

extension Node {
    init?(json o: JSON) {
        guard let id = integer(o["id"]), let r = o["r"]?.string,
              let x = number(o["x"]), let y = number(o["y"]), let w = number(o["w"]), let h = number(o["h"]) else { return nil }
        let a = o["a"]?.array?.compactMap(\.string)
        // `hole: 1` (agent) — a truthy number or `true`.
        let hole: Bool
        switch o["hole"] {
        case .int(let i)?: hole = i != 0
        case .bool(let b)?: hole = b
        default: hole = false
        }
        self.init(id: id, p: integer(o["p"]) ?? 0, r: r, n: o["n"]?.string, t: o["t"]?.string, x: x, y: y, w: w, h: h,
                  s: o["s"]?.string, a: a, hole: hole)
    }
}

extension Size {
    init?(json o: JSON?) {
        guard let o, let w = number(o["w"]), let h = number(o["h"]) else { return nil }
        self.init(w: w, h: h)
    }
}

extension Win {
    init?(json o: JSON) {
        guard let id = integer(o["id"]) else { return nil }
        self.init(id: id, app: o["app"]?.string ?? "", name: o["name"]?.string ?? "", active: o["active"]?.bool ?? false)
    }
}

private func parseWins(_ v: JSON?) -> [Win]? {
    guard let a = v?.array else { return nil }
    let out = a.compactMap(Win.init(json:))
    return out.count == a.count ? out : nil
}

private func parseNodes(_ v: JSON?) -> [Node]? {
    guard let a = v?.array else { return nil }
    let out = a.compactMap(Node.init(json:))
    return out.count == a.count ? out : nil
}

extension Scene {
    /// `{ type:'scene', seq, screen, wins, nodes }`.
    init?(json o: JSON) {
        guard let seq = integer(o["seq"]), let screen = Size(json: o["screen"]), let w = parseWins(o["wins"]), let n = parseNodes(o["nodes"]) else { return nil }
        self.init(seq: seq, screen: screen, wins: w, nodes: n)
    }
}

extension Patch {
    /// `{ type:'patch', seq, base, screen?, wins?, order?, put, del }`.
    init?(json o: JSON) {
        guard let seq = integer(o["seq"]), let base = integer(o["base"]), let put = parseNodes(o["put"]),
              let delA = o["del"]?.array else { return nil }
        let del = delA.compactMap { integer($0) }
        guard del.count == delA.count else { return nil }
        var p = Patch(seq: seq, base: base, put: put, del: del)
        if o["screen"] != nil { guard let s = Size(json: o["screen"]) else { return nil }; p.screen = s }
        if o["wins"] != nil { guard let w = parseWins(o["wins"]) else { return nil }; p.wins = w }
        if let ord = o["order"]?.array {
            let ids = ord.compactMap { integer($0) }
            guard ids.count == ord.count else { return nil }
            p.order = ids
        }
        self = p
    }
}

/// `{ type:'vframe', id, seq, key, rect, q, data }`: one H.264 frame of a hole.
struct VideoFrame {
    let id: Int
    let key: Bool
    let rect: Rect
    /// `relay`: reduced, through the proxy (a quarter of the pixels, 3 per second).
    let relay: Bool
    let data: Data

    init?(json o: JSON) {
        guard let id = integer(o["id"]), let r = o["rect"], let x = number(r["x"]), let y = number(r["y"]),
              let w = number(r["w"]), let h = number(r["h"]), let b64 = o["data"]?.string, let data = Data(base64Encoded: b64) else { return nil }
        self.id = id; self.key = o["key"]?.bool ?? false; self.rect = Rect(x: x, y: y, w: w, h: h)
        self.relay = o["q"]?.string == "relay"; self.data = data
    }
}
