import UIKit

/// The machine's desktop, drawn from its scene (the port of `src/render.js` and of the view and
/// touch code of `desktopScreen` in src/main.js), in a plain UIView with Core Graphics: vector
/// text that stays sharp at any zoom, and only the nodes in view are drawn.
///
/// THE VIEW: the canvas (the whole desktop) moves and scales INSIDE the stage. One rule: the canvas
/// never leaves the area. Smaller than the area, it moves inside it; bigger, it always covers it.
final class DesktopCanvasView: UIView, UIKeyInput {
    weak var controller: DesktopController?

    private var scene: Scene?
    private var owner: [Int: Int] = [:]
    /// The paint order: the scene's, with the chosen window on top of the rest (owner, 2026-11-16:
    /// drawn in the machine's order, whatever was in front painted its buttons over it).
    private var drawOrder: [Int] = []
    /// The window that goes ON TOP of the others (nil = the machine's order).
    var top: Int? { didSet { if top != oldValue { rebuildOrder(); setNeedsDisplay() } } }
    /// The kept pictures of the holes that show now (rect in machine pixels).
    var tiles: [(Rect, CGImage)] = [] { didSet { setNeedsDisplay() } }
    /// The hole whose picture is on its way: a spinner in its middle.
    var spinner: Rect? { didSet { placeSpinner() } }

    // The view: zoom 1 = the whole desktop as wide as the stage.
    private static let zoomMax: CGFloat = 12
    private var zoom: CGFloat = 1
    private var tx: CGFloat = 0, ty: CGFloat = 0
    private var lastWidth: CGFloat = 0

    private let spin = UIActivityIndicatorView(style: .large)
    private let spinLabel = UILabel()

