import Foundation

// How each node is drawn: the port of the decisions of `src/render.js` (which role is a button, a
// field, a band…). It is a FUNCTIONAL SKETCH, not a photo: the look comes from the ecosystem's
// theme, not from the machine's app. Pure (no UIKit), so it is tested on its own.

enum NodeKind: Equatable {
    case hole, window, field, check, button, band, cell, heading, silent, text
}

/// Roles drawn as a pressable box.
private let buttonRoles: Set<String> = ["push button", "button", "toggle button", "menu item", "check menu item",
                                         "radio menu item", "page tab", "combo box", "link", "spin button", "tool bar item"]
/// Roles drawn as a field you type in.
private let fieldRoles: Set<String> = ["entry", "text", "password text", "terminal", "document text", "spin button"]
/// Background bands.
private let bandRoles: Set<String> = ["menu bar", "tool bar", "status bar", "page tab list", "header", "title bar"]
/// Windows.
private let windowRoles: Set<String> = ["frame", "window", "dialog", "alert", "file chooser", "menu", "popup menu", "tool tip"]
/// Containers that are not painted: their content already is.
private let silentRoles: Set<String> = ["panel", "filler", "section", "scroll pane", "viewport", "layered pane",
                                         "split pane", "grouping", "form", "table", "tree table", "list", "tree", "document web",
                                         "document frame", "redundant object", "unknown", "application", "internal frame", "desktop frame"]

func kindOf(_ n: Node) -> NodeKind {
    if n.hole { return .hole }
    if windowRoles.contains(n.r) { return .window }
    if fieldRoles.contains(n.r) && (n.s ?? "").contains("e") { return .field }
    if n.r == "check box" || n.r == "radio button" { return .check }
    if buttonRoles.contains(n.r) { return .button }
    if bandRoles.contains(n.r) { return .band }
    if ["table cell", "list item", "tree item", "table row"].contains(n.r) { return .cell }
    if n.r == "heading" { return .heading }
    if silentRoles.contains(n.r) { return .silent }
    return .text
}

/// The text a node shows: the one inside if it has it, otherwise its name; spaces collapsed.
func labelOf(_ n: Node) -> String {
    let raw = n.t ?? n.n ?? ""
    return raw.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
}

/// Cut a text to what fits in `width` px with a `fontSize` px font (an estimate, as the PWA does:
/// measuring each node would cost more than the rest of the drawing).
func fitText(_ s: String, width: Double, fontSize: Double) -> String {
    let maxChars = max(0, Int((width / (fontSize * 0.56)).rounded(.down)))
    if s.count <= maxChars { return s }
    return maxChars > 1 ? String(s.prefix(maxChars - 1)) + "…" : ""
}

/// The font size of a node, in pixels of the machine's screen (the same rule as `drawNode`).
func fontSizeOf(_ kind: NodeKind, height h: Double) -> Double {
    switch kind {
    case .window: return 12
    case .heading: return max(10, min(18, h - 4))
    default: return max(8, min(13, h - 4))
    }
}

/// Multi-line text (a paragraph, a big field, a terminal) goes in lines when it fits two or more.
func isMultiline(_ n: Node, fontSize fs: Double) -> Bool {
    ((n.s ?? "").contains("m") || n.r == "paragraph" || n.r == "terminal") && n.h > fs * 2.4 && (n.t?.isEmpty == false)
}
