import DotrinoNative
import Foundation
import UIKit

/// The machine's error codes, in the person's words: decided by the `code`, never by the sentence.
/// The same table as `errorText` in src/main.js.
func errorText(code: String?, message: String, reason: String? = nil, retryMs: Int64? = nil) -> String {
    switch code {
    // The device lacks the record's permission `desktop` (remote-agent judges it at the greeting).
    case "unauthorized" where reason == "missing-cap": return t("err.missingCap", "desktop")
    case "unauthorized": return t("err.unauthorized", reason ?? message)
    case "bad-code": return t("code.bad")
    case "wait": return t("code.wait", "\(Int(((Double(retryMs ?? 0)) / 1000).rounded(.up)))")
    case "blocked": return t("err.blocked")
    case "no-session-bus": return t("err.noDesktop")
    case "no-a11y-bus": return t("err.noA11y")
    case "no-raise": return t("err.noRaise")
    case "no-video": return t("err.noVideo")
    // An older agent does not know the new messages (video, raise): §14, the incompatibility is
    // said in words, not as the agent's raw error.
    case "unknown-type": return t("err.oldAgent")
    case "window-not-found": return t("err.windowGone")
    default: return t("err.generic", message)
    }
}

func errorText(_ e: Error) -> String {
    if let e = e as? RemoteAgent.RemoteAgentError { return errorText(code: e.code, message: e.description) }
    if let e = e as? Desktops.BootError { return errorText(code: e.code, message: e.description) }
    if let e = e as? VideoDecoder.DecodeError { return errorText(code: e.code, message: e.description) }
    return errorText(code: nil, message: "\(e)")
}

/// What is looked at: the active window (the default), the whole desktop, or a chosen window.
/// The window is kept, not its rectangle: if it moves or changes size, the view follows it.
enum Watch: Equatable {
    case active, all, window(Int)
}

/// How touch behaves: `pan` moves and zooms the view (a tap is a click); `mouse` is a touchpad.
enum TouchMode: String { case pan, mouse }

/// One button of the taskbar.
struct TaskItem: Identifiable, Equatable {
    let id: String
    let label: String
    let what: Watch
    let fixed: Bool
    /// What the tablet is looking at.
    let on: Bool
    /// The window with the focus on the machine.
    let focus: Bool
}

/// ONE desktop on screen: the session with its machine, the scene, what is looked at, the video of
/// the holes, and the canvas that draws it. The port of `desktopScreen` in src/main.js; the same
/// rules, the same timings.
@MainActor
final class DesktopController: ObservableObject {
    let machine: Machine?
    let demo: Bool
    let canvas = DesktopCanvasView()

    @Published private(set) var status: String?
    @Published private(set) var tasks: [TaskItem] = []
    @Published var touchMode: TouchMode {
        didSet {
            UserDefaults.standard.set(touchMode.rawValue, forKey: Self.touchKey)
            canvas.touchModeChanged()
        }
    }
    @Published private(set) var hscrollVisible = false
    @Published var hscrollValue = 0.0
    /// The machine asks for its code (`dotrino-remote-desktop lock`): the field shows.
    @Published private(set) var locked = false
    /// The machine's code, in MEMORY only: typed again by itself if the session is redone. Never stored.
    private var machineCode: String?

    private static let touchKey = "dotrino-remote-desktop:touch"
    /// If the scene does not arrive in this long, a new session is opened (a direct channel can stay
    /// open but dead: it takes what it is sent and loses it). At most `maxTries`.
    private static let sceneWaitSeconds = 8.0
    private static let maxTries = 3
    /// Without a frame in this long the video is asked again (the agent redoes the capture and sends
    /// a whole frame: with a still window only one comes out, and losing it left the hole empty).
    private static let videoRetrySeconds = 3.0

    private(set) var scene: Scene?
    private(set) var owner: [Int: Int] = [:]
    private var watch = Watch.active
    private var order: [Int] = []
    private var fitted = false
    private var lastFit: Int?
    private var lastTop: Int?

    private var channel: Channel?
    private var offs: [() -> Void] = []
    private var closed = false
    private var gotScene = false
    private var sceneWatch: Task<Void, Never>?
    private var offLost: (() -> Void)?
    private var backoff = 1.0

    // The video of the holes (agent/video.js). One gets live video at a time; the others keep their
    // LAST picture (those pixels already arrived: with «All» they stay frozen in their place).
    struct Tile { var rect: Rect; var image: CGImage? }
    private var tiles: [Int: Tile] = [:]
    private var videoId: Int?
    private var videoGot = false
    private var videoRetry: Task<Void, Never>?
    private var liveId: Int?
    private var liveRect: Rect?
    private var decoder: VideoDecoder?