    override init(frame: CGRect) {
        super.init(frame: frame)
        isMultipleTouchEnabled = true
        isOpaque = true
        contentMode = .redraw
        backgroundColor = Palette.uiBg2
        spin.color = Palette.uiAccent
        spin.isHidden = true
        spinLabel.font = .preferredFont(forTextStyle: .footnote)
        spinLabel.textColor = Palette.uiTextDim
        spinLabel.isHidden = true
        addSubview(spin); addSubview(spinLabel)
        // A trackpad or mouse on an iPad: two-finger scroll is the wheel, and the secondary button
        // is a right click (the PWA's `wheel` and `contextmenu`).
        let scroll = UIPanGestureRecognizer(target: self, action: #selector(onScroll(_:)))
        scroll.allowedScrollTypesMask = .all
        scroll.allowedTouchTypes = []
        addGestureRecognizer(scroll)
        let secondary = UITapGestureRecognizer(target: self, action: #selector(onSecondary(_:)))
        secondary.buttonMaskRequired = .secondary
        secondary.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.indirectPointer.rawValue)]
        secondary.cancelsTouchesInView = false
        addGestureRecognizer(secondary)
        accessibilityIdentifier = "screen"
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    // Light or dark is the system's: the theme's colours change with it.
    override func traitCollectionDidChange(_ previous: UITraitCollection?) {
        super.traitCollectionDidChange(previous)
        backgroundColor = Palette.uiBg2
        setNeedsDisplay()
    }

    // MARK: the scene

    func show(_ s: Scene, owner: [Int: Int]) {
        scene = s
        self.owner = owner
        rebuildOrder()
        applyView()
    }

    private func rebuildOrder() {
        guard let scene else { drawOrder = []; return }
        let all = Array(scene.nodes.indices)
        guard let top else { drawOrder = all; return }
        let mine = all.filter { owner[scene.nodes[$0].id] == top }
        let rest = all.filter { owner[scene.nodes[$0].id] != top }
        drawOrder = rest + mine
    }

    // MARK: the view (zoom and panning)

    /// Device points per pixel of the machine's screen, with the current zoom.
    private var scale: CGFloat {
        guard let scene else { return 1 }
        return bounds.width / max(1, CGFloat(scene.screen.w)) * zoom
    }

    private var canvasSize: CGSize {
        let cw = bounds.width * zoom
        guard let scene else { return CGSize(width: cw, height: cw) }
        return CGSize(width: cw, height: cw * CGFloat(scene.screen.h) / max(1, CGFloat(scene.screen.w)))
    }

    /// What can move on one axis: inside the area if it fits, covering it if not.
    private func clampAxis(_ t: CGFloat, _ view: CGFloat, _ size: CGFloat) -> CGFloat {
        size <= view ? min(view - size, max(0, t)) : min(0, max(view - size, t))
    }

    /// Put the canvas where `zoom`, `tx` and `ty` say, with the limit.
    private func applyView() {
        let c = canvasSize
        tx = clampAxis(tx, bounds.width, c.width)
        ty = clampAxis(ty, bounds.height, c.height)
        let room = c.width - bounds.width
        controller?.hscrollChanged(visible: room > 1, value: room > 1 ? Double(-tx / room) : 0)
        placeSpinner()
        setNeedsDisplay()
    }

    /// The thick bar under the stage moves the canvas sideways (0…1).
    func setHScroll(_ v: Double) {
        let room = canvasSize.width - bounds.width
        guard room > 1 else { return }
        tx = -CGFloat(v) * room
        applyView()
    }

    /// Change the zoom leaving still, under the finger, the point `anchor` (view coordinates).
    private func setZoom(_ nz: CGFloat, _ anchor: CGPoint? = nil) {
        let z = min(Self.zoomMax, max(1, nz))
        let a = anchor ?? CGPoint(x: bounds.midX, y: bounds.midY)
        let k = z / zoom
        tx = a.x - (a.x - tx) * k
        ty = a.y - (a.y - ty) * k
        zoom = z
        applyView()
    }

    /// Frame a window: the zoom so it fits whole, centred. The canvas is still the whole desktop:
    /// with the finger one leaves the window. nil: everything, without zoom.
    func fit(_ r: Rect?) {
        guard let scene, bounds.width > 0 else { return }
        let W = bounds.width, H = bounds.height
        let s1 = W / max(1, CGFloat(scene.screen.w))
        if let r {
            zoom = min(Self.zoomMax, max(1, min(CGFloat(scene.screen.w / r.w), H / (CGFloat(r.h) * s1))))
            tx = W / 2 - CGFloat(r.x + r.w / 2) * s1 * zoom
            ty = H / 2 - CGFloat(r.y + r.h / 2) * s1 * zoom
        } else {
            zoom = 1; tx = 0; ty = 0
        }
        applyView()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        // Turning the tablet re-frames what is looked at.
        let w = bounds.width
        // The first layout also frames: the scene may have come before the stage had a size.
        if w > 0 && (lastWidth == 0 || abs(w - lastWidth) > 40) { fit(controller?.targetRect()) } else { applyView() }
        lastWidth = w
    }

    /// From a point of the view to a point of the machine's screen.
    private func toMachine(_ p: CGPoint) -> CGPoint {
        let k = scale
        return CGPoint(x: ((p.x - tx) / k).rounded(), y: ((p.y - ty) / k).rounded())
    }

    private func placeSpinner() {
        guard let r = spinner, scene != nil else { spin.stopAnimating(); spin.isHidden = true; spinLabel.isHidden = true; return }
        let k = scale
        let c = CGPoint(x: CGFloat(r.x + r.w / 2) * k + tx, y: CGFloat(r.y + r.h / 2) * k + ty)
        spin.center = c
        spin.isHidden = false
        if !spin.isAnimating { spin.startAnimating() }
        spinLabel.text = t("video.loading")
        spinLabel.sizeToFit()
        spinLabel.center = CGPoint(x: c.x, y: c.y + 36)
        spinLabel.isHidden = false
    }

    // MARK: drawing

    private var fonts: [Int: UIFont] = [:]
    private func font(_ size: CGFloat, bold: Bool, italic: Bool) -> UIFont {
        let key = Int(size * 4) * 4 + (bold ? 1 : 0) + (italic ? 2 : 0)
        if let f = fonts[key] { return f }
        var f = UIFont.systemFont(ofSize: size, weight: bold ? .semibold : .regular)
        if italic, let d = f.fontDescriptor.withSymbolicTraits(.traitItalic) { f = UIFont(descriptor: d, size: size) }
        fonts[key] = f
        return f
    }

    override func draw(_ dirty: CGRect) {
        guard let ctx = UIGraphicsGetCurrentContext() else { return }
        ctx.setFillColor(Palette.uiBg2.cgColor)
        ctx.fill(dirty)
        guard let scene else { return }
        let k = scale
        ctx.saveGState()
        ctx.translateBy(x: tx, y: ty)
        ctx.scaleBy(x: k, y: k)
        // What is in view, in machine pixels: the rest is not drawn.
        let view = CGRect(x: (dirty.minX - tx) / k, y: (dirty.minY - ty) / k, width: dirty.width / k, height: dirty.height / k)
        let tiny = 1.5 / k
        for i in drawOrder {
            let n = scene.nodes[i]
            let r = CGRect(x: n.x, y: n.y, width: n.w, height: n.h)
            if !r.intersects(view) || (r.width < tiny && r.height < tiny) { continue }
            drawNode(ctx, n, r, k)
        }
        // Above the scene: the pictures of the holes.
        for (rect, img) in tiles {
            let r = CGRect(x: rect.x, y: rect.y, width: rect.w, height: rect.h)
            if r.intersects(view) { UIImage(cgImage: img).draw(in: r) }
        }
        ctx.restoreGState()
        if controller?.touchMode == .mouse { drawCursor(ctx, k) }
    }

    private func drawNode(_ ctx: CGContext, _ n: Node, _ r: CGRect, _ k: CGFloat) {
        let kind = kindOf(n)
        if kind == .silent { return }
        let s = n.s ?? ""
        let selected = s.contains("s"), focused = s.contains("f"), enabled = s.contains("d")
        let line = max(1, 1 / max(k, 0.01))   // at least one device point when zoomed out
        if kind != .text && kind != .heading {
            var fill: UIColor?
            var stroke: UIColor?
            var radius: CGFloat = 0
            var dash = false
            switch kind {
            case .window: fill = Palette.uiSurface; stroke = Palette.uiLine; radius = 8
            case .band: fill = Palette.uiSurface2
            case .button: fill = Palette.uiSurface3; stroke = Palette.uiLine; radius = 4
            case .field: fill = Palette.uiBg; stroke = Palette.uiAccent; radius = 4
            case .hole: fill = Palette.uiBg2; stroke = Palette.uiTextFaint; dash = true
            default: break   // cell, check: transparent
            }
            if selected { fill = Palette.uiAccentSoft }
            if focused { stroke = Palette.uiAccent }
            let path = UIBezierPath(roundedRect: r, cornerRadius: radius)
            if let fill { ctx.setFillColor(fill.cgColor); ctx.addPath(path.cgPath); ctx.fillPath() }
            if let stroke {
                ctx.setStrokeColor(stroke.cgColor)
                ctx.setLineWidth(focused ? 2 * line : line)
                ctx.setLineDash(phase: 0, lengths: dash ? [6, 4] : [])
                ctx.addPath(path.cgPath); ctx.strokePath()
                ctx.setLineDash(phase: 0, lengths: [])
            }
        }
        if kind == .check {
            let b = min(r.height - 4, 14)
            let radio = n.r == "radio button"
            let box = CGRect(x: r.minX + 2, y: r.minY + (r.height - b) / 2, width: b, height: b)
            let p = UIBezierPath(roundedRect: box, cornerRadius: radio ? b / 2 : 3)
            ctx.setFillColor(Palette.uiBg.cgColor); ctx.addPath(p.cgPath); ctx.fillPath()
            ctx.setStrokeColor(Palette.uiTextDim.cgColor); ctx.setLineWidth(line); ctx.addPath(p.cgPath); ctx.strokePath()
            if s.contains("c") {
                let m = UIBezierPath(roundedRect: box.insetBy(dx: 3, dy: 3), cornerRadius: radio ? b / 2 : 2)
                ctx.setFillColor(Palette.uiAccent.cgColor); ctx.addPath(m.cgPath); ctx.fillPath()
            }
        }
        var label = labelOf(n)
        if kind == .hole { label = label.isEmpty ? t("noView") : "\(label) · \(t("noView"))" }
        if label.isEmpty || n.h < 8 { return }
        let fs = fontSizeOf(kind, height: n.h)
        // Text smaller than ~3 device points cannot be read: not drawn (it is what costs).
        if CGFloat(fs) * k < 3 { return }
        let pad = kind == .check ? min(n.h, 18) + 4 : 4
        var color = Palette.uiText
        if kind == .window { color = Palette.uiTextDim }
        if kind == .hole { color = Palette.uiTextFaint }
        if selected { color = Palette.uiAccentSoftInk }
        if !enabled { color = color.withAlphaComponent(0.5) }
        let f = font(CGFloat(fs), bold: kind == .window || kind == .heading, italic: kind == .hole)
        let attrs: [NSAttributedString.Key: Any] = [.font: f, .foregroundColor: color]
        if isMultiline(n, fontSize: fs), let text = n.t {
            let lines = text.components(separatedBy: "\n").prefix(Int((n.h - 4) / (fs * 1.25)))
            for (i, l) in lines.enumerated() {
                let baseline = n.y + 2 + fs * Double(i + 1) * 1.15
                (fitText(l, width: n.w - pad * 2, fontSize: fs) as NSString)
                    .draw(at: CGPoint(x: n.x + pad, y: baseline - Double(f.ascender)), withAttributes: attrs)
            }
        } else {
            // A window's title bar: at the top. The rest: centred vertically.
            let baseline = kind == .window ? n.y + fs + 4 : n.y + n.h / 2 + fs / 3
            (fitText(label, width: n.w - pad * 2, fontSize: fs) as NSString)
                .draw(at: CGPoint(x: n.x + pad, y: baseline - Double(f.ascender)), withAttributes: attrs)
        }
    }

    // MARK: the pointer of the mouse mode (always the same size on the device)

    private var cursor = CGPoint.zero
    private var cursorPlaced = false

    private func drawCursor(_ ctx: CGContext, _ k: CGFloat) {
        let p = CGPoint(x: cursor.x * k + tx, y: cursor.y * k + ty)
        let path = UIBezierPath()
        let pts: [(CGFloat, CGFloat)] = [(0, 0), (0, 22), (6, 16), (10, 26), (14, 24), (10, 14), (18, 14)]
        path.move(to: CGPoint(x: p.x + pts[0].0, y: p.y + pts[0].1))
        for q in pts.dropFirst() { path.addLine(to: CGPoint(x: p.x + q.0, y: p.y + q.1)) }
        path.close()
        path.lineJoinStyle = .round
        path.lineWidth = 1.5
        UIColor.white.setFill(); path.fill()
        UIColor.black.setStroke(); path.stroke()
    }

    /// The pointer, on entering the mouse mode, in the middle of what is seen.
    private func centerCursor() {
        guard let scene else { return }
        let k = scale
        cursor.x = max(0, min(CGFloat(scene.screen.w) - 1, (bounds.width / 2 - tx) / k))
        cursor.y = max(0, min(CGFloat(scene.screen.h) - 1, (bounds.height / 2 - ty) / k))
        cursorPlaced = true
    }

    func touchModeChanged() {
        if controller?.touchMode == .mouse, !cursorPlaced { centerCursor() }
        resetTouches()
        setNeedsDisplay()
    }

    /// The view follows the pointer: if it gets near the edge, it scrolls.
    private func keepVisible() {
        let k = scale, m: CGFloat = 60
        let cx = cursor.x * k + tx, cy = cursor.y * k + ty
        if cx < m { tx += m - cx } else if cx > bounds.width - m { tx -= cx - (bounds.width - m) }
        if cy < m { ty += m - cy } else if cy > bounds.height - m { ty -= cy - (bounds.height - m) }
        applyView()
    }

    private var lastMoveAt = Date.distantPast
    private var moveScheduled = false
    /// Move the machine's mouse at most ~30 times a second (and always the last place).
    private func sendMove() {
        let since = Date().timeIntervalSince(lastMoveAt)
        if since >= 0.033 {
            lastMoveAt = Date(); controller?.move(cursor)
        } else if !moveScheduled {
            moveScheduled = true
            Task { [weak self] in
                try? await Task.sleep(nanoseconds: UInt64((0.033 - since) * 1e9))
                guard let self else { return }
                self.moveScheduled = false; self.lastMoveAt = Date(); self.controller?.move(self.cursor)
            }
        }
    }

    // MARK: touch

    private static let gain: CGFloat = 1.6
    private static let holdSeconds = 0.35
    private static let tapSeconds = 0.25
    private static let tapPoints: CGFloat = 10

    /// The fingers on the stage, in the order they came.
    private var fingers: [UITouch] = []
    // Pan mode.
    private struct Pinch { var d0: CGFloat; var z0: CGFloat; var mid: CGPoint }
    private var pinch: Pinch?
    private var pinched = false
    private var drag: CGPoint?
    private var panStart: (p: CGPoint, travel: CGFloat)?
    // Mouse mode.
    private struct Finger { let touch: UITouch; var p: CGPoint; let at: Date; var moved: CGFloat; var solo: Bool }
    private var finger: Finger?
    private final class Second {
        let touch: UITouch; let at = Date(); let d0: CGFloat; let z0: CGFloat; var mid: CGPoint
        var zooming = false, holding = false
        var timer: Task<Void, Never>?
        init(touch: UITouch, d0: CGFloat, z0: CGFloat, mid: CGPoint) { self.touch = touch; self.d0 = d0; self.z0 = z0; self.mid = mid }
    }
    private var second: Second?
    // A mouse or trackpad on an iPad: press and release, like the PWA's mouse.
    private var pointerDown = false

    private func resetTouches() {
        fingers = []; pinch = nil; pinched = false; drag = nil; panStart = nil
        finger = nil; second?.timer?.cancel(); second = nil
    }

    private func spread(_ a: UITouch, _ b: UITouch) -> CGFloat {
        let p = a.location(in: self), q = b.location(in: self)
        return hypot(p.x - q.x, p.y - q.y)
    }

    private func mid(_ a: UITouch, _ b: UITouch) -> CGPoint {
        let p = a.location(in: self), q = b.location(in: self)
        return CGPoint(x: (p.x + q.x) / 2, y: (p.y + q.y) / 2)
    }

    /// One step of the pinch: zoom around the middle point AND move with it (owner, 2026-11-16:
    /// «the pinch has no pan»). Moving both fingers together carries the picture, as on a map.
    private func pinchMove(_ d0: CGFloat, _ z0: CGFloat, _ prev: inout CGPoint, _ a: UITouch, _ b: UITouch) {
        let m = mid(a, b)
        tx += m.x - prev.x; ty += m.y - prev.y
        prev = m
        setZoom(z0 * spread(a, b) / max(1, d0), m)
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        let direct = touches.filter { $0.type != .indirectPointer }
        if let pt = touches.first(where: { $0.type == .indirectPointer }), scene != nil {
            pointerDown = true
            controller?.press(toMachine(pt.location(in: self)))
            // With a mouse, the physical keyboard types into the machine without more.
            if !isFirstResponder { becomeFirstResponder() }
        }
        guard !direct.isEmpty else { return }
        fingers.append(contentsOf: direct)
        if controller?.touchMode == .mouse { mouseBegan() } else { panBegan() }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard touches.contains(where: { $0.type != .indirectPointer }) else { return }
        if controller?.touchMode == .mouse { mouseMoved() } else { panMoved() }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) { ended(touches, cancelled: false) }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) { ended(touches, cancelled: true) }

