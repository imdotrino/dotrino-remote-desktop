import Foundation

/// A sample scene, for `-demo`: the screen with no network, no profile and no machine. Made up by
/// hand (the same as `src/demo.js`): nothing in it belongs to anyone.
func demoScene() -> Scene {
    var id = 0
    var nodes: [Node] = []
    @discardableResult
    func add(_ p: Int, _ r: String, _ box: [Double], n: String? = nil, t: String? = nil, s: String = "d", a: [String]? = nil, hole: Bool = false) -> Int {
        id += 1
        nodes.append(Node(id: id, p: p, r: r, n: n, t: t, x: box[0], y: box[1], w: box[2], h: box[3], s: s, a: a, hole: hole))
        return id
    }

    let files = add(0, "frame", [40, 40, 760, 520], n: "Documentos — Archivos")
    let bar = add(files, "menu bar", [40, 70, 760, 26])
    for (i, n) in ["Archivo", "Editar", "Ver", "Ayuda"].enumerated() { add(bar, "menu item", [48 + Double(i) * 70, 72, 64, 22], n: n, a: ["click"]) }
    let tools = add(files, "tool bar", [40, 98, 760, 34])
    for (i, n) in ["Atrás", "Adelante", "Inicio"].enumerated() { add(tools, "push button", [48 + Double(i) * 84, 102, 78, 26], n: n, a: ["click"]) }
    add(tools, "entry", [310, 102, 380, 26], n: "Ubicación", t: "/home/ana/Documentos", s: "de")
    let side = add(files, "list", [40, 134, 170, 426])
    for (i, n) in ["Inicio", "Documentos", "Descargas", "Imágenes", "Música"].enumerated() {
        add(side, "list item", [44, 140 + Double(i) * 26, 162, 24], n: n, s: i == 1 ? "ds" : "d")
    }
    let table = add(files, "table", [214, 134, 584, 400])
    let rows = [["Presupuesto 2026.ods", "18 KB", "Hoja de cálculo"], ["Carta al banco.odt", "9 KB", "Documento"], ["Recibos", "", "Carpeta"], ["Viaje.pdf", "1,2 MB", "PDF"]]
    let colX: [Double] = [0, 300, 400], colW: [Double] = [296, 96, 180]
    for (i, row) in rows.enumerated() {
        for (j, text) in row.enumerated() {
            add(table, "table cell", [218 + colX[j], 140 + Double(i) * 28, colW[j], 26], t: text, s: i == 0 ? "ds" : "d")
        }
    }
    add(files, "status bar", [40, 536, 760, 24], n: "4 elementos")

    let photo = add(0, "frame", [840, 40, 520, 420], n: "Visor de imágenes")
    add(photo, "drawing area", [850, 80, 500, 330], n: "Atardecer.jpg", hole: true)
    add(photo, "push button", [850, 420, 90, 28], n: "Anterior", a: ["click"])
    add(photo, "push button", [1260, 420, 90, 28], n: "Siguiente", a: ["click"])

    let dlg = add(0, "dialog", [420, 300, 380, 190], n: "Guardar cambios", s: "da")
    add(dlg, "label", [440, 340, 340, 40], t: "¿Guardar los cambios del documento antes de cerrar?")
    add(dlg, "check box", [440, 390, 240, 24], n: "No volver a preguntar")
    add(dlg, "push button", [560, 440, 100, 32], n: "Cancelar", a: ["click"])
    add(dlg, "push button", [680, 440, 100, 32], n: "Guardar", s: "df", a: ["click"])

    return Scene(seq: 1, screen: Size(w: 1400, h: 600),
                 wins: [Win(id: files, app: "Archivos", name: "Documentos — Archivos", active: false),
                        Win(id: photo, app: "Visor", name: "Visor de imágenes", active: false),
                        Win(id: dlg, app: "Editor", name: "Guardar cambios", active: true)],
                 nodes: nodes)
}