    init(machine: Machine?, demo: Bool = false) {
        self.machine = machine
        self.demo = demo
        touchMode = TouchMode(rawValue: UserDefaults.standard.string(forKey: Self.touchKey) ?? "") ?? .pan
        canvas.controller = self
    }

    var name: String { machine?.label ?? "" }

    // MARK: lifecycle

    func start() {
        if demo {
            status = t("desktop.demo")
            paint(demoScene())
            return
        }
        status = t("desktop.connecting", name)
        offLost = Desktops.shared.onLost { [weak self] in
            DispatchQueue.main.async { self?.reconnectSoon() }
        }
        connectOnce(0)
    }

    /// Leave the machine: stop the scene and the video there, and forget the session.
    func stop() {
        closed = true
        sceneWatch?.cancel(); videoRetry?.cancel()
        offLost?(); offLost = nil
        if channel != nil { try? channel?.send(["type": "leave"]) }
        release()
        stopLive()
        canvas.endKeyboard()
    }

    private func release() {
        for off in offs { off() }
        offs = []
        channel?.close()
        channel = nil
    }

    private func connectOnce(_ attempt: Int) {
        guard let machine, !closed else { return }
        Task {
            do {
                let session = try await Desktops.shared.openSession(machine)
                if closed { session.close(); return }
                bind(session, attempt: attempt)
            } catch {
                if closed { return }
                status = "\(t("desktop.failed", name)) \(errorText(error))"
            }
        }
    }