    private func ended(_ touches: Set<UITouch>, cancelled: Bool) {
        if let pt = touches.first(where: { $0.type == .indirectPointer }), pointerDown {
            pointerDown = false
            controller?.press(toMachine(pt.location(in: self)), release: true)
        }
        let direct = touches.filter { $0.type != .indirectPointer }
        guard !direct.isEmpty else { return }
        let lifted = fingers.filter { direct.contains($0) }
        fingers.removeAll { direct.contains($0) }
        if controller?.touchMode == .mouse { mouseEnded(lifted, cancelled: cancelled) } else { panEnded(lifted, cancelled: cancelled) }
    }

    // MODE PAN: one finger drags the canvas, two zoom around their middle point. A touch that was
    // part of a drag or a pinch is not a click.
    private func panBegan() {
        if fingers.count == 1 {
            let p = fingers[0].location(in: self)
            drag = p; panStart = (p, 0); pinched = false
        }
        if fingers.count >= 2 {
            drag = nil
            pinch = Pinch(d0: spread(fingers[0], fingers[1]), z0: zoom, mid: mid(fingers[0], fingers[1]))
            pinched = true
        }
    }

    private func panMoved() {
        if var g = pinch, fingers.count >= 2 {
            pinchMove(g.d0, g.z0, &g.mid, fingers[0], fingers[1])
            pinch = g
            return
        }
        if let d = drag, fingers.count == 1 {
            let p = fingers[0].location(in: self)
            tx += p.x - d.x; ty += p.y - d.y
            panStart?.travel += abs(p.x - d.x) + abs(p.y - d.y)
            drag = p
            applyView()
        }
    }

    private func panEnded(_ lifted: [UITouch], cancelled: Bool) {
        if fingers.count < 2 { pinch = nil }
        if fingers.count == 1 { drag = fingers[0].location(in: self) }
        guard fingers.isEmpty else { return }
        drag = nil
        // A tap is a click where it was touched; dragging only moves the view. Measured on the
        // device (the finger's travel), not on the machine: the canvas moves with the finger.
        if !cancelled, !pinched, let start = panStart, start.travel < Self.tapPoints, let t = lifted.first, scene != nil {
            controller?.click(toMachine(t.location(in: self)))
        }
        panStart = nil; pinched = false
    }

    // MODE MOUSE (owner, 2026-11-16): touch as a touchpad. One finger moves the pointer (by
    // displacement: no need to touch on it) and the view follows; a short tap of that finger, or a
    // tap with a second finger, is a click where the pointer is, and leaving the second one down
    // holds the button to drag. Spreading the two fingers is still zoom.
    private func mouseBegan() {
        if !cursorPlaced { centerCursor() }
        if finger == nil, let t = fingers.first {
            finger = Finger(touch: t, p: t.location(in: self), at: Date(), moved: 0, solo: fingers.count == 1)
        }
        if fingers.count > 1 { finger?.solo = false }
        if fingers.count == 2, second == nil, let f = finger, let t2 = fingers.first(where: { $0 !== f.touch }) {
            let s2 = Second(touch: t2, d0: spread(f.touch, t2), z0: zoom, mid: mid(f.touch, t2))
            s2.timer = Task { [weak self, weak s2] in
                try? await Task.sleep(nanoseconds: UInt64(Self.holdSeconds * 1e9))
                guard let self, let s2, !Task.isCancelled, self.second === s2, !s2.zooming else { return }
                s2.holding = true
                self.controller?.press(self.cursor)
            }
            second = s2
        }
    }