    /// Over a session, ask for the scene and watch that it comes.
    private func bind(_ ch: Channel, attempt: Int) {
        release()
        channel = ch
        gotScene = false
        offs.append(ch.onMessage { [weak self] m in
            // Parsed here, off the main thread (a whole scene can be thousands of nodes), in order.
            let msg = Incoming(m)
            DispatchQueue.main.async { self?.handle(msg) }
        })
        offs.append(ch.onError { [weak self] e in
            DispatchQueue.main.async {
                guard let self, !self.closed else { return }
                // The machine restarted or the session expired: greet again by itself.
                if (e as? RemoteAgent.RemoteAgentError)?.code == "unknown-session" { self.reconnectSoon(); return }
                self.status = errorText(e)
            }
        })
        send(["type": "scene"])
        if videoId != nil { requestVideo(0) }
        sceneWatch?.cancel()
        sceneWatch = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(Self.sceneWaitSeconds * 1e9))
            guard let self, !Task.isCancelled, !self.closed, !self.gotScene, self.channel === ch else { return }
            self.release()
            if attempt + 1 >= Self.maxTries { self.status = t("desktop.failed", self.name); return }
            self.status = t("desktop.reconnecting", self.name)
            self.connectOnce(attempt + 1)
        }
    }

    /// The connection dropped or the agent forgot the session: a new one, with a growing wait.
    private func reconnectSoon() {
        guard !closed, machine != nil else { return }
        release()
        status = t("desktop.reconnecting", name)
        let wait = backoff
        backoff = min(backoff * 2, 30)
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(wait * 1e9))
            self?.connectOnce(0)
        }
    }

    /// The code typed in the field: kept in memory and sent.
    func unlock(_ code: String) {
        guard !code.isEmpty else { return }
        machineCode = code
        send(["type": "unlock", "code": .string(code)])
    }

    func send(_ payload: JSON) {
        guard let channel else { return }
        do { try channel.send(payload) } catch { status = errorText(error) }
    }

    // MARK: what arrives

    /// One message of the agent, already parsed.
    enum Incoming {
        case scene(Scene), patch(Patch), frame(VideoFrame), wait(Int), fail(code: String?, message: String, reason: String?, retryMs: Int64?), unlocked, badScene, badPatch, other

        init(_ m: JSON) {
            switch m["type"]?.string {
            case "scene": self = Scene(json: m).map(Incoming.scene) ?? .badScene
            case "patch": self = Patch(json: m).map(Incoming.patch) ?? .badPatch
            case "vframe": self = VideoFrame(json: m).map(Incoming.frame) ?? .other
            case "vwait":
                if case .int(let id)? = m["id"] { self = .wait(Int(id)) } else { self = .other }
            case "fail": self = .fail(code: m["code"]?.string, message: m["message"]?.string ?? "", reason: m["reason"]?.string, retryMs: m["retryMs"]?.int)
            case "unlocked": self = .unlocked
            default: self = .other
            }
        }
    }

    func handle(_ msg: Incoming) {
        guard !closed else { return }
        switch msg {
        case .scene(let s):
            gotScene = true
            backoff = 1
            sceneWatch?.cancel()
            status = nil
            paint(s)
        case .patch(let p):
            guard let scene else { return }
            do {
                paint(try applyPatch(scene, p))
            } catch {
                // A patch that does not fit (one got lost): ask for the whole scene, never paint half.
                send(["type": "scene"])
            }
        case .frame(let f):
            guard f.id == videoId else { return }
            if !videoGot { canvas.spinner = nil }
            videoGot = true
            // Through the proxy the picture goes reduced (a quarter of the pixels, 3 per second): said.
            let note: String? = f.relay ? t("video.low") : nil
            if status != note { status = note }
            frame(f)
        case .wait(let id):
            if id == videoId { stopLive(); status = t("video.wait") }
        case .fail(let code, let message, let reason, let retryMs):
            guard code == "locked" || code == "bad-code" || code == "wait" else {
                status = errorText(code: code, message: message, reason: reason, retryMs: retryMs)
                return
            }
            // While the code is asked the scene does not come, and that is not a dead channel.
            sceneWatch?.cancel(); sceneWatch = nil
            if code == "locked", let machineCode { send(["type": "unlock", "code": .string(machineCode)]); return }
            if code != "locked" { machineCode = nil }
            status = code == "locked" ? t("code.needed", name) : errorText(code: code, message: message, retryMs: retryMs)
            locked = true
        case .unlocked:
            locked = false
            status = t("desktop.connecting", name)
            send(["type": "scene"])
            if videoId != nil { requestVideo(0) }
        case .badPatch:
            // A patch that does not read: the whole scene again rather than a wrong screen.
            send(["type": "scene"])
        case .badScene:
            // Asking again would get the same: said, not looped.
            status = errorText(code: "bad-scene", message: "the machine sent a scene this app cannot read")
        case .other:
            break
        }
    }

    // MARK: painting and what is looked at

    func rectOf(_ id: Int?) -> Rect? {
        guard let id, let scene else { return nil }
        return scene.nodes.first(where: { $0.id == id })?.rect
    }

    private func monitors() -> [(id: Int, rect: Rect)] { scene.map(monitorsOf) ?? [] }
    private func isMonitor(_ id: Int?) -> Bool { id != nil && monitors().contains { $0.id == id } }

    /// The window looked at now (nil = the whole desktop).
    private func targetId() -> Int? {
        guard let scene else { return nil }
        switch watch {
        case .all: return nil
        case .active: return scene.wins.first(where: \.active)?.id
        case .window(let id): return id
        }
    }

    /// The target's rectangle, for re-framing when the screen turns.
    func targetRect() -> Rect? { rectOf(targetId()) }

    private func paint(_ s: Scene) {
        let winsBefore = scene?.wins
        scene = s
        owner = ownersOf(s)
        // A chosen window that closed: back to the active one.
        if case .window(let id) = watch, rectOf(id) == nil { watch = .active }
        canvas.show(s, owner: owner)
        follow()
        if s.wins != winsBefore { showWins() }
    }

    private func follow() {
        let id = targetId()
        let r = rectOf(id)
        // A screen (monitor) is framed whole and everything on it shows, in the machine's order.
        let top = r != nil && !isMonitor(id) ? id : nil
        if top != lastTop || !fitted { lastTop = top; canvas.top = top }
        // The framing only when the window CHANGES: afterwards the zoom and the panning are the
        // person's (re-framing on every change would fight their finger).
        let fitId = r != nil ? id : nil
        if !fitted || fitId != lastFit {
            fitted = true; lastFit = fitId
            DispatchQueue.main.async { [weak self] in self?.canvas.fit(r) }
        }
        chooseVideo(top)
        syncTiles(only: top)
    }

    private func showWins() {
        guard let scene else { return }
        let activeId = scene.wins.first(where: \.active)?.id
        let rects = Set(scene.nodes.map(\.id))
        let alive = scene.wins.filter { !$0.name.isEmpty && rects.contains($0.id) }
        order = taskOrder(order, alive: alive.map(\.id))
        let byId = Dictionary(alive.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        func item(_ label: String, _ what: Watch, fixed: Bool, key: String) -> TaskItem {
            var focus = false
            if case .window(let id) = what { focus = id == activeId }
            return TaskItem(id: key, label: label, what: what, fixed: fixed, on: watch == what, focus: focus)
        }
        var items = [item(t("task.active"), .active, fixed: true, key: "active"), item(t("task.all"), .all, fixed: true, key: "all")]
        let mons = monitors()
        for (i, m) in mons.enumerated() {
            items.append(item(mons.count > 1 ? t("task.screenN", "\(i + 1)") : t("task.screen"), .window(m.id), fixed: true, key: "m\(m.id)"))
        }
        let monIds = Set(mons.map(\.id))
        for id in order where !monIds.contains(id) {
            if let w = byId[id] { items.append(item(w.name, .window(id), fixed: false, key: "w\(id)")) }
        }
        tasks = items
    }

    /// The language changed: the taskbar's fixed buttons are words.
    func relabel() { showWins() }

    /// A button of the taskbar.
    func pick(_ what: Watch) {
        watch = what
        follow()
        showWins()
        // Choosing a window is wanting to work in it: it comes to the front, with the focus, there.
        if case .window(let id) = what, !isMonitor(id) { send(["type": "raise", "id": .int(Int64(id))]) }
    }

    // MARK: video

    private func chooseVideo(_ win: Int?) {
        let want = scene.flatMap { videoTarget($0, owner: owner, win: win) }
        if want == videoId { return }
        videoId = want
        // The picture that already arrived from a hole stays (frozen) when it is no longer looked at.
        stopLive()
        requestVideo(0)
    }

    private func requestVideo(_ tries: Int) {
        videoRetry?.cancel(); videoRetry = nil
        if demo { return }
        videoGot = false
        showSpinner(videoId)
        let idJSON: JSON = videoId.map { JSON.int(Int64($0)) } ?? JSON.null
        send(["type": "video", "id": idJSON])
        guard let id = videoId, tries < 3 else { return }
        videoRetry = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(Self.videoRetrySeconds * 1e9))
            guard let self, !Task.isCancelled, !self.videoGot, self.videoId == id else { return }
            self.requestVideo(tries + 1)
        }
    }

    /// While the picture comes: a spinner in the middle of the hole, until the first frame. With a
    /// kept picture of that window, that one shows at once and no spinner.
    private func showSpinner(_ id: Int?) {
        guard let id, let r = rectOf(id), !demo, tiles[id]?.image == nil else { canvas.spinner = nil; return }
        canvas.spinner = r
    }

    private func frame(_ f: VideoFrame) {
        if f.id != liveId {
            stopLive()
            liveId = f.id
            let id = f.id
            decoder = VideoDecoder(onImage: { [weak self] img in
                guard let self, self.liveId == id else { return }
                let rect = self.rectOf(id) ?? self.liveRect ?? f.rect
                self.tiles[id] = Tile(rect: rect, image: img)
                self.syncTiles(only: self.lastTop)
            }, onError: { [weak self] e in self?.status = errorText(e) })
        }
        liveRect = f.rect
        decoder?.decode(f.data, key: f.key)
    }

    private func stopLive() {
        decoder?.close(); decoder = nil
        liveId = nil; liveRect = nil
    }

    /// Each kept picture where its hole is now; the ones of holes that no longer exist go; and with
    /// one window in view, only its own (a frozen picture of another in the same place covered it).
    private func syncTiles(only: Int?) {
        for (id, tile) in tiles {
            guard let r = rectOf(id) else {
                tiles[id] = nil
                if id == liveId { stopLive() }
                continue
            }
            if r != tile.rect { tiles[id]?.rect = r }
        }
        canvas.tiles = tiles.compactMap { id, tile in
            guard let img = tile.image, only == nil || owner[id] == only else { return nil }
            return (tile.rect, img)
        }
    }

    // MARK: from the canvas

    func hscrollChanged(visible: Bool, value: Double) {
        if hscrollVisible != visible { hscrollVisible = visible }
        if abs(hscrollValue - value) > 0.001 { hscrollValue = value }
    }

    func click(_ p: CGPoint, button: Int = 1) {
        send(["type": "click", "x": .int(Int64(p.x.rounded())), "y": .int(Int64(p.y.rounded())), "button": .int(Int64(button))])
    }

    func press(_ p: CGPoint, release: Bool = false) {
        send(["type": .string(release ? "release" : "press"), "x": .int(Int64(p.x.rounded())), "y": .int(Int64(p.y.rounded())), "button": 1])
    }

    func move(_ p: CGPoint) {
        send(["type": "move", "x": .int(Int64(p.x.rounded())), "y": .int(Int64(p.y.rounded()))])
    }

    func wheel(_ p: CGPoint, dy: Int) {
        send(["type": "wheel", "x": .int(Int64(p.x.rounded())), "y": .int(Int64(p.y.rounded())), "dy": .int(Int64(dy))])
    }

    func type(_ text: String) {
        guard !text.isEmpty else { return }
        send(["type": "text", "text": .string(text)])
    }

    func key(_ keysym: Int) {
        send(["type": "key", "keysym": .int(Int64(keysym))])
    }
}

/// Keys that are not text, by their X keysym (what the agent understands). The same as `KEYSYMS`.
enum Keysym {
    static let enter = 0xff0d, backspace = 0xff08, tab = 0xff09, escape = 0xff1b, delete = 0xffff
    static let left = 0xff51, up = 0xff52, right = 0xff53, down = 0xff54
    static let home = 0xff50, end = 0xff57, pageUp = 0xff55, pageDown = 0xff56
    static let f1 = 0xffbe, f2 = 0xffbf, f3 = 0xffc0, f4 = 0xffc1, f5 = 0xffc2, f10 = 0xffc7, f11 = 0xffc8
}