    private func mouseMoved() {
        // Two fingers that spread or close: zoom, as in the other mode.
        if let s = second, fingers.count == 2, !s.holding, let f = finger {
            let d = spread(f.touch, s.touch)
            let m = mid(f.touch, s.touch)
            if s.zooming || abs(d - s.d0) > 24 || hypot(m.x - s.mid.x, m.y - s.mid.y) > 24 {
                s.zooming = true
                var prev = s.mid
                pinchMove(s.d0, s.z0, &prev, f.touch, s.touch)
                s.mid = prev
                return
            }
        }
        guard var f = finger, let scene, fingers.contains(f.touch) else { return }
        let p = f.touch.location(in: self)
        let k = scale
        cursor.x = max(0, min(CGFloat(scene.screen.w) - 1, cursor.x + (p.x - f.p.x) * Self.gain / k))
        cursor.y = max(0, min(CGFloat(scene.screen.h) - 1, cursor.y + (p.y - f.p.y) * Self.gain / k))
        f.moved += abs(p.x - f.p.x) + abs(p.y - f.p.y)
        f.p = p
        finger = f
        keepVisible()
        sendMove()
    }

    private func mouseEnded(_ lifted: [UITouch], cancelled: Bool) {
        let at = cursor
        if let s = second, lifted.contains(s.touch) {
            s.timer?.cancel()
            if s.holding { controller?.press(at, release: true) }
            else if !cancelled, !s.zooming, Date().timeIntervalSince(s.at) < Self.holdSeconds { controller?.click(at) }
            second = nil
        }
        if let f = finger, lifted.contains(f.touch) {
            // A short tap, of one finger and without moving: a click where the pointer is.
            if !cancelled, f.solo, f.moved < Self.tapPoints, Date().timeIntervalSince(f.at) < Self.tapSeconds, fingers.isEmpty { controller?.click(at) }
            // The finger that moved lifted: the one left (if any) moves now.
            if let t = fingers.first {
                finger = Finger(touch: t, p: t.location(in: self), at: Date(), moved: Self.tapPoints, solo: false)
                if let s = second, s.touch === t {
                    s.timer?.cancel()
                    if s.holding { controller?.press(at, release: true) }
                    second = nil
                }
            } else {
                finger = nil
            }
        }
    }

    // MARK: trackpad and mouse (iPad)

    private var scrollAcc: CGFloat = 0
    @objc private func onScroll(_ g: UIPanGestureRecognizer) {
        guard scene != nil else { return }
        if g.state == .began { scrollAcc = 0 }
        let dy = -g.translation(in: self).y
        g.setTranslation(.zero, in: self)
        scrollAcc += dy
        let step: CGFloat = 40
        if abs(scrollAcc) >= step {
            let n = Int(abs(scrollAcc) / step)
            scrollAcc -= CGFloat(n) * step * (scrollAcc < 0 ? -1 : 1)
            controller?.wheel(toMachine(g.location(in: self)), dy: (dy < 0 ? -1 : 1) * min(10, n))
        }
    }

    @objc private func onSecondary(_ g: UITapGestureRecognizer) {
        guard scene != nil else { return }
        controller?.click(toMachine(g.location(in: self)), button: 3)
    }

    // MARK: keyboard: what is text is typed as it is (the phone's keyboard sends text, not keys);
    // the rest goes by its keysym.

    override var canBecomeFirstResponder: Bool { true }
    var hasText: Bool { true }   // so that the delete key always reaches `deleteBackward`
    var autocorrectionType: UITextAutocorrectionType = .no
    var autocapitalizationType: UITextAutocapitalizationType = .none
    var spellCheckingType: UITextSpellCheckingType = .no
    var smartQuotesType: UITextSmartQuotesType = .no
    var smartDashesType: UITextSmartDashesType = .no
    var smartInsertDeleteType: UITextSmartInsertDeleteType = .no
    var keyboardType: UIKeyboardType = .default

    func insertText(_ text: String) {
        switch text {
        case "\n": controller?.key(Keysym.enter)
        case "\t": controller?.key(Keysym.tab)
        default: controller?.type(text)
        }
    }

    func deleteBackward() { controller?.key(Keysym.backspace) }

    func toggleKeyboard() {
        if isFirstResponder { resignFirstResponder() } else { becomeFirstResponder() }
    }

    func endKeyboard() { if isFirstResponder { resignFirstResponder() } }

    /// A hardware keyboard: the keys that are not text.
    private static let hardware: [UIKeyboardHIDUsage: Int] = [
        .keyboardEscape: Keysym.escape, .keyboardDeleteForward: Keysym.delete,
        .keyboardLeftArrow: Keysym.left, .keyboardUpArrow: Keysym.up, .keyboardRightArrow: Keysym.right, .keyboardDownArrow: Keysym.down,
        .keyboardHome: Keysym.home, .keyboardEnd: Keysym.end, .keyboardPageUp: Keysym.pageUp, .keyboardPageDown: Keysym.pageDown,
        .keyboardF1: Keysym.f1, .keyboardF2: Keysym.f2, .keyboardF3: Keysym.f3, .keyboardF4: Keysym.f4, .keyboardF5: Keysym.f5,
        .keyboardF10: Keysym.f10, .keyboardF11: Keysym.f11,
    ]

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        var rest = Set<UIPress>()
        for p in presses {
            if let code = p.key?.keyCode, let sym = Self.hardware[code] { controller?.key(sym) } else { rest.insert(p) }
        }
        if !rest.isEmpty { super.pressesBegan(rest, with: event) }
    }
}
